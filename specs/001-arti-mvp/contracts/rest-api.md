# REST API & Streaming Contracts

**Spec:** 001  
**Companion to:** [`../spec.md`](../spec.md), [`../plan.md`](../plan.md), [`../data-model.md`](../data-model.md), [`./mcp-server.md`](./mcp-server.md), [`./skills-and-cli.md`](./skills-and-cli.md)

This document defines the v1 HTTP REST, OAuth 2.1, SSE streaming, and preview-origin contracts for `arti`. The API is implemented in `apps/api` using **Hono** + **`@hono/zod-openapi`** on **Node 22+**. All request and response schemas are defined in `packages/contracts` using Zod and exported as OpenAPI 3.1 at `GET /openapi.json`.

---

## 1. Common Conventions

- **Base path:** `/api/v1` (except health probes, OpenAPI, OAuth well-known metadata, and preview-origin routes).
- **Encoding:** UTF-8 JSON (`Content-Type: application/json`), except SSE (`text/event-stream`) and binary exports/images (`application/zip`, `image/png`, `text/html`).
- **Timestamps:** ISO 8601 UTC (`2026-12-11T15:50:42.123Z`).
- **Identifiers:** ULIDs (`01JEX9K2M4N6P8Q0R2S4T6V8W0`). Public share links may also resolve by owner-chosen URL-safe `slug` (`^[a-z0-9][a-z0-9-]{2,63}$`).
- **Pagination:** Cursor-based (`cursor`, `limit` default `20`, max `100`). Responses return `{ items, nextCursor }`.
- **Idempotency:** `POST` endpoints that mutate state accept an optional `Idempotency-Key` header (24-hour window, scoped to principal + route).
- **Rate limits:** All `/api/v1/*` and `/public/*` endpoints emit `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` headers.
- **Request tracing:** Every response echoes or generates `X-Request-Id`.

### 1.1 Auth Modes & Principals

| Mode (`AUTH_MODE`) | Behavior |
|---|---|
| `local` (default) | Zero-login local experience. Requests without credentials resolve to the implicit local owner principal. If `ARTI_API_KEY` is configured, mutating and non-public read requests must send `Authorization: Bearer <ARTI_API_KEY>`. |
| `multi-user` | Requires one of: (1) JWT access token (`Authorization: Bearer <jwt>`), (2) scoped API key (`Authorization: Bearer arti_sk_<secret>`), or (3) OAuth 2.1 access token (`Authorization: Bearer <oauth_token>`). Browser sessions use rotating `HttpOnly; Secure; SameSite=Lax` refresh cookies (`arti_refresh`) with CSRF origin checks. |

### 1.2 Permission Scopes

| Scope | Grants |
|---|---|
| `artifacts:read` | Read owned artifacts, versions, diffs, exports, and runtime capabilities |
| `artifacts:write` | Create, update, stream, revert, fork, and validate artifacts |
| `artifacts:delete` | Soft-delete owned artifacts |
| `artifacts:publish` | Change visibility, slug, password, or expiry |
| `inspector:run` | Invoke headless Playwright inspection on artifacts |
| `keys:manage` | Create, list, and revoke API keys |

### 1.3 Canonical Artifact MIME Types

```ts
export const ArtifactMimeTypeSchema = z.enum([
  "application/vnd.arti.react",
  "text/html",
  "image/svg+xml",
  "text/vnd.mermaid",
  "text/markdown",
  "text/mdx",
  "text/code",
  "text/csv",
  "application/json",
  "application/vnd.arti.vega-lite",
  "text/vnd.slides",
]);
```

### 1.4 Standard Error Envelope

```ts
export const ErrorResponseSchema = z.object({
  error: z.object({
    code: z.enum([
      "BAD_REQUEST",
      "VALIDATION_ERROR",
      "UNAUTHORIZED",
      "FORBIDDEN",
      "NOT_FOUND",
      "CONFLICT",
      "PAYLOAD_TOO_LARGE",
      "UNPROCESSABLE_ENTITY",
      "RATE_LIMITED",
      "INSPECTOR_TIMEOUT",
      "INTERNAL_ERROR",
    ]),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string(),
  }),
});
```

