import type { Artifact, BoardCard } from "@arti/shared";
import { describe, expect, it, vi } from "vitest";
import {
  applyOptimisticCardMove,
  formatEventKindLabel,
  formatLeaseRemaining,
  groupCardsByColumn,
  isSpecArtifact,
  sortArtifactsForSpecPicker,
} from "./components/boards/board-helpers";
import { createApiClient } from "./lib/api-client";

function makeCard(overrides: Partial<BoardCard> = {}): BoardCard {
  return {
    id: "crd_01",
    boardId: "brd_01",
    column: "ready",
    position: 0,
    title: "Implement Phase 2B",
    description: null,
    priority: "p2",
    tags: [],
    claimedBy: null,
    claimedAt: null,
    leaseExpiresAt: null,
    agentStatus: "idle",
    progressNote: null,
    inputRequest: null,
    linkedArtifactIds: [],
    externalLinks: [],
    specPhaseId: null,
    createdAt: "2026-12-17T12:00:00.000Z",
    updatedAt: "2026-12-17T12:00:00.000Z",
    ...overrides,
  };
}

function makeArtifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: "art_01",
    workspaceId: "ws_01",
    ownerId: "usr_01",
    folderId: null,
    title: "Dashboard App",
    description: null,
    mimeType: "application/vnd.arti.react",
    entrypoint: "App.tsx",
    tags: [],
    visibility: "private",
    slug: null,
    latestVersionNumber: 1,
    latestVersionId: "ver_01",
    publishedVersionId: null,
    forkCount: 0,
    forkedFromArtifactId: null,
    forkedFromVersionId: null,
    createdAt: "2026-12-17T12:00:00.000Z",
    updatedAt: "2026-12-17T12:00:00.000Z",
    deletedAt: null,
    ...overrides,
  };
}

