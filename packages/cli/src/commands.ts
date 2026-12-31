import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  watch,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  type ArtifactAssetMimeType,
  type ArtifactMimeType,
  type ArtiManifest,
  artifactAssetMimeTypeForPath,
  artiManifestSchema,
  DEFAULT_ENTRYPOINTS,
  formatViewport,
  isArtifactMimeType,
  MAX_ARTIFACT_ASSET_BYTES,
  MAX_ARTIFACT_ASSET_UPLOAD_BYTES,
  MAX_ARTIFACT_ASSETS_PER_UPLOAD,
  normalizeVfsPath,
  parseViewport,
  type Visibility,
  visibilitySchema,
} from "@arti/shared";
import {
  CliApiClient,
  CliError,
  type CliExitCode,
  EXIT_AUTH_ERROR,
  EXIT_OK,
  EXIT_RUNTIME_ERROR,
  EXIT_VALIDATION_ERROR,
  type FetchFn,
} from "./client.js";
import {
  clearStoredConfig,
  loadStoredConfig,
  type ResolvedRuntimeConfig,
  redactApiKey,
  redactSensitiveText,
  resolveRuntimeConfig,
  saveStoredConfig,
} from "./config.js";
import {
  buildMcpClientConfig,
  isMcpClient,
  isMcpTransport,
  MCP_CLIENTS,
  type McpClient,
  type McpTransport,
  mergeMcpConfigFile,
  resolveDefaultMcpConfigPath,
} from "./mcp-config.js";

export const CLI_VERSION = "0.0.1" as const;

export interface CliIo {
  readonly stdout?: ((chunk: string) => void) | undefined;
  readonly stderr?: ((chunk: string) => void) | undefined;
  readonly stdin?: string | (() => Promise<string>) | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly cwd?: string | undefined;
  readonly fetchFn?: FetchFn | undefined;
  readonly configPath?: string | undefined;
  readonly openUrl?: ((url: string) => Promise<void> | void) | undefined;
  readonly devSignal?: AbortSignal | undefined;
  readonly devDebounceMs?: number | undefined;
}

interface ParsedArgv {
  readonly positionals: readonly string[];
  readonly flags: ReadonlyMap<string, readonly string[]>;
  readonly booleans: ReadonlySet<string>;
}

const VALUE_FLAGS = new Set([
  "url",
  "api-url",
  "api-key",
  "token",
  "config",
  "title",
  "type",
  "mime-type",
  "entrypoint",
  "entry",
  "visibility",
  "tag",
  "message",
  "change-summary",
  "version",
  "to",
  "base-version",
  "slug",
  "viewport",
  "wait-ms",
  "save-screenshot",
  "screenshot",
  "client",
  "transport",
  "file",
  "out",
  "dir",
  "path",
  "id",
  "q",
  "query",
  "limit",
  "cursor",
  "sort",
  "order",
  "mcp-url",
  "name",
]);

const BOOLEAN_FLAGS = new Set([
  "json",
  "quiet",
  "verbose",
  "help",
  "stdin",
  "force",
  "yes",
  "raw",
  "include-files",
  "fail-on-error",
  "no-screenshot",
  "skip-verify",
  "no-open",
]);

const SHORT_FLAGS: Readonly<Record<string, string>> = {
  q: "quiet",
  v: "verbose",
  h: "help",
  y: "yes",
  m: "message",
  t: "type",
};

function parseArgv(argv: readonly string[]): ParsedArgv {
  const positionals: string[] = [];
  const flags = new Map<string, string[]>();
  const booleans = new Set<string>();

  const pushFlag = (name: string, value: string): void => {
    const existing = flags.get(name);
    if (existing !== undefined) {
      existing.push(value);
    } else {
      flags.set(name, [value]);
    }
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === undefined) {
      continue;
    }

    if (token === "--") {
      for (let j = i + 1; j < argv.length; j++) {
        const rest = argv[j];
        if (rest !== undefined) {
          positionals.push(rest);
        }
      }
      break;
    }

    if (token === "-" || !token.startsWith("-")) {
      positionals.push(token);
      continue;
    }

    if (token.startsWith("--")) {
      const body = token.slice(2);
      const eqIndex = body.indexOf("=");
      if (eqIndex !== -1) {
        const name = body.slice(0, eqIndex);
        const value = body.slice(eqIndex + 1);
        if (name === "write") {
          booleans.add("write");
          pushFlag("write", value);
        } else {
          pushFlag(name, value);
        }
        continue;
      }

      const name = body;
      if (name === "write") {
        booleans.add("write");
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("-")) {
          pushFlag("write", next);
          i += 1;
        }
        continue;
      }

      if (BOOLEAN_FLAGS.has(name)) {
        booleans.add(name);
        continue;
      }

      if (VALUE_FLAGS.has(name)) {
        const next = argv[i + 1];
        if (next === undefined || (next.startsWith("-") && next !== "-")) {
          throw new CliError(`Flag "--${name}" requires a value`, {
            exitCode: EXIT_VALIDATION_ERROR,
            code: "INVALID_ARGUMENTS",
          });
        }
        pushFlag(name, next);
        i += 1;
        continue;
      }

      throw new CliError(`Unknown flag "--${name}"`, {
        exitCode: EXIT_VALIDATION_ERROR,
        code: "UNKNOWN_FLAG",
      });
    }

    // Short flag like -q, -y, -m "msg"
    const shortKey = token.slice(1);
    const mapped = SHORT_FLAGS[shortKey];
    if (mapped === undefined) {
      throw new CliError(`Unknown flag "${token}"`, {
        exitCode: EXIT_VALIDATION_ERROR,
        code: "UNKNOWN_FLAG",
      });
    }

    if (BOOLEAN_FLAGS.has(mapped)) {
      booleans.add(mapped);
    } else {
      const next = argv[i + 1];
      if (next === undefined || (next.startsWith("-") && next !== "-")) {
        throw new CliError(`Flag "${token}" requires a value`, {
          exitCode: EXIT_VALIDATION_ERROR,
          code: "INVALID_ARGUMENTS",
        });
      }
      pushFlag(mapped, next);
      i += 1;
    }
  }

  return { positionals, flags, booleans };
}

function getFlag(parsed: ParsedArgv, ...names: readonly string[]): string | undefined {
  for (const name of names) {
    const values = parsed.flags.get(name);
    if (values !== undefined && values.length > 0) {
      return values[values.length - 1];
    }
  }
  return undefined;
}

function getAllFlags(parsed: ParsedArgv, name: string): readonly string[] {
  return parsed.flags.get(name) ?? [];
}

function hasFlag(parsed: ParsedArgv, name: string): boolean {
  return parsed.booleans.has(name) || parsed.flags.has(name);
}

const MIME_ALIASES: Readonly<Record<string, ArtifactMimeType>> = {
  react: "application/vnd.arti.react",
  "react-tsx": "application/vnd.arti.react",
  tsx: "application/vnd.arti.react",
  html: "text/html",
  svg: "image/svg+xml",
  mermaid: "text/vnd.mermaid",
  markdown: "text/markdown",
  md: "text/markdown",
  mdx: "text/mdx",
  code: "text/code",
  csv: "text/csv",
  json: "application/json",
  "vega-lite": "application/vnd.arti.vega-lite",
  vegalite: "application/vnd.arti.vega-lite",
  slides: "text/vnd.slides",
};

export function resolveMimeTypeInput(raw: string): ArtifactMimeType {
  const trimmed = raw.trim().toLowerCase();
  if (isArtifactMimeType(trimmed)) {
    return trimmed;
  }
  const alias = MIME_ALIASES[trimmed];
  if (alias !== undefined) {
    return alias;
  }
  throw new CliError(`Unsupported artifact MIME type "${raw}"`, {
    exitCode: EXIT_VALIDATION_ERROR,
    code: "INVALID_MIME_TYPE",
  });
}