| HTTP Status | `error.code` | Typical Cause |
|---|---|---|
| `400` | `BAD_REQUEST` | Malformed JSON, invalid query params |
| `401` | `UNAUTHORIZED` | Missing/expired/invalid JWT, API key, or OAuth token |
| `403` | `FORBIDDEN` | Missing scope, wrong owner, or wrong share password |
| `404` | `NOT_FOUND` | Artifact, version, slug, or key does not exist (or hidden) |
| `409` | `CONFLICT` | Optimistic concurrency `baseVersion` mismatch or duplicate slug |
| `413` | `PAYLOAD_TOO_LARGE` | Artifact content or VFS bundle exceeds configured limit (default 5 MB) |
| `422` | `UNPROCESSABLE_ENTITY` | Zod schema failure or patch failed to apply cleanly |
| `429` | `RATE_LIMITED` | Rate limit or inspector concurrency quota exceeded |
| `504` | `INSPECTOR_TIMEOUT` | Headless Chromium inspection exceeded timeout |

---

## 2. Route Tables

### 2.1 System, Discovery & OAuth Metadata

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/healthz` | public | Liveness probe (`{ status: "ok", version, authMode }`) |
| `GET` | `/readyz` | public | Readiness probe (DB + StorageAdapter + optional Inspector health) |
| `GET` | `/openapi.json` | public | Generated OpenAPI 3.1 schema |
| `GET` | `/api/v1/runtime/capabilities` | public | Supported MIME types, prebundled libraries, `esm.sh` policy, size limits |
| `GET` | `/.well-known/oauth-protected-resource` | public | RFC 9728 Protected Resource Metadata (points to authorization server + scopes) |
| `GET` | `/.well-known/oauth-authorization-server` | public | RFC 8414 Authorization Server Metadata (`multi-user` mode) |

### 2.2 Auth, Sessions & OAuth 2.1 (`AUTH_MODE=multi-user`)

In `AUTH_MODE=local`, `/api/v1/auth/me` returns the implicit local principal with `mode: "local"`; registration/login/OAuth routes return `404`.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/auth/register` | public | Create user (Argon2id password hash); issues JWT + refresh cookie |
| `POST` | `/api/v1/auth/login` | public | Verify credentials; issues JWT + rotating `HttpOnly` refresh cookie |
| `POST` | `/api/v1/auth/refresh` | refresh cookie | Rotate refresh token family; returns new access JWT |
| `POST` | `/api/v1/auth/logout` | authed / cookie | Revoke current refresh token family and clear cookie |
| `GET` | `/api/v1/auth/me` | authed | Current principal (`id`, `email`, `displayName`, `mode`, `scopes`) |
| `GET` | `/api/v1/auth/sessions` | authed | List active refresh sessions for current user |
| `DELETE` | `/api/v1/auth/sessions/:sessionId` | authed | Revoke a specific session |
| `POST` | `/oauth/register` | public | OAuth 2.1 Dynamic Client Registration (DCR) |
| `GET` | `/oauth/authorize` | session | Render/initiate OAuth 2.1 authorization (PKCE S256 required; supports CIMD `client_id` URLs) |
| `POST` | `/oauth/authorize` | session | Approve or deny consent; redirects with authorization `code` |
| `POST` | `/oauth/token` | public | Exchange `authorization_code` (+ `code_verifier`) or `refresh_token` for tokens |
| `POST` | `/oauth/revoke` | public | Revoke OAuth access or refresh token (RFC 7009) |

### 2.3 API Keys

