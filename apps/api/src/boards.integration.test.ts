import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDbClient, type DbClient, migrateDb, seedLocalWorkspace } from "@arti/db";
import type {
  ApiError,
  ArtifactDetailResponse,
  BoardCard,
  BoardCardDetailResponse,
  BoardCardEvent,
  BoardDetailResponse,
  BoardInboxResponse,
  BoardSummary,
  ClaimNextCardResponse,
  Folder,
  ListBoardsResponse,
  ListDeletedLanesResponse,
  RestoreBoardLaneResponse,
  SoftDeleteBoardLaneResponse,
  SyncBoardFromSpecResponse,
} from "@arti/shared";
import { LocalFsStorageAdapter } from "@arti/storage";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ApiLogger, createApp } from "./app.js";
import { type ApiConfig, parseApiConfig } from "./config.js";

const silentLogger: ApiLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};

interface TestHarness {
  readonly dbClient: DbClient;
  readonly storageDir: string;
  readonly storage: LocalFsStorageAdapter;
  readonly config: ApiConfig;
  readonly app: ReturnType<typeof createApp>;
}

async function createTestHarness(configOverrides?: Partial<ApiConfig>): Promise<TestHarness> {
  const storageDir = await mkdtemp(join(tmpdir(), "arti-boards-test-"));
  const dbClient = createDbClient({ databaseUrl: "memory://" });
  await migrateDb(dbClient);
  await seedLocalWorkspace(dbClient.db);

  const storage = new LocalFsStorageAdapter(storageDir);
  const baseConfig = parseApiConfig({
    DATABASE_URL: "memory://",
    STORAGE_DRIVER: "local",
    STORAGE_LOCAL_DIR: storageDir,
    ENABLE_API_DOCS: "true",
    LOG_LEVEL: "silent",
  });
  const config: ApiConfig = { ...baseConfig, ...configOverrides };

  const app = createApp({
    db: dbClient.db,
    storage,
    config,
    logger: silentLogger,
  });

  return { dbClient, storageDir, storage, config, app };
}

function jsonRequest(
  path: string,
  init: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Request {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...init.headers,
  };
  const requestInit: RequestInit = {
    method: init.method ?? "GET",
    headers,
  };
  if (init.body !== undefined) {
    requestInit.body = JSON.stringify(init.body);
  }
  return new Request(`http://localhost${path}`, requestInit);
}

