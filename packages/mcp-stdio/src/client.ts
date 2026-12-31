import {
  type Artifact,
  type ArtifactAssetUploadTicketRequest,
  type ArtifactAssetUploadTicketResponse,
  type ArtifactDetailResponse,
  type ArtifactListResponse,
  type ArtifactMimeType,
  apiErrorSchema,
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
  type ListArtifactsQueryInput,
  type ListBoardCardAttachmentsResponse,
  type ListBoardsResponse,
  type ListFoldersResponse,
  type PreviewTokenResponse,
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
} from "@arti/shared";

export interface StdioValidateDiagnostic {
  readonly severity: "error" | "warning" | "info";
  readonly message: string;
  readonly file?: string | undefined;
  readonly line?: number | undefined;
  readonly column?: number | undefined;
  readonly hint?: string | undefined;
  readonly snippet?: string | undefined;
}

export interface StdioValidateArtifactInput {
  readonly mimeType: ArtifactMimeType;
  readonly entrypoint?: string | undefined;
  readonly content?: string | undefined;
  readonly files?: Readonly<Record<string, string>> | undefined;
  readonly assetPaths?: readonly string[] | undefined;
}

export interface StdioValidateArtifactResponse {
  readonly valid: boolean;
  readonly ok: boolean;
  readonly compileMs?: number | undefined;
  readonly diagnostics: readonly StdioValidateDiagnostic[];
  readonly resolvedImports?: readonly string[] | undefined;
}

export type FetchFn = typeof globalThis.fetch;

export interface StdioApiClientOptions {
  readonly apiUrl: string;
  readonly apiKey?: string;
  readonly fetchFn?: FetchFn;
}

export class StdioApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;
  readonly requestId?: string;

  constructor(params: {
    readonly message: string;
    readonly status: number;
    readonly code: string;
    readonly details?: Record<string, unknown>;
    readonly requestId?: string;
  }) {
    super(params.message);
    this.name = "StdioApiError";
    this.status = params.status;
    this.code = params.code;
    if (params.details !== undefined) {
      this.details = params.details;
    }
    if (params.requestId !== undefined) {
      this.requestId = params.requestId;
    }
  }
}

