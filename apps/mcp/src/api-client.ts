import {
  type InspectArtifactResponse as ApiInspectArtifactResponse,
  ARTIFACT_MIME_TYPES,
  type Artifact,
  type ArtifactAssetUploadTicketRequest,
  type ArtifactAssetUploadTicketResponse,
  type ArtifactDetailResponse,
  type ArtifactListResponse,
  type ArtifactMimeType,
  type BackupConflictPolicy,
  type BackupImportResponse,
  type BackupVersionMode,
  type BoardCard,
  type BoardCardAttachment,
  type BoardCardAttachmentUploadTicketRequest,
  type BoardCardAttachmentUploadTicketResponse,
  type BoardCardDetailResponse,
  type BoardColumn,
  type BoardDetailResponse,
  type BoardSummary,
  type ClaimCardRequest,
  type ClaimNextCardResponse,
  type CreateArtifactRequestInput,
  type CreateBoardCardRequest,
  type CreateBoardRequest,
  type CreateFolderRequest,
  type CreateVersionRequest,
  type Folder,
  type HeartbeatCardRequest,
  type InspectionReport,
  type ListArtifactsQueryInput,
  type ListBoardCardAttachmentsResponse,
  type ListBoardsResponse,
  type ListFoldersResponse,
  MIME_REGISTRY,
  type PublishArtifactRequestInput,
  type PublishArtifactResponse,
  type PublishFolderRequestInput,
  type PublishFolderResponse,
  type ReleaseCardRequest,
  type RequestInput,
  type RestoreVersionRequest,
  type SubmitReview,
  type SyncBoardFromSpecRequest,
  type SyncBoardFromSpecResponse,
  type UpdateArtifactRequest,
  type UpdateBoardCardRequest,
  type UpdateFolderRequest,
  type VersionDetailResponse,
  type VersionRef,
  type ViewportPreset,
} from "@arti/shared";

export type FetchFn = typeof globalThis.fetch;

export interface ValidateDiagnostic {
  readonly severity: "error" | "warning" | "info";
  readonly message: string;
  readonly file?: string | undefined;
  readonly line?: number | undefined;
  readonly column?: number | undefined;
  readonly hint?: string | undefined;
  readonly snippet?: string | undefined;
}

export interface ValidateArtifactInput {
  readonly mimeType: ArtifactMimeType;
  readonly content?: string | undefined;
  readonly files?: Readonly<Record<string, string>> | undefined;
  readonly entrypoint?: string | undefined;
  readonly assetPaths?: readonly string[] | undefined;
}

export interface ValidateArtifactResponse {
  readonly valid: boolean;
  readonly compileMs?: number | undefined;
  readonly diagnostics: readonly ValidateDiagnostic[];
  readonly resolvedImports?: readonly string[] | undefined;
}

export interface RuntimeCapabilityMimeEntry {
  readonly mimeType: ArtifactMimeType;
  readonly label: string;
  readonly rendererFamily: string;
  readonly defaultEntrypoint: string;
  readonly allowedExtensions: readonly string[];
  readonly maxPayloadBytes: number;
}

export interface RuntimeCapabilitiesResponse {
  readonly supportedMimeTypes: readonly RuntimeCapabilityMimeEntry[];
  readonly prebundledLibraries: Readonly<Record<string, string>>;
  readonly limits: {
    readonly maxArtifactBytes: number;
    readonly maxFilesPerVersion: number;
  };
  readonly sandboxCsp: {
    readonly defaultSrc: readonly string[];
    readonly scriptSrc: readonly string[];
    readonly connectSrc: readonly string[];
    readonly frameSandbox: readonly string[];
  };
}

export interface PreviewTokenResponse {
  readonly token: string;
  readonly expiresAt: string;
  readonly previewUrl: string;
  readonly artifactId: string;
  readonly versionNumber: number;
}

export interface InspectArtifactInput {
  readonly artifactId: string;
  readonly version?: VersionRef | undefined;
  readonly viewport?:
    | ViewportPreset
    | {
        readonly width: number;
        readonly height: number;
      }
    | undefined;
  readonly waitMs?: number | undefined;
  readonly includeScreenshot?: boolean | undefined;
  readonly fullPage?: boolean | undefined;
}

export interface InspectArtifactResponse {
  readonly status: "ok" | "passed" | "issues_detected" | "failed" | "inspector_unavailable";
  readonly message?: string | undefined;
  readonly inspectionId?: string | undefined;
  readonly artifactId?: string | undefined;
  readonly versionId?: string | undefined;
  readonly version?: number | string | undefined;
  readonly report?: InspectionReport | undefined;
  readonly screenshotUrl?: string | null | undefined;
  readonly consoleErrors?: readonly string[] | undefined;
  readonly uncaughtExceptions?: readonly string[] | undefined;
  readonly networkErrors?: readonly string[] | undefined;
  readonly domBounds?: Readonly<Record<string, unknown>> | undefined;
  readonly screenshotBase64?: string | undefined;
  readonly durationMs?: number | undefined;
}

