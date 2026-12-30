import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDbClient, type DbClient, migrateDb, seedLocalWorkspace } from "@arti/db";
import type { ApiError, ValidateArtifactResponse } from "@arti/shared";
import { LocalFsStorageAdapter } from "@arti/storage";
import { afterEach, describe, expect, it } from "vitest";
import { type ApiLogger, createApp } from "../app.js";
import { parseApiConfig } from "../config.js";

const silentLogger: ApiLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};

interface TestHarness {
  readonly dbClient: DbClient;
  readonly storageDir: string;
  readonly app: ReturnType<typeof createApp>;
}

const activeHarnesses: TestHarness[] = [];

async function createRuntimeTestHarness(): Promise<TestHarness> {
  const storageDir = await mkdtemp(join(tmpdir(), "arti-runtime-validate-test-"));
  const dbClient = createDbClient({ databaseUrl: "memory://" });
  await migrateDb(dbClient);
  await seedLocalWorkspace(dbClient.db);

  const storage = new LocalFsStorageAdapter(storageDir);
  const config = parseApiConfig({
    DATABASE_URL: "memory://",
    STORAGE_DRIVER: "local",
    STORAGE_LOCAL_DIR: storageDir,
    ENABLE_API_DOCS: "true",
    LOG_LEVEL: "silent",
    API_ORIGIN: "http://localhost:4000",
    PREVIEW_ORIGIN: "http://localhost:4001",
    WEB_ORIGIN: "http://localhost:5173",
    JWT_SECRET: "test-jwt-secret-that-is-at-least-32-bytes-long",
  });

  const app = createApp({
    db: dbClient.db,
    storage,
    config,
    logger: silentLogger,
  });

  const harness: TestHarness = { dbClient, storageDir, app };
  activeHarnesses.push(harness);
  return harness;
}

afterEach(async () => {
  while (activeHarnesses.length > 0) {
    const harness = activeHarnesses.pop();
    if (harness !== undefined) {
      await harness.dbClient.close();
      await rm(harness.storageDir, { recursive: true, force: true });
    }
  }
});

function validateRequest(body: unknown): Request {
  return new Request("http://localhost/v1/artifacts/validate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const CANONICAL_SPEC_VFS_FILES: Record<string, string> = {
  "App.tsx": [
    'import React from "react";',
    'import { FileText } from "lucide-react";',
    'import specMeta from "./spec-meta.json";',
    'import overviewMd from "./spec/overview.md";',
    'import diagnosticsMd from "./spec/diagnostics.md";',
    'import { SpecTemplate } from "./components/SpecTemplate";',
    "",
    "export default function App() {",
    "  return (",
    "    <SpecTemplate",
    "      title={specMeta.title}",
    "      icon={<FileText size={16} />}",
    '      sections={[overviewMd, diagnosticsMd].join("\\n\\n")}',
    "    />",
    "  );",
    "}",
  ].join("\n"),
  "spec-meta.json": JSON.stringify(
    {
      title: "Interactive Spec — Preview Reliability",
      status: "approved",
      version: "1.0.0",
    },
    null,
    2,
  ),
  "spec/overview.md": "# Overview\n\nInteractive spec overview section.\n",
  "spec/diagnostics.md": "# Diagnostics\n\nValidation and inspector diagnostics.\n",
  "components/SpecTemplate.tsx": [
    'import type { ReactNode } from "react";',
    "",
    "export function SpecTemplate(props: { title: string; icon: ReactNode; sections: string }) {",
    "  return (",
    "    <main>",
    "      <h1>{props.icon} {props.title}</h1>",
    "      <pre>{props.sections}</pre>",
    "    </main>",
    "  );",
    "}",
  ].join("\n"),
};

describe("POST /v1/artifacts/validate", () => {
  it("validates minimal single-file React content and returns resolvedImports", async () => {
    const { app } = await createRuntimeTestHarness();

    const res = await app.fetch(
      validateRequest({
        mimeType: "application/vnd.arti.react",
        content:
          'import { useState } from "react"; export default function App() { const [n] = useState(1); return <div>{n}</div>; }',
      }),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as ValidateArtifactResponse;
    expect(body.ok).toBe(true);
    expect(body.diagnostics).toEqual([]);
    expect(body.durationMs).toBeGreaterThanOrEqual(0);
    expect(body.resolvedImports).toBeDefined();
    expect(body.resolvedImports).toContain("react");
  });

  it("validates canonical multi-file interactive spec VFS (App.tsx, spec-meta.json, Markdown, template) and returns resolvedImports", async () => {
    const { app } = await createRuntimeTestHarness();

    const res = await app.fetch(
      validateRequest({
        mimeType: "application/vnd.arti.react",
        entrypoint: "App.tsx",
        files: CANONICAL_SPEC_VFS_FILES,
      }),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as ValidateArtifactResponse;
    expect(body.ok).toBe(true);
    expect(body.diagnostics).toEqual([]);
    expect(body.resolvedImports).toBeDefined();
    expect(body.resolvedImports).toContain("react");
    expect(body.resolvedImports).toContain("lucide-react");
  });

  it("returns actionable diagnostics with file/line/column for invalid React syntax and missing local imports", async () => {
    const { app } = await createRuntimeTestHarness();

    const syntaxRes = await app.fetch(
      validateRequest({
        mimeType: "application/vnd.arti.react",
        content: "export default function Broken( {\n  return <div />;\n}",
      }),
    );
    expect(syntaxRes.status).toBe(200);
    const syntaxBody = (await syntaxRes.json()) as ValidateArtifactResponse;
    expect(syntaxBody.ok).toBe(false);
    expect(syntaxBody.diagnostics.length).toBeGreaterThan(0);
    expect(syntaxBody.diagnostics[0]?.severity).toBe("error");
    expect(syntaxBody.diagnostics[0]?.file).toBe("App.tsx");
    expect(syntaxBody.diagnostics[0]?.line).toBeGreaterThanOrEqual(1);
    expect(syntaxBody.diagnostics[0]?.message.length).toBeGreaterThan(0);

    const missingImportRes = await app.fetch(
      validateRequest({
        mimeType: "application/vnd.arti.react",
        entrypoint: "App.tsx",
        files: {
          ...CANONICAL_SPEC_VFS_FILES,
          "App.tsx":
            'import { Missing } from "./does-not-exist"; export default () => <Missing />;',
        },
      }),
    );
    expect(missingImportRes.status).toBe(200);
    const missingBody = (await missingImportRes.json()) as ValidateArtifactResponse;
    expect(missingBody.ok).toBe(false);
    expect(missingBody.diagnostics.length).toBeGreaterThan(0);
    expect(missingBody.diagnostics[0]?.message).toContain("./does-not-exist");
  });

  it("distinguishes invalid request schema (400 VALIDATION_ERROR) from compiler diagnostics", async () => {
    const { app } = await createRuntimeTestHarness();

    const emptyRes = await app.fetch(
      validateRequest({
        mimeType: "application/vnd.arti.react",
      }),
    );
    expect(emptyRes.status).toBe(400);
    const emptyBody = (await emptyRes.json()) as ApiError;
    expect(emptyBody.error.code).toBe("VALIDATION_ERROR");
    expect(emptyBody.error.details).toBeDefined();

    const bothRes = await app.fetch(
      validateRequest({
        mimeType: "application/vnd.arti.react",
        content: "export default () => <div />;",
        files: { "App.tsx": "export default () => <div />;" },
      }),
    );
    expect(bothRes.status).toBe(400);
    const bothBody = (await bothRes.json()) as ApiError;
    expect(bothBody.error.code).toBe("VALIDATION_ERROR");
  });
});