async function createTestFolder(app: ReturnType<typeof createApp>, name: string): Promise<Folder> {
  const res = await app.request(
    jsonRequest("/v1/folders", {
      method: "POST",
      body: { name },
    }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as Folder;
}

async function createSpecArtifact(
  app: ReturnType<typeof createApp>,
  specMeta: Record<string, unknown>,
): Promise<ArtifactDetailResponse> {
  const res = await app.request(
    jsonRequest("/v1/artifacts", {
      method: "POST",
      body: {
        title: "Arti Boards Spec",
        mimeType: "application/vnd.arti.react",
        entrypoint: "App.tsx",
        files: {
          "App.tsx": "export default function App() { return null; }",
          "spec-meta.json": JSON.stringify(specMeta, null, 2),
        },
      },
    }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as ArtifactDetailResponse;
}

describe("Boards REST API integration", () => {
  let harness: TestHarness;

  beforeEach(async () => {
    harness = await createTestHarness();
  });

  afterEach(async () => {
    await harness.dbClient.close();
    await rm(harness.storageDir, { recursive: true, force: true });
  });

  it("supports board CRUD, folder scoping, and global inbox", async () => {
    const folderA = await createTestFolder(harness.app, "Project Alpha");
    const folderB = await createTestFolder(harness.app, "Project Beta");

    const createResA = await harness.app.request(
      jsonRequest("/v1/boards", {
        method: "POST",
        body: {
          title: "Alpha Execution",
          description: "Track Alpha tasks",
          folderId: folderA.id,
        },
      }),
    );
    expect(createResA.status).toBe(201);
    const boardA = (await createResA.json()) as BoardSummary;
    expect(boardA.id).toMatch(/^brd_/);
    expect(boardA.folderId).toBe(folderA.id);
    expect(boardA.needsInputCount).toBe(0);
    expect(boardA.cardCounts.backlog).toBe(0);

    const createResB = await harness.app.request(
      jsonRequest("/v1/boards", {
        method: "POST",
        body: {
          title: "Beta Execution",
          folderId: folderB.id,
        },
      }),
    );
    expect(createResB.status).toBe(201);
    const boardB = (await createResB.json()) as BoardSummary;

    // Filter list by folderId
    const listFolderA = await harness.app.request(jsonRequest(`/v1/boards?folderId=${folderA.id}`));
    expect(listFolderA.status).toBe(200);
    const listFolderABody = (await listFolderA.json()) as ListBoardsResponse;
    expect(listFolderABody.items.map((b) => b.id)).toEqual([boardA.id]);

    // Update board
    const patchRes = await harness.app.request(
      jsonRequest(`/v1/boards/${boardA.id}`, {
        method: "PATCH",
        body: { title: "Alpha Execution v2", visibility: "unlisted" },
      }),
    );
    expect(patchRes.status).toBe(200);
    const updatedBoardA = (await patchRes.json()) as BoardSummary;
    expect(updatedBoardA.title).toBe("Alpha Execution v2");
    expect(updatedBoardA.visibility).toBe("unlisted");

    // Create cards on both boards and move to needs_input
    const cardARes = await harness.app.request(
      jsonRequest(`/v1/boards/${boardA.id}/cards`, {
        method: "POST",
        body: { title: "Confirm API contract", column: "ready", priority: "p1" },
      }),
    );
    expect(cardARes.status).toBe(201);
    const cardA = (await cardARes.json()) as BoardCard;

    const cardBRes = await harness.app.request(
      jsonRequest(`/v1/boards/${boardB.id}/cards`, {
        method: "POST",
        body: { title: "Pick color palette", column: "ready", priority: "p2" },
      }),
    );
    expect(cardBRes.status).toBe(201);
    const cardB = (await cardBRes.json()) as BoardCard;

    const reqInputA = await harness.app.request(
      jsonRequest(`/v1/boards/${boardA.id}/cards/${cardA.id}/request-input`, {
        method: "POST",
        body: {
          agentName: "worker-1",
          question: "Use cursor pagination or offset?",
          kind: "choice",
          options: ["cursor", "offset"],
        },
      }),
    );
    expect(reqInputA.status).toBe(200);

    const reqInputB = await harness.app.request(
      jsonRequest(`/v1/boards/${boardB.id}/cards/${cardB.id}/request-input`, {
        method: "POST",
        body: {
          agentName: "worker-2",
          question: "Approve dark mode palette?",
          kind: "approval",
        },
      }),
    );
    expect(reqInputB.status).toBe(200);

    // Global inbox includes both boards' needs_input cards
    const inboxRes = await harness.app.request(jsonRequest("/v1/boards/inbox"));
    expect(inboxRes.status).toBe(200);
    const inbox = (await inboxRes.json()) as BoardInboxResponse;
    expect(inbox.totalNeedsInput).toBe(2);
    expect(inbox.items.map((item) => item.card.id)).toEqual(
      expect.arrayContaining([cardA.id, cardB.id]),
    );

    // Soft-delete boardB -> excluded from list & inbox
    const delRes = await harness.app.request(
      jsonRequest(`/v1/boards/${boardB.id}`, { method: "DELETE" }),
    );
    expect(delRes.status).toBe(204);

    const inboxAfterDelete = (await (
      await harness.app.request(jsonRequest("/v1/boards/inbox"))
    ).json()) as BoardInboxResponse;
    expect(inboxAfterDelete.totalNeedsInput).toBe(1);
    expect(inboxAfterDelete.items[0]?.boardId).toBe(boardA.id);

    const getDeleted = await harness.app.request(jsonRequest(`/v1/boards/${boardB.id}`));
    expect(getDeleted.status).toBe(404);
  });

  it("enforces atomic claim, claim-next priority ordering, heartbeat, and release", async () => {
    const board = (await (
      await harness.app.request(
        jsonRequest("/v1/boards", {
          method: "POST",
          body: { title: "Worker Queue" },
        }),
      )
    ).json()) as BoardSummary;

    const createCard = async (
      title: string,
      priority: "p0" | "p1" | "p2" | "p3",
      column = "ready",
    ) => {
      const res = await harness.app.request(
        jsonRequest(`/v1/boards/${board.id}/cards`, {
          method: "POST",
          body: { title, priority, column },
        }),
      );
      expect(res.status).toBe(201);
      return (await res.json()) as BoardCard;
    };

    const p2Card = await createCard("Medium task", "p2");
    const p0CardFirst = await createCard("Critical task 1", "p0");
    const p0CardSecond = await createCard("Critical task 2", "p0");
    const backlogCard = await createCard("Not ready yet", "p0", "backlog");

    // Claiming a backlog card fails with 409
    const claimBacklog = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${backlogCard.id}/claim`, {
        method: "POST",
        body: { agentName: "agent-a" },
      }),
    );
    expect(claimBacklog.status).toBe(409);

    // Concurrent/double-claim on p2Card: only one succeeds, the other gets 409
    const [claim1, claim2] = await Promise.all([
      harness.app.request(
        jsonRequest(`/v1/boards/${board.id}/cards/${p2Card.id}/claim`, {
          method: "POST",
          body: { agentName: "agent-a", leaseSeconds: 600 },
        }),
      ),
      harness.app.request(
        jsonRequest(`/v1/boards/${board.id}/cards/${p2Card.id}/claim`, {
          method: "POST",
          body: { agentName: "agent-b", leaseSeconds: 600 },
        }),
      ),
    ]);

    const statuses = [claim1.status, claim2.status].sort();
    expect(statuses).toEqual([200, 409]);

    const winnerRes = claim1.status === 200 ? claim1 : claim2;
    const loserRes = claim1.status === 409 ? claim1 : claim2;
    const winnerCard = (await winnerRes.json()) as BoardCard;
    const loserError = (await loserRes.json()) as ApiError;

    expect(winnerCard.column).toBe("in_progress");
    expect(winnerCard.agentStatus).toBe("working");
    expect(winnerCard.leaseExpiresAt).not.toBeNull();
    expect(loserError.error.code).toBe("CONFLICT");

    // Heartbeat extends lease & updates progressNote
    const winnerAgent = winnerCard.claimedBy as string;
    const otherAgent = winnerAgent === "agent-a" ? "agent-b" : "agent-a";

    const badHeartbeat = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${p2Card.id}/heartbeat`, {
        method: "POST",
        body: { agentName: otherAgent, progressNote: "Hijack attempt" },
      }),
    );
    expect(badHeartbeat.status).toBe(409);

    const goodHeartbeat = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${p2Card.id}/heartbeat`, {
        method: "POST",
        body: {
          agentName: winnerAgent,
          leaseSeconds: 1800,
          progressNote: "Halfway done with migrations",
        },
      }),
    );
    expect(goodHeartbeat.status).toBe(200);
    const heartbeated = (await goodHeartbeat.json()) as BoardCard;
    expect(heartbeated.progressNote).toBe("Halfway done with migrations");
    expect(Date.parse(heartbeated.leaseExpiresAt as string)).toBeGreaterThan(
      Date.parse(winnerCard.leaseExpiresAt as string),
    );

    // claim-next picks highest priority (p0) and lowest position first
    const next1 = (await (
      await harness.app.request(
        jsonRequest(`/v1/boards/${board.id}/cards/claim-next`, {
          method: "POST",
          body: { agentName: "agent-c" },
        }),
      )
    ).json()) as ClaimNextCardResponse;
    expect(next1.card?.id).toBe(p0CardFirst.id);
    expect(next1.card?.column).toBe("in_progress");

    const next2 = (await (
      await harness.app.request(
        jsonRequest(`/v1/boards/${board.id}/cards/claim-next`, {
          method: "POST",
          body: { agentName: "agent-d" },
        }),
      )
    ).json()) as ClaimNextCardResponse;
    expect(next2.card?.id).toBe(p0CardSecond.id);

    // No ready cards left -> returns { card: null }
    const nextEmpty = (await (
      await harness.app.request(
        jsonRequest(`/v1/boards/${board.id}/cards/claim-next`, {
          method: "POST",
          body: { agentName: "agent-e" },
        }),
      )
    ).json()) as ClaimNextCardResponse;
    expect(nextEmpty.card).toBeNull();

    // Release p2Card -> returns to ready and can be claimed again
    const releaseRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${p2Card.id}/release`, {
        method: "POST",
        body: { agentName: winnerAgent, reason: "Switching to higher priority" },
      }),
    );
    expect(releaseRes.status).toBe(200);
    const released = (await releaseRes.json()) as BoardCard;
    expect(released.column).toBe("ready");
    expect(released.claimedBy).toBeNull();
    expect(released.leaseExpiresAt).toBeNull();
    expect(released.agentStatus).toBe("idle");

    const reclaim = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${p2Card.id}/claim`, {
        method: "POST",
        body: { agentName: "agent-z" },
      }),
    );
    expect(reclaim.status).toBe(200);
  });

  it("supports request-input -> answer-input -> re-claim and review loop", async () => {
    const board = (await (
      await harness.app.request(
        jsonRequest("/v1/boards", {
          method: "POST",
          body: { title: "Human-in-the-loop Board" },
        }),
      )
    ).json()) as BoardSummary;

    const card = (await (
      await harness.app.request(
        jsonRequest(`/v1/boards/${board.id}/cards`, {
          method: "POST",
          body: { title: "Implement webhook retries", column: "ready", priority: "p1" },
        }),
      )
    ).json()) as BoardCard;

    // 1. Agent claims card
    const claimedRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/claim`, {
        method: "POST",
        body: { agentName: "coder-agent" },
      }),
    );
    expect(claimedRes.status).toBe(200);

    // 2. Agent requests human input
    const askRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/request-input`, {
        method: "POST",
        body: {
          agentName: "coder-agent",
          question: "Max retry attempts?",
          kind: "choice",
          options: ["3", "5", "10"],
        },
      }),
    );
    expect(askRes.status).toBe(200);
    const askedCard = (await askRes.json()) as BoardCard;
    expect(askedCard.column).toBe("needs_input");
    expect(askedCard.agentStatus).toBe("waiting_input");
    expect(askedCard.leaseExpiresAt).toBeNull();
    expect(askedCard.inputRequest?.question).toBe("Max retry attempts?");

    // 3. Human answers input -> moves back to ready
    const answerRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/answer-input`, {
        method: "POST",
        body: {
          answer: "5",
          answeredBy: "edison",
        },
      }),
    );
    expect(answerRes.status).toBe(200);
    const answeredCard = (await answerRes.json()) as BoardCard;
    expect(answeredCard.column).toBe("ready");
    expect(answeredCard.agentStatus).toBe("idle");
    expect(answeredCard.inputRequest?.answer).toBe("5");
    expect(answeredCard.inputRequest?.answeredBy).toBe("edison");
    expect(answeredCard.inputRequest?.answeredAt).toBeDefined();

    // 4. Another agent (or same agent) can re-claim since column=ready and leaseExpiresAt=null
    const reclaimRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/claim`, {
        method: "POST",
        body: { agentName: "coder-agent-2" },
      }),
    );
    expect(reclaimRes.status).toBe(200);
    const reclaimed = (await reclaimRes.json()) as BoardCard;
    expect(reclaimed.claimedBy).toBe("coder-agent-2");
    expect(reclaimed.column).toBe("in_progress");

    // 5. Submit for review with deliverables
    const reviewArtifact = await createSpecArtifact(harness.app, { phases: [] });
    const submitRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/submit-review`, {
        method: "POST",
        body: {
          agentName: "coder-agent-2",
          summary: "Implemented exponential backoff with 5 retries",
          linkedArtifactIds: [reviewArtifact.artifact.id],
          externalLinks: [{ label: "PR #99", url: "https://github.com/acme/repo/pull/99" }],
        },
      }),
    );
    expect(submitRes.status).toBe(200);
    const inReview = (await submitRes.json()) as BoardCard;
    expect(inReview.column).toBe("in_review");
    expect(inReview.agentStatus).toBe("idle");
    expect(inReview.leaseExpiresAt).toBeNull();
    expect(inReview.linkedArtifactIds).toContain(reviewArtifact.artifact.id);
    expect(inReview.externalLinks).toHaveLength(1);

    // 6. Reviewer requests changes -> back to ready
    const reqChangesRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/review-decision`, {
        method: "POST",
        body: {
          decision: "request_changes",
          feedback: "Add jitter to retry delay",
          reviewerName: "edison",
        },
      }),
    );
    expect(reqChangesRes.status).toBe(200);
    const backToReady = (await reqChangesRes.json()) as BoardCard;
    expect(backToReady.column).toBe("ready");

    // 7. Re-claim, add comment, re-submit, approve -> done
    expect(
      (
        await harness.app.request(
          jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/claim`, {
            method: "POST",
            body: { agentName: "coder-agent-2" },
          }),
        )
      ).status,
    ).toBe(200);

    const commentRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/comments`, {
        method: "POST",
        body: {
          actorType: "agent",
          actorName: "coder-agent-2",
          body: "Added full jitter and unit tests",
        },
      }),
    );
    expect(commentRes.status).toBe(201);
    const comment = (await commentRes.json()) as BoardCardEvent;
    expect(comment.kind).toBe("comment");

    expect(
      (
        await harness.app.request(
          jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/submit-review`, {
            method: "POST",
            body: {
              agentName: "coder-agent-2",
              summary: "Added jitter",
            },
          }),
        )
      ).status,
    ).toBe(200);

    const approveRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/review-decision`, {
        method: "POST",
        body: {
          decision: "approve",
          feedback: "LGTM",
          reviewerName: "edison",
        },
      }),
    );
    expect(approveRes.status).toBe(200);
    const doneCard = (await approveRes.json()) as BoardCard;
    expect(doneCard.column).toBe("done");

    // Verify full event timeline in ascending order
    const detailRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}`),
    );
    expect(detailRes.status).toBe(200);
    const cardDetail = (await detailRes.json()) as BoardCardDetailResponse;
    expect(cardDetail.events.map((e) => e.kind)).toEqual([
      "status_change",
      "claimed",
      "input_requested",
      "input_answered",
      "claimed",
      "review_submitted",
      "review_decision",
      "claimed",
      "comment",
      "review_submitted",
      "review_decision",
    ]);
  });

  it("syncs phases from a spec artifact's spec-meta.json idempotently", async () => {
    const specArtifact = await createSpecArtifact(harness.app, {
      version: 1,
      title: "Arti Boards Tech Spec",
      phases: [
        {
          id: "phase-1",
          title: "DB Schema & REST API",
          status: "in_progress",
          summary: "Create boards tables and endpoints",
          ticket: "ARTI-101",
          ticketUrl: "https://linear.app/arti/issue/ARTI-101",
          prUrl: "https://github.com/arti/arti/pull/101",
        },
        {
          id: "phase-2",
          title: "MCP Tools & UI",
          status: "planned",
          summary: "Expose board tools over MCP and build Kanban UI",
        },
        {
          id: "phase-3",
          title: "Rollout & Docs",
          status: "done",
        },
      ],
    });

    // Creating board with specArtifactId auto-syncs phases immediately
    const createBoardRes = await harness.app.request(
      jsonRequest("/v1/boards", {
        method: "POST",
        body: {
          title: "Arti Boards Rollout",
          specArtifactId: specArtifact.artifact.id,
        },
      }),
    );
    expect(createBoardRes.status).toBe(201);
    const board = (await createBoardRes.json()) as BoardSummary;
    expect(board.cardCounts.in_progress).toBe(1);
    expect(board.cardCounts.backlog).toBe(1);
    expect(board.cardCounts.done).toBe(1);

    const detail = (await (
      await harness.app.request(jsonRequest(`/v1/boards/${board.id}`))
    ).json()) as BoardDetailResponse;
    expect(detail.cards).toHaveLength(3);

    const phase1Card = detail.cards.find((c) => c.specPhaseId === "phase-1");
    expect(phase1Card?.column).toBe("in_progress");
    expect(phase1Card?.linkedArtifactIds).toContain(specArtifact.artifact.id);
    expect(phase1Card?.externalLinks).toEqual(
      expect.arrayContaining([
        { label: "Ticket ARTI-101", url: "https://linear.app/arti/issue/ARTI-101" },
        { label: "PR", url: "https://github.com/arti/arti/pull/101" },
      ]),
    );

    // Calling sync-spec again with unchanged spec-meta.json is idempotent
    const secondSyncRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/sync-spec`, {
        method: "POST",
        body: {},
      }),
    );
    expect(secondSyncRes.status).toBe(200);
    const secondSync = (await secondSyncRes.json()) as SyncBoardFromSpecResponse;
    expect(secondSync.syncedCount).toBe(3);
    expect(secondSync.createdCount).toBe(0);
    expect(secondSync.updatedCount).toBe(0);

    // Update spec-meta.json in a new version of the artifact and sync again
    const newVersionRes = await harness.app.request(
      jsonRequest(`/v1/artifacts/${specArtifact.artifact.id}/versions`, {
        method: "POST",
        body: {
          upsertFiles: {
            "spec-meta.json": JSON.stringify({
              version: 1,
              title: "Arti Boards Tech Spec",
              phases: [
                {
                  id: "phase-1",
                  title: "DB Schema & REST API",
                  status: "in_review",
                  summary: "Create boards tables and endpoints",
                  ticket: "ARTI-101",
                  ticketUrl: "https://linear.app/arti/issue/ARTI-101",
                  prUrl: "https://github.com/arti/arti/pull/101",
                },
                {
                  id: "phase-2",
                  title: "MCP Tools & UI",
                  status: "planned",
                  summary: "Expose board tools over MCP and build Kanban UI",
                },
                {
                  id: "phase-3",
                  title: "Rollout & Docs",
                  status: "done",
                },
                {
                  id: "phase-4",
                  title: "Telemetry & Alerts",
                  status: "planned",
                },
              ],
            }),
          },
        },
      }),
    );
    expect(newVersionRes.status).toBe(201);

    const thirdSyncRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/sync-spec`, {
        method: "POST",
        body: {},
      }),
    );
    expect(thirdSyncRes.status).toBe(200);
    const thirdSync = (await thirdSyncRes.json()) as SyncBoardFromSpecResponse;
    expect(thirdSync.syncedCount).toBe(4);
    expect(thirdSync.createdCount).toBe(1);
    expect(thirdSync.updatedCount).toBe(1);

    const updatedPhase1 = thirdSync.cards.find((c) => c.specPhaseId === "phase-1");
    expect(updatedPhase1?.column).toBe("in_review");
  });

  it("soft-deletes and restores board lanes and excludes deleted cards from queries", async () => {
    const board = (await (
      await harness.app.request(
        jsonRequest("/v1/boards", {
          method: "POST",
          body: { title: "Lane Soft-Delete Board" },
        }),
      )
    ).json()) as BoardSummary;

    const createCard = async (body: {
      title: string;
      column?: string;
      priority?: "p0" | "p1" | "p2" | "p3";
      tags?: string[];
    }) => {
      const res = await harness.app.request(
        jsonRequest(`/v1/boards/${board.id}/cards`, {
          method: "POST",
          body,
        }),
      );
      expect(res.status).toBe(201);
      return (await res.json()) as BoardCard;
    };

    // Create two cards in "billing" topic lane (one ready p0, one needs_input) and one in "auth"
    const billingReady = await createCard({
      title: "Fix Stripe webhook",
      column: "ready",
      priority: "p0",
      tags: ["Billing", "webhooks"],
    });
    const billingNeedsInput = await createCard({
      title: "Confirm invoice currency",
      column: "ready",
      priority: "p1",
      tags: ["billing"],
    });
    const authReady = await createCard({
      title: "Add OAuth refresh",
      column: "ready",
      priority: "p2",
      tags: ["auth"],
    });

    // Move billingNeedsInput to needs_input so it appears in inbox
    const askRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${billingNeedsInput.id}/request-input`, {
        method: "POST",
        body: {
          agentName: "worker-billing",
          question: "Support EUR in v1?",
          kind: "approval",
        },
      }),
    );
    expect(askRes.status).toBe(200);

    // Soft-delete the "billing" topic lane
    const delLaneRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/lanes/delete`, {
        method: "POST",
        body: { groupBy: "topic", laneId: "billing" },
      }),
    );
    expect(delLaneRes.status).toBe(200);
    const delLaneBody = (await delLaneRes.json()) as SoftDeleteBoardLaneResponse;
    expect(delLaneBody).toEqual({
      deletedCount: 2,
      laneId: "billing",
      groupBy: "topic",
    });

    // getBoard hides deleted lane's cards and updates cardCounts
    const boardDetailAfterDelete = (await (
      await harness.app.request(jsonRequest(`/v1/boards/${board.id}`))
    ).json()) as BoardDetailResponse;
    expect(boardDetailAfterDelete.cards.map((c) => c.id)).toEqual([authReady.id]);
    expect(boardDetailAfterDelete.board.cardCounts.ready).toBe(1);
    expect(boardDetailAfterDelete.board.cardCounts.needs_input).toBe(0);
    expect(boardDetailAfterDelete.board.needsInputCount).toBe(0);

    // listBoards reflects active card counts only
    const listRes = (await (
      await harness.app.request(jsonRequest("/v1/boards"))
    ).json()) as ListBoardsResponse;
    const listedBoard = listRes.items.find((b) => b.id === board.id);
    expect(listedBoard?.cardCounts.ready).toBe(1);
    expect(listedBoard?.needsInputCount).toBe(0);

    // getInbox excludes soft-deleted needs_input cards
    const inboxAfterDelete = (await (
      await harness.app.request(jsonRequest("/v1/boards/inbox"))
    ).json()) as BoardInboxResponse;
    expect(inboxAfterDelete.totalNeedsInput).toBe(0);
    expect(inboxAfterDelete.items).toHaveLength(0);

    // Direct card fetch returns 404 for soft-deleted card
    const getDeletedCardRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${billingReady.id}`),
    );
    expect(getDeletedCardRes.status).toBe(404);

    // claim-next skips the soft-deleted p0 billing card and claims the active p2 auth card
    const claimNextAfterDelete = (await (
      await harness.app.request(
        jsonRequest(`/v1/boards/${board.id}/cards/claim-next`, {
          method: "POST",
          body: { agentName: "worker-1" },
        }),
      )
    ).json()) as ClaimNextCardResponse;
    expect(claimNextAfterDelete.card?.id).toBe(authReady.id);

    // GET /v1/boards/:boardId/lanes/deleted?groupBy=topic lists the soft-deleted lane
    const deletedLanesRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/lanes/deleted?groupBy=topic`),
    );
    expect(deletedLanesRes.status).toBe(200);
    const deletedLanes = (await deletedLanesRes.json()) as ListDeletedLanesResponse;
    expect(deletedLanes.items).toHaveLength(1);
    expect(deletedLanes.items[0]?.laneId).toBe("billing");
    expect(deletedLanes.items[0]?.cardCount).toBe(2);
    expect(deletedLanes.items[0]?.deletedAt).toBeTruthy();

    // POST /v1/boards/:boardId/lanes/restore brings the lane and its cards back cleanly
    const restoreRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/lanes/restore`, {
        method: "POST",
        body: { groupBy: "topic", laneId: "billing" },
      }),
    );
    expect(restoreRes.status).toBe(200);
    const restoreBody = (await restoreRes.json()) as RestoreBoardLaneResponse;
    expect(restoreBody).toEqual({
      restoredCount: 2,
      laneId: "billing",
      groupBy: "topic",
    });

    // Deleted lanes list is now empty
    const deletedLanesAfterRestore = (await (
      await harness.app.request(jsonRequest(`/v1/boards/${board.id}/lanes/deleted?groupBy=topic`))
    ).json()) as ListDeletedLanesResponse;
    expect(deletedLanesAfterRestore.items).toHaveLength(0);

    // Restored cards are visible again in getBoard, inbox, and claim-next
    const boardDetailAfterRestore = (await (
      await harness.app.request(jsonRequest(`/v1/boards/${board.id}`))
    ).json()) as BoardDetailResponse;
    expect(boardDetailAfterRestore.cards.map((c) => c.id)).toEqual(
      expect.arrayContaining([billingReady.id, billingNeedsInput.id, authReady.id]),
    );
    expect(boardDetailAfterRestore.board.cardCounts.ready).toBe(1);
    expect(boardDetailAfterRestore.board.cardCounts.needs_input).toBe(1);
    expect(boardDetailAfterRestore.board.needsInputCount).toBe(1);

    const inboxAfterRestore = (await (
      await harness.app.request(jsonRequest("/v1/boards/inbox"))
    ).json()) as BoardInboxResponse;
    expect(inboxAfterRestore.totalNeedsInput).toBe(1);
    expect(inboxAfterRestore.items[0]?.card.id).toBe(billingNeedsInput.id);

    const claimNextAfterRestore = (await (
      await harness.app.request(
        jsonRequest(`/v1/boards/${board.id}/cards/claim-next`, {
          method: "POST",
          body: { agentName: "worker-2" },
        }),
      )
    ).json()) as ClaimNextCardResponse;
    expect(claimNextAfterRestore.card?.id).toBe(billingReady.id);
    expect(claimNextAfterRestore.card?.deletedAt).toBeNull();
  });

  it("supports blocked flag, reason, blockedByCardIds self-reference filtering, and skips blocked cards when claiming", async () => {
    const boardRes = await harness.app.request(
      jsonRequest("/v1/boards", {
        method: "POST",
        body: { title: "Blocked Cards Test Board" },
      }),
    );
    expect(boardRes.status).toBe(201);
    const board = (await boardRes.json()) as BoardSummary;

    // Create a prerequisite card
    const prereqRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards`, {
        method: "POST",
        body: { title: "Provision DB cluster", column: "in_progress", priority: "p1" },
      }),
    );
    expect(prereqRes.status).toBe(201);
    const prereqCard = (await prereqRes.json()) as BoardCard;
    expect(prereqCard.blocked).toBe(false);
    expect(prereqCard.blockedReason).toBeNull();
    expect(prereqCard.blockedByCardIds).toEqual([]);

    // Create high-priority (p0) ready card and lower-priority (p2) ready card
    const highPrioRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards`, {
        method: "POST",
        body: { title: "Run migrations", column: "ready", priority: "p0" },
      }),
    );
    expect(highPrioRes.status).toBe(201);
    const highPrioCard = (await highPrioRes.json()) as BoardCard;

    const lowerPrioRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards`, {
        method: "POST",
        body: { title: "Write docs", column: "ready", priority: "p2" },
      }),
    );
    expect(lowerPrioRes.status).toBe(201);
    const lowerPrioCard = (await lowerPrioRes.json()) as BoardCard;

    // Mark highPrioCard blocked with reason and blockedByCardIds (including self-reference & duplicate)
    const blockRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${highPrioCard.id}`, {
        method: "PATCH",
        body: {
          blocked: true,
          blockedReason: "Waiting on DB cluster",
          blockedByCardIds: [prereqCard.id, highPrioCard.id, prereqCard.id],
        },
      }),
    );
    expect(blockRes.status).toBe(200);
    const blockedCard = (await blockRes.json()) as BoardCard;
    expect(blockedCard.blocked).toBe(true);
    expect(blockedCard.blockedReason).toBe("Waiting on DB cluster");
    expect(blockedCard.blockedByCardIds).toEqual([prereqCard.id]);

    // Verify status_change event was logged
    const detailAfterBlock = (await (
      await harness.app.request(jsonRequest(`/v1/boards/${board.id}/cards/${highPrioCard.id}`))
    ).json()) as BoardCardDetailResponse;
    expect(detailAfterBlock.card.blocked).toBe(true);
    expect(detailAfterBlock.card.blockedByCardIds).toEqual([prereqCard.id]);
    expect(
      detailAfterBlock.events.some(
        (ev) => ev.kind === "status_change" && ev.body?.includes("Marked as blocked"),
      ),
    ).toBe(true);

    // Direct claim on blocked card returns 409 CONFLICT
    const directClaimRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${highPrioCard.id}/claim`, {
        method: "POST",
        body: { agentName: "worker-1" },
      }),
    );
    expect(directClaimRes.status).toBe(409);
    const directClaimErr = (await directClaimRes.json()) as ApiError;
    expect(directClaimErr.error.code).toBe("CONFLICT");
    expect(directClaimErr.error.message).toContain("Card is blocked and cannot be claimed");

    // claim-next skips the blocked p0 card and claims the unblocked p2 card
    const claimNextRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/claim-next`, {
        method: "POST",
        body: { agentName: "worker-1" },
      }),
    );
    expect(claimNextRes.status).toBe(200);
    const claimNextBody = (await claimNextRes.json()) as ClaimNextCardResponse;
    expect(claimNextBody.card?.id).toBe(lowerPrioCard.id);

    // Unblock highPrioCard -> now claimable again
    const unblockRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${highPrioCard.id}`, {
        method: "PATCH",
        body: {
          blocked: false,
          blockedReason: null,
          blockedByCardIds: [],
        },
      }),
    );
    expect(unblockRes.status).toBe(200);
    const unblockedCard = (await unblockRes.json()) as BoardCard;
    expect(unblockedCard.blocked).toBe(false);
    expect(unblockedCard.blockedReason).toBeNull();
    expect(unblockedCard.blockedByCardIds).toEqual([]);

    const detailAfterUnblock = (await (
      await harness.app.request(jsonRequest(`/v1/boards/${board.id}/cards/${highPrioCard.id}`))
    ).json()) as BoardCardDetailResponse;
    expect(
      detailAfterUnblock.events.some(
        (ev) => ev.kind === "status_change" && ev.body === "Unblocked",
      ),
    ).toBe(true);

    const claimAfterUnblockRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${highPrioCard.id}/claim`, {
        method: "POST",
        body: { agentName: "worker-2" },
      }),
    );
    expect(claimAfterUnblockRes.status).toBe(200);
    const claimedAfterUnblock = (await claimAfterUnblockRes.json()) as BoardCard;
    expect(claimedAfterUnblock.id).toBe(highPrioCard.id);
    expect(claimedAfterUnblock.column).toBe("in_progress");
    expect(claimedAfterUnblock.claimedBy).toBe("worker-2");
  });
});
