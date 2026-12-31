import {
  ARTIFACT_ASSET_MIME_TYPES,
  apiErrorSchema,
  artifactAssetUploadResponseSchema,
  artifactAssetUploadTicketRequestSchema,
  artifactAssetUploadTicketResponseSchema,
  artifactIdSchema,
  MAX_ARTIFACT_ASSETS_PER_UPLOAD,
} from "@arti/shared";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import {
  mintArtifactAssetUploadTicket,
  verifyArtifactAssetUploadTicket,
} from "../auth/artifact-asset-upload-ticket.js";
import { AttachmentUploadTicketReplayGuard } from "../auth/attachment-upload-ticket.js";
import type { ApiConfig } from "../config.js";
import { forbidden, payloadTooLarge, unauthorized, validationError } from "../errors.js";
import { type ApiEnv, requireScope } from "../middleware/auth.js";
import type { ArtifactAssetService } from "../services/artifact-asset-service.js";
import { normalizeAssetPathsOrThrow } from "../services/artifact-asset-validation.js";
import { readBoundedRequestBytes } from "../services/board-attachment-validation.js";
import { extractUploadTicket } from "./boards.js";

const MULTIPART_OVERHEAD_BYTES = 64 * 1024;
const MAX_CHANGE_SUMMARY_LENGTH = 500;
/** Servers and proxies commonly refuse request lines past 8 KiB. */
const MAX_UPLOAD_URL_LENGTH = 8000;
const CHANGE_SUMMARY_FIELD = "changeSummary";

export interface ArtifactAssetRouteDeps {
  readonly artifactAssetService: ArtifactAssetService;
  readonly config: ApiConfig;
  readonly uploadTicketReplayGuard?: AttachmentUploadTicketReplayGuard | undefined;
}

interface ParsedAssetUpload {
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly changeSummary: string | null;
}

async function parseMultipartAssetUpload(
  c: Context<ApiEnv>,
  maxBytes: number,
  maxAssetBytes: number,
): Promise<ParsedAssetUpload> {
  const contentType = c.req.header("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    throw validationError(
      `Unsupported Content-Type "${contentType}". Expected multipart/form-data.`,
    );
  }

  const body = await readBoundedRequestBytes(c.req.raw, maxBytes + MULTIPART_OVERHEAD_BYTES);

  let formData: FormData;
  try {
    formData = await new Response(body as Uint8Array<ArrayBuffer>, {
      headers: { "content-type": contentType },
    }).formData();
  } catch {
    throw validationError("Invalid multipart/form-data request body");
  }

  const fileFields: Array<readonly [string, File]> = [];
  let changeSummary: string | null = null;
  let totalBytes = 0;

  for (const [name, value] of formData.entries()) {
    if (typeof value === "string") {
      if (name !== CHANGE_SUMMARY_FIELD) {
        throw validationError(`Unknown text field "${name.slice(0, 255)}" in asset upload`);
      }
      if (changeSummary !== null) {
        throw validationError(`Duplicate field "${CHANGE_SUMMARY_FIELD}"`);
      }
      if (value.length > MAX_CHANGE_SUMMARY_LENGTH) {
        throw validationError(
          `Field "${CHANGE_SUMMARY_FIELD}" exceeds ${MAX_CHANGE_SUMMARY_LENGTH} characters`,
        );
      }
      changeSummary = value;
      continue;
    }

    fileFields.push([name, value]);
    if (fileFields.length > MAX_ARTIFACT_ASSETS_PER_UPLOAD) {
      throw validationError(
        `Asset upload exceeds maximum of ${MAX_ARTIFACT_ASSETS_PER_UPLOAD} files`,
      );
    }
    if (value.size > maxAssetBytes) {
      throw payloadTooLarge(
        `Asset "${name.slice(0, 255)}" (${value.size} bytes) exceeds maximum of ${maxAssetBytes} bytes`,
        { sizeBytes: value.size, maxAssetBytes },
      );
    }
    totalBytes += value.size;
    if (totalBytes > maxBytes) {
      throw payloadTooLarge(`Asset upload exceeds maximum of ${maxBytes} bytes`, { maxBytes });
    }
  }

  if (fileFields.length === 0) {
    throw validationError(
      'Asset upload must include at least one file, with its path as the field name (e.g. "assets/hero.avif")',
    );
  }

  const paths = normalizeAssetPathsOrThrow(fileFields.map(([name]) => name));
  const files = new Map<string, Uint8Array>();
  for (const [index, path] of paths.entries()) {
    const file = fileFields[index]?.[1];
    if (file !== undefined) {
      files.set(path, new Uint8Array(await file.arrayBuffer()));
    }
  }

  return {
    files,
    changeSummary: changeSummary !== null && changeSummary.trim().length > 0 ? changeSummary : null,
  };
}

