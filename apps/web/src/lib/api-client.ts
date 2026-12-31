import {
  type AddCardComment,
  type AnswerInput,
  type ApiErrorCode,
  type Artifact,
  type ArtifactDetailResponse,
  type ArtifactFile,
  type ArtifactLineageResponse,
  type ArtifactListResponse,
  type ArtifactVersion,
  type AuthMeResponse,
  type AuthSessionResponse,
  apiErrorSchema,
  type BoardCard,
  type BoardCardApproval,
  type BoardCardAttachment,
  type BoardCardDetailResponse,
  type BoardCardEvent,
  type BoardColumn,
  type BoardDetailResponse,
  type BoardInboxResponse,
  type BoardLaneGroupBy,
  type BoardSummary,
  type BoardWorkflowConfig,
  type BoardWorkflowPresetSummary,
  type CreateApiKeyRequest,
  type CreateApiKeyResponse,
  type CreateArtifactRequestInput,
  type CreateBoardCardRequest,
  type CreateBoardRequest,
  type CreateFolderRequest,
  type CreateShareRequest,
  type CreateVersionRequest,
  type Folder,
  type ForkArtifactRequest,
  type GetFolderResponse,
  type GrantCardApprovalRequest,
  type ListApiKeysResponse,
  type ListArtifactsQueryInput,
  type ListBoardCardAttachmentsResponse,
  type ListBoardsResponse,
  type ListDeletedLanesResponse,
  type ListFoldersResponse,
  type ListSharesResponse,
  type ListVersionsResponse,
  type LoginRequest,
  type MoveFolderRequest,
  type PreviewTokenRequest,
  type PreviewTokenResponse,
  type PublicArtifactResponse,
  type PublicConfigResponse,
  type PublicFolderResponse,
  type PublicShareResponse,
  type PublishArtifactRequestInput,
  type PublishArtifactResponse,
  type PublishFolderRequestInput,
  type PublishFolderResponse,
  type RegisterRequest,
  type ReleaseCardRequest,
  type RestoreBoardLaneRequest,
  type RestoreBoardLaneResponse,
  type RestoreVersionRequest,
  type ReviewDecision,
  type RevokeCardApprovalRequest,
  type ShareLink,
  type SoftDeleteBoardLaneRequest,
  type SoftDeleteBoardLaneResponse,
  type SyncBoardFromSpecResponse,
  type UpdateArtifactRequest,
  type UpdateBoardCardRequest,
  type UpdateBoardRequest,
  type UpdateBoardWorkflowRequest,
  type UpdateFolderRequest,
  type UpdateVisibilityRequest,
  type VersionDetailResponse,
  type VersionDiffResponse,
  type WorkspaceResponse,
} from "@arti/shared";

export type ApiClientErrorCode = ApiErrorCode | "NETWORK_ERROR" | "UNKNOWN_ERROR";

export interface ApiClientErrorOptions {
  readonly status: number;
  readonly code: ApiClientErrorCode;
  readonly message: string;
  readonly details?: Record<string, unknown> | undefined;
  readonly requestId?: string | undefined;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: ApiClientErrorCode;
  readonly details: Record<string, unknown> | undefined;
  readonly requestId: string | undefined;

  constructor(options: ApiClientErrorOptions) {
    super(options.message);
    this.name = "ApiClientError";
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;
    this.requestId = options.requestId;
  }
}

export interface ApiClientOptions {
  readonly baseUrl?: string | undefined;
  readonly fetch?: typeof globalThis.fetch | undefined;
  readonly accessToken?: string | null | undefined;
  readonly onUnauthorized?: (() => void) | undefined;
}

export interface DownloadedAttachmentBlob {
  readonly blob: Blob;
  readonly contentType: string;
  readonly filename: string | null;
}

