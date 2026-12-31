import type {
  ApiError,
  ArtifactAssetUploadResponse,
  ArtifactDetailResponse,
  ArtifactFile,
  ArtifactListResponse,
  ArtifactVersion,
  AuthMeResponse,
  CreateArtifactRequestInput,
  CreateVersionRequest,
  ForkArtifactRequest,
  InspectArtifactInputRaw,
  InspectArtifactResponse,
  ListArtifactsQueryInput,
  PublishArtifactRequestInput,
  PublishArtifactResponse,
  RestoreVersionRequest,
  RuntimeCapabilities,
  StreamChunkInputRaw,
  StreamCompleteRequest,
  StreamSession,
  StreamStartRequest,
  ValidateArtifactRequest,
  ValidateArtifactResponse,
  VersionDetailResponse,
  VersionRef,
} from "@arti/shared";
import { redactSensitiveText } from "./config.js";

export const EXIT_OK = 0 as const;
export const EXIT_RUNTIME_ERROR = 1 as const;
export const EXIT_VALIDATION_ERROR = 2 as const;
export const EXIT_AUTH_ERROR = 3 as const;

export type CliErrorExitCode =
  | typeof EXIT_RUNTIME_ERROR
  | typeof EXIT_VALIDATION_ERROR
  | typeof EXIT_AUTH_ERROR;

export type CliExitCode = typeof EXIT_OK | CliErrorExitCode;

export class CliError extends Error {
  readonly exitCode: CliErrorExitCode;
  readonly code: string;
  readonly details?: unknown;

  constructor(
    message: string,
    options: {
      readonly exitCode: CliErrorExitCode;
      readonly code: string;
      readonly details?: unknown;
    },
  ) {
    super(message);
    this.name = "CliError";
    this.exitCode = options.exitCode;
    this.code = options.code;
    if (options.details !== undefined) {
      this.details = options.details;
    }
  }
}

export type FetchFn = typeof globalThis.fetch;

export interface CliApiClientOptions {
  readonly apiUrl: string;
  readonly apiKey?: string | undefined;
  readonly fetchFn?: FetchFn | undefined;
}

export interface StreamChunkResponse {
  readonly sessionId: string;
  readonly seq: number;
  readonly path: string;
  readonly totalBytes: number;
}

export interface StreamCompleteResponse {
  readonly session: StreamSession;
  readonly version: ArtifactVersion;
  readonly files: readonly ArtifactFile[];
}

export interface StreamAbortRequest {
  readonly reason?: string | undefined;
}

function isApiErrorEnvelope(value: unknown): value is ApiError {
  if (typeof value !== "object" || value === null || !("error" in value)) {
    return false;
  }
  const inner = (value as { error?: unknown }).error;
  return (
    typeof inner === "object" &&
    inner !== null &&
    typeof (inner as { code?: unknown }).code === "string" &&
    typeof (inner as { message?: unknown }).message === "string"
  );
}

function exitCodeForHttpStatus(status: number): CliErrorExitCode {
  if (status === 401 || status === 403) {
    return EXIT_AUTH_ERROR;
  }
  if (status === 400 || status === 422) {
    return EXIT_VALIDATION_ERROR;
  }
  return EXIT_RUNTIME_ERROR;
}

function defaultCodeForHttpStatus(status: number): string {
  if (status === 401) {
    return "UNAUTHORIZED";
  }
  if (status === 403) {
    return "FORBIDDEN";
  }
  if (status === 404) {
    return "NOT_FOUND";
  }
  if (status === 409) {
    return "CONFLICT";
  }
  if (status === 400 || status === 422) {
    return "VALIDATION_ERROR";
  }
  return "HTTP_ERROR";
}

