import {
  createArtifactId,
  createStreamSessionId,
  createVersionId,
  type StreamEvent,
} from "@arti/shared";
import { describe, expect, it } from "vitest";
import {
  INITIAL_ARTIFACT_STREAM_STATE,
  parseSseEventData,
  reduceStreamState,
} from "./useArtifactStream";

const TIMESTAMP = "2026-04-12T18:00:00.000Z";

describe("@arti/web streaming helpers", () => {
  const artifactId = createArtifactId();
  const sessionId = createStreamSessionId();
  const versionId = createVersionId();

  describe("parseSseEventData", () => {
    it("parses valid StreamEvent JSON payloads", () => {
      const event: StreamEvent = {
        type: "stream.started",
        sessionId,
        seq: 1,
        timestamp: TIMESTAMP,
        artifactId,
      };

      const parsed = parseSseEventData(JSON.stringify(event));
      expect(parsed).toEqual(event);
    });

    it("returns null for empty, malformed JSON, or schema-invalid payloads", () => {
      expect(parseSseEventData("")).toBeNull();
      expect(parseSseEventData("   ")).toBeNull();
      expect(parseSseEventData("{not-json")).toBeNull();
      expect(
        parseSseEventData(
          JSON.stringify({
            type: "unknown.event",
            sessionId,
            seq: 1,
            timestamp: TIMESTAMP,
          }),
        ),
      ).toBeNull();
      expect(
        parseSseEventData(
          JSON.stringify({
            type: "compile.succeeded",
            sessionId: "invalid-id",
            seq: 2,
            timestamp: TIMESTAMP,
            compileSeq: 1,
            ephemeralBundleUrl: "/_arti/ephemeral/bundle.js",
            durationMs: 12,
          }),
        ),
      ).toBeNull();
    });
  });

  describe("reduceStreamState", () => {
    it("accumulates appended chunks and replaces content in replace mode", () => {
      let state = reduceStreamState(INITIAL_ARTIFACT_STREAM_STATE, {
        type: "stream.started",
        sessionId,
        seq: 1,
        timestamp: TIMESTAMP,
        artifactId,
      });

      expect(state.status).toBe("streaming");
      expect(state.sessionId).toBe(sessionId);
      expect(state.draftFiles).toEqual({});

      state = reduceStreamState(state, {
        type: "chunk.appended",
        sessionId,
        seq: 2,
        timestamp: TIMESTAMP,
        path: "App.tsx",
        mode: "append",
        content: "export default function App() {",
        totalBytes: 31,
      });

      state = reduceStreamState(state, {
        type: "chunk.appended",
        sessionId,
        seq: 3,
        timestamp: TIMESTAMP,
        path: "App.tsx",
        mode: "append",
        content: " return <h1>Hi</h1>; }",
        totalBytes: 53,
      });

      expect(state.draftFiles["App.tsx"]).toBe(
        "export default function App() { return <h1>Hi</h1>; }",
      );
      expect(state.totalBytes).toBe(53);
      expect(state.lastSeq).toBe(3);

      state = reduceStreamState(state, {
        type: "chunk.appended",
        sessionId,
        seq: 4,
        timestamp: TIMESTAMP,
        path: "App.tsx",
        mode: "replace",
        content: "export default function App() { return <h1>Replaced</h1>; }",
        totalBytes: 59,
      });

      expect(state.draftFiles["App.tsx"]).toBe(
        "export default function App() { return <h1>Replaced</h1>; }",
      );
      expect(state.totalBytes).toBe(59);
    });

    it("sets lastGoodBundleUrl on compile.succeeded and preserves it on compile.failed", () => {
      const goodBundleUrl = `http://localhost:4001/_arti/ephemeral/${sessionId}/1/bundle.js`;

      let state = reduceStreamState(INITIAL_ARTIFACT_STREAM_STATE, {
        type: "stream.started",
        sessionId,
        seq: 1,
        timestamp: TIMESTAMP,
        artifactId,
      });

      state = reduceStreamState(state, {
        type: "compile.started",
        sessionId,
        seq: 2,
        timestamp: TIMESTAMP,
        compileSeq: 1,
      });
      expect(state.compileStatus).toBe("compiling");
      expect(state.compileSeq).toBe(1);

      state = reduceStreamState(state, {
        type: "compile.succeeded",
        sessionId,
        seq: 3,
        timestamp: TIMESTAMP,
        compileSeq: 1,
        ephemeralBundleUrl: goodBundleUrl,
        durationMs: 42,
      });

      expect(state.compileStatus).toBe("succeeded");
      expect(state.lastGoodBundleUrl).toBe(goodBundleUrl);
      expect(state.lastCompileDurationMs).toBe(42);
      expect(state.diagnostics).toEqual([]);

      // Mid-stream syntax error arrives — MUST preserve lastGoodBundleUrl even if event sends null
      state = reduceStreamState(state, {
        type: "compile.failed",
        sessionId,
        seq: 4,
        timestamp: TIMESTAMP,
        compileSeq: 2,
        diagnostics: [
          {
            file: "App.tsx",
            line: 1,
            column: 45,
            message: "Unexpected end of file: unclosed JSX tag",
          },
        ],
        lastGoodBundleUrl: null,
      });

      expect(state.compileStatus).toBe("failed");
      expect(state.compileSeq).toBe(2);
      expect(state.lastGoodBundleUrl).toBe(goodBundleUrl);
      expect(state.diagnostics).toHaveLength(1);
      expect(state.diagnostics[0]?.message).toContain("unclosed JSX tag");
    });

    it("replaces draft files on stream.resync while keeping lastGoodBundleUrl", () => {
      const syncedBundleUrl = `http://localhost:4001/_arti/ephemeral/${sessionId}/3/bundle.js`;

      let state = reduceStreamState(INITIAL_ARTIFACT_STREAM_STATE, {
        type: "chunk.appended",
        sessionId,
        seq: 2,
        timestamp: TIMESTAMP,
        path: "stale.tsx",
        mode: "replace",
        content: "stale content",
        totalBytes: 13,
      });

      state = reduceStreamState(state, {
        type: "stream.resync",
        sessionId,
        seq: 15,
        timestamp: TIMESTAMP,
        files: {
          "App.tsx": "export default () => <div>Synced</div>;",
          "styles.css": "body { margin: 0; }",
        },
        lastGoodBundleUrl: syncedBundleUrl,
      });

      expect(state.status).toBe("streaming");
      expect(state.lastSeq).toBe(15);
      expect(state.draftFiles).toEqual({
        "App.tsx": "export default () => <div>Synced</div>;",
        "styles.css": "body { margin: 0; }",
      });
      expect(state.lastGoodBundleUrl).toBe(syncedBundleUrl);
      expect(state.totalBytes).toBeGreaterThan(0);
    });

    it("marks stream completed with versionNumber, handles stream.aborted, and records heartbeat", () => {
      let state = reduceStreamState(INITIAL_ARTIFACT_STREAM_STATE, {
        type: "stream.started",
        sessionId,
        seq: 1,
        timestamp: TIMESTAMP,
        artifactId,
      });

      state = reduceStreamState(state, {
        type: "heartbeat",
        sessionId,
        seq: 2,
        timestamp: TIMESTAMP,
      });
      expect(state.lastHeartbeatAt).toBe(TIMESTAMP);
      expect(state.lastSeq).toBe(2);

      const completed = reduceStreamState(state, {
        type: "stream.completed",
        sessionId,
        seq: 3,
        timestamp: TIMESTAMP,
        versionId,
        versionNumber: 4,
      });

      expect(completed.status).toBe("completed");
      expect(completed.completedVersionId).toBe(versionId);
      expect(completed.completedVersionNumber).toBe(4);
      expect(completed.diagnostics).toEqual([]);

      const aborted = reduceStreamState(state, {
        type: "stream.aborted",
        sessionId,
        seq: 3,
        timestamp: TIMESTAMP,
        reason: "Idle timeout exceeded",
      });

      expect(aborted.status).toBe("aborted");
      expect(aborted.abortReason).toBe("Idle timeout exceeded");
    });
  });
});