| Method | Path | Scope | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/api-keys` | `keys:manage` | List API keys (prefix, name, scopes, lastUsedAt, expiresAt; never secret) |
| `POST` | `/api/v1/api-keys` | `keys:manage` | Create scoped API key; returns plaintext `arti_sk_...` **once** |
| `DELETE` | `/api/v1/api-keys/:keyId` | `keys:manage` | Revoke API key immediately |

### 2.4 Artifacts, Versioning, Diff, Fork & Export

| Method | Path | Scope | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/artifacts` | `artifacts:write` | Create artifact + immutable `v1` |
| `GET` | `/api/v1/artifacts` | `artifacts:read` | Paginated list with `type`, `visibility`, `tag`, `q`, `includeDeleted` filters |
| `GET` | `/api/v1/artifacts/:id` | `artifacts:read` | Get artifact metadata + head (or `?version=N`) content/files |
| `PATCH` | `/api/v1/artifacts/:id` | `artifacts:write` | Update metadata and/or create new immutable version (full replace, unified diff, or search-replace patch) |
| `DELETE` | `/api/v1/artifacts/:id` | `artifacts:delete` | Soft-delete artifact (`deletedAt` set; hidden from public/list) |
| `GET` | `/api/v1/artifacts/:id/versions` | `artifacts:read` | List immutable version history (version number, message, sizeBytes, createdAt, author/source) |
| `GET` | `/api/v1/artifacts/:id/versions/:version` | `artifacts:read` | Fetch exact immutable version snapshot + files |
| `GET` | `/api/v1/artifacts/:id/diff` | `artifacts:read` | Unified diff between `?from=<v1>&to=<v2>` across all VFS files |
| `POST` | `/api/v1/artifacts/:id/revert` | `artifacts:write` | Idempotently restore `targetVersion` as a new head version |
| `POST` | `/api/v1/artifacts/:id/fork` | `artifacts:write` | Fork any readable artifact/version into a new owned artifact with provenance |
| `GET` | `/api/v1/artifacts/:id/export` | `artifacts:read` | Download artifact (`?format=zip\|html\|bundle&version=N`) |

### 2.5 Publishing, Sharing & Public Access

| Method | Path | Auth / Scope | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/artifacts/:id/publish` | `artifacts:publish` | Configure `visibility` (`private`\|`unlisted`\|`public`), custom `slug`, optional `password`, `expiresAt`, `allowFork` |
| `GET` | `/api/v1/public/artifacts/:slugOrId` | public (or password) | Fetch published/unlisted artifact metadata + head version + signed preview token |
| `POST` | `/api/v1/public/artifacts/:slugOrId/unlock` | public | Verify share password; returns short-lived unlock token / cookie |
| `GET` | `/api/v1/public/artifacts/:slugOrId/og.png` | public | Cached 1200×630 PNG OG thumbnail rendered by `apps/inspector` |

### 2.6 Validation & Headless Inspection

| Method | Path | Scope | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/artifacts/validate` | `artifacts:read` | Stateless compile, TypeScript, import, and schema diagnostics without mutating DB/storage |
| `POST` | `/api/v1/artifacts/:id/inspect` | `inspector:run` | Run `apps/inspector` Playwright Chromium render; returns console/uncaught errors, network/CSP failures, DOM bounds, and optional PNG screenshot |

### 2.7 Live Streaming (SSE)

| Method | Path | Scope | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/artifacts/:id/stream` | `artifacts:write` | Open/push streaming updates (NDJSON or chunked delta payloads) to live subscribers and commit final version on `stream.end` |
| `GET` | `/api/v1/artifacts/:id/events` | `artifacts:read` | SSE stream (`text/event-stream`) of live generation deltas, partial compile statuses, and committed versions (`Last-Event-ID` supported) |

### 2.8 Dedicated Preview Origin (`:4001` / `*.arti-usercontent.com`)

Served by the preview worker/origin, completely isolated from the studio (`:3000` / `app.*`) and API (`:4000` / `api.*`) origins.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/render/:artifactId/:version` | signed preview token (`?token=...`) or public | Serves sandboxed HTML shell + compiled bundle with strict CSP and `Cross-Origin-Resource-Policy: cross-origin` |
| `GET` | `/render/:artifactId/live` | signed preview token | Preview shell wired to `postMessage` partial-compile updates from Studio |

---

## 3. Core Zod Request & Response Schemas (`packages/contracts`)

### 3.1 Artifact & VFS File Map

```ts
export const ArtifactVisibilitySchema = z.enum(["private", "unlisted", "public"]);

export const VfsFileSchema = z.object({
  path: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[a-zA-Z0-9._/-]+$/)
    .refine((p) => !p.startsWith("/") && !p.includes(".."), "Relative safe path required"),
  content: z.string(),
  mimeType: z.string().optional(),
});

export const ArtifactSummarySchema = z.object({
  id: z.string(),
  slug: z.string().nullable(),
  title: z.string(),
  description: z.string().nullable(),
  type: ArtifactMimeTypeSchema,
  language: z.string().nullable(), // used for text/code (e.g., "typescript", "python")
  visibility: ArtifactVisibilitySchema,
  passwordProtected: z.boolean(),
  expiresAt: z.string().datetime().nullable(),
  allowFork: z.boolean(),
  tags: z.array(z.string()),
  headVersion: z.number().int().positive(),
  forkedFromArtifactId: z.string().nullable(),
  forkedFromVersion: z.number().int().positive().nullable(),
  studioUrl: z.string().url(),
  previewUrl: z.string().url(),
  shareUrl: z.string().url().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const ArtifactVersionSchema = z.object({
  id: z.string(),
  artifactId: z.string(),
  version: z.number().int().positive(),
  entryPath: z.string(),
  content: z.string().optional(), // primary entry content for single-file convenience
  files: z.array(VfsFileSchema),
  message: z.string().nullable(),
  sizeBytes: z.number().int().nonnegative(),
  contentHash: z.string(), // SHA-256 hex
  createdAt: z.string().datetime(),
});
```