function encodeVfsPathSegments(filePath: string): string {
  return filePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export class CliApiClient {
  readonly apiUrl: string;
  private readonly apiKey: string | undefined;
  private readonly fetchFn: FetchFn;

  constructor(options: CliApiClientOptions) {
    this.apiUrl = options.apiUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...extra,
    };
    if (this.apiKey !== undefined && this.apiKey.length > 0) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  private async handleErrorResponse(response: Response): Promise<never> {
    const exitCode = exitCodeForHttpStatus(response.status);
    let code = defaultCodeForHttpStatus(response.status);
    let message = `Request failed with HTTP ${response.status}`;
    let details: unknown;

    const rawText = await response.text().catch(() => "");
    if (rawText.trim().length > 0) {
      try {
        const parsed = JSON.parse(rawText) as unknown;
        if (isApiErrorEnvelope(parsed)) {
          code = parsed.error.code;
          message = parsed.error.message;
          details = parsed.error.details;
        } else {
          message = rawText.slice(0, 500);
        }
      } catch {
        message = rawText.slice(0, 500);
      }
    }

    throw new CliError(redactSensitiveText(message, this.apiKey), {
      exitCode,
      code,
      details: details ?? { status: response.status },
    });
  }

  private async requestJson<T>(
    method: string,
    pathname: string,
    options?: {
      readonly body?: unknown;
      readonly form?: FormData | undefined;
      readonly headers?: Record<string, string> | undefined;
      readonly query?: Record<string, string | number | boolean | undefined> | undefined;
    },
  ): Promise<T> {
    const url = new URL(`${this.apiUrl}${pathname}`);
    if (options?.query !== undefined) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value !== undefined) {
          url.searchParams.set(key, String(value));
        }
      }
    }

    const headers = this.buildHeaders(options?.headers);
    const init: RequestInit = { method, headers };
    if (options?.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    } else if (options?.form !== undefined) {
      // fetch sets the multipart Content-Type, including the boundary.
      init.body = options.form;
    }

    let response: Response;
    try {
      response = await this.fetchFn(url.toString(), init);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new CliError(
        redactSensitiveText(`Network error contacting ${this.apiUrl}: ${reason}`, this.apiKey),
        {
          exitCode: EXIT_RUNTIME_ERROR,
          code: "NETWORK_ERROR",
        },
      );
    }

    if (!response.ok) {
      await this.handleErrorResponse(response);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    const text = await response.text();
    if (text.trim().length === 0) {
      return undefined as T;
    }

    try {
      return JSON.parse(text) as T;
    } catch (error) {
      throw new CliError(
        `Invalid JSON response from ${pathname}: ${error instanceof Error ? error.message : String(error)}`,
        {
          exitCode: EXIT_RUNTIME_ERROR,
          code: "INVALID_RESPONSE",
        },
      );
    }
  }

  async getMe(): Promise<AuthMeResponse> {
    return this.requestJson<AuthMeResponse>("GET", "/v1/auth/me");
  }

  async getRuntimeCapabilities(): Promise<RuntimeCapabilities> {
    return this.requestJson<RuntimeCapabilities>("GET", "/v1/runtime/capabilities");
  }

  async createArtifact(input: CreateArtifactRequestInput): Promise<ArtifactDetailResponse> {
    return this.requestJson<ArtifactDetailResponse>("POST", "/v1/artifacts", {
      body: input,
    });
  }

  async getArtifact(
    id: string,
    options?: { readonly includeFiles?: boolean },
  ): Promise<ArtifactDetailResponse> {
    return this.requestJson<ArtifactDetailResponse>(
      "GET",
      `/v1/artifacts/${encodeURIComponent(id)}`,
      {
        query:
          options?.includeFiles !== undefined
            ? { includeFiles: options.includeFiles ? "true" : "false" }
            : undefined,
      },
    );
  }

  async listArtifacts(query?: ListArtifactsQueryInput): Promise<ArtifactListResponse> {
    return this.requestJson<ArtifactListResponse>("GET", "/v1/artifacts", {
      query:
        query !== undefined
          ? {
              q: query.q,
              mimeType: query.mimeType,
              tag: query.tag,
              visibility: query.visibility,
              sort: query.sort,
              order: query.order,
              cursor: query.cursor,
              limit: query.limit,
            }
          : undefined,
    });
  }

  async deleteArtifact(id: string): Promise<void> {
    await this.requestJson<void>("DELETE", `/v1/artifacts/${encodeURIComponent(id)}`);
  }

  async createVersion(
    id: string,
    input: CreateVersionRequest,
    options?: { readonly ifMatch?: string | number | undefined },
  ): Promise<VersionDetailResponse> {
    const headers: Record<string, string> = {};
    if (options?.ifMatch !== undefined) {
      headers["If-Match"] = String(options.ifMatch);
    }
    return this.requestJson<VersionDetailResponse>(
      "POST",
      `/v1/artifacts/${encodeURIComponent(id)}/versions`,
      {
        body: input,
        headers,
      },
    );
  }

  async getVersion(id: string, versionRef: VersionRef): Promise<VersionDetailResponse> {
    return this.requestJson<VersionDetailResponse>(
      "GET",
      `/v1/artifacts/${encodeURIComponent(id)}/versions/${encodeURIComponent(String(versionRef))}`,
    );
  }

  async getVersionFile(id: string, versionRef: VersionRef, filePath: string): Promise<Uint8Array> {
    const encodedPath = encodeVfsPathSegments(filePath);
    const url = `${this.apiUrl}/v1/artifacts/${encodeURIComponent(id)}/versions/${encodeURIComponent(String(versionRef))}/files/${encodedPath}`;

    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: "GET",
        headers: this.buildHeaders({ Accept: "*/*" }),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new CliError(
        redactSensitiveText(`Network error contacting ${this.apiUrl}: ${reason}`, this.apiKey),
        {
          exitCode: EXIT_RUNTIME_ERROR,
          code: "NETWORK_ERROR",
        },
      );
    }

    if (!response.ok) {
      await this.handleErrorResponse(response);
    }

    const buffer = await response.arrayBuffer();
    return new Uint8Array(buffer);
  }

  /** Uploads raster images as one new version. Each field name is the destination VFS path. */
  async uploadAssets(
    id: string,
    assets: readonly {
      readonly path: string;
      readonly bytes: Uint8Array<ArrayBuffer>;
      readonly mimeType: string;
    }[],
    options?: { readonly changeSummary?: string | undefined },
  ): Promise<ArtifactAssetUploadResponse> {
    const form = new FormData();
    if (options?.changeSummary !== undefined) {
      form.append("changeSummary", options.changeSummary);
    }
    for (const asset of assets) {
      const filename = asset.path.slice(asset.path.lastIndexOf("/") + 1);
      form.append(asset.path, new Blob([asset.bytes], { type: asset.mimeType }), filename);
    }
    return this.requestJson<ArtifactAssetUploadResponse>(
      "POST",
      `/v1/artifacts/${encodeURIComponent(id)}/assets`,
      { form },
    );
  }

  async restoreVersion(id: string, input: RestoreVersionRequest): Promise<VersionDetailResponse> {
    return this.requestJson<VersionDetailResponse>(
      "POST",
      `/v1/artifacts/${encodeURIComponent(id)}/restore`,
      {
        body: input,
      },
    );
  }

  async forkArtifact(id: string, input: ForkArtifactRequest = {}): Promise<ArtifactDetailResponse> {
    return this.requestJson<ArtifactDetailResponse>(
      "POST",
      `/v1/artifacts/${encodeURIComponent(id)}/fork`,
      {
        body: input,
      },
    );
  }

  async publishArtifact(
    id: string,
    input: PublishArtifactRequestInput = {},
  ): Promise<PublishArtifactResponse> {
    return this.requestJson<PublishArtifactResponse>(
      "POST",
      `/v1/artifacts/${encodeURIComponent(id)}/publish`,
      {
        body: input,
      },
    );
  }

  async validateArtifact(input: ValidateArtifactRequest): Promise<ValidateArtifactResponse> {
    return this.requestJson<ValidateArtifactResponse>("POST", "/v1/artifacts/validate", {
      body: input,
    });
  }

  async inspectArtifact(
    id: string,
    input: InspectArtifactInputRaw = {},
  ): Promise<InspectArtifactResponse> {
    return this.requestJson<InspectArtifactResponse>(
      "POST",
      `/v1/artifacts/${encodeURIComponent(id)}/inspect`,
      {
        body: input,
      },
    );
  }

  async startStream(id: string, input: StreamStartRequest = {}): Promise<StreamSession> {
    return this.requestJson<StreamSession>(
      "POST",
      `/v1/artifacts/${encodeURIComponent(id)}/stream/start`,
      {
        body: input,
      },
    );
  }

  async pushStreamChunk(
    id: string,
    sessionId: string,
    input: StreamChunkInputRaw,
  ): Promise<StreamChunkResponse> {
    return this.requestJson<StreamChunkResponse>(
      "POST",
      `/v1/artifacts/${encodeURIComponent(id)}/stream/${encodeURIComponent(sessionId)}/chunk`,
      {
        body: input,
      },
    );
  }

  async completeStream(
    id: string,
    sessionId: string,
    input: StreamCompleteRequest = {},
  ): Promise<StreamCompleteResponse> {
    return this.requestJson<StreamCompleteResponse>(
      "POST",
      `/v1/artifacts/${encodeURIComponent(id)}/stream/${encodeURIComponent(sessionId)}/complete`,
      {
        body: input,
      },
    );
  }

  async abortStream(
    id: string,
    sessionId: string,
    input: StreamAbortRequest = {},
  ): Promise<StreamSession> {
    return this.requestJson<StreamSession>(
      "POST",
      `/v1/artifacts/${encodeURIComponent(id)}/stream/${encodeURIComponent(sessionId)}/abort`,
      {
        body: input,
      },
    );
  }
}
