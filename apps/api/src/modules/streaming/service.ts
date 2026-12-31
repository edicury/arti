import { createHash } from "node:crypto";
import { type CompilerDiagnostic, compilePartial } from "@arti/compiler";
import { type ArtiDb, type ArtifactStreamSessionRow, artifactStreamSessions } from "@arti/db";
import {
  type ArtifactFile,
  type ArtifactMimeType,
  type ArtifactVersion,
  createStreamSessionId,
  isArtifactAssetMimeType,
  normalizeVfsPath,
  type StreamChunkInput,
  type StreamDiagnostic,
  type StreamEvent,
  type StreamSession,
  type StreamSessionStatus,
  VfsPathError,
} from "@arti/shared";
import { and, eq } from "drizzle-orm";
import type { ApiConfig } from "../../config.js";
import { conflict, notFound, payloadTooLarge, validationError } from "../../errors.js";
import type { ArtifactService } from "../../services/artifact-service.js";
import type { VersionService } from "../../services/version-service.js";
import type { StreamBroker } from "./broker.js";

export const MAX_STREAM_CHUNK_BYTES = 256 * 1024;
export const MAX_STREAM_DRAFT_BYTES = 5 * 1024 * 1024;
export const DEFAULT_STREAM_DEBOUNCE_MS = 250;
export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 120_000;

export interface EphemeralBundle {
  readonly js: string;
  readonly css: string;
  readonly importMap: Record<string, string>;
}

export interface ActiveSessionSnapshot {
  readonly sessionId: string;
  readonly seq: number;
  readonly files: Record<string, string>;
  readonly lastGoodBundleUrl: string | null;
}

export interface StreamSessionServiceDeps {
  readonly db: ArtiDb;
  readonly versionService: VersionService;
  readonly artifactService: ArtifactService;
  readonly broker: StreamBroker;
  readonly config: ApiConfig;
  readonly debounceMs?: number | undefined;
  readonly idleTimeoutMs?: number | undefined;
}

export interface StartSessionParams {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly artifactId: string;
  readonly baseVersion?: number | undefined;
  readonly changeSummary?: string | undefined;
}

export interface PushChunkParams {
  readonly workspaceId: string;
  readonly artifactId: string;
  readonly sessionId: string;
  readonly input: StreamChunkInput;
}

export interface PushChunkResult {
  readonly sessionId: string;
  readonly seq: number;
  readonly path: string;
  readonly totalBytes: number;
}

export interface CompleteSessionParams {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly artifactId: string;
  readonly sessionId: string;
  readonly changeSummary?: string | undefined;
}

export interface CompleteSessionResult {
  readonly session: StreamSession;
  readonly version: ArtifactVersion;
  readonly files: ArtifactFile[];
}

export interface AbortSessionParams {
  readonly workspaceId: string;
  readonly artifactId: string;
  readonly sessionId: string;
  readonly reason?: string | undefined;
  readonly status?: "aborted" | "expired" | undefined;
}

interface ActiveSessionState {
  readonly sessionId: string;
  readonly artifactId: string;
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly mimeType: ArtifactMimeType;
  readonly entrypoint: string;
  readonly baseVersionId: string | null;
  readonly changeSummary: string | undefined;
  readonly files: Map<string, string>;
  /** Uploaded images in the base version; drafts hold only text. */
  readonly assetPaths: readonly string[];
  seq: number;
  compileSeq: number;
  lastGoodBundleUrl: string | null;
  lastActivityAt: number;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  compileAbortController: AbortController | null;
  closed: boolean;
}

function mapStreamSessionRow(row: ArtifactStreamSessionRow): StreamSession {
  return {
    id: row.id,
    artifactId: row.artifactId,
    createdBy: row.createdBy,
    status: row.status as StreamSessionStatus,
    baseVersionId: row.baseVersionId,
    resultVersionId: row.resultVersionId,
    lastSeq: row.lastSeq,
    startedAt: row.startedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    endedAt: row.endedAt !== null ? row.endedAt.toISOString() : null,
  };
}

function isCompilableMimeType(
  mimeType: ArtifactMimeType,
): mimeType is "application/vnd.arti.react" | "text/mdx" {
  return mimeType === "application/vnd.arti.react" || mimeType === "text/mdx";
}

