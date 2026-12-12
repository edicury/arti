import {
  type StreamCompletedEvent,
  type StreamDiagnostic,
  type StreamEvent,
  streamEventSchema,
} from "@arti/shared";
import { useCallback, useEffect, useRef, useState } from "react";

export type ArtifactStreamStatus =
  | "idle"
  | "connecting"
  | "streaming"
  | "completed"
  | "aborted"
  | "error";

export type ArtifactCompileStatus = "idle" | "compiling" | "succeeded" | "failed";

export interface ArtifactStreamState {
  readonly status: ArtifactStreamStatus;
  readonly compileStatus: ArtifactCompileStatus;
  readonly sessionId: string | null;
  readonly lastSeq: number;
  readonly compileSeq: number;
  readonly draftFiles: Readonly<Record<string, string>>;
  readonly totalBytes: number;
  readonly lastGoodBundleUrl: string | null;
  readonly lastCompileDurationMs: number | null;
  readonly diagnostics: readonly StreamDiagnostic[];
  readonly completedVersionId: string | null;
  readonly completedVersionNumber: number | null;
  readonly abortReason: string | null;
  readonly lastHeartbeatAt: string | null;
  readonly lastEventAt: string | null;
}

export const INITIAL_ARTIFACT_STREAM_STATE: ArtifactStreamState = {
  status: "idle",
  compileStatus: "idle",
  sessionId: null,
  lastSeq: 0,
  compileSeq: 0,
  draftFiles: {},
  totalBytes: 0,
  lastGoodBundleUrl: null,
  lastCompileDurationMs: null,
  diagnostics: [],
  completedVersionId: null,
  completedVersionNumber: null,
  abortReason: null,
  lastHeartbeatAt: null,
  lastEventAt: null,
};

const STREAM_EVENT_TYPES: readonly StreamEvent["type"][] = [
  "stream.started",
  "chunk.appended",
  "compile.started",
  "compile.succeeded",
  "compile.failed",
  "stream.completed",
  "stream.aborted",
  "stream.resync",
  "heartbeat",
];

function computeDraftBytes(files: Readonly<Record<string, string>>): number {
  const encoder = new TextEncoder();
  let total = 0;
  for (const content of Object.values(files)) {
    total += encoder.encode(content).byteLength;
  }
  return total;
}

/**
 * Pure parser for raw SSE `data:` payloads validated against `@arti/shared`'s `streamEventSchema`.
 * Returns `null` for malformed JSON or payloads that fail schema validation.
 */