export function inferMimeTypeFromFilename(filePath: string): ArtifactMimeType {
  const lower = path.basename(filePath).toLowerCase();
  if (lower.endsWith(".vl.json")) {
    return "application/vnd.arti.vega-lite";
  }
  if (lower.endsWith(".slides.md")) {
    return "text/vnd.slides";
  }
  const ext = path.extname(lower);
  switch (ext) {
    case ".tsx":
    case ".jsx":
      return "application/vnd.arti.react";
    case ".html":
    case ".htm":
      return "text/html";
    case ".svg":
      return "image/svg+xml";
    case ".mmd":
    case ".mermaid":
      return "text/vnd.mermaid";
    case ".md":
    case ".markdown":
      return "text/markdown";
    case ".mdx":
      return "text/mdx";
    case ".csv":
    case ".tsv":
      return "text/csv";
    case ".json":
      return "application/json";
    default:
      return "text/code";
  }
}

function starterContentForMimeType(mimeType: ArtifactMimeType, title: string): string {
  switch (mimeType) {
    case "application/vnd.arti.react":
      return `import { useState } from "react";

export default function App() {
  const [count, setCount] = useState(0);

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center justify-center p-8 gap-4">
      <h1 className="text-3xl font-bold">${title}</h1>
      <p className="text-slate-400">Built with Arti</p>
      <button
        type="button"
        onClick={() => setCount((c) => c + 1)}
        className="px-4 py-2 rounded-lg bg-sky-500 text-slate-950 font-semibold hover:bg-sky-400"
      >
        Count: {count}
      </button>
    </main>
  );
}
`;
    case "text/html":
      return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
  </head>
  <body>
    <h1>${title}</h1>
  </body>
</html>
`;
    case "image/svg+xml":
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 120" width="320" height="120">
  <rect width="320" height="120" rx="16" fill="#0f172a" />
  <text x="160" y="68" text-anchor="middle" fill="#f8fafc" font-family="sans-serif" font-size="20">${title}</text>
</svg>
`;
    case "text/vnd.mermaid":
      return `flowchart TD
  A[${title}] --> B[Validate]
  B --> C[Publish]
`;
    case "text/markdown":
      return `# ${title}\n\nCreated with \`arti init\`.\n`;
    case "text/mdx":
      return `# ${title}\n\nInteractive MDX document created with \`arti init\`.\n`;
    case "text/csv":
      return `label,value\nAlpha,10\nBeta,25\nGamma,42\n`;
    case "application/json":
      return `${JSON.stringify({ title, items: [1, 2, 3] }, null, 2)}\n`;
    case "application/vnd.arti.vega-lite":
      return `${JSON.stringify(
        {
          $schema: "https://vega.github.io/schema/vega-lite/v5.json",
          description: title,
          data: {
            values: [
              { category: "A", value: 28 },
              { category: "B", value: 55 },
              { category: "C", value: 43 },
            ],
          },
          mark: "bar",
          encoding: {
            x: { field: "category", type: "nominal" },
            y: { field: "value", type: "quantitative" },
          },
        },
        null,
        2,
      )}\n`;
    case "text/vnd.slides":
      return `# ${title}\n\nSubtitle\n\n---\n\n## Slide 2\n\n- Key point one\n- Key point two\n`;
    case "text/code":
      return `export function greet(name: string): string {\n  return \`Hello, \${name}!\`;\n}\n`;
  }
}

const IGNORED_PROJECT_ENTRIES = new Set(["arti.json", "node_modules", ".git", ".DS_Store", "dist"]);

interface ProjectFiles {
  readonly files: Record<string, string>;
  /** Raster images, which cannot be sent as text and need `arti upload`. */
  readonly assetPaths: string[];
}

function collectDirectoryFiles(rootDir: string, currentDir: string = rootDir): ProjectFiles {
  const files: Record<string, string> = {};
  const assetPaths: string[] = [];
  const entries = readdirSync(currentDir, { withFileTypes: true });

  for (const entry of entries) {
    if (IGNORED_PROJECT_ENTRIES.has(entry.name) || entry.name.startsWith(".")) {
      continue;
    }
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      const nested = collectDirectoryFiles(rootDir, fullPath);
      Object.assign(files, nested.files);
      assetPaths.push(...nested.assetPaths);
    } else if (entry.isFile()) {
      const relPosix = path.relative(rootDir, fullPath).split(path.sep).join("/");
      const normalized = normalizeVfsPath(relPosix);
      if (artifactAssetMimeTypeForPath(normalized) !== null) {
        assetPaths.push(normalized);
      } else {
        files[normalized] = readFileSync(fullPath, "utf8");
      }
    }
  }

  return { files, assetPaths };
}