function toStreamDiagnostics(diagnostics: readonly CompilerDiagnostic[]): StreamDiagnostic[] {
  return diagnostics.map((diag) => {
    const mapped: StreamDiagnostic = {
      file: diag.file.length > 0 ? diag.file : "App.tsx",
      line: Math.max(1, Math.trunc(diag.line)),
      column: Math.max(1, Math.trunc(diag.column)),
      message: diag.message.length > 0 ? diag.message : "Compilation error",
    };
    if (diag.snippet !== undefined) {
      mapped.snippet = diag.snippet;
    }
    return mapped;
  });
}

function computeDraftHash(files: Record<string, string>): string {
  const hash = createHash("sha256");
  const sortedPaths = Object.keys(files).sort();
  for (const path of sortedPaths) {
    hash.update(path);
    hash.update("\0");
    hash.update(files[path] ?? "");
    hash.update("\0");
  }
  return hash.digest("hex");
}

export class StreamSessionService {
  private readonly db: ArtiDb;
  private readonly versionService: VersionService;
  private readonly artifactService: ArtifactService;
  private readonly broker: StreamBroker;
  private readonly config: ApiConfig;
  private readonly debounceMs: number;
  private readonly idleTimeoutMs: number;

  private readonly activeByArtifact = new Map<string, ActiveSessionState>();
  private readonly activeById = new Map<string, ActiveSessionState>();
  private readonly ephemeralBundles = new Map<string, Map<number, EphemeralBundle>>();

  constructor(deps: StreamSessionServiceDeps) {
    this.db = deps.db;
    this.versionService = deps.versionService;
    this.artifactService = deps.artifactService;
    this.broker = deps.broker;
    this.config = deps.config;
    this.debounceMs = Math.max(0, deps.debounceMs ?? DEFAULT_STREAM_DEBOUNCE_MS);
    this.idleTimeoutMs = Math.max(1, deps.idleTimeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS);
  }

  async startSession(params: StartSessionParams): Promise<StreamSession> {
    const { workspaceId, actorId, artifactId, baseVersion, changeSummary } = params;

    const {
      artifact,
      latestVersion,
      files: latestFiles,
    } = await this.artifactService.getArtifact({
      workspaceId,
      artifactId,
      includeFiles: true,
    });

    // Enforce single-writer lock in memory and in DB.
    if (this.activeByArtifact.has(artifactId)) {
      throw conflict(`Artifact "${artifactId}" already has an active streaming session`, {
        artifactId,
      });
    }

    const existingActiveRows = await this.db
      .select({ id: artifactStreamSessions.id })
      .from(artifactStreamSessions)
      .where(
        and(
          eq(artifactStreamSessions.artifactId, artifactId),
          eq(artifactStreamSessions.status, "active"),
        ),
      )
      .limit(1);

    if (existingActiveRows[0] !== undefined) {
      throw conflict(`Artifact "${artifactId}" already has an active streaming session`, {
        artifactId,
        activeSessionId: existingActiveRows[0].id,
      });
    }

    // Initialize ephemeral draft files from requested baseVersion or latest version.
    const draftFiles = new Map<string, string>();
    const assetPaths: string[] = [];
    const decoder = new TextDecoder();
    let baseVersionId: string | null = null;

    if (baseVersion !== undefined) {
      const resolved = await this.versionService.getVersion({
        workspaceId,
        artifactId,
        versionRef: baseVersion,
      });
      baseVersionId = resolved.version.id;
      for (const file of resolved.files) {
        if (isArtifactAssetMimeType(file.mimeType)) {
          assetPaths.push(file.path);
          continue;
        }
        const content = await this.versionService.getVersionFile({
          workspaceId,
          artifactId,
          versionRef: resolved.version.versionNumber,
          rawPath: file.path,
        });
        draftFiles.set(file.path, decoder.decode(content.bytes));
      }
    } else if (latestVersion !== null) {
      baseVersionId = latestVersion.id;
      for (const file of latestFiles ?? []) {
        if (isArtifactAssetMimeType(file.mimeType)) {
          assetPaths.push(file.path);
          continue;
        }
        const content = await this.versionService.getVersionFile({
          workspaceId,
          artifactId,
          versionRef: latestVersion.versionNumber,
          rawPath: file.path,
        });
        draftFiles.set(file.path, decoder.decode(content.bytes));
      }
    }

    const sessionId = createStreamSessionId();
    const now = new Date();

    const [inserted] = await this.db
      .insert(artifactStreamSessions)
      .values({
        id: sessionId,
        artifactId,
        createdBy: actorId,
        status: "active",
        baseVersionId,
        resultVersionId: null,
        lastSeq: 1,
        startedAt: now,
        updatedAt: now,
        endedAt: null,
      })
      .returning();

    if (inserted === undefined) {
      throw new Error("Failed to create stream session");
    }

    const state: ActiveSessionState = {
      sessionId,
      artifactId,
      workspaceId,
      actorId,
      mimeType: artifact.mimeType,
      entrypoint: artifact.entrypoint,
      baseVersionId,
      changeSummary,
      files: draftFiles,
      assetPaths,
      seq: 1,
      compileSeq: 0,
      lastGoodBundleUrl: null,
      lastActivityAt: Date.now(),
      debounceTimer: null,
      compileAbortController: null,
      closed: false,
    };

    this.activeByArtifact.set(artifactId, state);
    this.activeById.set(sessionId, state);

    const startedEvent: StreamEvent = {
      type: "stream.started",
      sessionId,
      seq: 1,
      timestamp: now.toISOString(),
      artifactId,
    };
    this.broker.publish(artifactId, startedEvent);

    return mapStreamSessionRow(inserted);
  }

