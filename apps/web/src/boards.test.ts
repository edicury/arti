import {
  type Artifact,
  type BoardCard,
  type BoardWorkflowConfig,
  createDeliveryGatedWorkflow,
} from "@arti/shared";
import { describe, expect, it, vi } from "vitest";
import {
  applyOptimisticCardMove,
  applyOptimisticCardPatch,
  buildSwimlaneDropPatch,
  formatEventKindLabel,
  formatLeaseRemaining,
  getAttentionItems,
  getCardSwimlaneId,
  getColumnMeta,
  getWorkflowLaneMeta,
  groupCardsByColumn,
  groupCardsIntoSwimlanes,
  isSpecArtifact,
  sortArtifactsForSpecPicker,
  UNASSIGNED_SWIMLANE_ID,
  UNCATEGORIZED_SWIMLANE_ID,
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
    blocked: false,
    blockedReason: null,
    blockedByCardIds: [],
    attachmentCount: 0,
    revision: 1,
    workflowEvidence: null,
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

    it("calls soft-delete lane, restore lane, and list deleted lanes endpoints with expected paths and bodies", async () => {
      const recorded: Array<{ url: string; method: string; body: unknown }> = [];

      const mockFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        recorded.push({ url, method, body });

        if (url.endsWith("/lanes/delete")) {
          return new Response(
            JSON.stringify({ deletedCount: 3, laneId: "Backend", groupBy: "topic" }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/lanes/restore")) {
          return new Response(
            JSON.stringify({ restoredCount: 3, laneId: "Backend", groupBy: "topic" }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            items: [
              {
                laneId: "Backend",
                label: "Backend",
                cardCount: 3,
                deletedAt: "2026-12-17T12:00:00.000Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      });

      const client = createApiClient({
        baseUrl: "http://localhost:4000",
        fetch: mockFetch,
      });

      const deletedRes = await client.softDeleteBoardLane("brd_01", {
        groupBy: "topic",
        laneId: "Backend",
      });
      const listDefaultRes = await client.listDeletedBoardLanes("brd_01");
      const listPriorityRes = await client.listDeletedBoardLanes("brd_01", "priority");
      const restoredRes = await client.restoreBoardLane("brd_01", {
        groupBy: "topic",
        laneId: "Backend",
      });

      expect(deletedRes).toEqual({ deletedCount: 3, laneId: "Backend", groupBy: "topic" });
      expect(listDefaultRes.items).toHaveLength(1);
      expect(listPriorityRes.items).toHaveLength(1);
      expect(restoredRes).toEqual({ restoredCount: 3, laneId: "Backend", groupBy: "topic" });

      expect(recorded).toEqual([
        {
          url: "http://localhost:4000/v1/boards/brd_01/lanes/delete",
          method: "POST",
          body: { groupBy: "topic", laneId: "Backend" },
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/lanes/deleted?groupBy=topic",
          method: "GET",
          body: undefined,
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/lanes/deleted?groupBy=priority",
          method: "GET",
          body: undefined,
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/lanes/restore",
          method: "POST",
          body: { groupBy: "topic", laneId: "Backend" },
        },
      ]);
    });

    it("calls workflow preset, workflow config, and card approval endpoints", async () => {
      const recorded: Array<{ url: string; method: string; body: unknown }> = [];
      const mockFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        recorded.push({ url, method, body });
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      });

      const client = createApiClient({
        baseUrl: "http://localhost:4000",
        fetch: mockFetch,
      });

      const deliveryWorkflow = createDeliveryGatedWorkflow();
      await client.listWorkflowPresets();
      await client.getBoardWorkflow("brd_01");
      await client.updateBoardWorkflow("brd_01", {
        workflow: deliveryWorkflow,
        laneRemapping: { old_lane: "ready" },
      });
      await client.listCardApprovals("brd_01", "crd_01");
      await client.grantCardApproval("brd_01", "crd_01", {
        toLaneId: "ready_to_merge",
        scope: "transition",
        decision: "approved",
        approverName: "Ada",
      });
      await client.revokeCardApproval("brd_01", "crd_01", "apr_01", {
        reason: "Needs re-check",
      });

      expect(recorded).toEqual([
        {
          url: "http://localhost:4000/v1/boards/workflow-presets",
          method: "GET",
          body: undefined,
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/workflow",
          method: "GET",
          body: undefined,
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/workflow",
          method: "PUT",
          body: {
            workflow: deliveryWorkflow,
            laneRemapping: { old_lane: "ready" },
          },
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/cards/crd_01/approvals",
          method: "GET",
          body: undefined,
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/cards/crd_01/approvals",
          method: "POST",
          body: {
            toLaneId: "ready_to_merge",
            scope: "transition",
            decision: "approved",
            approverName: "Ada",
          },
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/cards/crd_01/approvals/apr_01/revoke",
          method: "POST",
          body: { reason: "Needs re-check" },
        },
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
      expect(grouped.ready?.map((c) => c.id)).toEqual(["crd_1", "crd_2"]);
      expect(grouped.needs_input?.map((c) => c.id)).toEqual(["crd_3"]);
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
      expect(formatEventKindLabel("attachment_added")).toBe("added attachment");
      expect(formatEventKindLabel("attachment_removed")).toBe("removed attachment");
      expect(formatEventKindLabel("approval_granted")).toBe("granted approval");
      expect(formatEventKindLabel("approval_revoked")).toBe("revoked approval");
      expect(formatEventKindLabel("approval_invalidated")).toBe("invalidated approval");
      expect(formatEventKindLabel("workflow_updated")).toBe("updated workflow");
    });

    it("supports custom workflow lanes in groupCardsByColumn, getAttentionItems, and groupCardsIntoSwimlanes", () => {
      const customWorkflow: BoardWorkflowConfig = {
        ...createDeliveryGatedWorkflow(),
        lanes: [
          { id: "triage", label: "Triage", role: "backlog", color: "zinc" },
          { id: "queued", label: "Queued", role: "queue", color: "sky", claimable: true },
          { id: "building", label: "Building", role: "active", color: "indigo" },
          { id: "awaiting_owner", label: "Awaiting Owner", role: "input_required", color: "amber" },
          { id: "qa_review", label: "QA Review", role: "review", color: "violet" },
          { id: "shipped", label: "Shipped", role: "terminal", color: "emerald" },
        ],
        defaults: {
          intakeLaneId: "triage",
          queueLaneId: "queued",
          activeLaneId: "building",
          inputRequiredLaneId: "awaiting_owner",
          reviewLaneId: "qa_review",
          approveTargetLaneId: "shipped",
          changesRequestedLaneId: "queued",
          terminalLaneIds: ["shipped"],
        },
      };

      const mergeLaneMeta = getWorkflowLaneMeta({
        id: "ready_to_merge",
        label: "Ready to Merge",
        role: "merge_ready",
      });
      expect(mergeLaneMeta).toEqual({
        id: "ready_to_merge",
        label: "Ready to Merge",
        dotClass: "bg-cyan-500",
        emptyLabel: "Nothing ready to merge",
      });
      expect(getColumnMeta("qa_review", customWorkflow).label).toBe("QA Review");

      const now = Date.parse("2026-12-17T12:00:00.000Z");
      const cards = [
        makeCard({ id: "crd_1", column: "awaiting_owner", tags: ["Core"], position: 0 }),
        makeCard({ id: "crd_2", column: "qa_review", tags: ["Core"], position: 1 }),
        makeCard({
          id: "crd_3",
          column: "building",
          tags: ["Core"],
          position: 2,
          leaseExpiresAt: "2026-12-17T11:50:00.000Z",
        }),
        makeCard({ id: "crd_4", column: "shipped", tags: ["Core"], blocked: true, position: 3 }),
        makeCard({ id: "crd_5", column: "queued", tags: ["Core"], blocked: true, position: 4 }),
        makeCard({ id: "crd_extra", column: "legacy_unknown", tags: ["Core"], position: 5 }),
      ];

      const grouped = groupCardsByColumn(cards, customWorkflow);
      expect(Object.keys(grouped)).toContain("triage");
      expect(Object.keys(grouped)).toContain("shipped");
      expect(grouped.building?.map((c) => c.id)).toEqual(["crd_3"]);
      expect(grouped.legacy_unknown?.map((c) => c.id)).toEqual(["crd_extra"]);

      const attention = getAttentionItems(cards, now, customWorkflow);
      expect(attention.map((i) => ({ id: i.card.id, reason: i.reason }))).toEqual([
        { id: "crd_1", reason: "needs_input" },
        { id: "crd_2", reason: "in_review" },
        { id: "crd_3", reason: "stale_lease" },
        { id: "crd_5", reason: "blocked" },
      ]);

      const swimlanes = groupCardsIntoSwimlanes(cards, "topic", customWorkflow);
      expect(swimlanes[0]).toMatchObject({
        id: "Core",
        doneCount: 1,
        needsInputCount: 1,
        inProgressCount: 1,
      });
    });
  });

  describe("swimlane grouping & cross-lane drop helpers", () => {
    it("returns an empty array when groupBy is 'none'", () => {
      const cards = [makeCard({ id: "crd_1", tags: ["Backend"] })];
      expect(groupCardsIntoSwimlanes(cards, "none")).toEqual([]);
    });

    it("groups cards by primary topic case-insensitively, sorts alphabetically, and places Uncategorized last", () => {
      const cards = [
        makeCard({ id: "crd_1", tags: ["Frontend", "ui"], column: "done", position: 1 }),
        makeCard({ id: "crd_2", tags: ["Backend", "api"], column: "in_progress", position: 0 }),
        makeCard({ id: "crd_3", tags: ["frontend", "css"], column: "needs_input", position: 0 }),
        makeCard({ id: "crd_4", tags: [], column: "ready", position: 0 }),
        makeCard({ id: "crd_5", tags: ["  "], column: "done", position: 1 }),
        makeCard({ id: "crd_6", tags: ["backend"], column: "done", position: 2 }),
      ];

      const lanes = groupCardsIntoSwimlanes(cards, "topic");
      expect(lanes.map((l) => ({ id: l.id, label: l.label }))).toEqual([
        { id: "Backend", label: "Backend" },
        { id: "Frontend", label: "Frontend" },
        { id: UNCATEGORIZED_SWIMLANE_ID, label: "Uncategorized" },
      ]);

      expect(lanes[0]).toMatchObject({
        id: "Backend",
        doneCount: 1,
        inProgressCount: 1,
        needsInputCount: 0,
      });
      expect(lanes[0]?.cards.map((c) => c.id)).toEqual(["crd_2", "crd_6"]);

      expect(lanes[1]).toMatchObject({
        id: "Frontend",
        doneCount: 1,
        inProgressCount: 0,
        needsInputCount: 1,
      });
      expect(lanes[1]?.cards.map((c) => c.id)).toEqual(["crd_3", "crd_1"]);

      expect(lanes[2]).toMatchObject({
        id: UNCATEGORIZED_SWIMLANE_ID,
        label: "Uncategorized",
        doneCount: 1,
        inProgressCount: 0,
        needsInputCount: 0,
      });
      expect(lanes[2]?.cards.map((c) => c.id)).toEqual(["crd_4", "crd_5"]);
    });

    it("groups cards by priority in strict p0-p3 order and omits empty priority lanes", () => {
      const cards = [
        makeCard({ id: "crd_p3", priority: "p3", column: "backlog" }),
        makeCard({ id: "crd_p0", priority: "p0", column: "in_progress" }),
        makeCard({ id: "crd_p1_a", priority: "p1", column: "done" }),
        makeCard({ id: "crd_p1_b", priority: "p1", column: "needs_input" }),
      ];

      const lanes = groupCardsIntoSwimlanes(cards, "priority");
      expect(lanes.map((l) => l.id)).toEqual(["p0", "p1", "p3"]);
      expect(lanes.map((l) => l.label)).toEqual(["P0", "P1", "P3"]);
      expect(lanes[0]).toMatchObject({ inProgressCount: 1, doneCount: 0, needsInputCount: 0 });
      expect(lanes[1]).toMatchObject({ inProgressCount: 0, doneCount: 1, needsInputCount: 1 });
    });

    it("groups cards by agent alphabetically with Unassigned last", () => {
      const cards = [
        makeCard({ id: "crd_1", claimedBy: "worker-b", column: "in_progress" }),
        makeCard({ id: "crd_2", claimedBy: null, column: "ready" }),
        makeCard({ id: "crd_3", claimedBy: "worker-a", column: "done" }),
        makeCard({ id: "crd_4", claimedBy: "worker-a", column: "needs_input" }),
      ];

      const lanes = groupCardsIntoSwimlanes(cards, "agent");
      expect(lanes.map((l) => ({ id: l.id, label: l.label }))).toEqual([
        { id: "worker-a", label: "worker-a" },
        { id: "worker-b", label: "worker-b" },
        { id: UNASSIGNED_SWIMLANE_ID, label: "Unassigned" },
      ]);
      expect(lanes[0]).toMatchObject({ doneCount: 1, needsInputCount: 1, inProgressCount: 0 });
      expect(lanes[1]).toMatchObject({ doneCount: 0, needsInputCount: 0, inProgressCount: 1 });
    });

    it("builds topic drop patches preserving secondary tags and deduplicating case-insensitively", () => {
      const card = makeCard({
        id: "crd_1",
        column: "ready",
        tags: ["Backend", "frontend", "api", "API"],
      });

      // Cross-lane + cross-column drop
      expect(buildSwimlaneDropPatch(card, "in_progress", "topic", "Frontend")).toEqual({
        column: "in_progress",
        tags: ["Frontend", "api"],
      });

      // Same column, move to Uncategorized
      expect(buildSwimlaneDropPatch(card, "ready", "topic", UNCATEGORIZED_SWIMLANE_ID)).toEqual({
        tags: [],
      });

      // Same lane (case-insensitive) + different column -> only column changes
      expect(buildSwimlaneDropPatch(card, "done", "topic", "backend")).toEqual({
        column: "done",
      });

      // Exact same lane & column -> null (no-op)
      expect(buildSwimlaneDropPatch(card, "ready", "topic", "Backend")).toBeNull();

      // Uncategorized card dropped on Uncategorized in same column -> null
      const uncategorized = makeCard({ id: "crd_2", column: "backlog", tags: [] });
      expect(
        buildSwimlaneDropPatch(uncategorized, "backlog", "topic", UNCATEGORIZED_SWIMLANE_ID),
      ).toBeNull();
    });

    it("builds priority and agent drop patches correctly", () => {
      const card = makeCard({
        id: "crd_1",
        column: "ready",
        priority: "p2",
        claimedBy: "worker-a",
      });

      // Cross-priority + cross-column
      expect(buildSwimlaneDropPatch(card, "in_review", "priority", "p0")).toEqual({
        column: "in_review",
        priority: "p0",
      });

      // Cross-priority, same column
      expect(buildSwimlaneDropPatch(card, "ready", "priority", "p1")).toEqual({
        priority: "p1",
      });

      // Same priority, same column -> null
      expect(buildSwimlaneDropPatch(card, "ready", "priority", "p2")).toBeNull();

      // Agent swimlanes only change column, never claimedBy
      expect(buildSwimlaneDropPatch(card, "done", "agent", "worker-b")).toEqual({
        column: "done",
      });
      expect(buildSwimlaneDropPatch(card, "ready", "agent", "worker-b")).toBeNull();
    });

    it("applies optimistic card patches across column, priority, and tags", () => {
      const cards = [
        makeCard({ id: "crd_1", column: "ready", priority: "p2", tags: ["Backend"], position: 0 }),
        makeCard({ id: "crd_2", column: "in_progress", position: 2 }),
      ];

      const patched = applyOptimisticCardPatch(cards, "crd_1", {
        column: "in_progress",
        priority: "p0",
        tags: ["Frontend"],
      });

      expect(patched.find((c) => c.id === "crd_1")).toMatchObject({
        column: "in_progress",
        position: 3,
        priority: "p0",
        tags: ["Frontend"],
      });
    });
  });

  describe("attention queue & swimlane lookup helpers", () => {
    it("orders attention items by reason (needs_input -> in_review -> stale_lease), then priority, then updatedAt desc", () => {
      const now = Date.parse("2026-12-17T12:00:00.000Z");

      const cards = [
        // Excluded cards
        makeCard({ id: "crd_backlog", column: "backlog", priority: "p0" }),
        makeCard({ id: "crd_ready", column: "ready", priority: "p0" }),
        makeCard({ id: "crd_done", column: "done", priority: "p0" }),
        makeCard({
          id: "crd_healthy_prog",
          column: "in_progress",
          priority: "p0",
          leaseExpiresAt: "2026-12-17T12:15:00.000Z",
        }),
        makeCard({
          id: "crd_no_lease_prog",
          column: "in_progress",
          priority: "p0",
          leaseExpiresAt: null,
        }),
        // Included: stale leases
        makeCard({
          id: "crd_stale_p2",
          column: "in_progress",
          priority: "p2",
          leaseExpiresAt: "2026-12-17T11:50:00.000Z",
          updatedAt: "2026-12-17T11:55:00.000Z",
        }),
        makeCard({
          id: "crd_stale_p0",
          column: "in_progress",
          priority: "p0",
          leaseExpiresAt: "2026-12-17T11:45:00.000Z",
          updatedAt: "2026-12-17T11:40:00.000Z",
        }),
        // Included: in_review
        makeCard({
          id: "crd_rev_p1_older",
          column: "in_review",
          priority: "p1",
          updatedAt: "2026-12-17T10:00:00.000Z",
        }),
        makeCard({
          id: "crd_rev_p1_newer",
          column: "in_review",
          priority: "p1",
          updatedAt: "2026-12-17T11:30:00.000Z",
        }),
        makeCard({
          id: "crd_rev_p0",
          column: "in_review",
          priority: "p0",
          updatedAt: "2026-12-17T09:00:00.000Z",
        }),
        // Included: needs_input
        makeCard({
          id: "crd_input_p2",
          column: "needs_input",
          priority: "p2",
          updatedAt: "2026-12-17T11:59:00.000Z",
        }),
        makeCard({
          id: "crd_input_p0",
          column: "needs_input",
          priority: "p0",
          updatedAt: "2026-12-17T08:00:00.000Z",
        }),
      ];

      const items = getAttentionItems(cards, now);
      expect(items.map((item) => ({ id: item.card.id, reason: item.reason }))).toEqual([
        { id: "crd_input_p0", reason: "needs_input" },
        { id: "crd_input_p2", reason: "needs_input" },
        { id: "crd_rev_p0", reason: "in_review" },
        { id: "crd_rev_p1_newer", reason: "in_review" },
        { id: "crd_rev_p1_older", reason: "in_review" },
        { id: "crd_stale_p0", reason: "stale_lease" },
        { id: "crd_stale_p2", reason: "stale_lease" },
      ]);
    });

    it("includes non-done blocked cards at rank 3 and excludes done blocked cards", () => {
      const now = Date.parse("2026-12-17T12:00:00.000Z");

      const cards = [
        makeCard({
          id: "crd_done_blocked",
          column: "done",
          priority: "p0",
          blocked: true,
          blockedReason: "Old blocker",
        }),
        makeCard({
          id: "crd_ready_blocked_p2",
          column: "ready",
          priority: "p2",
          blocked: true,
          blockedReason: "Waiting on API",
          updatedAt: "2026-12-17T11:30:00.000Z",
        }),
        makeCard({
          id: "crd_backlog_blocked_p0",
          column: "backlog",
          priority: "p0",
          blocked: true,
          blockedByCardIds: ["crd_stale"],
          updatedAt: "2026-12-17T10:00:00.000Z",
        }),
        makeCard({
          id: "crd_stale",
          column: "in_progress",
          priority: "p3",
          leaseExpiresAt: "2026-12-17T11:50:00.000Z",
          blocked: true,
        }),
        makeCard({
          id: "crd_input_blocked",
          column: "needs_input",
          priority: "p3",
          blocked: true,
        }),
      ];

      const items = getAttentionItems(cards, now);
      expect(items.map((item) => ({ id: item.card.id, reason: item.reason }))).toEqual([
        { id: "crd_input_blocked", reason: "needs_input" },
        { id: "crd_stale", reason: "stale_lease" },
        { id: "crd_backlog_blocked_p0", reason: "blocked" },
        { id: "crd_ready_blocked_p2", reason: "blocked" },
      ]);
    });

    it("resolves card swimlane IDs across none, topic, priority, and agent groupings", () => {
      const tagged = makeCard({
        id: "crd_1",
        tags: [" Backend ", "api"],
        priority: "p1",
        claimedBy: " worker-a ",
      });
      const untaggedUnassigned = makeCard({
        id: "crd_2",
        tags: ["  "],
        priority: "p3",
        claimedBy: null,
      });

      expect(getCardSwimlaneId(tagged, "none")).toBeNull();
      expect(getCardSwimlaneId(tagged, "topic")).toBe("Backend");
      expect(getCardSwimlaneId(untaggedUnassigned, "topic")).toBe(UNCATEGORIZED_SWIMLANE_ID);
      expect(getCardSwimlaneId(tagged, "priority")).toBe("p1");
      expect(getCardSwimlaneId(untaggedUnassigned, "priority")).toBe("p3");
      expect(getCardSwimlaneId(tagged, "agent")).toBe("worker-a");
      expect(getCardSwimlaneId(untaggedUnassigned, "agent")).toBe(UNASSIGNED_SWIMLANE_ID);
    });
  });
});