export interface McpApiErrorOptions {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly details?: unknown;
  readonly requestId?: string | undefined;
  readonly retryAfterSeconds?: number | undefined;
  readonly wwwAuthenticate?: string | undefined;
}

export class McpApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string | undefined;
  readonly retryAfterSeconds?: number | undefined;
  readonly wwwAuthenticate?: string | undefined;

  constructor(options: McpApiErrorOptions) {
    super(options.message);
    this.name = "McpApiError";
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;
    this.requestId = options.requestId;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.wwwAuthenticate = options.wwwAuthenticate;
  }
}

export function buildDefaultRuntimeCapabilities(): RuntimeCapabilitiesResponse {
  return {
    supportedMimeTypes: ARTIFACT_MIME_TYPES.map((mimeType) => {
      const meta = MIME_REGISTRY[mimeType];
      return {
        mimeType,
        label: meta.label,
        rendererFamily: meta.rendererFamily,
        defaultEntrypoint: meta.defaultEntrypoint,
        allowedExtensions: [...meta.allowedExtensions],
        maxPayloadBytes: meta.maxPayloadBytes,
      };
    }),
    prebundledLibraries: {
      react: "19.x",
      "react-dom": "19.x",
      "lucide-react": "latest",
      recharts: "2.x",
      tailwindcss: "4.x",
    },
    limits: {
      maxArtifactBytes: 5_242_880,
      maxFilesPerVersion: 100,
    },
    sandboxCsp: {
      defaultSrc: ["'none'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "https://esm.sh"],
      connectSrc: ["'none'"],
      frameSandbox: ["allow-scripts", "allow-forms", "allow-downloads"],
    },
  };
}

export interface McpApiClientOptions {
  readonly apiOrigin: string;
  readonly inspectorUrl?: string | undefined;
  readonly getAuthHeader?: (() => string | undefined) | undefined;
  readonly defaultApiKey?: string | undefined;
  readonly fetchFn?: FetchFn | undefined;
}

interface ApiErrorPayloadShape {
  readonly error?: {
    readonly code?: unknown;
    readonly message?: unknown;
    readonly details?: unknown;
    readonly requestId?: unknown;
  };
  readonly code?: unknown;
  readonly message?: unknown;
  readonly details?: unknown;
}

function parseRetryAfter(headerValue: string | null): number | undefined {
  if (headerValue === null) {
    return undefined;
  }
  const parsed = Number.parseInt(headerValue, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function encodeVfsPath(vfsPath: string): string {
  return vfsPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function extractOptionalFilenameFromContentDisposition(header: string | null): string | undefined {
  if (header === null || header.trim().length === 0) {
    return undefined;
  }
  const utf8Match = /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i.exec(header);
  if (utf8Match?.[1] !== undefined) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim());
      if (decoded.length > 0) {
        return decoded;
      }
    } catch {
      // Fall through to standard filename parameter.
    }
  }
  const quotedMatch = /filename\s*=\s*"([^"]+)"/i.exec(header);
  if (quotedMatch?.[1] !== undefined && quotedMatch[1].trim().length > 0) {
    return quotedMatch[1].trim();
  }
  const unquotedMatch = /filename\s*=\s*([^;\r\n]+)/i.exec(header);
  if (unquotedMatch?.[1] !== undefined && unquotedMatch[1].trim().length > 0) {
    return unquotedMatch[1].trim();
  }
  return undefined;
}

function extractFilenameFromContentDisposition(header: string | null): string {
  return extractOptionalFilenameFromContentDisposition(header) ?? "arti-backup.zip";
}

function formatBearerToken(token: string): string {
  const trimmed = token.trim();
  return /^Bearer\s+/i.test(trimmed) ? trimmed : `Bearer ${trimmed}`;
}

function extractApiError(status: number, body: unknown, headers: Headers): McpApiError {
  const retryAfterSeconds = parseRetryAfter(headers.get("retry-after"));
  const wwwAuthenticate = headers.get("www-authenticate") ?? undefined;
  const headerRequestId = headers.get("x-request-id") ?? undefined;

  if (body !== null && typeof body === "object") {
    const payload = body as ApiErrorPayloadShape;
    const nested = payload.error;
    const code =
      typeof nested?.code === "string"
        ? nested.code
        : typeof payload.code === "string"
          ? payload.code
          : `HTTP_${status}`;
    const message =
      typeof nested?.message === "string"
        ? nested.message
        : typeof payload.message === "string"
          ? payload.message
          : `Upstream API request failed with status ${status}`;
    const details = nested?.details !== undefined ? nested.details : payload.details;
    const requestId = typeof nested?.requestId === "string" ? nested.requestId : headerRequestId;

    return new McpApiError({
      status,
      code,
      message,
      details,
      requestId,
      retryAfterSeconds,
      wwwAuthenticate,
    });
  }

  return new McpApiError({
    status,
    code: `HTTP_${status}`,
    message:
      typeof body === "string" && body.trim().length > 0
        ? body.trim()
        : `Upstream API request failed with status ${status}`,
    requestId: headerRequestId,
    retryAfterSeconds,
    wwwAuthenticate,
  });
}