function quoteShellArg(value: string): string {
  const safe = value.startsWith("-") ? `./${value}` : value;
  return /^[\w./-]+$/.test(safe) ? safe : `'${safe.replaceAll("'", `'\\''`)}'`;
}

/** Names the images a text push left out and the commands that upload them to the same paths. */
function formatSkippedAssetsWarning(
  artifactId: string,
  assetPaths: readonly string[],
  rootDir: string,
  cwd: string,
): string {
  const byDirectory = new Map<string, string[]>();
  for (const assetPath of assetPaths) {
    const directory = path.posix.dirname(assetPath);
    byDirectory.set(directory, [...(byDirectory.get(directory) ?? []), assetPath]);
  }

  const lines = [
    `Warning: skipped ${assetPaths.length} image(s), which cannot be sent as text. Upload new or changed images with:`,
  ];
  for (const [directory, paths] of byDirectory) {
    for (let i = 0; i < paths.length; i += MAX_ARTIFACT_ASSETS_PER_UPLOAD) {
      const localPaths = paths
        .slice(i, i + MAX_ARTIFACT_ASSETS_PER_UPLOAD)
        .map((assetPath) => quoteShellArg(path.relative(cwd, path.join(rootDir, assetPath))));
      lines.push(
        `  arti upload ${artifactId} ${localPaths.join(" ")} --dir ${quoteShellArg(directory)}`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}

function parseAssetPath(rawPath: string): {
  readonly assetPath: string;
  readonly mimeType: ArtifactAssetMimeType;
} {
  const fail = (reason: string): never => {
    throw new CliError(`Cannot upload to "${rawPath}": ${reason}`, {
      exitCode: EXIT_VALIDATION_ERROR,
      code: "INVALID_ASSET_PATH",
    });
  };
  let assetPath: string;
  try {
    assetPath = normalizeVfsPath(rawPath);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
  const mimeType =
    artifactAssetMimeTypeForPath(assetPath) ??
    fail("only .png, .jpg, .jpeg, .gif, .webp, and .avif images can be uploaded");
  return { assetPath, mimeType };
}

function assertTextSource(filePath: string): void {
  if (artifactAssetMimeTypeForPath(filePath) !== null) {
    throw new CliError(
      `"${filePath}" is an image and cannot be sent as text. Use "arti upload <id> <file>" on an existing artifact.`,
      { exitCode: EXIT_VALIDATION_ERROR, code: "BINARY_FILE" },
    );
  }
}

function loadManifest(dir: string): {
  readonly manifestPath: string;
  readonly manifest: ArtiManifest;
} {
  const manifestPath = path.join(dir, "arti.json");
  if (!existsSync(manifestPath)) {
    throw new CliError(
      `Manifest not found at "${manifestPath}". Run "arti init" or pass a file path.`,
      {
        exitCode: EXIT_VALIDATION_ERROR,
        code: "MANIFEST_NOT_FOUND",
      },
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    throw new CliError(
      `Invalid JSON in "${manifestPath}": ${error instanceof Error ? error.message : String(error)}`,
      {
        exitCode: EXIT_VALIDATION_ERROR,
        code: "INVALID_MANIFEST",
      },
    );
  }

  const parsed = artiManifestSchema.safeParse(parsedJson);
  if (!parsed.success) {
    throw new CliError(`Invalid arti.json manifest: ${parsed.error.message}`, {
      exitCode: EXIT_VALIDATION_ERROR,
      code: "INVALID_MANIFEST",
      details: parsed.error.issues,
    });
  }

  return { manifestPath, manifest: parsed.data };
}

function saveManifest(manifestPath: string, manifest: ArtiManifest): void {
  const validated = artiManifestSchema.parse(manifest);
  writeFileSync(manifestPath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
}

function deriveWebUrl(apiUrl: string, configuredWebUrl?: string): string {
  if (configuredWebUrl !== undefined && configuredWebUrl.length > 0) {
    return configuredWebUrl.replace(/\/+$/, "");
  }
  try {
    const parsed = new URL(apiUrl);
    if (parsed.port === "4000") {
      parsed.port = "3000";
      parsed.pathname = "";
      return parsed.toString().replace(/\/+$/, "");
    }
  } catch {
    // fall through
  }
  return apiUrl.replace(/\/+$/, "");
}

async function readStdin(io: CliIo): Promise<string> {
  if (typeof io.stdin === "string") {
    return io.stdin;
  }
  if (typeof io.stdin === "function") {
    return io.stdin();
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function openUrlInBrowser(url: string): Promise<void> {
  const command =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];

  await new Promise<void>((resolve, reject) => {
    execFile(command, args, (error) => {
      if (error !== null) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

function resolveArtifactIdFromArgOrManifest(argId: string | undefined, cwd: string): string {
  if (argId !== undefined && argId.trim().length > 0) {
    return argId.trim();
  }
  const { manifest } = loadManifest(cwd);
  if (manifest.artifactId === undefined) {
    throw new CliError(
      'No artifact ID provided and "arti.json" does not have an "artifactId". Run "arti create" first or pass <id>.',
      {
        exitCode: EXIT_VALIDATION_ERROR,
        code: "MISSING_ARTIFACT_ID",
      },
    );
  }
  return manifest.artifactId;
}

function parseOptionalVisibility(raw: string | undefined): Visibility | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const parsed = visibilitySchema.safeParse(raw);
  if (!parsed.success) {
    throw new CliError(`Invalid visibility "${raw}". Expected private, unlisted, or public.`, {
      exitCode: EXIT_VALIDATION_ERROR,
      code: "INVALID_VISIBILITY",
    });
  }
  return parsed.data;
}

function buildHelpText(): string {
  return [
    `arti ${CLI_VERSION} — CLI for the Arti artifact platform`,
    "",
    "Usage: arti <command> [args] [flags]",
    "",
    "Commands:",
    "  init [dir]                 Scaffold arti.json and starter artifact file",
    "  login                      Save API URL and API key to config (0600)",
    "  logout                     Remove stored CLI credentials",
    "  whoami                     Show authenticated principal and scopes",
    "  config [show|set|path]     Inspect or update stored CLI configuration",
    "  create [file|-]            Create a new artifact from file, arti.json, or --stdin",
    "  push [id] [file]           Push a new immutable version",
    "  upload <id> <file...>      Upload images (--dir assets, or --path for one file)",
    "  pull <id> [dir]            Download an artifact version and arti.json locally",
    "  list                       List workspace artifacts",
    "  get <id>                   Fetch artifact metadata or raw entrypoint content",
    "  revert <id> <version>      Restore a prior version as a new head version",
    "  publish [id]               Publish an artifact (public or unlisted)",
    "  fork <id>                  Fork an artifact into a new artifact",
    "  delete <id>                Soft-delete an artifact",
    "  validate [file|-]          Validate/compile artifact files (exit 2 on errors)",
    "  inspect [id]               Run headless inspection and optionally save screenshot",
    "  dev [id]                   Watch local files and stream live updates",
    "  open [id]                  Open artifact in Arti Studio",
    "  mcp-config                 Generate or merge MCP client configuration",
    "",
    "Global flags:",
    "  --url, --api-url <url>     API base URL (env: ARTI_API_URL)",
    "  --api-key, --token <key>   Bearer API key (env: ARTI_API_KEY)",
    "  --config <path>            Custom config file path (env: ARTI_CONFIG)",
    "  --json                     Output single valid JSON document on stdout",
    "  -q, --quiet                Minimal output",
    "  -v, --verbose              Verbose diagnostics on stderr",
  ].join("\n");
}

export async function runCli(argv: readonly string[], io: CliIo = {}): Promise<CliExitCode> {
  const env = io.env ?? process.env;
  const cwd = io.cwd ?? process.cwd();
  const writeStdout =
    io.stdout ??
    ((chunk: string) => {
      process.stdout.write(chunk);
    });
  const writeStderr =
    io.stderr ??
    ((chunk: string) => {
      process.stderr.write(chunk);
    });

  let jsonMode = env.ARTI_JSON === "1" || env.ARTI_JSON === "true";
  let runtimeConfig: ResolvedRuntimeConfig | undefined;

  const emitJson = (payload: unknown): void => {
    writeStdout(`${JSON.stringify(payload, null, 2)}\n`);
  };

  try {
    const parsed = parseArgv(argv);
    if (hasFlag(parsed, "json")) {
      jsonMode = true;
    }
    const quiet = hasFlag(parsed, "quiet");
    const verbose = hasFlag(parsed, "verbose");

    const command = parsed.positionals[0];
    const args = parsed.positionals.slice(1);

    if (command === undefined || hasFlag(parsed, "help") || command === "help") {
      const help = buildHelpText();
      if (jsonMode) {
        emitJson({ ok: true, data: { version: CLI_VERSION, help } });
      } else {
        writeStdout(`${help}\n`);
      }
      return EXIT_OK;
    }

    const resolveConfig = (): ResolvedRuntimeConfig => {
      if (runtimeConfig === undefined) {
        runtimeConfig = resolveRuntimeConfig(
          {
            url: getFlag(parsed, "url", "api-url"),
            apiKey: getFlag(parsed, "api-key", "token"),
            configPath: getFlag(parsed, "config") ?? io.configPath,
          },
          env,
          io.configPath,
        );
      }
      return runtimeConfig;
    };

    const createClient = (): CliApiClient => {
      const cfg = resolveConfig();
      if (verbose && !quiet) {
        const keyDisplay = cfg.apiKey !== undefined ? redactApiKey(cfg.apiKey) : "(none)";
        writeStderr(`[arti] apiUrl=${cfg.apiUrl} apiKey=${keyDisplay}\n`);
      }
      return new CliApiClient({
        apiUrl: cfg.apiUrl,
        apiKey: cfg.apiKey,
        fetchFn: io.fetchFn,
      });
    };

    switch (command) {
      case "init": {
        const targetDir = args[0] !== undefined ? path.resolve(cwd, args[0]) : cwd;
        const mimeType = resolveMimeTypeInput(
          getFlag(parsed, "type", "mime-type") ?? "application/vnd.arti.react",
        );
        const title = getFlag(parsed, "title") ?? (path.basename(targetDir) || "Untitled Artifact");
        const entrypoint = normalizeVfsPath(
          getFlag(parsed, "entrypoint", "entry") ?? DEFAULT_ENTRYPOINTS[mimeType],
        );
        const visibility = parseOptionalVisibility(getFlag(parsed, "visibility"));
        const tags = getAllFlags(parsed, "tag");
        const force = hasFlag(parsed, "force");

        const manifestPath = path.join(targetDir, "arti.json");
        const entrypointPath = path.join(targetDir, entrypoint);

        if (existsSync(manifestPath) && !force) {
          throw new CliError(`"${manifestPath}" already exists. Use --force to overwrite.`, {
            exitCode: EXIT_VALIDATION_ERROR,
            code: "ALREADY_EXISTS",
          });
        }

        const manifest: ArtiManifest = artiManifestSchema.parse({
          title,
          mimeType,
          entrypoint,
          ...(visibility !== undefined ? { visibility } : {}),
          ...(tags.length > 0 ? { tags: [...tags] } : {}),
        });

        mkdirSync(path.dirname(entrypointPath), { recursive: true });
        if (!existsSync(entrypointPath) || force) {
          writeFileSync(entrypointPath, starterContentForMimeType(mimeType, title), "utf8");
        }
        saveManifest(manifestPath, manifest);

        if (jsonMode) {
          emitJson({ ok: true, data: { manifestPath, entrypointPath, manifest } });
        } else if (quiet) {
          writeStdout(`${manifestPath}\n`);
        } else {
          writeStdout(`Initialized Arti project in ${targetDir}\n`);
          writeStdout(`  Manifest:   ${manifestPath}\n`);
          writeStdout(`  Entrypoint: ${entrypointPath}\n`);
        }
        return EXIT_OK;
      }

      case "login": {
        const cfg = resolveConfig();
        const urlFlag = getFlag(parsed, "url", "api-url");
        const keyFlag = getFlag(parsed, "api-key", "token");
        const apiUrl = urlFlag ?? cfg.apiUrl;
        const apiKey = keyFlag ?? cfg.apiKey;

        const client = new CliApiClient({
          apiUrl,
          apiKey,
          fetchFn: io.fetchFn,
        });

        let me: Awaited<ReturnType<CliApiClient["getMe"]>> | undefined;
        if (!hasFlag(parsed, "skip-verify")) {
          me = await client.getMe();
        }

        const existing = loadStoredConfig(cfg.configPath);
        saveStoredConfig(
          {
            ...existing,
            apiUrl,
            ...(apiKey !== undefined ? { apiKey } : {}),
          },
          cfg.configPath,
        );

        const redacted = apiKey !== undefined ? redactApiKey(apiKey) : null;
        if (jsonMode) {
          emitJson({
            ok: true,
            data: {
              apiUrl,
              apiKey: redacted,
              configPath: cfg.configPath,
              ...(me !== undefined ? { user: me.user, mode: me.mode, scopes: me.scopes } : {}),
            },
          });
        } else if (!quiet) {
          writeStdout(`Saved credentials to ${cfg.configPath}\n`);
          writeStdout(`  API URL: ${apiUrl}\n`);
          writeStdout(`  API Key: ${redacted ?? "(none)"}\n`);
        }
        return EXIT_OK;
      }

      case "logout": {
        const cfg = resolveConfig();
        const removed = clearStoredConfig(cfg.configPath);
        if (jsonMode) {
          emitJson({ ok: true, data: { removed, configPath: cfg.configPath } });
        } else if (!quiet) {
          writeStdout(
            removed
              ? `Cleared credentials at ${cfg.configPath}\n`
              : `No stored credentials found at ${cfg.configPath}\n`,
          );
        }
        return EXIT_OK;
      }

      case "whoami": {
        const cfg = resolveConfig();
        const client = createClient();
        const me = await client.getMe();
        const redactedKey = cfg.apiKey !== undefined ? redactApiKey(cfg.apiKey) : null;

        if (jsonMode) {
          emitJson({
            ok: true,
            data: {
              ...me,
              apiUrl: cfg.apiUrl,
              apiKey: redactedKey,
            },
          });
        } else if (quiet) {
          writeStdout(`${me.user.email}\n`);
        } else {
          writeStdout(`User:    ${me.user.name} <${me.user.email}>\n`);
          writeStdout(`Mode:    ${me.mode}\n`);
          writeStdout(`API URL: ${cfg.apiUrl}\n`);
          writeStdout(`API Key: ${redactedKey ?? "(none)"}\n`);
          writeStdout(`Scopes:  ${me.scopes.join(", ")}\n`);
        }
        return EXIT_OK;
      }

      case "config": {
        const cfg = resolveConfig();
        const sub = args[0] ?? "show";
        if (sub === "path") {
          if (jsonMode) {
            emitJson({ ok: true, data: { configPath: cfg.configPath } });
          } else {
            writeStdout(`${cfg.configPath}\n`);
          }
          return EXIT_OK;
        }
        if (sub === "set") {
          const key = args[1];
          const value = args[2];
          if (key === undefined || value === undefined) {
            throw new CliError("Usage: arti config set <apiUrl|apiKey|webUrl|mcpUrl> <value>", {
              exitCode: EXIT_VALIDATION_ERROR,
              code: "INVALID_ARGUMENTS",
            });
          }
          const stored = loadStoredConfig(cfg.configPath);
          const updated = { ...stored };
          if (key === "apiUrl" || key === "url") {
            updated.apiUrl = value;
          } else if (key === "apiKey" || key === "key") {
            updated.apiKey = value;
          } else if (key === "webUrl") {
            updated.webUrl = value;
          } else if (key === "mcpUrl") {
            updated.mcpUrl = value;
          } else {
            throw new CliError(`Unknown config key "${key}"`, {
              exitCode: EXIT_VALIDATION_ERROR,
              code: "INVALID_CONFIG_KEY",
            });
          }
          saveStoredConfig(updated, cfg.configPath);
          if (jsonMode) {
            emitJson({
              ok: true,
              data: {
                configPath: cfg.configPath,
                updatedKey: key,
                value: key === "apiKey" || key === "key" ? redactApiKey(value) : value,
              },
            });
          } else if (!quiet) {
            const display = key === "apiKey" || key === "key" ? redactApiKey(value) : value;
            writeStdout(`Set ${key} = ${display}\n`);
          }
          return EXIT_OK;
        }

        const sanitized = {
          apiUrl: cfg.apiUrl,
          apiUrlSource: cfg.apiUrlSource,
          apiKey: cfg.apiKey !== undefined ? redactApiKey(cfg.apiKey) : null,
          apiKeySource: cfg.apiKeySource,
          webUrl: cfg.webUrl ?? null,
          mcpUrl: cfg.mcpUrl ?? null,
          configPath: cfg.configPath,
        };
        if (jsonMode) {
          emitJson({ ok: true, data: sanitized });
        } else {
          writeStdout(`Config:  ${sanitized.configPath}\n`);
          writeStdout(`API URL: ${sanitized.apiUrl} (${sanitized.apiUrlSource})\n`);
          writeStdout(`API Key: ${sanitized.apiKey ?? "(none)"} (${sanitized.apiKeySource})\n`);
        }
        return EXIT_OK;
      }

      case "create": {
        const client = createClient();
        const fileArg = args[0];
        const useStdin = hasFlag(parsed, "stdin") || fileArg === "-";
        const titleFlag = getFlag(parsed, "title");
        const typeFlag = getFlag(parsed, "type", "mime-type");
        const entrypointFlag = getFlag(parsed, "entrypoint", "entry");
        const visibilityFlag = parseOptionalVisibility(getFlag(parsed, "visibility"));
        const tagFlags = getAllFlags(parsed, "tag");
        const changeSummary = getFlag(parsed, "message", "change-summary");
        const dirFlag = getFlag(parsed, "dir");

        let title: string;
        let mimeType: ArtifactMimeType;
        let entrypoint: string | undefined;
        let content: string | undefined;
        let files: Record<string, string> | undefined;
        let visibility: Visibility | undefined = visibilityFlag;
        let skippedAssets: { readonly rootDir: string; readonly paths: string[] } | undefined;
        let tags: string[] | undefined = tagFlags.length > 0 ? [...tagFlags] : undefined;
        let manifestToUpdate:
          | { readonly path: string; readonly manifest: ArtiManifest }
          | undefined;

        if (useStdin) {
          if (typeFlag === undefined) {
            throw new CliError('Flag "--type" is required when reading from --stdin', {
              exitCode: EXIT_VALIDATION_ERROR,
              code: "MISSING_MIME_TYPE",
            });
          }
          mimeType = resolveMimeTypeInput(typeFlag);
          title = titleFlag ?? "Untitled Artifact";
          entrypoint = entrypointFlag ?? DEFAULT_ENTRYPOINTS[mimeType];
          content = await readStdin(io);
        } else if (dirFlag !== undefined) {
          const resolvedDir = path.resolve(cwd, dirFlag);
          const collected = collectDirectoryFiles(resolvedDir);
          files = collected.files;
          skippedAssets = { rootDir: resolvedDir, paths: collected.assetPaths };
          if (Object.keys(files).length === 0) {
            throw new CliError(`Directory "${resolvedDir}" contains no text files`, {
              exitCode: EXIT_VALIDATION_ERROR,
              code: "EMPTY_DIRECTORY",
            });
          }
          const firstFile = Object.keys(files)[0] ?? "App.tsx";
          entrypoint = entrypointFlag ?? firstFile;
          mimeType =
            typeFlag !== undefined
              ? resolveMimeTypeInput(typeFlag)
              : inferMimeTypeFromFilename(entrypoint);
          title = titleFlag ?? path.basename(resolvedDir);
        } else if (fileArg !== undefined) {
          const resolvedFile = path.resolve(cwd, fileArg);
          if (!existsSync(resolvedFile)) {
            throw new CliError(`File not found: "${resolvedFile}"`, {
              exitCode: EXIT_VALIDATION_ERROR,
              code: "FILE_NOT_FOUND",
            });
          }
          if (path.basename(resolvedFile) === "arti.json") {
            const manifestDir = path.dirname(resolvedFile);
            const loaded = loadManifest(manifestDir);
            manifestToUpdate = { path: loaded.manifestPath, manifest: loaded.manifest };
            title = titleFlag ?? loaded.manifest.title;
            mimeType =
              typeFlag !== undefined ? resolveMimeTypeInput(typeFlag) : loaded.manifest.mimeType;
            entrypoint = entrypointFlag ?? loaded.manifest.entrypoint;
            visibility = visibility ?? loaded.manifest.visibility;
            tags = tags ?? loaded.manifest.tags;
            const collected = collectDirectoryFiles(manifestDir);
            files = collected.files;
            skippedAssets = { rootDir: manifestDir, paths: collected.assetPaths };
          } else {
            assertTextSource(resolvedFile);
            content = readFileSync(resolvedFile, "utf8");
            mimeType =
              typeFlag !== undefined
                ? resolveMimeTypeInput(typeFlag)
                : inferMimeTypeFromFilename(resolvedFile);
            entrypoint = entrypointFlag ?? path.basename(resolvedFile);
            title = titleFlag ?? path.basename(resolvedFile, path.extname(resolvedFile));
          }
        } else {
          const loaded = loadManifest(cwd);
          manifestToUpdate = { path: loaded.manifestPath, manifest: loaded.manifest };
          title = titleFlag ?? loaded.manifest.title;
          mimeType =
            typeFlag !== undefined ? resolveMimeTypeInput(typeFlag) : loaded.manifest.mimeType;
          entrypoint = entrypointFlag ?? loaded.manifest.entrypoint;
          visibility = visibility ?? loaded.manifest.visibility;
          tags = tags ?? loaded.manifest.tags;
          const collected = collectDirectoryFiles(cwd);
          files = collected.files;
          skippedAssets = { rootDir: cwd, paths: collected.assetPaths };
        }

        const created = await client.createArtifact({
          title,
          mimeType,
          ...(entrypoint !== undefined ? { entrypoint } : {}),
          ...(visibility !== undefined ? { visibility } : {}),
          ...(tags !== undefined && tags.length > 0 ? { tags } : {}),
          ...(changeSummary !== undefined ? { changeSummary } : {}),
          ...(files !== undefined ? { files } : { content: content ?? "" }),
        });

        if (manifestToUpdate !== undefined) {
          saveManifest(manifestToUpdate.path, {
            ...manifestToUpdate.manifest,
            artifactId: created.artifact.id,
          });
        }
        if (skippedAssets !== undefined && skippedAssets.paths.length > 0) {
          writeStderr(
            formatSkippedAssetsWarning(
              created.artifact.id,
              skippedAssets.paths,
              skippedAssets.rootDir,
              cwd,
            ),
          );
        }

        if (jsonMode) {
          emitJson({ ok: true, data: created });
        } else if (quiet) {
          writeStdout(`${created.artifact.id}\n`);
        } else {
          writeStdout(
            `Created artifact ${created.artifact.id} (v${created.latestVersion.versionNumber}) — ${created.artifact.title}\n`,
          );
        }
        return EXIT_OK;
      }

      case "push": {
        const client = createClient();
        const idFlag = getFlag(parsed, "id");
        const fileFlag = getFlag(parsed, "file");
        const changeSummary = getFlag(parsed, "message", "change-summary");
        const baseVersionRaw = getFlag(parsed, "base-version");
        const baseVersion =
          baseVersionRaw !== undefined ? Number.parseInt(baseVersionRaw, 10) : undefined;
        if (baseVersion !== undefined && (!Number.isInteger(baseVersion) || baseVersion < 1)) {
          throw new CliError(`Invalid --base-version "${baseVersionRaw}"`, {
            exitCode: EXIT_VALIDATION_ERROR,
            code: "INVALID_ARGUMENTS",
          });
        }

        let artifactId = idFlag ?? args[0];
        const filePath = fileFlag ?? args[1];
        let entrypoint: string | undefined = getFlag(parsed, "entrypoint", "entry");
        let files: Record<string, string> | undefined;
        let assetPaths: readonly string[] = [];
        let content: string | undefined;

        if (artifactId === undefined) {
          const loaded = loadManifest(cwd);
          if (loaded.manifest.artifactId === undefined) {
            throw new CliError(
              'Manifest "arti.json" has no "artifactId". Run "arti create" first.',
              {
                exitCode: EXIT_VALIDATION_ERROR,
                code: "MISSING_ARTIFACT_ID",
              },
            );
          }
          artifactId = loaded.manifest.artifactId;
          entrypoint = entrypoint ?? loaded.manifest.entrypoint;
          ({ files, assetPaths } = collectDirectoryFiles(cwd));
        } else if (filePath !== undefined) {
          const resolved = path.resolve(cwd, filePath);
          if (!existsSync(resolved)) {
            throw new CliError(`File not found: "${resolved}"`, {
              exitCode: EXIT_VALIDATION_ERROR,
              code: "FILE_NOT_FOUND",
            });
          }
          assertTextSource(resolved);
          content = readFileSync(resolved, "utf8");
          entrypoint = entrypoint ?? path.basename(resolved);
        } else if (existsSync(path.join(cwd, "arti.json"))) {
          const loaded = loadManifest(cwd);
          entrypoint = entrypoint ?? loaded.manifest.entrypoint;
          ({ files, assetPaths } = collectDirectoryFiles(cwd));
        } else {
          throw new CliError("Provide a file path or run inside a directory with arti.json", {
            exitCode: EXIT_VALIDATION_ERROR,
            code: "MISSING_INPUT",
          });
        }

        const versionDetail = await client.createVersion(
          artifactId,
          {
            ...(baseVersion !== undefined ? { baseVersion } : {}),
            ...(changeSummary !== undefined ? { changeSummary } : {}),
            ...(entrypoint !== undefined ? { entrypoint } : {}),
            ...(files !== undefined ? { files } : { content: content ?? "" }),
          },
          baseVersion !== undefined ? { ifMatch: baseVersion } : undefined,
        );
        if (assetPaths.length > 0) {
          writeStderr(formatSkippedAssetsWarning(artifactId, assetPaths, cwd, cwd));
        }

        if (jsonMode) {
          emitJson({ ok: true, data: versionDetail });
        } else if (quiet) {
          writeStdout(`${versionDetail.version.versionNumber}\n`);
        } else {
          writeStdout(
            `Pushed ${artifactId} v${versionDetail.version.versionNumber} (${versionDetail.files.length} file(s))\n`,
          );
        }
        return EXIT_OK;
      }

      case "upload": {
        const [artifactId, ...fileArgs] = args;
        const pathFlag = getFlag(parsed, "path");
        const dirFlag = getFlag(parsed, "dir");
        const changeSummary = getFlag(parsed, "message", "change-summary");
        if (
          artifactId === undefined ||
          fileArgs.length === 0 ||
          (pathFlag !== undefined && (fileArgs.length > 1 || dirFlag !== undefined))
        ) {
          throw new CliError(
            "Usage: arti upload <id> <file...> [--dir assets] [--message <m>], or arti upload <id> <file> --path <vfsPath>",
            { exitCode: EXIT_VALIDATION_ERROR, code: "INVALID_ARGUMENTS" },
          );
        }
        if (fileArgs.length > MAX_ARTIFACT_ASSETS_PER_UPLOAD) {
          throw new CliError(
            `Too many files: ${fileArgs.length}. The limit is ${MAX_ARTIFACT_ASSETS_PER_UPLOAD} per upload.`,
            { exitCode: EXIT_VALIDATION_ERROR, code: "TOO_MANY_FILES" },
          );
        }

        const seenPaths = new Set<string>();
        let totalBytes = 0;
        const sources = fileArgs.map((fileArg) => {
          const resolved = path.resolve(cwd, fileArg);
          const stats = statSync(resolved, { throwIfNoEntry: false });
          if (stats === undefined || !stats.isFile()) {
            throw new CliError(`File not found: "${resolved}"`, {
              exitCode: EXIT_VALIDATION_ERROR,
              code: "FILE_NOT_FOUND",
            });
          }

          const rawPath = pathFlag ?? path.posix.join(dirFlag ?? "assets", path.basename(resolved));
          const { assetPath, mimeType } = parseAssetPath(rawPath);
          if (seenPaths.has(assetPath.toLowerCase())) {
            throw new CliError(`More than one file would be uploaded to "${assetPath}"`, {
              exitCode: EXIT_VALIDATION_ERROR,
              code: "DUPLICATE_ASSET_PATH",
            });
          }
          seenPaths.add(assetPath.toLowerCase());

          totalBytes += stats.size;
          if (
            stats.size > MAX_ARTIFACT_ASSET_BYTES ||
            totalBytes > MAX_ARTIFACT_ASSET_UPLOAD_BYTES
          ) {
            throw new CliError(
              `"${fileArg}" exceeds the upload limit (10 MiB per file, 25 MiB per upload)`,
              { exitCode: EXIT_VALIDATION_ERROR, code: "PAYLOAD_TOO_LARGE" },
            );
          }
          return { resolved, path: assetPath, mimeType };
        });

        const client = createClient();
        const uploaded = await client.uploadAssets(
          artifactId,
          sources.map((source) => ({
            path: source.path,
            mimeType: source.mimeType,
            bytes: new Uint8Array(readFileSync(source.resolved)),
          })),
          { changeSummary },
        );

        if (jsonMode) {
          emitJson({ ok: true, data: uploaded });
        } else if (quiet) {
          writeStdout(`${uploaded.version.versionNumber}\n`);
        } else {
          writeStdout(
            `Uploaded ${uploaded.assets.length} image(s) to ${artifactId} v${uploaded.version.versionNumber}\n`,
          );
          for (const asset of uploaded.assets) {
            writeStdout(`  ${asset.path} (${asset.mimeType}, ${asset.sizeBytes} bytes)\n`);
          }
        }
        return EXIT_OK;
      }

      case "pull": {
        const artifactId = args[0];
        if (artifactId === undefined) {
          throw new CliError("Usage: arti pull <id> [dir]", {
            exitCode: EXIT_VALIDATION_ERROR,
            code: "INVALID_ARGUMENTS",
          });
        }
        const targetDir = args[1] !== undefined ? path.resolve(cwd, args[1]) : cwd;
        const versionRef = getFlag(parsed, "version") ?? "latest";
        const client = createClient();

        const detail = await client.getArtifact(artifactId, { includeFiles: true });
        const versionDetail = await client.getVersion(artifactId, versionRef);
        mkdirSync(targetDir, { recursive: true });

        const writtenFiles: string[] = [];
        for (const file of versionDetail.files) {
          const bytes = await client.getVersionFile(
            artifactId,
            versionDetail.version.versionNumber,
            file.path,
          );
          const outPath = path.join(targetDir, file.path);
          mkdirSync(path.dirname(outPath), { recursive: true });
          writeFileSync(outPath, bytes);
          writtenFiles.push(file.path);
        }

        const manifestPath = path.join(targetDir, "arti.json");
        const manifest: ArtiManifest = artiManifestSchema.parse({
          artifactId: detail.artifact.id,
          title: detail.artifact.title,
          mimeType: detail.artifact.mimeType,
          entrypoint: detail.artifact.entrypoint,
          visibility: detail.artifact.visibility,
          ...(detail.artifact.tags.length > 0 ? { tags: detail.artifact.tags } : {}),
        });
        saveManifest(manifestPath, manifest);

        if (jsonMode) {
          emitJson({
            ok: true,
            data: {
              artifact: detail.artifact,
              version: versionDetail.version,
              dir: targetDir,
              files: writtenFiles,
              manifestPath,
            },
          });
        } else if (quiet) {
          writeStdout(`${targetDir}\n`);
        } else {
          writeStdout(
            `Pulled ${artifactId} v${versionDetail.version.versionNumber} (${writtenFiles.length} file(s)) to ${targetDir}\n`,
          );
        }
        return EXIT_OK;
      }

      case "list": {
        const client = createClient();
        const limitRaw = getFlag(parsed, "limit");
        const limit = limitRaw !== undefined ? Number.parseInt(limitRaw, 10) : undefined;
        const typeFlag = getFlag(parsed, "type", "mime-type");
        const visibility = parseOptionalVisibility(getFlag(parsed, "visibility"));
        const result = await client.listArtifacts({
          q: getFlag(parsed, "q", "query"),
          mimeType: typeFlag !== undefined ? resolveMimeTypeInput(typeFlag) : undefined,
          tag: getFlag(parsed, "tag"),
          visibility,
          cursor: getFlag(parsed, "cursor"),
          limit,
        });

        if (jsonMode) {
          emitJson({ ok: true, data: result });
        } else if (quiet) {
          for (const item of result.items) {
            writeStdout(`${item.id}\n`);
          }
        } else if (result.items.length === 0) {
          writeStdout("No artifacts found.\n");
        } else {
          for (const item of result.items) {
            writeStdout(`${item.id}\t${item.mimeType}\t${item.visibility}\t${item.title}\n`);
          }
        }
        return EXIT_OK;
      }

      case "get": {
        const artifactId = resolveArtifactIdFromArgOrManifest(args[0], cwd);
        const versionRef = getFlag(parsed, "version");
        const raw = hasFlag(parsed, "raw");
        const client = createClient();

        const detail = await client.getArtifact(artifactId, { includeFiles: true });
        if (raw) {
          const targetVersion = versionRef ?? detail.latestVersion.versionNumber;
          const versionDetail =
            versionRef !== undefined
              ? await client.getVersion(artifactId, targetVersion)
              : { version: detail.latestVersion, files: detail.files ?? [] };
          const bytes = await client.getVersionFile(
            artifactId,
            versionDetail.version.versionNumber,
            detail.artifact.entrypoint,
          );
          const text = Buffer.from(bytes).toString("utf8");
          if (jsonMode) {
            emitJson({
              ok: true,
              data: {
                artifact: detail.artifact,
                version: versionDetail.version,
                content: text,
              },
            });
          } else {
            writeStdout(text);
          }
          return EXIT_OK;
        }

        if (jsonMode) {
          emitJson({ ok: true, data: detail });
        } else if (quiet) {
          writeStdout(`${detail.artifact.id}\n`);
        } else {
          writeStdout(`ID:         ${detail.artifact.id}\n`);
          writeStdout(`Title:      ${detail.artifact.title}\n`);
          writeStdout(`MIME Type:  ${detail.artifact.mimeType}\n`);
          writeStdout(`Visibility: ${detail.artifact.visibility}\n`);
          writeStdout(`Version:    v${detail.latestVersion.versionNumber}\n`);
        }
        return EXIT_OK;
      }

      case "revert": {
        const artifactId = args[0];
        const targetRaw = args[1] ?? getFlag(parsed, "to", "version");
        if (artifactId === undefined || targetRaw === undefined) {
          throw new CliError("Usage: arti revert <id> <version>", {
            exitCode: EXIT_VALIDATION_ERROR,
            code: "INVALID_ARGUMENTS",
          });
        }
        const numericVersion = /^\d+$/.test(targetRaw) ? Number.parseInt(targetRaw, 10) : targetRaw;
        const changeSummary = getFlag(parsed, "message", "change-summary");
        const client = createClient();
        const restored = await client.restoreVersion(artifactId, {
          targetVersion: numericVersion,
          ...(changeSummary !== undefined ? { changeSummary } : {}),
        });

        if (jsonMode) {
          emitJson({ ok: true, data: restored });
        } else if (quiet) {
          writeStdout(`${restored.version.versionNumber}\n`);
        } else {
          writeStdout(
            `Reverted ${artifactId} to ${targetRaw} as new v${restored.version.versionNumber}\n`,
          );
        }
        return EXIT_OK;
      }

      case "publish": {
        const artifactId = resolveArtifactIdFromArgOrManifest(args[0], cwd);
        const rawVisibility = getFlag(parsed, "visibility") ?? "public";
        if (rawVisibility !== "public" && rawVisibility !== "unlisted") {
          throw new CliError(
            `Publish visibility must be "public" or "unlisted" (received "${rawVisibility}")`,
            {
              exitCode: EXIT_VALIDATION_ERROR,
              code: "INVALID_VISIBILITY",
            },
          );
        }
        const versionFlag = getFlag(parsed, "version");
        const versionRef =
          versionFlag !== undefined && /^\d+$/.test(versionFlag)
            ? Number.parseInt(versionFlag, 10)
            : versionFlag;
        const slug = getFlag(parsed, "slug");
        const client = createClient();
        const published = await client.publishArtifact(artifactId, {
          visibility: rawVisibility,
          ...(versionRef !== undefined ? { version: versionRef } : {}),
          ...(slug !== undefined ? { slug } : {}),
        });

        if (jsonMode) {
          emitJson({ ok: true, data: published });
        } else if (quiet) {
          writeStdout(`${published.publicUrl}\n`);
        } else {
          writeStdout(`Published ${published.artifact.id} (${published.artifact.visibility})\n`);
          writeStdout(`  Public URL: ${published.publicUrl}\n`);
          writeStdout(`  Embed URL:  ${published.embedUrl}\n`);
        }
        return EXIT_OK;
      }

      case "fork": {
        const artifactId = args[0];
        if (artifactId === undefined) {
          throw new CliError("Usage: arti fork <id>", {
            exitCode: EXIT_VALIDATION_ERROR,
            code: "INVALID_ARGUMENTS",
          });
        }
        const title = getFlag(parsed, "title");
        const visibility = parseOptionalVisibility(getFlag(parsed, "visibility"));
        const versionFlag = getFlag(parsed, "version");
        const versionRef =
          versionFlag !== undefined && /^\d+$/.test(versionFlag)
            ? Number.parseInt(versionFlag, 10)
            : versionFlag;
        const client = createClient();
        const forked = await client.forkArtifact(artifactId, {
          ...(title !== undefined ? { title } : {}),
          ...(visibility !== undefined ? { visibility } : {}),
          ...(versionRef !== undefined ? { version: versionRef } : {}),
        });

        if (jsonMode) {
          emitJson({ ok: true, data: forked });
        } else if (quiet) {
          writeStdout(`${forked.artifact.id}\n`);
        } else {
          writeStdout(`Forked ${artifactId} -> ${forked.artifact.id} (${forked.artifact.title})\n`);
        }
        return EXIT_OK;
      }

      case "delete": {
        const artifactId = resolveArtifactIdFromArgOrManifest(args[0], cwd);
        const client = createClient();
        await client.deleteArtifact(artifactId);

        if (jsonMode) {
          emitJson({ ok: true, data: { deleted: true, artifactId } });
        } else if (!quiet) {
          writeStdout(`Deleted artifact ${artifactId}\n`);
        }
        return EXIT_OK;
      }

      case "validate": {
        const client = createClient();
        const fileArg = args[0];
        const useStdin = hasFlag(parsed, "stdin") || fileArg === "-";
        const typeFlag = getFlag(parsed, "type", "mime-type");
        const entrypointFlag = getFlag(parsed, "entrypoint", "entry");

        let mimeType: ArtifactMimeType;
        let entrypoint: string | undefined;
        let content: string | undefined;
        let files: Record<string, string> | undefined;
        let assetPaths: string[] = [];

        if (useStdin) {
          if (typeFlag === undefined) {
            throw new CliError('Flag "--type" is required when validating --stdin', {
              exitCode: EXIT_VALIDATION_ERROR,
              code: "MISSING_MIME_TYPE",
            });
          }
          mimeType = resolveMimeTypeInput(typeFlag);
          entrypoint = entrypointFlag ?? DEFAULT_ENTRYPOINTS[mimeType];
          content = await readStdin(io);
        } else if (fileArg !== undefined) {
          const resolved = path.resolve(cwd, fileArg);
          if (!existsSync(resolved)) {
            throw new CliError(`File not found: "${resolved}"`, {
              exitCode: EXIT_VALIDATION_ERROR,
              code: "FILE_NOT_FOUND",
            });
          }
          if (statSync(resolved).isDirectory()) {
            const loaded = loadManifest(resolved);
            mimeType =
              typeFlag !== undefined ? resolveMimeTypeInput(typeFlag) : loaded.manifest.mimeType;
            entrypoint = entrypointFlag ?? loaded.manifest.entrypoint;
            ({ files, assetPaths } = collectDirectoryFiles(resolved));
          } else {
            assertTextSource(resolved);
            content = readFileSync(resolved, "utf8");
            mimeType =
              typeFlag !== undefined
                ? resolveMimeTypeInput(typeFlag)
                : inferMimeTypeFromFilename(resolved);
            entrypoint = entrypointFlag ?? path.basename(resolved);
          }
        } else {
          const loaded = loadManifest(cwd);
          mimeType =
            typeFlag !== undefined ? resolveMimeTypeInput(typeFlag) : loaded.manifest.mimeType;
          entrypoint = entrypointFlag ?? loaded.manifest.entrypoint;
          ({ files, assetPaths } = collectDirectoryFiles(cwd));
        }

        const result = await client.validateArtifact({
          mimeType,
          ...(entrypoint !== undefined ? { entrypoint } : {}),
          ...(files !== undefined ? { files } : { content: content ?? "" }),
          ...(assetPaths.length > 0 ? { assetPaths } : {}),
        });

        if (jsonMode) {
          emitJson({
            ok: result.ok,
            data: result,
          });
        } else if (!quiet) {
          if (result.ok) {
            writeStdout(`Validation passed (${result.durationMs}ms)\n`);
          } else {
            writeStderr(`Validation failed (${result.diagnostics.length} diagnostic(s)):\n`);
          }
          for (const diag of result.diagnostics) {
            const loc = `${diag.file}:${diag.line}:${diag.column}`;
            writeStderr(`  [${diag.severity}] ${loc} ${diag.message}\n`);
          }
        }

        return result.ok ? EXIT_OK : EXIT_VALIDATION_ERROR;
      }

      case "inspect": {
        const artifactId = resolveArtifactIdFromArgOrManifest(args[0], cwd);
        const viewportRaw = getFlag(parsed, "viewport") ?? "desktop";
        const viewport = parseViewport(viewportRaw);
        if (viewport === null) {
          throw new CliError(
            `Invalid viewport "${viewportRaw}". Expected "desktop", "mobile", or WIDTHxHEIGHT from 320x240 to 3840x2160.`,
            {
              exitCode: EXIT_VALIDATION_ERROR,
              code: "INVALID_VIEWPORT",
            },
          );
        }
        const waitMsRaw = getFlag(parsed, "wait-ms");
        const waitMs = waitMsRaw !== undefined ? Number.parseInt(waitMsRaw, 10) : undefined;
        const versionFlag = getFlag(parsed, "version");
        const versionRef =
          versionFlag !== undefined && /^\d+$/.test(versionFlag)
            ? Number.parseInt(versionFlag, 10)
            : versionFlag;
        const saveScreenshotPath = getFlag(parsed, "save-screenshot", "screenshot");
        const includeScreenshot =
          !hasFlag(parsed, "no-screenshot") || saveScreenshotPath !== undefined;

        const client = createClient();
        const response = await client.inspectArtifact(artifactId, {
          viewport,
          ...(versionRef !== undefined ? { version: versionRef } : {}),
          ...(waitMs !== undefined ? { waitMs } : {}),
          includeScreenshot,
        });

        let savedScreenshot: string | null = null;
        if (saveScreenshotPath !== undefined && response.screenshotBase64 !== undefined) {
          const resolvedOut = path.resolve(cwd, saveScreenshotPath);
          mkdirSync(path.dirname(resolvedOut), { recursive: true });
          writeFileSync(resolvedOut, Buffer.from(response.screenshotBase64, "base64"));
          savedScreenshot = resolvedOut;
        }

        const failOnError = hasFlag(parsed, "fail-on-error");
        const passed = response.report.status === "passed";

        if (jsonMode) {
          emitJson({
            ok: !failOnError || passed,
            data: {
              ...response,
              ...(savedScreenshot !== null ? { savedScreenshot } : {}),
            },
          });
        } else if (!quiet) {
          writeStdout(`Inspection ${response.inspectionId}: ${response.report.status}\n`);
          writeStdout(
            `  Viewport: ${formatViewport(response.report.viewport)} (${response.report.layout.rootWidth}x${response.report.layout.rootHeight}, overflowX=${String(response.report.layout.hasHorizontalOverflow)}, blank=${String(response.report.layout.blankRender)})\n`,
          );
          if (response.report.pageErrors.length > 0) {
            writeStdout(`  Page errors: ${response.report.pageErrors.length}\n`);
          }
          if (savedScreenshot !== null) {
            writeStdout(`  Screenshot: ${savedScreenshot}\n`);
          }
        }

        return failOnError && !passed ? EXIT_VALIDATION_ERROR : EXIT_OK;
      }

      case "dev": {
        const loaded = loadManifest(cwd);
        const artifactId = args[0] ?? loaded.manifest.artifactId;
        if (artifactId === undefined) {
          throw new CliError(
            'No artifact ID provided and "arti.json" has no "artifactId". Run "arti create" first.',
            {
              exitCode: EXIT_VALIDATION_ERROR,
              code: "MISSING_ARTIFACT_ID",
            },
          );
        }

        const cfg = resolveConfig();
        const client = createClient();
        const session = await client.startStream(artifactId, {
          changeSummary: "arti dev session",
        });

        const initial = collectDirectoryFiles(cwd);
        if (initial.assetPaths.length > 0) {
          writeStderr(formatSkippedAssetsWarning(artifactId, initial.assetPaths, cwd, cwd));
        }
        for (const [vfsPath, fileContent] of Object.entries(initial.files)) {
          await client.pushStreamChunk(artifactId, session.id, {
            path: vfsPath,
            mode: "replace",
            content: fileContent,
          });
        }

        const studioUrl = `${deriveWebUrl(cfg.apiUrl, cfg.webUrl)}/a/${artifactId}`;
        if (!jsonMode && !quiet) {
          writeStdout(`Streaming live edits for ${artifactId} (session ${session.id})\n`);
          writeStdout(`  Preview: ${studioUrl}\n`);
          writeStdout("  Press Ctrl+C to finalize and commit version.\n");
        }

        const debounceMs = io.devDebounceMs ?? 150;
        let debounceTimer: ReturnType<typeof setTimeout> | undefined;
        const dirtyFiles = new Set<string>();

        const flushDirty = async (): Promise<void> => {
          const toPush = [...dirtyFiles];
          dirtyFiles.clear();
          for (const rel of toPush) {
            const fullPath = path.join(cwd, rel);
            if (!existsSync(fullPath)) {
              continue;
            }
            try {
              const stat = statSync(fullPath);
              if (!stat.isFile()) {
                continue;
              }
              const vfsPath = normalizeVfsPath(rel.split(path.sep).join("/"));
              if (artifactAssetMimeTypeForPath(vfsPath) !== null) {
                writeStderr(formatSkippedAssetsWarning(artifactId, [vfsPath], cwd, cwd));
                continue;
              }
              const fileContent = readFileSync(fullPath, "utf8");
              await client.pushStreamChunk(artifactId, session.id, {
                path: vfsPath,
                mode: "replace",
                content: fileContent,
              });
            } catch (error) {
              writeStderr(
                `[arti dev] failed pushing ${rel}: ${error instanceof Error ? error.message : String(error)}\n`,
              );
            }
          }
        };

        const watcher = watch(cwd, { recursive: false }, (_eventType, filename) => {
          if (typeof filename !== "string" || filename.length === 0) {
            return;
          }
          if (IGNORED_PROJECT_ENTRIES.has(filename) || filename.startsWith(".")) {
            return;
          }
          dirtyFiles.add(filename);
          if (debounceTimer !== undefined) {
            clearTimeout(debounceTimer);
          }
          debounceTimer = setTimeout(() => {
            void flushDirty();
          }, debounceMs);
        });

        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = (): void => {
            if (settled) {
              return;
            }
            settled = true;
            if (debounceTimer !== undefined) {
              clearTimeout(debounceTimer);
            }
            watcher.close();
            process.off("SIGINT", finish);
            process.off("SIGTERM", finish);
            resolve();
          };

          if (io.devSignal !== undefined) {
            if (io.devSignal.aborted) {
              finish();
              return;
            }
            io.devSignal.addEventListener("abort", finish, { once: true });
          }

          process.once("SIGINT", finish);
          process.once("SIGTERM", finish);
        });

        await flushDirty();
        const completed = await client.completeStream(artifactId, session.id, {
          changeSummary: "arti dev session",
        });

        if (jsonMode) {
          emitJson({
            ok: true,
            data: {
              artifactId,
              sessionId: session.id,
              studioUrl,
              version: completed.version,
            },
          });
        } else if (!quiet) {
          writeStdout(
            `Committed ${artifactId} v${completed.version.versionNumber} from stream ${session.id}\n`,
          );
        }
        return EXIT_OK;
      }

      case "open": {
        const artifactId = resolveArtifactIdFromArgOrManifest(args[0], cwd);
        const cfg = resolveConfig();
        const url = `${deriveWebUrl(cfg.apiUrl, cfg.webUrl)}/a/${artifactId}`;

        if (!hasFlag(parsed, "no-open") && !jsonMode) {
          if (io.openUrl !== undefined) {
            await io.openUrl(url);
          } else {
            await openUrlInBrowser(url);
          }
        }

        if (jsonMode) {
          emitJson({ ok: true, data: { artifactId, url } });
        } else {
          writeStdout(`${url}\n`);
        }
        return EXIT_OK;
      }

      case "mcp-config": {
        const cfg = resolveConfig();
        const clientRaw = getFlag(parsed, "client") ?? "claude-code";
        if (!isMcpClient(clientRaw)) {
          throw new CliError(
            `Unsupported MCP client "${clientRaw}". Supported: ${MCP_CLIENTS.join(", ")}`,
            {
              exitCode: EXIT_VALIDATION_ERROR,
              code: "INVALID_MCP_CLIENT",
            },
          );
        }
        const clientName: McpClient = clientRaw;

        const transportRaw = getFlag(parsed, "transport") ?? "http";
        if (!isMcpTransport(transportRaw)) {
          throw new CliError(
            `Unsupported MCP transport "${transportRaw}". Supported: http, stdio`,
            {
              exitCode: EXIT_VALIDATION_ERROR,
              code: "INVALID_MCP_TRANSPORT",
            },
          );
        }
        const transport: McpTransport = transportRaw;
        const entryName = getFlag(parsed, "name") ?? "arti";
        const mcpUrl = getFlag(parsed, "mcp-url") ?? cfg.mcpUrl;

        const built = buildMcpClientConfig({
          client: clientName,
          transport,
          apiUrl: cfg.apiUrl,
          mcpUrl,
          apiKey: cfg.apiKey,
          entryName,
        });

        const shouldWrite = hasFlag(parsed, "write");
        const explicitFile = getFlag(parsed, "write") ?? getFlag(parsed, "file", "out");
        const targetPath =
          explicitFile !== undefined
            ? path.resolve(cwd, explicitFile)
            : resolveDefaultMcpConfigPath(clientName, { cwd });

        let written = false;
        let mergedConfig: Record<string, unknown> | undefined;
        if (shouldWrite) {
          mergedConfig = mergeMcpConfigFile(targetPath, built.entryName, built.serverConfig);
          written = true;
        }

        if (jsonMode) {
          emitJson({
            ok: true,
            data: {
              client: built.client,
              transport: built.transport,
              entryName: built.entryName,
              configPath: targetPath,
              written,
              config: mergedConfig ?? built.configFragment,
            },
          });
        } else if (written) {
          writeStdout(`Updated MCP config for ${built.client} at ${targetPath}\n`);
        } else {
          writeStdout(`${JSON.stringify(built.configFragment, null, 2)}\n`);
        }
        return EXIT_OK;
      }

      default:
        throw new CliError(`Unknown command "${command}". Run "arti --help" for usage.`, {
          exitCode: EXIT_VALIDATION_ERROR,
          code: "UNKNOWN_COMMAND",
        });
    }
  } catch (error) {
    const cliError =
      error instanceof CliError
        ? error
        : new CliError(
            redactSensitiveText(
              error instanceof Error ? error.message : String(error),
              runtimeConfig?.apiKey,
            ),
            {
              exitCode: EXIT_RUNTIME_ERROR,
              code: "RUNTIME_ERROR",
            },
          );

    if (jsonMode) {
      emitJson({
        ok: false,
        error: {
          code: cliError.code,
          message: cliError.message,
          ...(cliError.details !== undefined ? { details: cliError.details } : {}),
        },
      });
    } else {
      writeStderr(`Error [${cliError.code}]: ${cliError.message}\n`);
    }
    return cliError.exitCode;
  }
}

export { EXIT_AUTH_ERROR, EXIT_OK, EXIT_RUNTIME_ERROR, EXIT_VALIDATION_ERROR };