function encodeVfsPath(vfsPath: string): string {
  return vfsPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function parseContentDispositionFilename(header: string | null): string | undefined {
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
  return parseContentDispositionFilename(header) ?? "arti-backup.zip";
}

function formatBearerToken(token: string): string {
  const trimmed = token.trim();
  return /^Bearer\s+/i.test(trimmed) ? trimmed : `Bearer ${trimmed}`;
}

export class StdioApiClient {
  readonly #baseUrl: string;
  readonly #apiKey: string | undefined;
  readonly #fetchFn: FetchFn;

  constructor(options: StdioApiClientOptions) {
    this.#baseUrl = options.apiUrl.replace(/\/+$/, "");
    this.#apiKey = options.apiKey;
    this.#fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  #buildHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Arti-Client": "mcp",
      ...extra,
    };
    if (this.#apiKey !== undefined && this.#apiKey.length > 0) {
      headers.Authorization = `Bearer ${this.#apiKey}`;
    }
    return headers;
  }

  async #parseErrorResponse(response: Response): Promise<StdioApiError> {
    let rawText = "";
    try {
      rawText = await response.text();
    } catch {
      rawText = "";
    }

    if (rawText.length > 0) {
      try {
        const parsedJson: unknown = JSON.parse(rawText);
        const envelope = apiErrorSchema.safeParse(parsedJson);
        if (envelope.success) {
          const err = envelope.data.error;
          return new StdioApiError({
            message: err.message,
            status: response.status,
            code: err.code,
            ...(err.details !== undefined ? { details: err.details } : {}),
            ...(err.requestId !== undefined ? { requestId: err.requestId } : {}),
          });
        }
      } catch {
        // Fall back to plain text error message below.
      }
    }

    const fallbackMessage =
      rawText.length > 0
        ? `Arti API request failed (${response.status}): ${rawText.slice(0, 300)}`
        : `Arti API request failed with HTTP ${response.status} ${response.statusText}`;

    return new StdioApiError({
      message: fallbackMessage,
      status: response.status,
      code: "HTTP_ERROR",
    });
  }

  async #requestJson<T>(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
  ): Promise<T> {
    const url = `${this.#baseUrl}${path}`;
    const hasBody = body !== undefined;
    const headers = this.#buildHeaders(
      hasBody ? { "Content-Type": "application/json" } : undefined,
    );

    const init: RequestInit = {
      method,
      headers,
      ...(hasBody ? { body: JSON.stringify(body) } : {}),
    };

    let response: Response;
    try {
      response = await this.#fetchFn(url, init);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new StdioApiError({
        message: `Failed to reach Arti API (${method} ${path}): ${reason}`,
        status: 503,
        code: "TRANSPORT_ERROR",
      });
    }
    if (!response.ok) {
      throw await this.#parseErrorResponse(response);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }

  async createArtifact(input: CreateArtifactRequestInput): Promise<ArtifactDetailResponse> {
    return this.#requestJson<ArtifactDetailResponse>("POST", "/v1/artifacts", input);
  }

  async getArtifact(
    artifactId: string,
    options?: { readonly includeFiles?: boolean },
  ): Promise<ArtifactDetailResponse> {
    const query = options?.includeFiles === true ? "?includeFiles=true" : "";
    return this.#requestJson<ArtifactDetailResponse>(
      "GET",
      `/v1/artifacts/${encodeURIComponent(artifactId)}${query}`,
    );
  }

  async updateArtifactMetadata(
    artifactId: string,
    input: UpdateArtifactRequest,
  ): Promise<Artifact> {
    return this.#requestJson<Artifact>(
      "PATCH",
      `/v1/artifacts/${encodeURIComponent(artifactId)}`,
      input,
    );
  }

  async createVersion(
    artifactId: string,
    input: CreateVersionRequest,
  ): Promise<VersionDetailResponse> {
    return this.#requestJson<VersionDetailResponse>(
      "POST",
      `/v1/artifacts/${encodeURIComponent(artifactId)}/versions`,
      input,
    );
  }

  async getVersion(artifactId: string, versionRef: string): Promise<VersionDetailResponse> {
    return this.#requestJson<VersionDetailResponse>(
      "GET",
      `/v1/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(versionRef)}`,
    );
  }

  async getVersionFile(artifactId: string, versionRef: string, vfsPath: string): Promise<string> {
    const url = `${this.#baseUrl}/v1/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(versionRef)}/files/${encodeVfsPath(vfsPath)}`;
    const response = await this.#fetchFn(url, {
      method: "GET",
      headers: this.#buildHeaders({ Accept: "*/*" }),
    });
    if (!response.ok) {
      throw await this.#parseErrorResponse(response);
    }
    return response.text();
  }

  async createArtifactAssetUploadTicket(
    artifactId: string,
    input: ArtifactAssetUploadTicketRequest,
  ): Promise<ArtifactAssetUploadTicketResponse> {
    return this.#requestJson<ArtifactAssetUploadTicketResponse>(
      "POST",
      `/v1/artifacts/${encodeURIComponent(artifactId)}/assets/upload-ticket`,
      input,
    );
  }

  async listArtifacts(query: Partial<ListArtifactsQueryInput> = {}): Promise<ArtifactListResponse> {
    const params = new URLSearchParams();
    if (query.q !== undefined) params.set("q", query.q);
    if (query.mimeType !== undefined) params.set("mimeType", query.mimeType);
    if (query.tag !== undefined) params.set("tag", query.tag);
    if (query.visibility !== undefined) params.set("visibility", query.visibility);
    if (query.folderId !== undefined) params.set("folderId", query.folderId);
    if (query.sort !== undefined) params.set("sort", query.sort);
    if (query.order !== undefined) params.set("order", query.order);
    if (query.cursor !== undefined) params.set("cursor", query.cursor);
    if (query.limit !== undefined) params.set("limit", String(query.limit));

    const qs = params.toString();
    const path = qs.length > 0 ? `/v1/artifacts?${qs}` : "/v1/artifacts";
    return this.#requestJson<ArtifactListResponse>("GET", path);
  }

  async restoreVersion(
    artifactId: string,
    input: RestoreVersionRequest,
  ): Promise<VersionDetailResponse> {
    return this.#requestJson<VersionDetailResponse>(
      "POST",
      `/v1/artifacts/${encodeURIComponent(artifactId)}/restore`,
      input,
    );
  }

  async publishArtifact(
    artifactId: string,
    input: PublishArtifactRequestInput = {},
  ): Promise<PublishArtifactResponse> {
    return this.#requestJson<PublishArtifactResponse>(
      "POST",
      `/v1/artifacts/${encodeURIComponent(artifactId)}/publish`,
      input,
    );
  }

  async deleteArtifact(artifactId: string): Promise<void> {
    await this.#requestJson<void>("DELETE", `/v1/artifacts/${encodeURIComponent(artifactId)}`);
  }

  async validateArtifact(
    input: StdioValidateArtifactInput,
  ): Promise<StdioValidateArtifactResponse> {
    const raw = await this.#requestJson<unknown>("POST", "/v1/artifacts/validate", input);

    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      throw new StdioApiError({
        message: "Upstream /v1/artifacts/validate returned a non-object response payload.",
        status: 502,
        code: "INVALID_UPSTREAM_RESPONSE",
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
      throw new StdioApiError({
        message:
          "Upstream /v1/artifacts/validate returned an unexpected response shape (expected boolean ok/valid and diagnostics array).",
        status: 502,
        code: "INVALID_UPSTREAM_RESPONSE",
      });
    }

    const diagnostics: StdioValidateDiagnostic[] = record.diagnostics.map(
      (entry): StdioValidateDiagnostic => {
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
      ok: valid,
      ...(compileMs !== undefined ? { compileMs } : {}),
      diagnostics,
      ...(resolvedImports !== undefined ? { resolvedImports } : {}),
    };
  }

  async mintPreviewToken(
    artifactId: string,
    version?: number | string,
  ): Promise<PreviewTokenResponse> {
    const body = version !== undefined ? { version } : {};
    return this.#requestJson<PreviewTokenResponse>(
      "POST",
      `/v1/artifacts/${encodeURIComponent(artifactId)}/preview-token`,
      body,
    );
  }

  async createFolder(input: CreateFolderRequest): Promise<Folder> {
    return this.#requestJson<Folder>("POST", "/v1/folders", input);
  }

  async listFolders(): Promise<ListFoldersResponse> {
    return this.#requestJson<ListFoldersResponse>("GET", "/v1/folders");
  }

  async updateFolder(id: string, input: UpdateFolderRequest): Promise<Folder> {
    return this.#requestJson<Folder>("PATCH", `/v1/folders/${encodeURIComponent(id)}`, input);
  }

  async deleteFolder(id: string): Promise<void> {
    await this.#requestJson<void>("DELETE", `/v1/folders/${encodeURIComponent(id)}`);
  }

  async publishFolder(
    id: string,
    input: PublishFolderRequestInput = {},
  ): Promise<PublishFolderResponse> {
    return this.#requestJson<PublishFolderResponse>(
      "POST",
      `/v1/folders/${encodeURIComponent(id)}/publish`,
      input,
    );
  }

  async listBoards(folderId?: string): Promise<ListBoardsResponse> {
    const query = folderId !== undefined ? `?folderId=${encodeURIComponent(folderId)}` : "";
    return this.#requestJson<ListBoardsResponse>("GET", `/v1/boards${query}`);
  }

  async createBoard(input: CreateBoardRequest): Promise<BoardSummary> {
    return this.#requestJson<BoardSummary>("POST", "/v1/boards", input);
  }

  async getBoard(
    boardId: string,
    options?: {
      readonly column?: BoardColumn;
      readonly claimedBy?: string;
      readonly needsInputOnly?: boolean;
    },
  ): Promise<BoardDetailResponse> {
    const params = new URLSearchParams();
    if (options?.column !== undefined) params.set("column", options.column);
    if (options?.claimedBy !== undefined) params.set("claimedBy", options.claimedBy);
    if (options?.needsInputOnly !== undefined) {
      params.set("needsInputOnly", options.needsInputOnly ? "true" : "false");
    }
    const qs = params.toString();
    const path =
      qs.length > 0
        ? `/v1/boards/${encodeURIComponent(boardId)}?${qs}`
        : `/v1/boards/${encodeURIComponent(boardId)}`;
    return this.#requestJson<BoardDetailResponse>("GET", path);
  }

  async getCard(boardId: string, cardId: string): Promise<BoardCardDetailResponse> {
    return this.#requestJson<BoardCardDetailResponse>(
      "GET",
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}`,
    );
  }

  async createCard(boardId: string, input: CreateBoardCardRequest): Promise<BoardCard> {
    return this.#requestJson<BoardCard>(
      "POST",
      `/v1/boards/${encodeURIComponent(boardId)}/cards`,
      input,
    );
  }

  async updateCard(
    boardId: string,
    cardId: string,
    input: UpdateBoardCardRequest,
  ): Promise<BoardCard> {
    return this.#requestJson<BoardCard>(
      "PATCH",
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}`,
      input,
    );
  }

  async claimCard(boardId: string, cardId: string, input: ClaimCardRequest): Promise<BoardCard> {
    return this.#requestJson<BoardCard>(
      "POST",
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/claim`,
      input,
    );
  }

  async claimNextCard(boardId: string, input: ClaimCardRequest): Promise<ClaimNextCardResponse> {
    return this.#requestJson<ClaimNextCardResponse>(
      "POST",
      `/v1/boards/${encodeURIComponent(boardId)}/cards/claim-next`,
      input,
    );
  }

  async heartbeatCard(
    boardId: string,
    cardId: string,
    input: HeartbeatCardRequest,
  ): Promise<BoardCard> {
    return this.#requestJson<BoardCard>(
      "POST",
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/heartbeat`,
      input,
    );
  }

  async releaseCard(
    boardId: string,
    cardId: string,
    input: ReleaseCardRequest = {},
  ): Promise<BoardCard> {
    return this.#requestJson<BoardCard>(
      "POST",
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/release`,
      input,
    );
  }

  async requestCardInput(boardId: string, cardId: string, input: RequestInput): Promise<BoardCard> {
    return this.#requestJson<BoardCard>(
      "POST",
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/request-input`,
      input,
    );
  }

  async submitCardForReview(
    boardId: string,
    cardId: string,
    input: SubmitReview,
  ): Promise<BoardCard> {
    return this.#requestJson<BoardCard>(
      "POST",
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/submit-review`,
      input,
    );
  }

  async syncBoardFromSpec(
    boardId: string,
    input: SyncBoardFromSpecRequest = {},
  ): Promise<SyncBoardFromSpecResponse> {
    return this.#requestJson<SyncBoardFromSpecResponse>(
      "POST",
      `/v1/boards/${encodeURIComponent(boardId)}/sync-spec`,
      input,
    );
  }

  async listCardAttachments(
    boardId: string,
    cardId: string,
    opts?: { readonly limit?: number; readonly offset?: number },
  ): Promise<ListBoardCardAttachmentsResponse> {
    const params = new URLSearchParams();
    if (opts?.limit !== undefined) params.set("limit", String(opts.limit));
    if (opts?.offset !== undefined) params.set("offset", String(opts.offset));
    const qs = params.toString();
    const basePath = `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments`;
    return this.#requestJson<ListBoardCardAttachmentsResponse>(
      "GET",
      qs.length > 0 ? `${basePath}?${qs}` : basePath,
    );
  }

  async downloadCardAttachment(
    boardId: string,
    cardId: string,
    attachmentId: string,
  ): Promise<{
    readonly bytes: Uint8Array;
    readonly contentType: string;
    readonly filename?: string;
  }> {
    const url = `${this.#baseUrl}/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments/${encodeURIComponent(attachmentId)}/download`;
    const response = await this.#fetchFn(url, {
      method: "GET",
      headers: this.#buildHeaders({ Accept: "*/*" }),
    });
    if (!response.ok) {
      throw await this.#parseErrorResponse(response);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    const rawContentType = response.headers.get("content-type") ?? "application/octet-stream";
    const contentType = rawContentType.split(";")[0]?.trim() || "application/octet-stream";
    const filename = parseContentDispositionFilename(response.headers.get("content-disposition"));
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
      readonly mimeType?: string;
      readonly bytes: Uint8Array;
      readonly idempotencyKey?: string;
    },
  ): Promise<BoardCardAttachment> {
    const url = `${this.#baseUrl}/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments`;
    const formData = new FormData();
    const bodyCopy = new Uint8Array(input.bytes.byteLength);
    bodyCopy.set(input.bytes);
    const blob = new Blob([bodyCopy], {
      type: input.mimeType ?? "application/octet-stream",
    });
    formData.append("file", blob, input.filename);

    const trimmedKey = input.idempotencyKey?.trim();
    if (trimmedKey !== undefined && trimmedKey.length > 0) {
      formData.append("idempotencyKey", trimmedKey);
    }

    const headers = this.#buildHeaders(
      trimmedKey !== undefined && trimmedKey.length > 0
        ? { "Idempotency-Key": trimmedKey }
        : undefined,
    );

    const response = await this.#fetchFn(url, {
      method: "POST",
      headers,
      body: formData,
    });
    if (!response.ok) {
      throw await this.#parseErrorResponse(response);
    }
    return (await response.json()) as BoardCardAttachment;
  }

  async createCardAttachmentUploadTicket(
    boardId: string,
    cardId: string,
    input: BoardCardAttachmentUploadTicketRequest = {},
  ): Promise<BoardCardAttachmentUploadTicketResponse> {
    return this.#requestJson<BoardCardAttachmentUploadTicketResponse>(
      "POST",
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments/upload-ticket`,
      input,
    );
  }

  async deleteCardAttachment(boardId: string, cardId: string, attachmentId: string): Promise<void> {
    await this.#requestJson<void>(
      "DELETE",
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments/${encodeURIComponent(attachmentId)}`,
    );
  }

  async exportWorkspaceBackup(options?: {
    readonly versions?: BackupVersionMode;
    readonly includeDeleted?: boolean;
  }): Promise<{
    readonly zipBytes: Uint8Array;
    readonly filename: string;
    readonly downloadUrl: string;
  }> {
    const params = new URLSearchParams();
    if (options?.versions !== undefined) {
      params.set("versions", options.versions);
    }
    if (options?.includeDeleted !== undefined) {
      params.set("includeDeleted", options.includeDeleted ? "true" : "false");
    }
    const qs = params.toString();
    const downloadUrl = `${this.#baseUrl}/v1/backup/export${qs.length > 0 ? `?${qs}` : ""}`;
    const response = await this.#fetchFn(downloadUrl, {
      method: "GET",
      headers: this.#buildHeaders({ Accept: "application/zip" }),
    });
    if (!response.ok) {
      throw await this.#parseErrorResponse(response);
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
    readonly conflictPolicy?: BackupConflictPolicy;
    readonly targetApiUrl?: string;
    readonly targetApiKey?: string;
  }): Promise<BackupImportResponse> {
    const targetBase =
      options.targetApiUrl !== undefined ? options.targetApiUrl.replace(/\/+$/, "") : this.#baseUrl;
    const params = new URLSearchParams();
    if (options.conflictPolicy !== undefined) {
      params.set("conflictPolicy", options.conflictPolicy);
    }
    const qs = params.toString();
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
        new URL(targetBase).origin === new URL(this.#baseUrl).origin;
      if (sameOrigin && this.#apiKey !== undefined && this.#apiKey.length > 0) {
        headers.Authorization = `Bearer ${this.#apiKey}`;
      }
    }

    const response = await this.#fetchFn(url, {
      method: "POST",
      headers,
      body: new Uint8Array(options.zipBytes),
    });
    if (!response.ok) {
      throw await this.#parseErrorResponse(response);
    }
    return (await response.json()) as BackupImportResponse;
  }
}
