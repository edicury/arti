import { z } from "zod";

export const MCP_APP_RESOURCE_URI = "ui://arti/viewer/v4" as const;

export const MCP_APP_LEGACY_RESOURCE_URI = "ui://arti/viewer" as const;

export const MCP_APP_LEGACY_RESOURCE_URIS = [
  "ui://arti/viewer/v3",
  "ui://arti/viewer/v2",
  "ui://arti/viewer",
] as const;

export type McpAppResourceUri = typeof MCP_APP_RESOURCE_URI;

export const MCP_APP_MIME_TYPE = "text/html;profile=mcp-app" as const;

export type McpAppMimeType = typeof MCP_APP_MIME_TYPE;

export const MCP_APP_UI_TOOL_NAMES = [
  "create_artifact",
  "update_artifact",
  "get_artifact",
  "revert_artifact",
  "publish_artifact",
] as const;

export type McpAppUiToolName = (typeof MCP_APP_UI_TOOL_NAMES)[number];

export const mcpAppUiToolNameSchema = z.enum(MCP_APP_UI_TOOL_NAMES);

export const mcpAppCspMetaSchema = z.object({
  frameDomains: z.array(z.string().url()),
  connectDomains: z.array(z.string().url()),
  resourceDomains: z.array(z.string().url()),
});

export type McpAppCspMeta = z.infer<typeof mcpAppCspMetaSchema>;

export const mcpAppDiagnosticSchema = z.object({
  file: z.string(),
  line: z.number(),
  column: z.number(),
  message: z.string(),
});

export type McpAppDiagnostic = z.infer<typeof mcpAppDiagnosticSchema>;

export const mcpAppArtifactPayloadSchema = z.object({
  artifactId: z.string(),
  versionId: z.string().optional(),
  versionNumber: z.number().int().optional(),
  title: z.string().optional(),
  mimeType: z.string().optional(),
  previewUrl: z.string().optional(),
  workbenchUrl: z.string().optional(),
  embedUrl: z.string().optional(),
  shareUrl: z.string().optional(),
  files: z.record(z.string(), z.string()).optional(),
  diagnostics: z.array(mcpAppDiagnosticSchema).optional(),
});

export type McpAppArtifactPayload = z.infer<typeof mcpAppArtifactPayloadSchema>;

export type McpAppToolMeta = {
  readonly ui: {
    readonly resourceUri: McpAppResourceUri;
  };
  readonly "openai/outputTemplate": McpAppResourceUri;
  readonly "openai/widgetAccessible"?: true;
};

export type McpAppOnlyToolMeta = {
  readonly ui: {
    readonly visibility: readonly ["app"];
  };
  readonly "openai/widgetAccessible": true;
  readonly "openai/visibility": "private";
};

export type McpAppResourceMeta = {
  readonly ui: {
    readonly csp: McpAppCspMeta;
  };
};

function parseConcreteHttpOrigin(raw: string, fieldName: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("*")) {
    throw new Error(`Invalid ${fieldName}: must be a concrete HTTP/HTTPS origin without wildcards`);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid ${fieldName}: must be a valid HTTP/HTTPS origin`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid ${fieldName}: protocol must be http: or https:`);
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error(`Invalid ${fieldName}: credentials are not allowed in origin`);
  }

  if (parsed.pathname !== "/" || parsed.search !== "" || parsed.hash !== "") {
    throw new Error(`Invalid ${fieldName}: must be an origin without path, query, or hash`);
  }

  if (!parsed.origin || parsed.origin === "null" || parsed.origin.includes("*")) {
    throw new Error(`Invalid ${fieldName}: must resolve to a concrete origin`);
  }

  return parsed.origin;
}

export function buildMcpAppToolMeta(opts?: {
  readonly widgetAccessible?: boolean;
}): McpAppToolMeta {
  return {
    ui: {
      resourceUri: MCP_APP_RESOURCE_URI,
    },
    "openai/outputTemplate": MCP_APP_RESOURCE_URI,
    ...(opts?.widgetAccessible === true ? { "openai/widgetAccessible": true as const } : {}),
  };
}

export function buildMcpAppOnlyToolMeta(): McpAppOnlyToolMeta {
  return {
    ui: {
      visibility: ["app"],
    },
    "openai/widgetAccessible": true,
    "openai/visibility": "private",
  };
}

export function buildMcpAppResourceMeta(opts: {
  previewOrigin: string;
  apiOrigin: string;
}): McpAppResourceMeta {
  const previewOrigin = parseConcreteHttpOrigin(opts.previewOrigin, "previewOrigin");
  const apiOrigin = parseConcreteHttpOrigin(opts.apiOrigin, "apiOrigin");

  const csp = mcpAppCspMetaSchema.parse({
    frameDomains: [previewOrigin],
    connectDomains: [apiOrigin],
    resourceDomains: [],
  });

  return {
    ui: {
      csp,
    },
  };
}

export function isValidPreviewOriginUrl(previewUrl: string, allowedPreviewOrigin: string): boolean {
  if (!previewUrl || !allowedPreviewOrigin) {
    return false;
  }

  let normalizedAllowedOrigin: string;
  try {
    normalizedAllowedOrigin = parseConcreteHttpOrigin(allowedPreviewOrigin, "allowedPreviewOrigin");
  } catch {
    return false;
  }

  let parsedTarget: URL;
  try {
    parsedTarget = new URL(previewUrl);
  } catch {
    return false;
  }

  if (parsedTarget.protocol !== "http:" && parsedTarget.protocol !== "https:") {
    return false;
  }

  if (parsedTarget.username !== "" || parsedTarget.password !== "") {
    return false;
  }

  if (!parsedTarget.origin || parsedTarget.origin === "null") {
    return false;
  }

  return parsedTarget.origin === normalizedAllowedOrigin;
}
