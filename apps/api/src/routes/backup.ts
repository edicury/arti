import {
  apiErrorSchema,
  BACKUP_FORMAT_VERSION,
  type BackupConflictPolicy,
  backupConflictPolicySchema,
  backupExportQuerySchema,
  backupImportJsonRequestSchema,
  backupImportQuerySchema,
  backupImportResponseSchema,
} from "@arti/shared";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { validationError } from "../errors.js";
import { type ApiEnv, requireScope } from "../middleware/auth.js";
import type { BackupService } from "../services/backup-service.js";

export interface BackupRouteDeps {
  readonly backupService: BackupService;
}

export function registerBackupRoutes(app: OpenAPIHono<ApiEnv>, deps: BackupRouteDeps): void {
  app.openAPIRegistry.registerPath({
    method: "get",
    path: "/v1/backup/export",
    tags: ["Backup"],
    summary: "Export a full workspace backup archive (.zip)",
    request: {
      query: backupExportQuerySchema,
    },
    responses: {
      200: {
        description: "Workspace backup ZIP archive",
        content: {
          "application/zip": {
            schema: { type: "string", format: "binary" },
          },
        },
      },
      400: {
        description: "Invalid query parameters",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.get("/v1/backup/export", requireScope("artifacts:read"), async (c) => {
    const queryResult = backupExportQuerySchema.safeParse({
      versions: c.req.query("versions"),
      includeDeleted: c.req.query("includeDeleted"),
    });
    if (!queryResult.success) {
      throw validationError("Invalid export query parameters", {
        issues: queryResult.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
          code: issue.code,
        })),
      });
    }

    const result = await deps.backupService.exportWorkspaceBackup(c.get("workspaceId"), {
      versionMode: queryResult.data.versions,
      includeDeleted: queryResult.data.includeDeleted,
    });

    const bodyBytes = new Uint8Array(result.zipBytes.byteLength);
    bodyBytes.set(result.zipBytes);

    return c.body(bodyBytes, 200, {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${result.filename}"`,
      "X-Arti-Backup-Format-Version": String(BACKUP_FORMAT_VERSION),
    });
  });

  app.openAPIRegistry.registerPath({
    method: "post",
    path: "/v1/backup/import",
    tags: ["Backup"],
    summary: "Import a workspace backup archive (.zip)",
    request: {
      query: backupImportQuerySchema,
      body: {
        required: true,
        content: {
          "application/zip": {
            schema: { type: "string", format: "binary" },
          },
          "multipart/form-data": {
            schema: {
              type: "object",
              properties: {
                file: { type: "string", format: "binary" },
                conflictPolicy: { type: "string", enum: ["skip", "create_copy", "merge"] },
              },
              required: ["file"],
            },
          },
          "application/json": {
            schema: backupImportJsonRequestSchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: "Workspace backup imported",
        content: {
          "application/json": {
            schema: backupImportResponseSchema,
          },
        },
      },
      400: {
        description: "Invalid archive, manifest, or request body",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.post("/v1/backup/import", requireScope("artifacts:write"), async (c) => {
    const queryResult = backupImportQuerySchema.safeParse({
      conflictPolicy: c.req.query("conflictPolicy"),
    });
    if (!queryResult.success) {
      throw validationError("Invalid import query parameters", {
        issues: queryResult.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
          code: issue.code,
        })),
      });
    }

    let conflictPolicy: BackupConflictPolicy = queryResult.data.conflictPolicy;
    const rawContentType = c.req.header("content-type") ?? "";
    const contentType = rawContentType.toLowerCase();

    let zipBytes: Uint8Array;

    if (contentType.includes("application/json")) {
      let rawJson: unknown;
      try {
        rawJson = await c.req.json();
      } catch {
        throw validationError("Invalid JSON request body");
      }
      const parsedBody = backupImportJsonRequestSchema.safeParse(rawJson);
      if (!parsedBody.success) {
        throw validationError("Invalid JSON backup import payload", {
          issues: parsedBody.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
            code: issue.code,
          })),
        });
      }
      if (parsedBody.data.conflictPolicy !== undefined) {
        conflictPolicy = parsedBody.data.conflictPolicy;
      }
      const normalizedBase64 = parsedBody.data.archiveBase64.replace(/\s+/g, "");
      const decoded = Buffer.from(normalizedBase64, "base64");
      zipBytes = new Uint8Array(decoded.buffer, decoded.byteOffset, decoded.byteLength);
    } else if (contentType.includes("multipart/form-data")) {
      let formData: FormData;
      try {
        formData = await c.req.formData();
      } catch {
        throw validationError("Invalid multipart/form-data request body");
      }
      const fileEntry = formData.get("file");
      if (
        fileEntry === null ||
        typeof fileEntry === "string" ||
        typeof fileEntry.arrayBuffer !== "function"
      ) {
        throw validationError("Multipart upload must include a binary 'file' field");
      }
      zipBytes = new Uint8Array(await fileEntry.arrayBuffer());

      const policyEntry = formData.get("conflictPolicy");
      if (typeof policyEntry === "string" && policyEntry.trim().length > 0) {
        const parsedPolicy = backupConflictPolicySchema.safeParse(policyEntry.trim());
        if (!parsedPolicy.success) {
          throw validationError("Invalid conflictPolicy form field");
        }
        conflictPolicy = parsedPolicy.data;
      }
    } else if (
      contentType.includes("application/zip") ||
      contentType.includes("application/octet-stream") ||
      contentType.trim().length === 0
    ) {
      zipBytes = new Uint8Array(await c.req.arrayBuffer());
    } else {
      throw validationError(
        `Unsupported Content-Type "${rawContentType}". Expected application/zip, multipart/form-data, or application/json.`,
      );
    }

    const response = await deps.backupService.importWorkspaceBackup(
      c.get("workspaceId"),
      c.get("actorId"),
      zipBytes,
      { conflictPolicy },
    );

    return c.json(response, 200);
  });
}