### 3.2 `POST /api/v1/artifacts`

```ts
export const CreateArtifactInputSchema = z
  .object({
    title: z.string().min(1).max(200),
    description: z.string().max(2000).optional(),
    type: ArtifactMimeTypeSchema,
    language: z.string().max(40).optional(),
    content: z.string().optional(),
    files: z.array(VfsFileSchema).min(1).max(100).optional(),
    entryPath: z.string().optional(), // defaults to type-appropriate entry (e.g., "App.tsx", "index.html")
    tags: z.array(z.string().min(1).max(40)).max(20).default([]),
    message: z.string().max(500).optional(),
  })
  .refine((v) => Boolean(v.content !== undefined) !== Boolean(v.files !== undefined), {
    message: "Provide exactly one of `content` or `files`",
  });

export const CreateArtifactResponseSchema = z.object({
  artifact: ArtifactSummarySchema,
  version: ArtifactVersionSchema,
});
```

### 3.3 `PATCH /api/v1/artifacts/:id` (Replace, Unified Diff, or Search-Replace)

```ts
export const SearchReplaceEditSchema = z.object({
  path: z.string().optional(), // defaults to entryPath
  find: z.string().min(1),
  replace: z.string(),
  replaceAll: z.boolean().default(false),
});

export const ContentMutationSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("replace"),
    content: z.string().optional(),
    files: z.array(VfsFileSchema).min(1).max(100).optional(),
    entryPath: z.string().optional(),
  }),
  z.object({
    mode: z.literal("unified_diff"),
    diff: z.string().min(1),
  }),
  z.object({
    mode: z.literal("search_replace"),
    edits: z.array(SearchReplaceEditSchema).min(1).max(50),
  }),
]);

export const UpdateArtifactInputSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  mutation: ContentMutationSchema.optional(),
  baseVersion: z.number().int().positive().optional(), // returns 409 CONFLICT if headVersion !== baseVersion
  message: z.string().max(500).optional(),
});
```

### 3.4 `POST /api/v1/artifacts/:id/revert` & `POST /api/v1/artifacts/:id/publish`

```ts
export const RevertArtifactInputSchema = z.object({
  targetVersion: z.number().int().positive(),
  message: z.string().max(500).optional(),
});

export const PublishArtifactInputSchema = z.object({
  visibility: ArtifactVisibilitySchema,
  slug: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{2,63}$/)
    .nullable()
    .optional(),
  password: z.string().min(4).max(128).nullable().optional(), // null clears password
  expiresAt: z.string().datetime().nullable().optional(),
  allowFork: z.boolean().optional(),
});
```

### 3.5 `POST /api/v1/artifacts/validate` & `POST /api/v1/artifacts/:id/inspect`