  async pushChunk(params: PushChunkParams): Promise<PushChunkResult> {
    const { workspaceId, artifactId, sessionId, input } = params;
    const session = await this.requireActiveSession(workspaceId, artifactId, sessionId);

    let normalizedPath: string;
    try {
      normalizedPath = normalizeVfsPath(input.path);
    } catch (err) {
      if (err instanceof VfsPathError) {
        throw validationError(err.message);
      }
      throw err;
    }

    const chunkBytes = Buffer.byteLength(input.content, "utf8");
    if (chunkBytes > MAX_STREAM_CHUNK_BYTES) {
      throw payloadTooLarge(
        `Stream chunk (${chunkBytes} bytes) exceeds maximum of ${MAX_STREAM_CHUNK_BYTES} bytes`,
        {
          chunkBytes,
          maxChunkBytes: MAX_STREAM_CHUNK_BYTES,
        },
      );
    }

    const existingContent = session.files.get(normalizedPath) ?? "";
    const nextFileContent =
      input.mode === "replace" ? input.content : `${existingContent}${input.content}`;

    let totalBytes = Buffer.byteLength(nextFileContent, "utf8");
    for (const [path, content] of session.files.entries()) {
      if (path !== normalizedPath) {
        totalBytes += Buffer.byteLength(content, "utf8");
      }
    }

    if (totalBytes > MAX_STREAM_DRAFT_BYTES) {
      throw payloadTooLarge(
        `Stream draft (${totalBytes} bytes) exceeds maximum of ${MAX_STREAM_DRAFT_BYTES} bytes`,
        {
          totalBytes,
          maxDraftBytes: MAX_STREAM_DRAFT_BYTES,
        },
      );
    }

    session.files.set(normalizedPath, nextFileContent);
    session.lastActivityAt = Date.now();
    session.seq += 1;
    const currentSeq = session.seq;
    const now = new Date();

    await this.db
      .update(artifactStreamSessions)
      .set({
        lastSeq: currentSeq,
        updatedAt: now,
      })
      .where(eq(artifactStreamSessions.id, sessionId));

    const chunkEvent: StreamEvent = {
      type: "chunk.appended",
      sessionId,
      seq: currentSeq,
      timestamp: now.toISOString(),
      path: normalizedPath,
      mode: input.mode,
      content: input.content,
      totalBytes,
    };
    this.broker.publish(artifactId, chunkEvent);

    if (isCompilableMimeType(session.mimeType)) {
      this.schedulePartialCompile(session);
    }

    return {
      sessionId,
      seq: currentSeq,
      path: normalizedPath,
      totalBytes,
    };
  }