export class McpApiClient {
  private readonly apiOrigin: string;
  private readonly inspectorUrl?: string | undefined;
  private readonly getAuthHeader?: (() => string | undefined) | undefined;
  private readonly defaultApiKey?: string | undefined;
  private readonly fetchFn: FetchFn;

  constructor(options: McpApiClientOptions) {
    this.apiOrigin = options.apiOrigin.replace(/\/+$/, "");
    this.inspectorUrl = options.inspectorUrl?.replace(/\/+$/, "");
    this.getAuthHeader = options.getAuthHeader;
    this.defaultApiKey = options.defaultApiKey;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  private resolveAuthorizationHeader(): string | undefined {
    const callerAuth = this.getAuthHeader?.();
    if (callerAuth !== undefined && callerAuth.trim().length > 0) {
      return callerAuth.trim();
    }
    if (this.defaultApiKey !== undefined && this.defaultApiKey.trim().length > 0) {
      return `Bearer ${this.defaultApiKey.trim()}`;
    }
    return undefined;
  }

  private async requestJson<T>(
    baseUrl: string,
    path: string,
    init: {
      readonly method: "GET" | "POST" | "PATCH" | "DELETE";
      readonly body?: unknown;
      readonly headers?: Readonly<Record<string, string>>;
      readonly expectNoContent?: boolean;
    },
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Arti-Client": "mcp",
      ...init.headers,
    };

    if (headers.Authorization === undefined) {
      const authorization = this.resolveAuthorizationHeader();
      if (authorization !== undefined) {
        headers.Authorization = authorization;
      }
    }

    let serializedBody: string | undefined;
    if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
      serializedBody = JSON.stringify(init.body);
    }

    const requestInit: RequestInit = {
      method: init.method,
      headers,
    };
    if (serializedBody !== undefined) {
      requestInit.body = serializedBody;
    }

    let response: Response;
    try {
      response = await this.fetchFn(`${baseUrl}${path}`, requestInit);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new McpApiError({
        status: 503,
        code: "TRANSPORT_ERROR",
        message: `Failed to reach upstream API (${init.method} ${path}): ${reason}`,
      });
    }

    if (response.status === 204 || init.expectNoContent === true) {
      if (response.ok) {
        return undefined as T;
      }
    }

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    let parsedBody: unknown = null;
    if (contentType.includes("application/json")) {
      try {
        parsedBody = await response.json();
      } catch {
        parsedBody = null;
      }
    } else {
      const text = await response.text();
      parsedBody = text.length > 0 ? text : null;
    }

    if (!response.ok) {
      throw extractApiError(response.status, parsedBody, response.headers);
    }