```ts
export const DiagnosticSchema = z.object({
  severity: z.enum(["error", "warning", "info"]),
  code: z.string(),
  message: z.string(),
  path: z.string().optional(),
  line: z.number().int().positive().optional(),
  column: z.number().int().positive().optional(),
});

export const ValidateArtifactInputSchema = z.object({
  type: ArtifactMimeTypeSchema,
  content: z.string().optional(),
  files: z.array(VfsFileSchema).optional(),
  entryPath: z.string().optional(),
});

export const ValidateArtifactResponseSchema = z.object({
  valid: z.boolean(),
  compileMs: z.number().nonnegative(),
  diagnostics: z.array(DiagnosticSchema),
  resolvedImports: z.array(
    z.object({
      specifier: z.string(),
      source: z.enum(["prebundled", "esm.sh", "vfs", "blocked"]),
    }),
  ),
});

export const InspectArtifactInputSchema = z.object({
  version: z.number().int().positive().optional(),
  viewport: z
    .object({
      width: z.number().int().min(320).max(2560).default(1280),
      height: z.number().int().min(240).max(2560).default(720),
    })
    .default({ width: 1280, height: 720 }),
  waitMs: z.number().int().min(0).max(10_000).default(1000),
  includeScreenshot: z.boolean().default(false),
  fullPage: z.boolean().default(false),
});

export const InspectArtifactResponseSchema = z.object({
  artifactId: z.string(),
  version: z.number().int().positive(),
  status: z.enum(["ok", "runtime_errors", "timeout"]),
  renderMs: z.number().nonnegative(),
  consoleErrors: z.array(z.object({ level: z.enum(["error", "warn"]), text: z.string() })),
  uncaughtErrors: z.array(z.object({ message: z.string(), stack: z.string().optional() })),
  networkFailures: z.array(z.object({ url: z.string(), reason: z.string(), isCspViolation: z.boolean() })),
  domBounds: z.object({
    hasVisibleContent: z.boolean(),
    rootWidth: z.number(),
    rootHeight: z.number(),
    scrollWidth: z.number(),
    scrollHeight: z.number(),
    overflowX: z.boolean(),
  }),
  screenshotBase64: z.string().optional(), // PNG base64 when includeScreenshot=true
});
```

### 3.6 `GET /api/v1/runtime/capabilities`

```ts
export const RuntimeCapabilitiesResponseSchema = z.object({
  apiVersion: z.string(),
  authMode: z.enum(["local", "multi-user"]),
  artifactTypes: z.array(ArtifactMimeTypeSchema),
  limits: z.object({
    maxBundleBytes: z.number().int(),
    maxFilesPerArtifact: z.number().int(),
    inspectTimeoutMs: z.number().int(),
  }),
  reactRuntime: z.object({
    reactVersion: z.string(),
    tailwindVersion: z.string(),
    prebundledPackages: z.array(z.object({ name: z.string(), version: z.string() })),
    shadcnComponents: z.array(z.string()),
    esmShAllowed: z.boolean(),
    blockedPackages: z.array(z.string()),
  }),
  inspectorAvailable: z.boolean(),
});
```

---

## 4. SSE Live Streaming Event Framing

`GET /api/v1/artifacts/:id/events` returns `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, and `Connection: keep-alive`.

- Every event carries a monotonically increasing `id:` (stream sequence ULID or `<streamId>:<seq>`) so clients can reconnect with `Last-Event-ID`.
- Server emits `: keepalive\n\n` comment frames every 15 seconds.
- Partial compilation in the client/preview is throttled to at most once every **250 ms** on `chunk.delta` / `file.upsert` bursts, keeping the last known good render visible on transient syntax errors.

```text
retry: 2000

id: 01JEX9S1:1
event: stream.start
data: {"streamId":"01JEX9S1","artifactId":"01JEX9K2","baseVersion":2,"startedAt":"2026-12-11T16:00:00.000Z"}

id: 01JEX9S1:2
event: chunk.delta
data: {"streamId":"01JEX9S1","path":"App.tsx","offset":0,"delta":"export default function App() {\n"}

id: 01JEX9S1:3
event: compile.status
data: {"streamId":"01JEX9S1","phase":"partial","ok":false,"diagnostics":[{"severity":"error","code":"SYNTAX","message":"Unexpected end of file"}]}

id: 01JEX9S1:4
event: version.committed
data: {"streamId":"01JEX9S1","artifactId":"01JEX9K2","version":3,"contentHash":"a3f1...","committedAt":"2026-12-11T16:00:02.400Z"}

id: 01JEX9S1:5
event: stream.end
data: {"streamId":"01JEX9S1","status":"committed","version":3}
```

| Event Name | Direction | Payload Purpose |
|---|---|---|
| `stream.start` | server → client | Announces active generation session for an artifact |
| `chunk.delta` | server → client | Incremental text append/patch for a VFS `path` |
| `file.upsert` | server → client | Full file created/replaced during multi-file streaming |
| `compile.status` | server → client | Debounced partial-compile diagnostic feedback |
| `version.committed` | server → client | Immutable version persisted to DB + StorageAdapter |
| `stream.error` | server → client | Terminal or recoverable stream error (`code`, `message`) |
| `stream.end` | server → client | Closes stream (`status`: `"committed"` \| `"aborted"` \| `"error"`) |