describe("Arti Boards web helpers & API client", () => {
  describe("board API client methods", () => {
    it("calls board CRUD, inbox, card lifecycle, and spec sync endpoints with expected paths and bodies", async () => {
      const recorded: Array<{ url: string; method: string; body: unknown }> = [];

      const mockFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        recorded.push({ url, method, body });

        if (method === "DELETE") {
          return new Response(null, { status: 204 });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      });

      const client = createApiClient({
        baseUrl: "http://localhost:4000",
        fetch: mockFetch,
      });

      await client.listBoards("fld_123");
      await client.createBoard({ title: "Sprint Board", specArtifactId: "art_spec" });
      await client.getBoardsInbox();
      await client.getBoard("brd_01", {
        column: "needs_input",
        claimedBy: "agent-a",
        needsInputOnly: true,
      });
      await client.updateBoard("brd_01", { title: "Renamed Board" });
      await client.createBoardCard("brd_01", { title: "Card A", column: "ready", priority: "p0" });
      await client.getBoardCard("brd_01", "crd_01");
      await client.updateBoardCard("brd_01", "crd_01", { column: "in_review" });
      await client.releaseBoardCard("brd_01", "crd_01", { requeue: true });
      await client.answerBoardCardInput("brd_01", "crd_01", { answer: "Use PostgreSQL" });
      await client.submitBoardCardReviewDecision("brd_01", "crd_01", {
        decision: "approve",
        reviewerName: "Ada",
      });
      await client.addBoardCardComment("brd_01", "crd_01", {
        actorType: "human",
        actorName: "Ada",
        body: "Looks good!",
      });
      await client.syncBoardFromSpec("brd_01", "art_spec");
      await client.deleteBoardCard("brd_01", "crd_01");
      await client.deleteBoard("brd_01");

      expect(recorded).toEqual([
        { url: "http://localhost:4000/v1/boards?folderId=fld_123", method: "GET", body: undefined },
        {
          url: "http://localhost:4000/v1/boards",
          method: "POST",
          body: { title: "Sprint Board", specArtifactId: "art_spec" },
        },
        { url: "http://localhost:4000/v1/boards/inbox", method: "GET", body: undefined },
        {
          url: "http://localhost:4000/v1/boards/brd_01?column=needs_input&claimedBy=agent-a&needsInputOnly=true",
          method: "GET",
          body: undefined,
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01",
          method: "PATCH",
          body: { title: "Renamed Board" },
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/cards",
          method: "POST",
          body: { title: "Card A", column: "ready", priority: "p0" },
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/cards/crd_01",
          method: "GET",
          body: undefined,
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/cards/crd_01",
          method: "PATCH",
          body: { column: "in_review" },
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/cards/crd_01/release",
          method: "POST",
          body: { requeue: true },
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/cards/crd_01/answer-input",
          method: "POST",
          body: { answer: "Use PostgreSQL" },
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/cards/crd_01/review-decision",
          method: "POST",
          body: { decision: "approve", reviewerName: "Ada" },
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/cards/crd_01/comments",
          method: "POST",
          body: { actorType: "human", actorName: "Ada", body: "Looks good!" },
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/sync-spec",
          method: "POST",
          body: { specArtifactId: "art_spec" },
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/cards/crd_01",
          method: "DELETE",
          body: undefined,
        },
        { url: "http://localhost:4000/v1/boards/brd_01", method: "DELETE", body: undefined },
      ]);
    });
  });

  describe("board helper utilities", () => {
    it("groups cards by column sorted by position ascending", () => {
      const cards = [
        makeCard({ id: "crd_2", column: "ready", position: 2 }),
        makeCard({ id: "crd_1", column: "ready", position: 0 }),
        makeCard({ id: "crd_3", column: "needs_input", position: 1 }),
      ];

      const grouped = groupCardsByColumn(cards);
      expect(grouped.ready.map((c) => c.id)).toEqual(["crd_1", "crd_2"]);
      expect(grouped.needs_input.map((c) => c.id)).toEqual(["crd_3"]);
      expect(grouped.done).toEqual([]);
    });

    it("applies optimistic cross-column card moves to the end of the target column", () => {
      const cards = [
        makeCard({ id: "crd_1", column: "ready", position: 0 }),
        makeCard({ id: "crd_2", column: "in_review", position: 3 }),
      ];

      const moved = applyOptimisticCardMove(cards, "crd_1", "in_review");
      const updated = moved.find((c) => c.id === "crd_1");
      expect(updated?.column).toBe("in_review");
      expect(updated?.position).toBe(4);
    });

    it("detects active vs stale agent leases", () => {
      const now = Date.parse("2026-12-17T12:00:00.000Z");

      expect(formatLeaseRemaining(null, now)).toBeNull();
      expect(formatLeaseRemaining("2026-12-17T11:55:00.000Z", now)).toEqual({
        label: "Stale lease",
        isStale: true,
      });
      expect(formatLeaseRemaining("2026-12-17T12:12:00.000Z", now)).toEqual({
        label: "12m left",
        isStale: false,
      });
      expect(formatLeaseRemaining("2026-12-17T13:30:00.000Z", now)).toEqual({
        label: "1h 30m left",
        isStale: false,
      });
    });

    it("prioritizes arti:specs artifacts in the spec picker", () => {
      const regular = makeArtifact({ id: "art_a", title: "Alpha Chart", tags: ["chart"] });
      const spec = makeArtifact({ id: "art_b", title: "Zeta PRD", tags: ["arti:specs"] });

      expect(isSpecArtifact(regular)).toBe(false);
      expect(isSpecArtifact(spec)).toBe(true);
      expect(sortArtifactsForSpecPicker([regular, spec]).map((a) => a.id)).toEqual([
        "art_b",
        "art_a",
      ]);
    });

    it("formats card event kinds into readable labels", () => {
      expect(formatEventKindLabel("input_requested")).toBe("requested input");
      expect(formatEventKindLabel("input_answered")).toBe("answered input");
      expect(formatEventKindLabel("spec_synced")).toBe("synced from spec");
    });
  });
});