  async completeSession(params: CompleteSessionParams): Promise<CompleteSessionResult> {
    const { workspaceId, actorId, artifactId, sessionId, changeSummary } = params;
    const session = await this.requireActiveSession(workspaceId, artifactId, sessionId);

    this.cancelPendingCompile(session);

    if (session.files.size === 0) {
      throw validationError("Cannot complete stream session with no files");
    }

    const filesRecord: Record<string, string> = Object.fromEntries(session.files.entries());
    const versionResult = await this.versionService.createVersion({
      workspaceId,
      actorId,
      artifactId,
      input: {
        files: filesRecord,
        changeSummary: changeSummary ?? session.changeSummary ?? "Streamed update",
      },
    });

    session.closed = true;
    session.seq += 1;
    const finalSeq = session.seq;
    const now = new Date();

    const [updatedRow] = await this.db
      .update(artifactStreamSessions)
      .set({
        status: "completed",
        resultVersionId: versionResult.version.id,
        lastSeq: finalSeq,
        updatedAt: now,
        endedAt: now,
      })
      .where(eq(artifactStreamSessions.id, sessionId))
      .returning();

    this.cleanupSessionMemory(session);

    const completedEvent: StreamEvent = {
      type: "stream.completed",
      sessionId,
      seq: finalSeq,
      timestamp: now.toISOString(),
      versionId: versionResult.version.id,
      versionNumber: versionResult.version.versionNumber,
    };
    this.broker.publish(artifactId, completedEvent);

    if (updatedRow === undefined) {
      throw new Error(`Failed to mark stream session "${sessionId}" as completed`);
    }

    return {
      session: mapStreamSessionRow(updatedRow),
      version: versionResult.version,
      files: versionResult.files,
    };
  }

  async abortSession(params: AbortSessionParams): Promise<StreamSession> {
    const { workspaceId, artifactId, sessionId, reason, status } = params;
    const session = await this.requireActiveSession(workspaceId, artifactId, sessionId);

    this.cancelPendingCompile(session);
    session.closed = true;
    session.seq += 1;
    const finalSeq = session.seq;
    const now = new Date();
    const finalStatus: "aborted" | "expired" = status ?? "aborted";
    const finalReason =
      reason !== undefined && reason.trim().length > 0
        ? reason.trim()
        : finalStatus === "expired"
          ? "Session idle timeout exceeded"
          : "Aborted by client";

    const [updatedRow] = await this.db
      .update(artifactStreamSessions)
      .set({
        status: finalStatus,
        lastSeq: finalSeq,
        updatedAt: now,
        endedAt: now,
      })
      .where(eq(artifactStreamSessions.id, sessionId))
      .returning();

    this.cleanupSessionMemory(session);

    const abortedEvent: StreamEvent = {
      type: "stream.aborted",
      sessionId,
      seq: finalSeq,
      timestamp: now.toISOString(),
      reason: finalReason,
    };
    this.broker.publish(artifactId, abortedEvent);

    if (updatedRow === undefined) {
      throw new Error(`Failed to mark stream session "${sessionId}" as ${finalStatus}`);
    }

    return mapStreamSessionRow(updatedRow);
  }

  getEphemeralBundle(sessionId: string, compileSeq: number): EphemeralBundle | null {
    return this.ephemeralBundles.get(sessionId)?.get(compileSeq) ?? null;
  }

  getActiveSessionSnapshot(artifactId: string): ActiveSessionSnapshot | null {
    const session = this.activeByArtifact.get(artifactId);
    if (session === undefined || session.closed) {
      return null;
    }

    return {
      sessionId: session.sessionId,
      seq: session.seq,
      files: Object.fromEntries(session.files.entries()),
      lastGoodBundleUrl: session.lastGoodBundleUrl,
    };
  }

  async reapIdleSessions(nowMs: number = Date.now()): Promise<number> {
    const staleSessions: ActiveSessionState[] = [];
    for (const session of this.activeById.values()) {
      if (!session.closed && nowMs - session.lastActivityAt >= this.idleTimeoutMs) {
        staleSessions.push(session);
      }
    }

    let reaped = 0;
    for (const session of staleSessions) {
      if (session.closed) {
        continue;
      }
      await this.abortSession({
        workspaceId: session.workspaceId,
        artifactId: session.artifactId,
        sessionId: session.sessionId,
        reason: "Session idle timeout exceeded",
        status: "expired",
      });
      reaped += 1;
    }

    return reaped;
  }

  dispose(): void {
    for (const session of this.activeById.values()) {
      this.cancelPendingCompile(session);
      session.closed = true;
    }
    this.activeById.clear();
    this.activeByArtifact.clear();
    this.ephemeralBundles.clear();
  }