interface RequestOptions {
  readonly method?: string;
  readonly body?: unknown;
  readonly rawBody?: BodyInit;
  readonly headers?: Record<string, string>;
  readonly signal?: AbortSignal | undefined;
  readonly skipAuth?: boolean;
  readonly skipAuthRefresh?: boolean;
  readonly responseType?: "json" | "text" | "void" | "blob";
}

export function parseContentDispositionFilename(header: string | null): string | null {
  if (header === null || header.trim().length === 0) {
    return null;
  }

  const utf8Match = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (utf8Match?.[1] !== undefined) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim());
      if (decoded.length > 0) {
        return decoded;
      }
    } catch {
      // Fall through to quoted filename
    }
  }

  const quotedMatch = /filename\s*=\s*"((?:[^"\\]|\\.)*)"/i.exec(header);
  if (quotedMatch?.[1] !== undefined) {
    const unescaped = quotedMatch[1].replace(/\\(["\\])/g, "$1").trim();
    if (unescaped.length > 0) {
      return unescaped;
    }
  }

  const bareMatch = /filename\s*=\s*([^;\s]+)/i.exec(header);
  if (bareMatch?.[1] !== undefined && bareMatch[1].trim().length > 0) {
    return bareMatch[1].trim();
  }

  return null;
}

function normalizeBaseUrl(raw: string | undefined): string {
  if (raw === undefined || raw.trim().length === 0) {
    return "";
  }
  return raw.trim().replace(/\/+$/, "");
}

function encodeVfsPath(path: string): string {
  return path
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

async function parseErrorResponse(response: Response): Promise<ApiClientError> {
  let rawText = "";
  try {
    rawText = await response.text();
  } catch {
    return new ApiClientError({
      status: response.status,
      code: "UNKNOWN_ERROR",
      message: response.statusText || `Request failed with status ${response.status}`,
    });
  }

  if (rawText.length > 0) {
    try {
      const parsedJson: unknown = JSON.parse(rawText);
      const parsedError = apiErrorSchema.safeParse(parsedJson);
      if (parsedError.success) {
        return new ApiClientError({
          status: response.status,
          code: parsedError.data.error.code,
          message: parsedError.data.error.message,
          details: parsedError.data.error.details,
          requestId: parsedError.data.error.requestId,
        });
      }
    } catch {
      // Fall through to plain text / status fallback
    }
  }

  return new ApiClientError({
    status: response.status,
    code: response.status === 401 ? "UNAUTHORIZED" : "UNKNOWN_ERROR",
    message:
      rawText.trim() || response.statusText || `Request failed with status ${response.status}`,
  });
}

export class ArtiApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly onUnauthorized: (() => void) | undefined;
  private accessToken: string | null;
  private refreshPromise: Promise<AuthSessionResponse> | null = null;

  constructor(options: ApiClientOptions = {}) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.fetchImpl = options.fetch ?? ((...args) => globalThis.fetch(...args));
    this.accessToken = options.accessToken ?? null;
    this.onUnauthorized = options.onUnauthorized;
  }

  setAccessToken(token: string | null): void {
    this.accessToken = token;
  }

  getAccessToken(): string | null {
    return this.accessToken;
  }

  private async request<T>(
    path: string,
    options: RequestOptions = {},
    isRetry = false,
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const headers = new Headers(options.headers);

    if (
      options.rawBody === undefined &&
      options.body !== undefined &&
      !headers.has("Content-Type")
    ) {
      headers.set("Content-Type", "application/json");
    }

    if (!options.skipAuth && this.accessToken !== null && this.accessToken.length > 0) {
      headers.set("Authorization", `Bearer ${this.accessToken}`);
    }

    const init: RequestInit = {
      method: options.method ?? "GET",
      headers,
      credentials: "include",
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    };

    if (options.rawBody !== undefined) {
      init.body = options.rawBody;
    } else if (options.body !== undefined) {
      init.body = JSON.stringify(options.body);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url, init);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Network request failed";
      throw new ApiClientError({
        status: 0,
        code: "NETWORK_ERROR",
        message,
      });
    }

    if (response.status === 401 && !isRetry && !options.skipAuthRefresh) {
      try {
        await this.refresh();
      } catch {
        this.accessToken = null;
        this.onUnauthorized?.();
        throw await parseErrorResponse(response);
      }

      return this.request<T>(path, options, true);
    }

    if (!response.ok) {
      throw await parseErrorResponse(response);
    }

    if (options.responseType === "void" || response.status === 204) {
      return undefined as T;
    }

    if (options.responseType === "blob") {
      const blob = await response.blob();
      return {
        blob,
        contentType: response.headers.get("content-type") ?? "application/octet-stream",
        filename: parseContentDispositionFilename(response.headers.get("content-disposition")),
      } as T;
    }

    if (options.responseType === "text") {
      return (await response.text()) as T;
    }

    return (await response.json()) as T;
  }

  private async doRefresh(): Promise<AuthSessionResponse> {
    const session = await this.request<AuthSessionResponse>("/v1/auth/refresh", {
      method: "POST",
      skipAuth: true,
      skipAuthRefresh: true,
    });
    this.accessToken = session.accessToken;
    return session;
  }

  async getConfig(): Promise<PublicConfigResponse> {
    return this.request<PublicConfigResponse>("/v1/config", {
      skipAuth: true,
      skipAuthRefresh: true,
    });
  }

  async getMe(): Promise<AuthMeResponse> {
    return this.request<AuthMeResponse>("/v1/auth/me");
  }

  async login(input: LoginRequest): Promise<AuthSessionResponse> {
    const session = await this.request<AuthSessionResponse>("/v1/auth/login", {
      method: "POST",
      body: input,
      skipAuth: true,
      skipAuthRefresh: true,
    });
    this.accessToken = session.accessToken;
    return session;
  }

  async register(input: RegisterRequest): Promise<AuthSessionResponse> {
    const session = await this.request<AuthSessionResponse>("/v1/auth/register", {
      method: "POST",
      body: input,
      skipAuth: true,
      skipAuthRefresh: true,
    });
    this.accessToken = session.accessToken;
    return session;
  }

  async logout(): Promise<void> {
    try {
      await this.request<void>("/v1/auth/logout", {
        method: "POST",
        skipAuthRefresh: true,
        responseType: "void",
      });
    } finally {
      this.accessToken = null;
    }
  }

  async refresh(): Promise<AuthSessionResponse> {
    if (this.refreshPromise === null) {
      this.refreshPromise = this.doRefresh().finally(() => {
        this.refreshPromise = null;
      });
    }
    return this.refreshPromise;
  }

  async listApiKeys(): Promise<ListApiKeysResponse> {
    return this.request<ListApiKeysResponse>("/v1/api-keys");
  }

  async createApiKey(input: CreateApiKeyRequest): Promise<CreateApiKeyResponse> {
    return this.request<CreateApiKeyResponse>("/v1/api-keys", {
      method: "POST",
      body: input,
    });
  }

  async revokeApiKey(id: string): Promise<void> {
    return this.request<void>(`/v1/api-keys/${encodeURIComponent(id)}`, {
      method: "DELETE",
      responseType: "void",
    });
  }

  async listArtifacts(query?: ListArtifactsQueryInput): Promise<ArtifactListResponse> {
    const params = new URLSearchParams();
    if (query !== undefined) {
      if (query.q !== undefined && query.q.length > 0) params.set("q", query.q);
      if (query.mimeType !== undefined) params.set("mimeType", query.mimeType);
      if (query.tag !== undefined && query.tag.length > 0) params.set("tag", query.tag);
      if (query.visibility !== undefined) params.set("visibility", query.visibility);
      if (query.folderId !== undefined && query.folderId.length > 0) {
        params.set("folderId", query.folderId);
      }
      if (query.sort !== undefined) params.set("sort", query.sort);
      if (query.order !== undefined) params.set("order", query.order);
      if (query.cursor !== undefined && query.cursor.length > 0) params.set("cursor", query.cursor);
      if (query.limit !== undefined) params.set("limit", String(query.limit));
    }
    const qs = params.toString();
    return this.request<ArtifactListResponse>(
      qs.length > 0 ? `/v1/artifacts?${qs}` : "/v1/artifacts",
    );
  }

  async createArtifact(input: CreateArtifactRequestInput): Promise<ArtifactDetailResponse> {
    return this.request<ArtifactDetailResponse>("/v1/artifacts", {
      method: "POST",
      body: input,
    });
  }

  async getArtifact(
    id: string,
    opts?: { readonly includeFiles?: boolean },
  ): Promise<ArtifactDetailResponse> {
    const qs = opts?.includeFiles ? "?includeFiles=true" : "";
    return this.request<ArtifactDetailResponse>(`/v1/artifacts/${encodeURIComponent(id)}${qs}`);
  }

  async updateArtifact(id: string, input: UpdateArtifactRequest): Promise<Artifact> {
    return this.request<Artifact>(`/v1/artifacts/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: input,
    });
  }

  async deleteArtifact(id: string): Promise<void> {
    return this.request<void>(`/v1/artifacts/${encodeURIComponent(id)}`, {
      method: "DELETE",
      responseType: "void",
    });
  }

  async listVersions(artifactId: string): Promise<ListVersionsResponse> {
    return this.request<ListVersionsResponse>(
      `/v1/artifacts/${encodeURIComponent(artifactId)}/versions`,
    );
  }

  async getVersion(artifactId: string, version: string | number): Promise<VersionDetailResponse> {
    return this.request<VersionDetailResponse>(
      `/v1/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(String(version))}`,
    );
  }

  async getVersionFileText(
    artifactId: string,
    version: string | number,
    path: string,
  ): Promise<string> {
    return this.request<string>(
      `/v1/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(String(version))}/files/${encodeVfsPath(path)}`,
      { responseType: "text" },
    );
  }

  async getVersionFileBytes(
    artifactId: string,
    version: string | number,
    path: string,
  ): Promise<Uint8Array> {
    const { blob } = await this.request<{ readonly blob: Blob }>(
      `/v1/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(String(version))}/files/${encodeVfsPath(path)}`,
      { responseType: "blob" },
    );
    return new Uint8Array(await blob.arrayBuffer());
  }

  async createVersion(
    artifactId: string,
    input: CreateVersionRequest,
    opts?: { readonly ifMatch?: string | number },
  ): Promise<VersionDetailResponse> {
    const headers: Record<string, string> = {};
    if (opts?.ifMatch !== undefined) {
      headers["If-Match"] = String(opts.ifMatch);
    }
    return this.request<VersionDetailResponse>(
      `/v1/artifacts/${encodeURIComponent(artifactId)}/versions`,
      {
        method: "POST",
        body: input,
        headers,
      },
    );
  }

  async mintPreviewToken(
    artifactId: string,
    input?: PreviewTokenRequest,
  ): Promise<PreviewTokenResponse> {
    return this.request<PreviewTokenResponse>(
      `/v1/artifacts/${encodeURIComponent(artifactId)}/preview-token`,
      {
        method: "POST",
        body: input ?? {},
      },
    );
  }

  async getDiff(
    artifactId: string,
    from: string | number,
    to: string | number,
  ): Promise<VersionDiffResponse> {
    const params = new URLSearchParams({
      from: String(from),
      to: String(to),
    });
    return this.request<VersionDiffResponse>(
      `/v1/artifacts/${encodeURIComponent(artifactId)}/diff?${params.toString()}`,
    );
  }

  async restoreVersion(
    artifactId: string,
    input: RestoreVersionRequest,
  ): Promise<VersionDetailResponse> {
    return this.request<VersionDetailResponse>(
      `/v1/artifacts/${encodeURIComponent(artifactId)}/restore`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async forkArtifact(
    artifactId: string,
    input?: ForkArtifactRequest,
  ): Promise<ArtifactDetailResponse> {
    return this.request<ArtifactDetailResponse>(
      `/v1/artifacts/${encodeURIComponent(artifactId)}/fork`,
      {
        method: "POST",
        body: input ?? {},
      },
    );
  }

  async listShares(artifactId: string): Promise<ListSharesResponse> {
    return this.request<ListSharesResponse>(
      `/v1/artifacts/${encodeURIComponent(artifactId)}/shares`,
    );
  }

  async createShare(artifactId: string, input?: CreateShareRequest): Promise<ShareLink> {
    return this.request<ShareLink>(`/v1/artifacts/${encodeURIComponent(artifactId)}/shares`, {
      method: "POST",
      body: input ?? {},
    });
  }

  async revokeShare(shareId: string): Promise<ShareLink> {
    return this.request<ShareLink>(`/v1/shares/${encodeURIComponent(shareId)}`, {
      method: "DELETE",
    });
  }

  async getPublicShare(slug: string): Promise<PublicShareResponse> {
    return this.request<PublicShareResponse>(`/v1/public/shares/${encodeURIComponent(slug)}`, {
      skipAuth: true,
      skipAuthRefresh: true,
    });
  }

  async getPublicShareFileText(slug: string, path: string): Promise<string> {
    return this.request<string>(
      `/v1/public/shares/${encodeURIComponent(slug)}/files/${encodeVfsPath(path)}`,
      {
        skipAuth: true,
        skipAuthRefresh: true,
        responseType: "text",
      },
    );
  }

  async getPublicShareFileBytes(slug: string, path: string): Promise<Uint8Array> {
    const { blob } = await this.request<{ readonly blob: Blob }>(
      `/v1/public/shares/${encodeURIComponent(slug)}/files/${encodeVfsPath(path)}`,
      { skipAuth: true, skipAuthRefresh: true, responseType: "blob" },
    );
    return new Uint8Array(await blob.arrayBuffer());
  }

  async getWorkspace(): Promise<WorkspaceResponse> {
    return this.request<WorkspaceResponse>("/v1/workspace");
  }

  async setWorkspaceAlias(alias: string): Promise<WorkspaceResponse> {
    return this.request<WorkspaceResponse>("/v1/workspace", { method: "PUT", body: { alias } });
  }

  async publishArtifact(
    artifactId: string,
    input?: PublishArtifactRequestInput,
  ): Promise<PublishArtifactResponse> {
    return this.request<PublishArtifactResponse>(
      `/v1/artifacts/${encodeURIComponent(artifactId)}/publish`,
      {
        method: "POST",
        body: input ?? {},
      },
    );
  }

  async setArtifactVisibility(
    artifactId: string,
    input: UpdateVisibilityRequest,
  ): Promise<Artifact> {
    return this.request<Artifact>(`/v1/artifacts/${encodeURIComponent(artifactId)}/visibility`, {
      method: "PATCH",
      body: input,
    });
  }

  async getArtifactLineage(artifactId: string): Promise<ArtifactLineageResponse> {
    return this.request<ArtifactLineageResponse>(
      `/v1/artifacts/${encodeURIComponent(artifactId)}/lineage`,
    );
  }

  async getPublicArtifact(slugOrToken: string): Promise<PublicArtifactResponse> {
    return this.request<PublicArtifactResponse>(
      `/v1/public/artifacts/${encodeURIComponent(slugOrToken)}`,
      {
        skipAuth: true,
        skipAuthRefresh: true,
      },
    );
  }

  async listFolders(): Promise<ListFoldersResponse> {
    return this.request<ListFoldersResponse>("/v1/folders");
  }

  async getFolder(id: string): Promise<GetFolderResponse> {
    return this.request<GetFolderResponse>(`/v1/folders/${encodeURIComponent(id)}`);
  }

  async createFolder(input: CreateFolderRequest): Promise<Folder> {
    return this.request<Folder>("/v1/folders", {
      method: "POST",
      body: input,
    });
  }

  async updateFolder(id: string, input: UpdateFolderRequest): Promise<Folder> {
    return this.request<Folder>(`/v1/folders/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: input,
    });
  }

  async moveFolder(id: string, input: MoveFolderRequest): Promise<Folder> {
    return this.request<Folder>(`/v1/folders/${encodeURIComponent(id)}/move`, {
      method: "POST",
      body: input,
    });
  }

  async publishFolder(
    id: string,
    input?: PublishFolderRequestInput,
  ): Promise<PublishFolderResponse> {
    return this.request<PublishFolderResponse>(`/v1/folders/${encodeURIComponent(id)}/publish`, {
      method: "POST",
      body: input ?? {},
    });
  }

  async deleteFolder(id: string): Promise<void> {
    return this.request<void>(`/v1/folders/${encodeURIComponent(id)}`, {
      method: "DELETE",
      responseType: "void",
    });
  }

  async getPublicFolder(slug: string): Promise<PublicFolderResponse> {
    return this.request<PublicFolderResponse>(`/v1/public/folders/${encodeURIComponent(slug)}`, {
      skipAuth: true,
      skipAuthRefresh: true,
    });
  }

  async mintPublicFolderPreviewToken(
    slug: string,
    artifactId: string,
    input?: PreviewTokenRequest,
  ): Promise<PreviewTokenResponse> {
    return this.request<PreviewTokenResponse>(
      `/v1/public/folders/${encodeURIComponent(slug)}/artifacts/${encodeURIComponent(artifactId)}/preview-token`,
      {
        method: "POST",
        body: input ?? {},
        skipAuth: true,
        skipAuthRefresh: true,
      },
    );
  }

  async getPublicFolderArtifact(
    slug: string,
    artifactId: string,
  ): Promise<{ artifact: Artifact; version: ArtifactVersion; files: ArtifactFile[] }> {
    return this.request<{ artifact: Artifact; version: ArtifactVersion; files: ArtifactFile[] }>(
      `/v1/public/folders/${encodeURIComponent(slug)}/artifacts/${encodeURIComponent(artifactId)}`,
      {
        skipAuth: true,
        skipAuthRefresh: true,
      },
    );
  }

  // Boards API

  async listBoards(folderId?: string): Promise<ListBoardsResponse> {
    const params = new URLSearchParams();
    if (folderId !== undefined && folderId.length > 0) {
      params.set("folderId", folderId);
    }
    const qs = params.toString();
    return this.request<ListBoardsResponse>(qs.length > 0 ? `/v1/boards?${qs}` : "/v1/boards");
  }

  async listWorkflowPresets(): Promise<{ presets: BoardWorkflowPresetSummary[] }> {
    return this.request<{ presets: BoardWorkflowPresetSummary[] }>("/v1/boards/workflow-presets");
  }

  async getBoardWorkflow(
    boardId: string,
  ): Promise<{ boardId: string; workflow: BoardWorkflowConfig }> {
    return this.request<{ boardId: string; workflow: BoardWorkflowConfig }>(
      `/v1/boards/${encodeURIComponent(boardId)}/workflow`,
    );
  }

  async updateBoardWorkflow(
    boardId: string,
    input: UpdateBoardWorkflowRequest,
  ): Promise<BoardSummary> {
    return this.request<BoardSummary>(`/v1/boards/${encodeURIComponent(boardId)}/workflow`, {
      method: "PUT",
      body: input,
    });
  }

  async listCardApprovals(
    boardId: string,
    cardId: string,
  ): Promise<{ approvals: BoardCardApproval[] }> {
    return this.request<{ approvals: BoardCardApproval[] }>(
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/approvals`,
    );
  }

  async grantCardApproval(
    boardId: string,
    cardId: string,
    input: GrantCardApprovalRequest,
  ): Promise<BoardCardApproval> {
    return this.request<BoardCardApproval>(
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/approvals`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async revokeCardApproval(
    boardId: string,
    cardId: string,
    approvalId: string,
    input?: RevokeCardApprovalRequest,
  ): Promise<BoardCardApproval> {
    return this.request<BoardCardApproval>(
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/approvals/${encodeURIComponent(approvalId)}/revoke`,
      {
        method: "POST",
        body: input ?? {},
      },
    );
  }

  async createBoard(input: CreateBoardRequest): Promise<BoardSummary> {
    return this.request<BoardSummary>("/v1/boards", {
      method: "POST",
      body: input,
    });
  }

  async getBoardsInbox(): Promise<BoardInboxResponse> {
    return this.request<BoardInboxResponse>("/v1/boards/inbox");
  }

  async getBoard(
    boardId: string,
    filters?: {
      readonly column?: BoardColumn;
      readonly claimedBy?: string;
      readonly needsInputOnly?: boolean;
    },
  ): Promise<BoardDetailResponse> {
    const params = new URLSearchParams();
    if (filters?.column !== undefined) {
      params.set("column", filters.column);
    }
    if (filters?.claimedBy !== undefined && filters.claimedBy.length > 0) {
      params.set("claimedBy", filters.claimedBy);
    }
    if (filters?.needsInputOnly !== undefined) {
      params.set("needsInputOnly", filters.needsInputOnly ? "true" : "false");
    }
    const qs = params.toString();
    return this.request<BoardDetailResponse>(
      `/v1/boards/${encodeURIComponent(boardId)}${qs.length > 0 ? `?${qs}` : ""}`,
    );
  }

  async updateBoard(boardId: string, input: UpdateBoardRequest): Promise<BoardSummary> {
    return this.request<BoardSummary>(`/v1/boards/${encodeURIComponent(boardId)}`, {
      method: "PATCH",
      body: input,
    });
  }

  async deleteBoard(boardId: string): Promise<void> {
    return this.request<void>(`/v1/boards/${encodeURIComponent(boardId)}`, {
      method: "DELETE",
      responseType: "void",
    });
  }

  async createBoardCard(boardId: string, input: CreateBoardCardRequest): Promise<BoardCard> {
    return this.request<BoardCard>(`/v1/boards/${encodeURIComponent(boardId)}/cards`, {
      method: "POST",
      body: input,
    });
  }

  async getBoardCard(boardId: string, cardId: string): Promise<BoardCardDetailResponse> {
    return this.request<BoardCardDetailResponse>(
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}`,
    );
  }

  async updateBoardCard(
    boardId: string,
    cardId: string,
    input: UpdateBoardCardRequest,
  ): Promise<BoardCard> {
    return this.request<BoardCard>(
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}`,
      {
        method: "PATCH",
        body: input,
      },
    );
  }

  async deleteBoardCard(boardId: string, cardId: string): Promise<void> {
    return this.request<void>(
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}`,
      {
        method: "DELETE",
        responseType: "void",
      },
    );
  }

  async releaseBoardCard(
    boardId: string,
    cardId: string,
    input?: ReleaseCardRequest,
  ): Promise<BoardCard> {
    return this.request<BoardCard>(
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/release`,
      {
        method: "POST",
        body: input ?? {},
      },
    );
  }

  async answerBoardCardInput(
    boardId: string,
    cardId: string,
    input: AnswerInput,
  ): Promise<BoardCard> {
    return this.request<BoardCard>(
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/answer-input`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async submitBoardCardReviewDecision(
    boardId: string,
    cardId: string,
    input: ReviewDecision,
  ): Promise<BoardCard> {
    return this.request<BoardCard>(
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/review-decision`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async addBoardCardComment(
    boardId: string,
    cardId: string,
    input: AddCardComment,
  ): Promise<BoardCardEvent> {
    return this.request<BoardCardEvent>(
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/comments`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async syncBoardFromSpec(
    boardId: string,
    specArtifactId?: string,
  ): Promise<SyncBoardFromSpecResponse> {
    return this.request<SyncBoardFromSpecResponse>(
      `/v1/boards/${encodeURIComponent(boardId)}/sync-spec`,
      {
        method: "POST",
        body: specArtifactId !== undefined ? { specArtifactId } : {},
      },
    );
  }

  async softDeleteBoardLane(
    boardId: string,
    input: SoftDeleteBoardLaneRequest,
  ): Promise<SoftDeleteBoardLaneResponse> {
    return this.request<SoftDeleteBoardLaneResponse>(
      `/v1/boards/${encodeURIComponent(boardId)}/lanes/delete`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async restoreBoardLane(
    boardId: string,
    input: RestoreBoardLaneRequest,
  ): Promise<RestoreBoardLaneResponse> {
    return this.request<RestoreBoardLaneResponse>(
      `/v1/boards/${encodeURIComponent(boardId)}/lanes/restore`,
      {
        method: "POST",
        body: input,
      },
    );
  }

  async listDeletedBoardLanes(
    boardId: string,
    groupBy: BoardLaneGroupBy = "topic",
  ): Promise<ListDeletedLanesResponse> {
    const params = new URLSearchParams({ groupBy });
    return this.request<ListDeletedLanesResponse>(
      `/v1/boards/${encodeURIComponent(boardId)}/lanes/deleted?${params.toString()}`,
    );
  }

  // Board Card Attachments API

  async listCardAttachments(
    boardId: string,
    cardId: string,
    query?: { readonly limit?: number; readonly offset?: number },
  ): Promise<ListBoardCardAttachmentsResponse> {
    const params = new URLSearchParams();
    if (query?.limit !== undefined) {
      params.set("limit", String(query.limit));
    }
    if (query?.offset !== undefined) {
      params.set("offset", String(query.offset));
    }
    const qs = params.toString();
    return this.request<ListBoardCardAttachmentsResponse>(
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments${qs.length > 0 ? `?${qs}` : ""}`,
    );
  }

  async uploadCardAttachment(
    boardId: string,
    cardId: string,
    file: File | Blob,
    options?: {
      readonly filename?: string | undefined;
      readonly idempotencyKey?: string | undefined;
      readonly signal?: AbortSignal | undefined;
    },
  ): Promise<BoardCardAttachment> {
    const formData = new FormData();
    const resolvedFilename =
      options?.filename ??
      ("name" in file && typeof file.name === "string" && file.name.trim().length > 0
        ? file.name
        : "attachment");
    formData.append("file", file, resolvedFilename);

    const headers: Record<string, string> = {};
    if (options?.idempotencyKey !== undefined && options.idempotencyKey.trim().length > 0) {
      const key = options.idempotencyKey.trim();
      formData.append("idempotencyKey", key);
      headers["Idempotency-Key"] = key;
    }

    return this.request<BoardCardAttachment>(
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments`,
      {
        method: "POST",
        rawBody: formData,
        headers,
        signal: options?.signal,
      },
    );
  }

  async downloadCardAttachmentBlob(
    boardId: string,
    cardId: string,
    attachmentId: string,
    options?: { readonly signal?: AbortSignal | undefined },
  ): Promise<DownloadedAttachmentBlob> {
    return this.request<DownloadedAttachmentBlob>(
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments/${encodeURIComponent(attachmentId)}/download`,
      {
        responseType: "blob",
        signal: options?.signal,
      },
    );
  }

  async deleteCardAttachment(boardId: string, cardId: string, attachmentId: string): Promise<void> {
    return this.request<void>(
      `/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments/${encodeURIComponent(attachmentId)}`,
      {
        method: "DELETE",
        responseType: "void",
      },
    );
  }
}

export function createApiClient(opts?: ApiClientOptions): ArtiApiClient {
  return new ArtiApiClient(opts);
}

export const apiClient = createApiClient();