    return parsedBody as T;
  }

  async createArtifact(input: CreateArtifactRequestInput): Promise<ArtifactDetailResponse> {
    return this.requestJson<ArtifactDetailResponse>(this.apiOrigin, "/v1/artifacts", {
      method: "POST",
      body: input,
    });
  }

  async updateArtifactMetadata(
    artifactId: string,
    input: UpdateArtifactRequest,
  ): Promise<Artifact> {
    return this.requestJson<Artifact>(
      this.apiOrigin,
      `/v1/artifacts/${encodeURIComponent(artifactId)}`,
      {
        method: "PATCH",
        body: input,
      },
    );
  }

  async createVersion(
    artifactId: string,
    input: CreateVersionRequest,
  ): Promise<VersionDetailResponse> {
    const headers: Record<string, string> = {};
    if (input.baseVersion !== undefined) {
      headers["If-Match"] = `v${input.baseVersion}`;
    }

    return this.requestJson<VersionDetailResponse>(
      this.apiOrigin,
      `/v1/artifacts/${encodeURIComponent(artifactId)}/versions`,
      {
        method: "POST",
        body: input,
        headers,
      },
    );
  }

  async getArtifact(
    artifactId: string,
    options?: { readonly includeFiles?: boolean | undefined },
  ): Promise<ArtifactDetailResponse> {
    const query = options?.includeFiles === false ? "?includeFiles=false" : "?includeFiles=true";
    return this.requestJson<ArtifactDetailResponse>(
      this.apiOrigin,
      `/v1/artifacts/${encodeURIComponent(artifactId)}${query}`,
      { method: "GET" },
    );
  }

  async getVersion(artifactId: string, version: VersionRef): Promise<VersionDetailResponse> {
    return this.requestJson<VersionDetailResponse>(
      this.apiOrigin,
      `/v1/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(String(version))}`,
      { method: "GET" },
    );
  }

  async getArtifactFile(
    artifactId: string,
    version: number | string,
    path: string,
  ): Promise<string> {
    const headers: Record<string, string> = {
      Accept: "*/*",
      "X-Arti-Client": "mcp",
    };

    if (headers.Authorization === undefined) {
      const authorization = this.resolveAuthorizationHeader();
      if (authorization !== undefined) {
        headers.Authorization = authorization;
      }
    }

    const encodedPath = encodeVfsPath(path);
    const url = `${this.apiOrigin}/v1/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(String(version))}/files/${encodedPath}`;
    const response = await this.fetchFn(url, {
      method: "GET",
      headers,
    });

    if (!response.ok) {
      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
      let parsedBody: unknown = null;
      if (contentType.includes("application/json")) {
        try {
          parsedBody = await response.json();
        } catch {
          parsedBody = null;
        }
      } else {
        const text = await response.text();
        parsedBody = text.length > 0 ? text : null;
      }
      throw extractApiError(response.status, parsedBody, response.headers);
    }

    return response.text();
  }

  async createArtifactAssetUploadTicket(
    artifactId: string,
    input: ArtifactAssetUploadTicketRequest,
  ): Promise<ArtifactAssetUploadTicketResponse> {
    return this.requestJson<ArtifactAssetUploadTicketResponse>(
      this.apiOrigin,
      `/v1/artifacts/${encodeURIComponent(artifactId)}/assets/upload-ticket`,
      { method: "POST", body: input },
    );
  }

  async listArtifacts(params: ListArtifactsQueryInput = {}): Promise<ArtifactListResponse> {
    const searchParams = new URLSearchParams();
    if (params.q !== undefined) searchParams.set("q", params.q);
    if (params.mimeType !== undefined) searchParams.set("mimeType", params.mimeType);
    if (params.tag !== undefined) searchParams.set("tag", params.tag);
    if (params.visibility !== undefined) searchParams.set("visibility", params.visibility);
    if (params.folderId !== undefined) searchParams.set("folderId", params.folderId);
    if (params.sort !== undefined) searchParams.set("sort", params.sort);
    if (params.order !== undefined) searchParams.set("order", params.order);
    if (params.cursor !== undefined) searchParams.set("cursor", params.cursor);
    if (params.limit !== undefined) searchParams.set("limit", String(params.limit));

    const qs = searchParams.toString();
    const path = qs.length > 0 ? `/v1/artifacts?${qs}` : "/v1/artifacts";
    return this.requestJson<ArtifactListResponse>(this.apiOrigin, path, { method: "GET" });
  }

  async restoreVersion(
    artifactId: string,
    input: RestoreVersionRequest,
  ): Promise<VersionDetailResponse> {
    return this.requestJson<VersionDetailResponse>(
      this.apiOrigin,
      `/v1/artifacts/${encodeURIComponent(artifactId)}/restore`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async publishArtifact(
    artifactId: string,
    input: PublishArtifactRequestInput = {},
  ): Promise<PublishArtifactResponse> {
    return this.requestJson<PublishArtifactResponse>(
      this.apiOrigin,
      `/v1/artifacts/${encodeURIComponent(artifactId)}/publish`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async deleteArtifact(artifactId: string): Promise<void> {
    await this.requestJson<void>(
      this.apiOrigin,
      `/v1/artifacts/${encodeURIComponent(artifactId)}`,
      {
        method: "DELETE",
        expectNoContent: true,
      },
    );
  }

  async createFolder(input: CreateFolderRequest, authHeader?: string): Promise<Folder> {
    return this.requestJson<Folder>(this.apiOrigin, "/v1/folders", {
      method: "POST",
      body: input,
      ...(authHeader !== undefined ? { headers: { Authorization: authHeader } } : {}),
    });
  }

  async listFolders(authHeader?: string): Promise<ListFoldersResponse> {
    return this.requestJson<ListFoldersResponse>(this.apiOrigin, "/v1/folders", {
      method: "GET",
      ...(authHeader !== undefined ? { headers: { Authorization: authHeader } } : {}),
    });
  }

  async updateFolder(id: string, input: UpdateFolderRequest, authHeader?: string): Promise<Folder> {
    return this.requestJson<Folder>(this.apiOrigin, `/v1/folders/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: input,
      ...(authHeader !== undefined ? { headers: { Authorization: authHeader } } : {}),
    });
  }

  async deleteFolder(id: string, authHeader?: string): Promise<void> {
    await this.requestJson<void>(this.apiOrigin, `/v1/folders/${encodeURIComponent(id)}`, {
      method: "DELETE",
      expectNoContent: true,
      ...(authHeader !== undefined ? { headers: { Authorization: authHeader } } : {}),
    });
  }

  async publishFolder(
    id: string,
    input: PublishFolderRequestInput = {},
    authHeader?: string,
  ): Promise<PublishFolderResponse> {
    return this.requestJson<PublishFolderResponse>(
      this.apiOrigin,
      `/v1/folders/${encodeURIComponent(id)}/publish`,
      {
        method: "POST",
        body: input,
        ...(authHeader !== undefined ? { headers: { Authorization: authHeader } } : {}),
      },
    );
  }

  async listBoards(folderId?: string): Promise<ListBoardsResponse> {
    const query = folderId !== undefined ? `?folderId=${encodeURIComponent(folderId)}` : "";
    return this.requestJson<ListBoardsResponse>(this.apiOrigin, `/v1/boards${query}`, {
      method: "GET",
    });
  }

  async createBoard(input: CreateBoardRequest): Promise<BoardSummary> {
    return this.requestJson<BoardSummary>(this.apiOrigin, "/v1/boards", {
      method: "POST",
      body: input,
    });
  }

  async getBoard(
    boardId: string,
    options?: {
      readonly column?: BoardColumn | undefined;
      readonly claimedBy?: string | undefined;
      readonly needsInputOnly?: boolean | undefined;
    },
  ): Promise<BoardDetailResponse> {
    const searchParams = new URLSearchParams();
    if (options?.column !== undefined) searchParams.set("column", options.column);
    if (options?.claimedBy !== undefined) searchParams.set("claimedBy", options.claimedBy);
    if (options?.needsInputOnly !== undefined) {
      searchParams.set("needsInputOnly", options.needsInputOnly ? "true" : "false");
    }
    const qs = searchParams.toString();
    const path =
      qs.length > 0
        ? `/v1/boards/${encodeURIComponent(boardId)}?${qs}`
        : `/v1/boards/${encodeURIComponent(boardId)}`;
    return this.requestJson<BoardDetailResponse>(this.apiOrigin, path, { method: "GET" });
  }

  async getCard(boardId: string, cardId: string): Promise<BoardCardDetailResponse> {
    return this.requestJson<BoardCardDetailResponse>(
      this.apiOrigin,
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}`,
      { method: "GET" },
    );
  }

  async createCard(boardId: string, input: CreateBoardCardRequest): Promise<BoardCard> {
    return this.requestJson<BoardCard>(
      this.apiOrigin,
      `/v1/boards/${encodeURIComponent(boardId)}/cards`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async updateCard(
    boardId: string,
    cardId: string,
    input: UpdateBoardCardRequest,
  ): Promise<BoardCard> {
    return this.requestJson<BoardCard>(
      this.apiOrigin,
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}`,
      {
        method: "PATCH",
        body: input,
      },
    );
  }

  async claimCard(boardId: string, cardId: string, input: ClaimCardRequest): Promise<BoardCard> {
    return this.requestJson<BoardCard>(
      this.apiOrigin,
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/claim`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async claimNextCard(boardId: string, input: ClaimCardRequest): Promise<ClaimNextCardResponse> {
    return this.requestJson<ClaimNextCardResponse>(
      this.apiOrigin,
      `/v1/boards/${encodeURIComponent(boardId)}/cards/claim-next`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async heartbeatCard(
    boardId: string,
    cardId: string,
    input: HeartbeatCardRequest,
  ): Promise<BoardCard> {
    return this.requestJson<BoardCard>(
      this.apiOrigin,
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/heartbeat`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async releaseCard(
    boardId: string,
    cardId: string,
    input: ReleaseCardRequest = {},
  ): Promise<BoardCard> {
    return this.requestJson<BoardCard>(
      this.apiOrigin,
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/release`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async requestCardInput(boardId: string, cardId: string, input: RequestInput): Promise<BoardCard> {
    return this.requestJson<BoardCard>(
      this.apiOrigin,
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/request-input`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async submitCardForReview(
    boardId: string,
    cardId: string,
    input: SubmitReview,
  ): Promise<BoardCard> {
    return this.requestJson<BoardCard>(
      this.apiOrigin,
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/submit-review`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async syncBoardFromSpec(
    boardId: string,
    input: SyncBoardFromSpecRequest = {},
  ): Promise<SyncBoardFromSpecResponse> {
    return this.requestJson<SyncBoardFromSpecResponse>(
      this.apiOrigin,
      `/v1/boards/${encodeURIComponent(boardId)}/sync-spec`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async listCardAttachments(
    boardId: string,
    cardId: string,
    options?: {
      readonly limit?: number | undefined;
      readonly offset?: number | undefined;
    },
  ): Promise<ListBoardCardAttachmentsResponse> {
    const searchParams = new URLSearchParams();
    if (options?.limit !== undefined) searchParams.set("limit", String(options.limit));
    if (options?.offset !== undefined) searchParams.set("offset", String(options.offset));
    const qs = searchParams.toString();
    const basePath = `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments`;
    const path = qs.length > 0 ? `${basePath}?${qs}` : basePath;
    return this.requestJson<ListBoardCardAttachmentsResponse>(this.apiOrigin, path, {
      method: "GET",
    });
  }

  async downloadCardAttachment(
    boardId: string,
    cardId: string,
    attachmentId: string,
  ): Promise<{
    readonly bytes: Uint8Array;
    readonly contentType: string;
    readonly filename?: string | undefined;
  }> {
    const headers: Record<string, string> = {
      Accept: "*/*",
      "X-Arti-Client": "mcp",
    };
    const authorization = this.resolveAuthorizationHeader();
    if (authorization !== undefined) {
      headers.Authorization = authorization;
    }

    const url = `${this.apiOrigin}/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments/${encodeURIComponent(attachmentId)}/download`;
    const response = await this.fetchFn(url, {
      method: "GET",
      headers,
    });

    if (!response.ok) {
      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
      let parsedBody: unknown = null;
      if (contentType.includes("application/json")) {
        try {
          parsedBody = await response.json();
        } catch {
          parsedBody = null;
        }
      } else {
        const text = await response.text();
        parsedBody = text.length > 0 ? text : null;
      }
      throw extractApiError(response.status, parsedBody, response.headers);
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    const rawContentType = response.headers.get("content-type") ?? "application/octet-stream";
    const contentType =
      rawContentType.split(";")[0]?.trim().toLowerCase() || "application/octet-stream";
    const filename = extractOptionalFilenameFromContentDisposition(
      response.headers.get("content-disposition"),
    );

    return {
      bytes,
      contentType,
      ...(filename !== undefined ? { filename } : {}),
    };
  }

  async uploadCardAttachment(
    boardId: string,
    cardId: string,
    input: {
      readonly filename: string;
      readonly mimeType: string;
      readonly bytes: Uint8Array;
      readonly idempotencyKey?: string | undefined;
    },
  ): Promise<BoardCardAttachment> {
    const formData = new FormData();
    const bytesCopy = new Uint8Array(input.bytes.byteLength);
    bytesCopy.set(input.bytes);
    const fileBlob = new Blob([bytesCopy], { type: input.mimeType });
    formData.append("file", fileBlob, input.filename);

    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Arti-Client": "mcp",
    };
    const authorization = this.resolveAuthorizationHeader();
    if (authorization !== undefined) {
      headers.Authorization = authorization;
    }

    const trimmedKey = input.idempotencyKey?.trim();
    if (trimmedKey !== undefined && trimmedKey.length > 0) {
      formData.append("idempotencyKey", trimmedKey);
      headers["Idempotency-Key"] = trimmedKey;
    }

    const url = `${this.apiOrigin}/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments`;
    const response = await this.fetchFn(url, {
      method: "POST",
      headers,
      body: formData,
    });

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    let parsedBody: unknown = null;
    if (contentType.includes("application/json")) {
      try {
        parsedBody = await response.json();
      } catch {
        parsedBody = null;
      }
    } else {
      const text = await response.text();
      parsedBody = text.length > 0 ? text : null;
    }

    if (!response.ok) {
      throw extractApiError(response.status, parsedBody, response.headers);
    }

    return parsedBody as BoardCardAttachment;
  }

  async createCardAttachmentUploadTicket(
    boardId: string,
    cardId: string,
    input: {
      readonly maxBytes?: number | undefined;
      readonly ttlSeconds?: number | undefined;
    } = {},
  ): Promise<BoardCardAttachmentUploadTicketResponse> {
    const body: BoardCardAttachmentUploadTicketRequest = {
      ...(input.maxBytes !== undefined ? { maxBytes: input.maxBytes } : {}),
      ...(input.ttlSeconds !== undefined ? { ttlSeconds: input.ttlSeconds } : {}),
    };
    return this.requestJson<BoardCardAttachmentUploadTicketResponse>(
      this.apiOrigin,
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments/upload-ticket`,
      {
        method: "POST",
        body,
      },
    );
  }

  async deleteCardAttachment(boardId: string, cardId: string, attachmentId: string): Promise<void> {
    await this.requestJson<void>(
      this.apiOrigin,
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments/${encodeURIComponent(attachmentId)}`,
      {
        method: "DELETE",
        expectNoContent: true,
      },
    );
  }

  async validateArtifact(input: ValidateArtifactInput): Promise<ValidateArtifactResponse> {
    const raw = await this.requestJson<unknown>(this.apiOrigin, "/v1/artifacts/validate", {
      method: "POST",
      body: input,
    });

    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      throw new McpApiError({
        status: 502,
        code: "INVALID_UPSTREAM_RESPONSE",
        message: "Upstream /v1/artifacts/validate returned a non-object response payload.",
      });
    }

    const record = raw as Record<string, unknown>;
    const valid =
      typeof record.ok === "boolean"
        ? record.ok
        : typeof record.valid === "boolean"
          ? record.valid
          : undefined;

    if (valid === undefined || !Array.isArray(record.diagnostics)) {
      throw new McpApiError({
        status: 502,
        code: "INVALID_UPSTREAM_RESPONSE",
        message:
          "Upstream /v1/artifacts/validate returned an unexpected response shape (expected boolean ok/valid and diagnostics array).",
      });
    }

    const diagnostics: ValidateDiagnostic[] = record.diagnostics.map(
      (entry): ValidateDiagnostic => {
        if (entry === null || typeof entry !== "object") {
          return { severity: "error", message: String(entry) };
        }
        const item = entry as Record<string, unknown>;
        const severity =
          item.severity === "warning" || item.severity === "info" ? item.severity : "error";
        const message =
          typeof item.message === "string" ? item.message : String(item.message ?? "");
        return {
          severity,
          message,
          ...(typeof item.file === "string" ? { file: item.file } : {}),
          ...(typeof item.line === "number" ? { line: item.line } : {}),
          ...(typeof item.column === "number" ? { column: item.column } : {}),
          ...(typeof item.hint === "string" ? { hint: item.hint } : {}),
          ...(typeof item.snippet === "string" ? { snippet: item.snippet } : {}),
        };
      },
    );

    const compileMs =
      typeof record.compileMs === "number"
        ? record.compileMs
        : typeof record.durationMs === "number"
          ? record.durationMs
          : undefined;

    const resolvedImports = Array.isArray(record.resolvedImports)
      ? record.resolvedImports.filter((item): item is string => typeof item === "string")
      : undefined;

    return {
      valid,
      ...(compileMs !== undefined ? { compileMs } : {}),
      diagnostics,
      ...(resolvedImports !== undefined ? { resolvedImports } : {}),
    };
  }

  async getRuntimeCapabilities(): Promise<RuntimeCapabilitiesResponse> {
    try {
      const raw = await this.requestJson<Record<string, unknown>>(
        this.apiOrigin,
        "/v1/runtime/capabilities",
        { method: "GET" },
      );
      const fallback = buildDefaultRuntimeCapabilities();
      const supportedMimeTypes = Array.isArray(raw.supportedMimeTypes)
        ? (raw.supportedMimeTypes as RuntimeCapabilitiesResponse["supportedMimeTypes"])
        : Array.isArray(raw.mimeTypes)
          ? (raw.mimeTypes as RuntimeCapabilitiesResponse["supportedMimeTypes"])
          : fallback.supportedMimeTypes;
      const prebundledLibraries =
        raw.prebundledLibraries !== undefined && typeof raw.prebundledLibraries === "object"
          ? (raw.prebundledLibraries as Record<string, string>)
          : raw.pinnedPackages !== undefined && typeof raw.pinnedPackages === "object"
            ? (raw.pinnedPackages as Record<string, string>)
            : fallback.prebundledLibraries;
      const limits =
        raw.limits !== undefined && typeof raw.limits === "object"
          ? (raw.limits as RuntimeCapabilitiesResponse["limits"])
          : fallback.limits;
      const sandboxCsp =
        raw.sandboxCsp !== undefined && typeof raw.sandboxCsp === "object"
          ? (raw.sandboxCsp as RuntimeCapabilitiesResponse["sandboxCsp"])
          : fallback.sandboxCsp;

      return {
        supportedMimeTypes,
        prebundledLibraries,
        limits,
        sandboxCsp,
      };
    } catch (error) {
      if (error instanceof McpApiError && error.status === 404) {
        return buildDefaultRuntimeCapabilities();
      }
      throw error;
    }
  }

  async mintPreviewToken(artifactId: string, version?: VersionRef): Promise<PreviewTokenResponse> {
    const body = version !== undefined ? { version } : {};
    return this.requestJson<PreviewTokenResponse>(
      this.apiOrigin,
      `/v1/artifacts/${encodeURIComponent(artifactId)}/preview-token`,
      {
        method: "POST",
        body,
      },
    );
  }

  async inspectArtifact(input: InspectArtifactInput): Promise<InspectArtifactResponse> {
    if (this.inspectorUrl !== undefined) {
      return this.requestJson<InspectArtifactResponse>(this.inspectorUrl, "/inspect", {
        method: "POST",
        body: input,
      });
    }

    const viewportPreset: ViewportPreset =
      typeof input.viewport === "string"
        ? input.viewport
        : input.viewport !== undefined && input.viewport.width <= 500
          ? "mobile"
          : "desktop";

    try {
      const apiRes = await this.requestJson<ApiInspectArtifactResponse>(
        this.apiOrigin,
        `/v1/artifacts/${encodeURIComponent(input.artifactId)}/inspect`,
        {
          method: "POST",
          body: {
            ...(input.version !== undefined ? { version: input.version } : {}),
            viewport: viewportPreset,
            ...(input.waitMs !== undefined ? { waitMs: Math.min(input.waitMs, 10_000) } : {}),
            ...(input.includeScreenshot !== undefined
              ? { includeScreenshot: input.includeScreenshot }
              : {}),
          },
        },
      );

      const { report } = apiRes;
      return {
        status: report.status,
        inspectionId: apiRes.inspectionId,
        artifactId: apiRes.artifactId,
        versionId: apiRes.versionId,
        report,
        screenshotUrl: apiRes.screenshotUrl,
        consoleErrors: report.consoleEntries
          .filter((entry) => entry.level === "error")
          .map((entry) => entry.text),
        uncaughtExceptions: report.pageErrors,
        networkErrors: report.failedRequests.map(
          (req) => `${req.url} (${req.status ?? "blocked"}: ${req.reason})`,
        ),
        domBounds: {
          width: report.layout.rootWidth,
          height: report.layout.rootHeight,
          hasHorizontalOverflow: report.layout.hasHorizontalOverflow,
          elementCount: report.layout.elementCount,
          blankRender: report.layout.blankRender,
        },
        durationMs: report.durationMs,
        ...(apiRes.screenshotBase64 !== undefined
          ? { screenshotBase64: apiRes.screenshotBase64 }
          : {}),
      };
    } catch (error) {
      if (
        error instanceof McpApiError &&
        (error.status === 503 ||
          error.status === 501 ||
          error.message.includes("INSPECTOR_UNAVAILABLE") ||
          (error.status === 404 && error.message.includes("Unhandled mock route")))
      ) {
        return {
          status: "inspector_unavailable",
          artifactId: input.artifactId,
          ...(input.version !== undefined ? { version: input.version } : {}),
          message:
            error.status === 503
              ? error.message
              : "Headless browser inspector is not configured. To verify manually, open the artifact workbench/preview URL in a browser or run validate_artifact for static compilation checks. Operators can enable headless inspection with docker compose --profile inspector and INSPECTOR_URL.",
        };
      }
      throw error;
    }
  }

  async exportWorkspaceBackup(options?: {
    readonly versions?: BackupVersionMode | undefined;
    readonly includeDeleted?: boolean | undefined;
  }): Promise<{
    readonly zipBytes: Uint8Array;
    readonly filename: string;
    readonly downloadUrl: string;
  }> {
    const searchParams = new URLSearchParams();
    if (options?.versions !== undefined) {
      searchParams.set("versions", options.versions);
    }
    if (options?.includeDeleted !== undefined) {
      searchParams.set("includeDeleted", options.includeDeleted ? "true" : "false");
    }
    const qs = searchParams.toString();
    const downloadUrl = `${this.apiOrigin}/v1/backup/export${qs.length > 0 ? `?${qs}` : ""}`;

    const headers: Record<string, string> = {
      Accept: "application/zip",
      "X-Arti-Client": "mcp",
    };
    const authorization = this.resolveAuthorizationHeader();
    if (authorization !== undefined) {
      headers.Authorization = authorization;
    }

    const response = await this.fetchFn(downloadUrl, {
      method: "GET",
      headers,
    });

    if (!response.ok) {
      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
      let parsedBody: unknown = null;
      if (contentType.includes("application/json")) {
        try {
          parsedBody = await response.json();
        } catch {
          parsedBody = null;
        }
      } else {
        const text = await response.text();
        parsedBody = text.length > 0 ? text : null;
      }
      throw extractApiError(response.status, parsedBody, response.headers);
    }

    const zipBytes = new Uint8Array(await response.arrayBuffer());
    const filename = extractFilenameFromContentDisposition(
      response.headers.get("content-disposition"),
    );

    return {
      zipBytes,
      filename,
      downloadUrl,
    };
  }

  async importWorkspaceBackup(options: {
    readonly zipBytes: Uint8Array;
    readonly conflictPolicy?: BackupConflictPolicy | undefined;
    readonly targetApiUrl?: string | undefined;
    readonly targetApiKey?: string | undefined;
  }): Promise<BackupImportResponse> {
    const targetBase =
      options.targetApiUrl !== undefined
        ? options.targetApiUrl.replace(/\/+$/, "")
        : this.apiOrigin;
    const searchParams = new URLSearchParams();
    if (options.conflictPolicy !== undefined) {
      searchParams.set("conflictPolicy", options.conflictPolicy);
    }
    const qs = searchParams.toString();
    const url = `${targetBase}/v1/backup/import${qs.length > 0 ? `?${qs}` : ""}`;

    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/zip",
      "X-Arti-Client": "mcp",
    };

    if (options.targetApiKey !== undefined && options.targetApiKey.trim().length > 0) {
      headers.Authorization = formatBearerToken(options.targetApiKey);
    } else {
      const sameOrigin =
        options.targetApiUrl === undefined ||
        new URL(targetBase).origin === new URL(this.apiOrigin).origin;
      if (sameOrigin) {
        const authorization = this.resolveAuthorizationHeader();
        if (authorization !== undefined) {
          headers.Authorization = authorization;
        }
      }
    }

    const response = await this.fetchFn(url, {
      method: "POST",
      headers,
      body: new Uint8Array(options.zipBytes),
    });

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    let parsedBody: unknown = null;
    if (contentType.includes("application/json")) {
      try {
        parsedBody = await response.json();
      } catch {
        parsedBody = null;
      }
    } else {
      const text = await response.text();
      parsedBody = text.length > 0 ? text : null;
    }

    if (!response.ok) {
      throw extractApiError(response.status, parsedBody, response.headers);
    }

    return parsedBody as BackupImportResponse;
  }
}