  private async requireActiveSession(
    workspaceId: string,
    artifactId: string,
    sessionId: string,
  ): Promise<ActiveSessionState> {
    const session = this.activeById.get(sessionId);
    if (session !== undefined && !session.closed) {
      if (session.artifactId !== artifactId || session.workspaceId !== workspaceId) {
        throw notFound(`Stream session "${sessionId}" not found for artifact "${artifactId}"`);
      }
      return session;
    }

    const rows = await this.db
      .select()
      .from(artifactStreamSessions)
      .where(
        and(
          eq(artifactStreamSessions.id, sessionId),
          eq(artifactStreamSessions.artifactId, artifactId),
        ),
      )
      .limit(1);

    const existing = rows[0];
    if (existing !== undefined) {
      throw conflict(
        `Stream session "${sessionId}" is no longer active (status: ${existing.status})`,
        {
          sessionId,
          status: existing.status,
        },
      );
    }

    throw notFound(`Stream session "${sessionId}" not found for artifact "${artifactId}"`);
  }

  private cancelPendingCompile(session: ActiveSessionState): void {
    if (session.debounceTimer !== null) {
      clearTimeout(session.debounceTimer);
      session.debounceTimer = null;
    }
    if (session.compileAbortController !== null) {
      session.compileAbortController.abort();
      session.compileAbortController = null;
    }
  }

  private cleanupSessionMemory(session: ActiveSessionState): void {
    this.activeById.delete(session.sessionId);
    if (this.activeByArtifact.get(session.artifactId)?.sessionId === session.sessionId) {
      this.activeByArtifact.delete(session.artifactId);
    }
    session.files.clear();
    this.ephemeralBundles.delete(session.sessionId);
  }

  private schedulePartialCompile(session: ActiveSessionState): void {
    this.cancelPendingCompile(session);

    session.debounceTimer = setTimeout(() => {
      session.debounceTimer = null;
      void this.runPartialCompile(session);
    }, this.debounceMs);
  }

  private async runPartialCompile(session: ActiveSessionState): Promise<void> {
    if (session.closed || !isCompilableMimeType(session.mimeType)) {
      return;
    }

    const controller = new AbortController();
    session.compileAbortController = controller;
    session.compileSeq += 1;
    const currentCompileSeq = session.compileSeq;

    session.seq += 1;
    const startedSeq = session.seq;
    this.broker.publish(session.artifactId, {
      type: "compile.started",
      sessionId: session.sessionId,
      seq: startedSeq,
      timestamp: new Date().toISOString(),
      compileSeq: currentCompileSeq,
    });

    const filesSnapshot: Record<string, string> = Object.fromEntries(session.files.entries());
    const treeHash = computeDraftHash(filesSnapshot);

    const result = await compilePartial(
      {
        files: filesSnapshot,
        assetPaths: session.assetPaths.filter((path) => !session.files.has(path)),
        entrypoint: session.entrypoint,
        mimeType: session.mimeType,
        treeHash,
      },
      { signal: controller.signal },
    );

    if (session.compileAbortController === controller) {
      session.compileAbortController = null;
    }

    if (session.closed || controller.signal.aborted || result.cancelled) {
      return;
    }

    session.seq += 1;
    const finishedSeq = session.seq;
    const now = new Date();

    if (result.ok) {
      let sessionBundles = this.ephemeralBundles.get(session.sessionId);
      if (sessionBundles === undefined) {
        sessionBundles = new Map<number, EphemeralBundle>();
        this.ephemeralBundles.set(session.sessionId, sessionBundles);
      }
      sessionBundles.set(currentCompileSeq, {
        js: result.js,
        css: result.css,
        importMap: result.importMap,
      });

      const apiOrigin = this.config.apiOrigin.replace(/\/+$/, "");
      const ephemeralBundleUrl = `${apiOrigin}/v1/internal/preview/streams/${session.sessionId}/${currentCompileSeq}`;
      session.lastGoodBundleUrl = ephemeralBundleUrl;

      this.broker.publish(session.artifactId, {
        type: "compile.succeeded",
        sessionId: session.sessionId,
        seq: finishedSeq,
        timestamp: now.toISOString(),
        compileSeq: currentCompileSeq,
        ephemeralBundleUrl,
        durationMs: result.durationMs,
      });
    } else {
      // Last-good-frame invariant: NEVER overwrite session.lastGoodBundleUrl on failure.
      this.broker.publish(session.artifactId, {
        type: "compile.failed",
        sessionId: session.sessionId,
        seq: finishedSeq,
        timestamp: now.toISOString(),
        compileSeq: currentCompileSeq,
        diagnostics: toStreamDiagnostics(result.diagnostics),
        lastGoodBundleUrl: session.lastGoodBundleUrl,
      });
    }
  }
}
