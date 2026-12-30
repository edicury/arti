export { type ApiLogger, type CreateAppDeps, createApp } from "./app.js";
export {
  type ApiConfig,
  apiConfigSchema,
  LOG_LEVELS,
  type LogLevel,
  parseApiConfig,
} from "./config.js";
export {
  AppError,
  type AppErrorStatus,
  badRequest,
  conflict,
  type ErrorEnvelopeResult,
  notFound,
  payloadTooLarge,
  toErrorEnvelope,
  validationError,
} from "./errors.js";
export {
  type ApiEnv,
  type ApiVariables,
  type AuthenticatedUser,
  type AuthMiddlewareDeps,
  createAuthMiddleware,
  requireScope,
} from "./middleware/auth.js";
export {
  createIdempotencyMiddleware,
  IDEMPOTENCY_KEY_HEADER,
} from "./middleware/idempotency.js";
export {
  LOCAL_ACTOR_ID,
  localContextMiddleware,
} from "./middleware/local-context.js";
export { REQUEST_ID_HEADER, requestIdMiddleware } from "./middleware/request-id.js";
export { API_VERSION } from "./routes/health.js";
export {
  ArtifactService,
  type ArtifactServiceDeps,
  type ArtifactSortField,
  type CreateArtifactInput,
  type CreateArtifactParams,
  type CreateArtifactResult,
  type DeleteArtifactParams,
  type GetArtifactParams,
  type GetArtifactResult,
  type ListArtifactsParams,
  type ListArtifactsQuery,
  type SortOrder,
  type UpdateArtifactInput,
  type UpdateArtifactParams,
} from "./services/artifact-service.js";
export {
  BackupService,
  type BackupServiceDeps,
  type ExportWorkspaceBackupOptions,
  type ExportWorkspaceBackupResult,
  type ImportWorkspaceBackupOptions,
} from "./services/backup-service.js";
export {
  DiffService,
  type DiffServiceDeps,
  type DiffVersionsParams,
  type FileDiffEntry,
  type FileDiffStatus,
  type VersionDiffResult,
} from "./services/diff-service.js";
export {
  type CreateShareParams,
  type GetPublicShareFileParams,
  type ListSharesParams,
  type PublicShareResolution,
  type ResolvePublicShareParams,
  type RevokeShareParams,
  ShareService,
  type ShareServiceDeps,
} from "./services/share-service.js";
export {
  type CreateVersionInput,
  type CreateVersionParams,
  type ForkArtifactParams,
  type ForkArtifactResult,
  type GetVersionFileParams,
  type GetVersionParams,
  type ListVersionsParams,
  type ResolveVersionParams,
  type RestoreVersionParams,
  type VersionFileContent,
  type VersionRef,
  VersionService,
  type VersionServiceDeps,
  type VersionWithFiles,
} from "./services/version-service.js";