function assertPathsMatchTicket(
  uploaded: ReadonlyMap<string, Uint8Array>,
  ticketPaths: readonly string[],
): void {
  const allowed = new Set(ticketPaths);
  for (const path of uploaded.keys()) {
    if (!allowed.has(path)) {
      throw forbidden(`Upload ticket is not authorized for path "${path}"`, { path });
    }
  }
  const missing = ticketPaths.filter((path) => !uploaded.has(path));
  if (missing.length > 0) {
    throw validationError("Asset upload is missing files named in the upload ticket", { missing });
  }
}

function parseArtifactId(c: Context<ApiEnv>): string {
  const result = artifactIdSchema.safeParse(c.req.param("id"));
  if (!result.success) {
    throw validationError("Invalid artifact ID");
  }
  return result.data;
}

const artifactIdParamSchema = z.object({
  id: artifactIdSchema.openapi({
    param: { name: "id", in: "path" },
    description: "Artifact identifier",
  }),
});

// Paths are checked in the handler by normalizeAssetPathsOrThrow, which also finds duplicates.
const ticketRequestBodySchema = artifactAssetUploadTicketRequestSchema.extend({
  paths: z.array(z.string().min(1)).min(1).max(MAX_ARTIFACT_ASSETS_PER_UPLOAD),
});

const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: apiErrorSchema } },
});

const mintAssetUploadTicketRoute = createRoute({
  method: "post",
  path: "/v1/artifacts/{id}/assets/upload-ticket",
  tags: ["Assets"],
  summary: "Mint a short-lived, single-use signed upload ticket for artifact images and text files",
  request: {
    params: artifactIdParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: ticketRequestBodySchema } },
    },
  },
  responses: {
    201: {
      description: "Signed upload ticket",
      content: { "application/json": { schema: artifactAssetUploadTicketResponseSchema } },
    },
    400: errorResponse("Validation error"),
    401: errorResponse("Authentication required"),
    403: errorResponse("Missing required scope"),
    404: errorResponse("Artifact not found"),
  },
});

const multipartBody = {
  required: true,
  content: {
    "multipart/form-data": {
      schema: {
        type: "object" as const,
        description:
          "Each file part's field name is the file's path in the artifact, e.g. assets/hero.avif",
        properties: {
          changeSummary: { type: "string" as const, maxLength: MAX_CHANGE_SUMMARY_LENGTH },
        },
        additionalProperties: { type: "string" as const, format: "binary" },
      },
    },
  },
};

const uploadResponses = {
  201: {
    description: "All assets committed as one new version",
    content: { "application/json": { schema: artifactAssetUploadResponseSchema } },
  },
  400: errorResponse("Invalid multipart body, path, or path collision"),
  404: errorResponse("Artifact not found"),
  409: errorResponse("Concurrent version update; retry"),
  413: errorResponse("Asset, request, or version size limit exceeded"),
  415: errorResponse("Neither UTF-8 text nor an image matching its file extension"),
};

