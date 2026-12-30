import { type ApiError, type ApiErrorCode, VfsPathError } from "@arti/shared";
import { ZodError } from "zod";

export type AppErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 429 | 500 | 502;

export class AppError extends Error {
  readonly status: AppErrorStatus;
  readonly code: ApiErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    status: AppErrorStatus,
    code: ApiErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function badRequest(message: string, details?: Record<string, unknown>): AppError {
  return new AppError(400, "VALIDATION_ERROR", message, details);
}

export function validationError(message: string, details?: Record<string, unknown>): AppError {
  return new AppError(400, "VALIDATION_ERROR", message, details);
}

export function unauthorized(message: string, details?: Record<string, unknown>): AppError {
  return new AppError(401, "UNAUTHORIZED", message, details);
}

export function forbidden(message: string, details?: Record<string, unknown>): AppError {
  return new AppError(403, "FORBIDDEN", message, details);
}

export function notFound(message: string, details?: Record<string, unknown>): AppError {
  return new AppError(404, "NOT_FOUND", message, details);
}

export function conflict(message: string, details?: Record<string, unknown>): AppError {
  return new AppError(409, "CONFLICT", message, details);
}

export function payloadTooLarge(message: string, details?: Record<string, unknown>): AppError {
  return new AppError(413, "PAYLOAD_TOO_LARGE", message, details);
}

export function unsupportedMediaType(message: string, details?: Record<string, unknown>): AppError {
  return new AppError(415, "VALIDATION_ERROR", message, details);
}

export function rateLimited(message: string, details?: Record<string, unknown>): AppError {
  return new AppError(429, "RATE_LIMITED", message, details);
}

export function internalError(message: string, details?: Record<string, unknown>): AppError {
  return new AppError(500, "INTERNAL_ERROR", message, details);
}

export interface ErrorEnvelopeResult {
  readonly status: AppErrorStatus;
  readonly body: ApiError;
}

function buildEnvelope(
  code: ApiErrorCode,
  message: string,
  details?: Record<string, unknown>,
  requestId?: string,
): ApiError {
  const error: ApiError["error"] = {
    code,
    message,
  };
  if (details !== undefined) {
    error.details = details;
  }
  if (requestId !== undefined && requestId.length > 0) {
    error.requestId = requestId;
  }
  return { error };
}

export function toErrorEnvelope(err: unknown, requestId?: string): ErrorEnvelopeResult {
  if (err instanceof AppError) {
    return {
      status: err.status,
      body: buildEnvelope(err.code, err.message, err.details, requestId),
    };
  }

  if (err instanceof ZodError) {
    return {
      status: 400,
      body: buildEnvelope(
        "VALIDATION_ERROR",
        "Request validation failed",
        {
          issues: err.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
            code: issue.code,
          })),
        },
        requestId,
      ),
    };
  }

  if (err instanceof VfsPathError) {
    return {
      status: 400,
      body: buildEnvelope("VALIDATION_ERROR", err.message, undefined, requestId),
    };
  }

  return {
    status: 500,
    body: buildEnvelope("INTERNAL_ERROR", "Internal server error", undefined, requestId),
  };
}