export function parseSseEventData(raw: string): StreamEvent | null {
  if (raw.trim().length === 0) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = streamEventSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

/**
 * Pure state reducer for every `StreamEvent` variant.
 * Preserves `lastGoodBundleUrl` whenever `compile.failed` arrives so the preview
 * iframe never blanks out on transient mid-stream syntax or bundler errors.
 */
export function reduceStreamState(
  prev: ArtifactStreamState,
  event: StreamEvent,
): ArtifactStreamState {
  switch (event.type) {
    case "stream.started":
      return {
        status: "streaming",
        compileStatus: "idle",
        sessionId: event.sessionId,
        lastSeq: event.seq,
        compileSeq: 0,
        draftFiles: {},
        totalBytes: 0,
        lastGoodBundleUrl: null,
        lastCompileDurationMs: null,
        diagnostics: [],
        completedVersionId: null,
        completedVersionNumber: null,
        abortReason: null,
        lastHeartbeatAt: prev.lastHeartbeatAt,
        lastEventAt: event.timestamp,
      };

    case "chunk.appended": {
      const existing = prev.draftFiles[event.path] ?? "";
      const nextContent = event.mode === "replace" ? event.content : existing + event.content;
      return {
        ...prev,
        status: "streaming",
        sessionId: event.sessionId,
        lastSeq: event.seq,
        draftFiles: {
          ...prev.draftFiles,
          [event.path]: nextContent,
        },
        totalBytes: event.totalBytes,
        lastEventAt: event.timestamp,
      };
    }

    case "compile.started":
      return {
        ...prev,
        status: "streaming",
        compileStatus: "compiling",
        sessionId: event.sessionId,
        lastSeq: event.seq,
        compileSeq: event.compileSeq,
        lastEventAt: event.timestamp,
      };

    case "compile.succeeded":
      return {
        ...prev,
        status: "streaming",
        compileStatus: "succeeded",
        sessionId: event.sessionId,
        lastSeq: event.seq,
        compileSeq: event.compileSeq,
        lastGoodBundleUrl: event.ephemeralBundleUrl,
        lastCompileDurationMs: event.durationMs,
        diagnostics: [],
        lastEventAt: event.timestamp,
      };

    case "compile.failed":
      return {
        ...prev,
        status: "streaming",
        compileStatus: "failed",
        sessionId: event.sessionId,
        lastSeq: event.seq,
        compileSeq: event.compileSeq,
        diagnostics: event.diagnostics,
        // Preserve the last good compiled frame so preview never blanks out mid-stream.
        lastGoodBundleUrl: prev.lastGoodBundleUrl ?? event.lastGoodBundleUrl,
        lastEventAt: event.timestamp,
      };

    case "stream.completed":
      return {
        ...prev,
        status: "completed",
        sessionId: event.sessionId,
        lastSeq: event.seq,
        completedVersionId: event.versionId,
        completedVersionNumber: event.versionNumber,
        diagnostics: [],
        lastEventAt: event.timestamp,
      };

    case "stream.aborted":
      return {
        ...prev,
        status: "aborted",
        sessionId: event.sessionId,
        lastSeq: event.seq,
        abortReason: event.reason,
        lastEventAt: event.timestamp,
      };

    case "stream.resync":
      return {
        ...prev,
        status: "streaming",
        sessionId: event.sessionId,
        lastSeq: event.seq,
        draftFiles: { ...event.files },
        totalBytes: computeDraftBytes(event.files),
        lastGoodBundleUrl: event.lastGoodBundleUrl ?? prev.lastGoodBundleUrl,
        lastEventAt: event.timestamp,
      };

    case "heartbeat":
      return {
        ...prev,
        sessionId: prev.sessionId ?? event.sessionId,
        lastSeq: Math.max(prev.lastSeq, event.seq),
        lastHeartbeatAt: event.timestamp,
        lastEventAt: event.timestamp,
      };
  }
}

export interface HotSwapPayload {
  readonly ephemeralBundleUrl: string;
  readonly compileSeq: number;
}

export interface UseArtifactStreamOptions {
  readonly artifactId: string;
  readonly enabled?: boolean | undefined;
  readonly onCompleted?: ((event: StreamCompletedEvent) => void) | undefined;
  readonly onHotSwap?: ((payload: HotSwapPayload) => void) | undefined;
}

export interface UseArtifactStreamResult {
  readonly state: ArtifactStreamState;
  readonly connected: boolean;
  readonly reset: () => void;
}

export function useArtifactStream({
  artifactId,
  enabled = true,
  onCompleted,
  onHotSwap,
}: UseArtifactStreamOptions): UseArtifactStreamResult {
  const [state, setState] = useState<ArtifactStreamState>(INITIAL_ARTIFACT_STREAM_STATE);
  const [connected, setConnected] = useState(false);

  const onCompletedRef = useRef(onCompleted);
  const onHotSwapRef = useRef(onHotSwap);

  useEffect(() => {
    onCompletedRef.current = onCompleted;
  }, [onCompleted]);

  useEffect(() => {
    onHotSwapRef.current = onHotSwap;
  }, [onHotSwap]);

  const reset = useCallback((): void => {
    setState(INITIAL_ARTIFACT_STREAM_STATE);
  }, []);

  useEffect(() => {
    if (!enabled || artifactId.trim().length === 0 || typeof EventSource === "undefined") {
      setConnected(false);
      return;
    }

    const url = `/v1/artifacts/${encodeURIComponent(artifactId)}/stream`;
    const source = new EventSource(url, { withCredentials: true });

    const handleRawEvent = (event: MessageEvent<string>): void => {
      if (typeof event.data !== "string") {
        return;
      }
      const parsed = parseSseEventData(event.data);
      if (parsed === null) {
        return;
      }

      setState((prev) => reduceStreamState(prev, parsed));

      if (parsed.type === "compile.succeeded") {
        onHotSwapRef.current?.({
          ephemeralBundleUrl: parsed.ephemeralBundleUrl,
          compileSeq: parsed.compileSeq,
        });
      } else if (parsed.type === "stream.completed") {
        onCompletedRef.current?.(parsed);
      }
    };

    const handleOpen = (): void => {
      setConnected(true);
    };

    const handleError = (): void => {
      setConnected(false);
    };

    source.addEventListener("open", handleOpen);
    source.addEventListener("error", handleError);
    source.addEventListener("message", handleRawEvent as EventListener);
    for (const eventType of STREAM_EVENT_TYPES) {
      source.addEventListener(eventType, handleRawEvent as EventListener);
    }

    return () => {
      source.removeEventListener("open", handleOpen);
      source.removeEventListener("error", handleError);
      source.removeEventListener("message", handleRawEvent as EventListener);
      for (const eventType of STREAM_EVENT_TYPES) {
        source.removeEventListener(eventType, handleRawEvent as EventListener);
      }
      source.close();
      setConnected(false);
    };
  }, [artifactId, enabled]);

  return {
    state,
    connected,
    reset,
  };
}