export function registerArtifactAssetRoutes(
  app: OpenAPIHono<ApiEnv>,
  deps: ArtifactAssetRouteDeps,
): void {
  const { artifactAssetService, config } = deps;
  const replayGuard = deps.uploadTicketReplayGuard ?? new AttachmentUploadTicketReplayGuard();

  app.on("POST", "/v1/artifacts/:id/assets/upload-ticket", requireScope("artifacts:write"));
  app.openapi(mintAssetUploadTicketRoute, async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    const workspaceId = c.get("workspaceId");

    const paths = normalizeAssetPathsOrThrow(body.paths);
    await artifactAssetService.assertCanUpload(workspaceId, id, paths);

    const maxUploadBytes = artifactAssetService.getMaxUploadBytes();
    const maxBytes = Math.min(body.maxBytes ?? maxUploadBytes, maxUploadBytes);

    const { ticket, expiresAt } = await mintArtifactAssetUploadTicket(
      {
        workspaceId,
        artifactId: id,
        actorId: c.get("actorId"),
        paths,
        changeSummary: body.changeSummary?.trim() || null,
        baseVersion: body.baseVersion ?? null,
        maxBytes,
      },
      config.jwtSecret,
      body.ttlSeconds,
    );

    const apiOrigin = config.apiOrigin.replace(/\/+$/, "");
    const uploadUrl = `${apiOrigin}/v1/artifacts/${encodeURIComponent(id)}/assets/upload?ticket=${encodeURIComponent(ticket)}`;
    if (uploadUrl.length > MAX_UPLOAD_URL_LENGTH) {
      throw validationError(
        "Asset paths and changeSummary are too long for one upload ticket; request fewer paths per ticket",
      );
    }

    c.header("Cache-Control", "no-store");
    return c.json(
      {
        ticket,
        uploadUrl,
        expiresAt,
        artifactId: id,
        paths,
        maxBytes,
        maxAssetBytes: artifactAssetService.getMaxAssetBytes(),
        allowedMimeTypes: [...ARTIFACT_ASSET_MIME_TYPES],
      },
      201,
    );
  });

  app.openAPIRegistry.registerPath({
    method: "post",
    path: "/v1/artifacts/{id}/assets/upload",
    tags: ["Assets"],
    summary: "Upload artifact images and text files using a signed single-use upload ticket",
    request: {
      params: artifactIdParamSchema,
      query: z.object({
        ticket: z.string().min(1).optional().openapi({
          description: "Signed single-use upload ticket (alternative to X-Upload-Ticket header)",
        }),
      }),
      body: multipartBody,
    },
    responses: {
      ...uploadResponses,
      401: errorResponse("Missing, invalid, expired, or already-used upload ticket"),
      403: errorResponse("Upload ticket is not authorized for this artifact or path"),
    },
  });

  app.post("/v1/artifacts/:id/assets/upload", async (c) => {
    const artifactId = parseArtifactId(c);
    const rawTicket = extractUploadTicket(c);
    if (rawTicket === null) {
      throw unauthorized("Upload ticket is required");
    }

    const ticket = await verifyArtifactAssetUploadTicket(rawTicket, config.jwtSecret);
    if (ticket.artifactId !== artifactId) {
      throw forbidden("Upload ticket is not authorized for this artifact");
    }

    // Reserve before reading the body so that simultaneous redemptions cannot both write a version.
    if (!replayGuard.consume(ticket.jti, ticket.exp)) {
      throw unauthorized("Upload ticket has already been used or has expired");
    }

    try {
      const upload = await parseMultipartAssetUpload(
        c,
        Math.min(ticket.maxBytes, artifactAssetService.getMaxUploadBytes()),
        artifactAssetService.getMaxAssetBytes(),
      );
      assertPathsMatchTicket(upload.files, ticket.paths);

      const result = await artifactAssetService.uploadAssets({
        workspaceId: ticket.workspaceId,
        actorId: ticket.actorId,
        artifactId,
        files: upload.files,
        changeSummary: ticket.changeSummary ?? upload.changeSummary,
        baseVersion: ticket.baseVersion,
      });

      c.header("Cache-Control", "no-store");
      return c.json(result, 201);
    } catch (err) {
      // Nothing was committed, so the holder may correct the upload and retry.
      replayGuard.release(ticket.jti);
      throw err;
    }
  });

  app.openAPIRegistry.registerPath({
    method: "post",
    path: "/v1/artifacts/{id}/assets",
    tags: ["Assets"],
    summary: "Upload artifact images and text files",
    request: { params: artifactIdParamSchema, body: multipartBody },
    responses: {
      ...uploadResponses,
      401: errorResponse("Authentication required"),
      403: errorResponse("Missing required scope"),
    },
  });

  app.post("/v1/artifacts/:id/assets", requireScope("artifacts:write"), async (c) => {
    const artifactId = parseArtifactId(c);
    const upload = await parseMultipartAssetUpload(
      c,
      artifactAssetService.getMaxUploadBytes(),
      artifactAssetService.getMaxAssetBytes(),
    );
    const result = await artifactAssetService.uploadAssets({
      workspaceId: c.get("workspaceId"),
      actorId: c.get("actorId"),
      artifactId,
      files: upload.files,
      changeSummary: upload.changeSummary,
      baseVersion: null,
    });
    return c.json(result, 201);
  });
}
