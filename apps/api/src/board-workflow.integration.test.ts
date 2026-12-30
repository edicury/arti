import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDbClient, type DbClient, migrateDb, seedLocalWorkspace } from "@arti/db";
import {
  type ApiError,
  type BackupImportResponse,
  type BoardCard,
  type BoardCardApproval,
  type BoardCardDetailResponse,
  type BoardDetailResponse,
  type BoardSummary,
  type BoardWorkflowConfig,
  createAgentAutonomousWorkflow,
  createDeliveryGatedWorkflow,
} from "@arti/shared";
import { LocalFsStorageAdapter } from "@arti/storage";
import { afterEach, describe, expect, it } from "vitest";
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
  readonly app: ReturnType<typeof createApp>;
}

const activeHarnesses: TestHarness[] = [];

async function createTestHarness(configOverrides?: Partial<ApiConfig>): Promise<TestHarness> {
  const storageDir = await mkdtemp(join(tmpdir(), "arti-workflow-test-"));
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
    JWT_SECRET: "test-secret-for-workflow-integration-tests-32chars",
  });
  const config: ApiConfig = { ...baseConfig, ...configOverrides };

  const app = createApp({
    db: dbClient.db,
    storage,
    config,
    logger: silentLogger,
  });

  const harness = { dbClient, storageDir, app };
  activeHarnesses.push(harness);
  return harness;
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

afterEach(async () => {
  while (activeHarnesses.length > 0) {
    const h = activeHarnesses.pop();
    if (h !== undefined) {
      await h.dbClient.close();
      await rm(h.storageDir, { recursive: true, force: true });
    }
  }
});

describe("Board configurable workflow, transition policies, approvals & autonomy", () => {
  it("preserves default 6-lane parity and supports custom lanes, reordering, renaming & occupied lane removal safeguards", async () => {
    const { app } = await createTestHarness();

    // 1. Default board parity
    const createRes = await app.request(
      jsonRequest("/v1/boards", {
        method: "POST",
        body: { title: "Classic Board" },
      }),
    );
    expect(createRes.status).toBe(201);
    const defaultBoard = (await createRes.json()) as BoardSummary;
    expect(defaultBoard.workflow.presetId).toBe("default");
    expect(defaultBoard.workflow.lanes.map((l) => l.id)).toEqual([
      "backlog",
      "ready",
      "in_progress",
      "needs_input",
      "in_review",
      "done",
    ]);
    expect(defaultBoard.cardCounts).toEqual({
      backlog: 0,
      ready: 0,
      in_progress: 0,
      needs_input: 0,
      in_review: 0,
      done: 0,
    });

    // 2. Workflow presets endpoint
    const presetsRes = await app.request(jsonRequest("/v1/boards/workflow-presets"));
    expect(presetsRes.status).toBe(200);
    const presetsBody = (await presetsRes.json()) as { presets: Array<{ id: string }> };
    expect(presetsBody.presets.map((p) => p.id)).toEqual([
      "default",
      "delivery_gated",
      "agent_autonomous",
    ]);

    // 3. Upgrade board to delivery_gated workflow (adds ready_to_merge, deploying)
    const deliveryWorkflow = createDeliveryGatedWorkflow();
    const updateWfRes = await app.request(
      jsonRequest(`/v1/boards/${defaultBoard.id}/workflow`, {
        method: "PUT",
        body: { workflow: deliveryWorkflow },
      }),
    );
    expect(updateWfRes.status).toBe(200);
    const upgraded = (await updateWfRes.json()) as BoardSummary;
    expect(upgraded.workflow.lanes.map((l) => l.id)).toContain("ready_to_merge");
    expect(upgraded.workflow.lanes.map((l) => l.id)).toContain("deploying");
    expect(upgraded.cardCounts.ready_to_merge).toBe(0);

    // 4. Create a card in ready_to_merge
    const cardRes = await app.request(
      jsonRequest(`/v1/boards/${defaultBoard.id}/cards`, {
        method: "POST",
        body: { title: "Ship release", column: "ready_to_merge" },
      }),
    );
    expect(cardRes.status).toBe(201);
    const card = (await cardRes.json()) as BoardCard;
    expect(card.column).toBe("ready_to_merge");

    // 5. Removing occupied lane ready_to_merge WITHOUT laneRemapping must fail (400)
    const withoutMergeLane: BoardWorkflowConfig = {
      ...deliveryWorkflow,
      lanes: deliveryWorkflow.lanes.filter((l) => l.id !== "ready_to_merge"),
      transitions: deliveryWorkflow.transitions
        .filter((t) => t.from !== "ready_to_merge" && t.to !== "ready_to_merge")
        .concat([
          {
            from: "in_review",
            to: "deploying",
            actorPolicy: "human_only",
            requiresApproval: true,
            requiredChecks: ["human_approval"],
            operationalAction: "none",
          },
        ]),
      defaults: {
        ...deliveryWorkflow.defaults,
        approveTargetLaneId: "deploying",
      },
    };

    const failRemoveRes = await app.request(
      jsonRequest(`/v1/boards/${defaultBoard.id}/workflow`, {
        method: "PUT",
        body: { workflow: withoutMergeLane },
      }),
    );
    expect(failRemoveRes.status).toBe(400);
    const failErr = (await failRemoveRes.json()) as ApiError;
    expect(failErr.error.message).toContain("ready_to_merge");

    // 6. Removing occupied lane WITH valid laneRemapping atomically migrates card and logs event
    const okRemoveRes = await app.request(
      jsonRequest(`/v1/boards/${defaultBoard.id}/workflow`, {
        method: "PUT",
        body: {
          workflow: withoutMergeLane,
          laneRemapping: { ready_to_merge: "in_review" },
        },
      }),
    );
    expect(okRemoveRes.status).toBe(200);

    const cardDetailRes = await app.request(
      jsonRequest(`/v1/boards/${defaultBoard.id}/cards/${card.id}`),
    );
    expect(cardDetailRes.status).toBe(200);
    const cardDetail = (await cardDetailRes.json()) as BoardCardDetailResponse;
    expect(cardDetail.card.column).toBe("in_review");
    expect(cardDetail.events.some((e) => e.kind === "workflow_updated")).toBe(true);

    // 7. Invalid workflow (dead-end non-terminal lane) is rejected
    const deadEndWorkflow: BoardWorkflowConfig = {
      ...deliveryWorkflow,
      transitions: [],
    };
    const invalidRes = await app.request(
      jsonRequest(`/v1/boards/${defaultBoard.id}/workflow`, {
        method: "PUT",
        body: { workflow: deadEndWorkflow },
      }),
    );
    expect(invalidRes.status).toBe(400);
  }, 30_000);

  it("enforces server-side transition gates, blocks privilege escalation & spoofed actorType, and invalidates stale approvals in multi-user mode", async () => {
    const { app } = await createTestHarness({ authMode: "multi-user" });

    // Register human owner
    const registerRes = await app.request(
      jsonRequest("/v1/auth/register", {
        method: "POST",
        body: {
          email: "owner@example.com",
          password: "StrongPassword123!",
          name: "Board Owner",
        },
      }),
    );
    expect(registerRes.status).toBe(201);
    const { accessToken: ownerJwt } = (await registerRes.json()) as { accessToken: string };
    const ownerHeaders = { Authorization: `Bearer ${ownerJwt}` };

    // Create an API key for an agent worker
    const apiKeyRes = await app.request(
      jsonRequest("/v1/api-keys", {
        method: "POST",
        headers: ownerHeaders,
        body: { name: "worker-agent", scopes: ["artifacts:read", "artifacts:write"] },
      }),
    );
    expect(apiKeyRes.status).toBe(201);
    const { plaintextKey: agentApiKey } = (await apiKeyRes.json()) as { plaintextKey: string };
    const agentHeaders = { Authorization: `Bearer ${agentApiKey}` };

    // Owner creates two boards: one delivery_gated and one default (tests per-board isolation!)
    const gatedBoardRes = await app.request(
      jsonRequest("/v1/boards", {
        method: "POST",
        headers: ownerHeaders,
        body: { title: "Gated Release Board", workflowPresetId: "delivery_gated" },
      }),
    );
    expect(gatedBoardRes.status).toBe(201);
    const gatedBoard = (await gatedBoardRes.json()) as BoardSummary;

    const classicBoardRes = await app.request(
      jsonRequest("/v1/boards", {
        method: "POST",
        headers: ownerHeaders,
        body: { title: "Classic Isolated Board" },
      }),
    );
    expect(classicBoardRes.status).toBe(201);
    const classicBoard = (await classicBoardRes.json()) as BoardSummary;

    // SECURITY CHECK 1: Agent API key CANNOT mutate board workflow policy (privilege escalation blocked)
    const escalateRes = await app.request(
      jsonRequest(`/v1/boards/${gatedBoard.id}/workflow`, {
        method: "PUT",
        headers: agentHeaders,
        body: { workflow: createAgentAutonomousWorkflow() },
      }),
    );
    expect(escalateRes.status).toBe(403);

    // Create card in ready on gated board and in_review on classic board
    const cardRes = await app.request(
      jsonRequest(`/v1/boards/${gatedBoard.id}/cards`, {
        method: "POST",
        headers: ownerHeaders,
        body: { title: "Implement OAuth refresh", column: "ready" },
      }),
    );
    expect(cardRes.status).toBe(201);
    const card = (await cardRes.json()) as BoardCard;

    const classicCardRes = await app.request(
      jsonRequest(`/v1/boards/${classicBoard.id}/cards`, {
        method: "POST",
        headers: ownerHeaders,
        body: { title: "Classic task", column: "in_review" },
      }),
    );
    const classicCard = (await classicCardRes.json()) as BoardCard;

    // Per-board isolation: agent can still move classic board card in_review -> done (default parity)
    const classicMoveRes = await app.request(
      jsonRequest(`/v1/boards/${classicBoard.id}/cards/${classicCard.id}`, {
        method: "PATCH",
        headers: agentHeaders,
        body: { column: "done" },
      }),
    );
    expect(classicMoveRes.status).toBe(200);

    // Agent claims card on gated board (ready -> in_progress)
    const claimRes = await app.request(
      jsonRequest(`/v1/boards/${gatedBoard.id}/cards/${card.id}/claim`, {
        method: "POST",
        headers: agentHeaders,
        body: { agentName: "worker-1" },
      }),
    );
    expect(claimRes.status).toBe(200);

    // Agent tries to submit for review WITHOUT deliverable evidence -> denied (400)
    const submitNoLinkRes = await app.request(
      jsonRequest(`/v1/boards/${gatedBoard.id}/cards/${card.id}/submit-review`, {
        method: "POST",
        headers: agentHeaders,
        body: { agentName: "worker-1", summary: "Done!" },
      }),
    );
    expect(submitNoLinkRes.status).toBe(400);

    // Agent submits for review WITH PR link + commitSha -> succeeds!
    const submitOkRes = await app.request(
      jsonRequest(`/v1/boards/${gatedBoard.id}/cards/${card.id}/submit-review`, {
        method: "POST",
        headers: agentHeaders,
        body: {
          agentName: "worker-1",
          summary: "PR ready",
          externalLinks: [{ label: "PR #42", url: "https://github.com/org/repo/pull/42" }],
          workflowEvidence: {
            commitSha: "aaaa1111",
            ciStatus: "passed",
            reviewStatus: "approved",
            prUrl: "https://github.com/org/repo/pull/42",
          },
        },
      }),
    );
    expect(submitOkRes.status).toBe(200);
    const inReviewCard = (await submitOkRes.json()) as BoardCard;
    expect(inReviewCard.column).toBe("in_review");

    // SECURITY CHECK 2: Agent tries to move in_review -> ready_to_merge by spoofing actorType: "human" -> 403!
    const spoofMoveRes = await app.request(
      jsonRequest(`/v1/boards/${gatedBoard.id}/cards/${card.id}`, {
        method: "PATCH",
        headers: agentHeaders,
        body: { column: "ready_to_merge", actorType: "human" },
      }),
    );
    expect(spoofMoveRes.status).toBe(403);

    // SECURITY CHECK 3: Agent tries to call review-decision approve -> 403!
    const agentApproveRes = await app.request(
      jsonRequest(`/v1/boards/${gatedBoard.id}/cards/${card.id}/review-decision`, {
        method: "POST",
        headers: agentHeaders,
        body: { decision: "approve" },
      }),
    );
    expect(agentApproveRes.status).toBe(403);

    // SECURITY CHECK 4: Agent tries to self-grant a human approval -> 403!
    const selfApproveRes = await app.request(
      jsonRequest(`/v1/boards/${gatedBoard.id}/cards/${card.id}/approvals`, {
        method: "POST",
        headers: agentHeaders,
        body: { toLaneId: "deploying", scope: "merge", decision: "approved" },
      }),
    );
    expect(selfApproveRes.status).toBe(403);

    // Owner approves via review-decision -> moves to ready_to_merge and records approval!
    const ownerApproveRes = await app.request(
      jsonRequest(`/v1/boards/${gatedBoard.id}/cards/${card.id}/review-decision`, {
        method: "POST",
        headers: ownerHeaders,
        body: { decision: "approve", feedback: "LGTM" },
      }),
    );
    expect(ownerApproveRes.status).toBe(200);
    const readyToMergeCard = (await ownerApproveRes.json()) as BoardCard;
    expect(readyToMergeCard.column).toBe("ready_to_merge");

    // Owner grants merge approval bound to current revision & commitSha aaaa1111
    const grantRes = await app.request(
      jsonRequest(`/v1/boards/${gatedBoard.id}/cards/${card.id}/approvals`, {
        method: "POST",
        headers: ownerHeaders,
        body: {
          toLaneId: "deploying",
          scope: "merge",
          decision: "approved",
          commitSha: "aaaa1111",
          note: "Approved commit aaaa1111 for merge",
        },
      }),
    );
    expect(grantRes.status).toBe(201);
    const approval = (await grantRes.json()) as BoardCardApproval;
    expect(approval.cardRevision).toBe(readyToMergeCard.revision);
    expect(approval.commitSha).toBe("aaaa1111");
    expect(approval.stale).toBe(false);

    // Material change by agent (pushes new commit bbbb2222) -> bumps revision & invalidates prior approval!
    const pushNewCommitRes = await app.request(
      jsonRequest(`/v1/boards/${gatedBoard.id}/cards/${card.id}`, {
        method: "PATCH",
        headers: agentHeaders,
        body: { workflowEvidence: { commitSha: "bbbb2222" } },
      }),
    );
    expect(pushNewCommitRes.status).toBe(200);
    const updatedCard = (await pushNewCommitRes.json()) as BoardCard;
    expect(updatedCard.revision).toBe(readyToMergeCard.revision + 1);

    // Agent attempts ready_to_merge -> deploying with stale approval -> DENIED (403)!
    const staleMoveRes = await app.request(
      jsonRequest(`/v1/boards/${gatedBoard.id}/cards/${card.id}`, {
        method: "PATCH",
        headers: agentHeaders,
        body: { column: "deploying" },
      }),
    );
    expect(staleMoveRes.status).toBe(403);
    const staleErr = (await staleMoveRes.json()) as ApiError;
    expect(staleErr.error.message.toLowerCase()).toContain("stale");

    // Owner re-approves for the new commit bbbb2222 -> agent can now advance ready_to_merge -> deploying!
    const reApproveRes = await app.request(
      jsonRequest(`/v1/boards/${gatedBoard.id}/cards/${card.id}/approvals`, {
        method: "POST",
        headers: ownerHeaders,
        body: {
          toLaneId: "deploying",
          scope: "merge",
          decision: "approved",
          commitSha: "bbbb2222",
        },
      }),
    );
    expect(reApproveRes.status).toBe(201);

    const mergeMoveRes = await app.request(
      jsonRequest(`/v1/boards/${gatedBoard.id}/cards/${card.id}`, {
        method: "PATCH",
        headers: agentHeaders,
        body: { column: "deploying" },
      }),
    );
    expect(mergeMoveRes.status).toBe(200);
    expect(((await mergeMoveRes.json()) as BoardCard).column).toBe("deploying");
  }, 30_000);

  it("simulates autonomous merge/deploy workflow with dependency blockers, evidence checks, and backup/import round-trip", async () => {
    const { app } = await createTestHarness();
    const agentHeaders = { "X-Arti-Client": "mcp" };

    // Create autonomous project board
    const boardRes = await app.request(
      jsonRequest("/v1/boards", {
        method: "POST",
        body: { title: "Autonomous Project", workflowPresetId: "agent_autonomous" },
      }),
    );
    expect(boardRes.status).toBe(201);
    const board = (await boardRes.json()) as BoardSummary;

    // Create blocker card + dependent card
    const blockerRes = await app.request(
      jsonRequest(`/v1/boards/${board.id}/cards`, {
        method: "POST",
        body: { title: "Prerequisite schema migration", column: "ready" },
      }),
    );
    const blocker = (await blockerRes.json()) as BoardCard;

    const featureRes = await app.request(
      jsonRequest(`/v1/boards/${board.id}/cards`, {
        method: "POST",
        body: {
          title: "Autonomous feature rollout",
          column: "ready",
          blockedByCardIds: [blocker.id],
        },
      }),
    );
    const feature = (await featureRes.json()) as BoardCard;

    // Dependent card cannot be claimed while blocker is not in a terminal lane!
    const blockedClaimRes = await app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${feature.id}/claim`, {
        method: "POST",
        headers: agentHeaders,
        body: { agentName: "auto-worker" },
      }),
    );
    expect(blockedClaimRes.status).toBe(400);

    // Complete blocker through autonomous pipeline with evidence
    await app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${blocker.id}`, {
        method: "PATCH",
        body: {
          column: "done",
          workflowEvidence: {
            commitSha: "1111aaaa",
            ciStatus: "passed",
            reviewStatus: "approved",
            deploymentUrl: "https://staging.example.com/1111aaaa",
          },
        },
      }),
    );
    // Note: in agent_autonomous, ready -> done isn't a direct edge; move step by step!
    await app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${blocker.id}/claim`, {
        method: "POST",
        headers: agentHeaders,
        body: { agentName: "auto-worker" },
      }),
    );
    await app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${blocker.id}/submit-review`, {
        method: "POST",
        headers: agentHeaders,
        body: {
          agentName: "auto-worker",
          summary: "Migration PR",
          externalLinks: [{ label: "PR #1", url: "https://github.com/org/repo/pull/1" }],
          workflowEvidence: {
            commitSha: "1111aaaa",
            ciStatus: "passed",
            reviewStatus: "approved",
          },
        },
      }),
    );
    await app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${blocker.id}`, {
        method: "PATCH",
        headers: agentHeaders,
        body: { column: "ready_to_merge" },
      }),
    );
    await app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${blocker.id}`, {
        method: "PATCH",
        headers: agentHeaders,
        body: { column: "deploying" },
      }),
    );
    // Attempting deploying -> done WITHOUT deployment evidence fails!
    const missingDeployRes = await app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${blocker.id}`, {
        method: "PATCH",
        headers: agentHeaders,
        body: { column: "done" },
      }),
    );
    expect(missingDeployRes.status).toBe(400);

    // With deployment evidence, deploying -> done succeeds autonomously!
    const completeBlockerRes = await app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${blocker.id}`, {
        method: "PATCH",
        headers: agentHeaders,
        body: {
          column: "done",
          workflowEvidence: {
            deploymentUrl: "https://app.example.com",
            deploymentSha: "1111aaaa",
            deploymentEnvironment: "production",
          },
        },
      }),
    );
    expect(completeBlockerRes.status).toBe(200);

    // Now dependent feature card CAN be claimed!
    const unblockedClaimRes = await app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${feature.id}/claim`, {
        method: "POST",
        headers: agentHeaders,
        body: { agentName: "auto-worker" },
      }),
    );
    expect(unblockedClaimRes.status).toBe(200);

    // Record a human approval on feature card so we verify approvals round-trip in backup too
    const aprRes = await app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${feature.id}/approvals`, {
        method: "POST",
        body: {
          toLaneId: "done",
          scope: "deploy",
          decision: "approved",
          commitSha: "2222bbbb",
          note: "Owner signoff",
        },
      }),
    );
    expect(aprRes.status).toBe(201);

    // Backup export -> import into fresh workspace -> verify custom workflow, evidence & approvals round-trip!
    const exportRes = await app.request(
      jsonRequest("/v1/backup/export?versions=latest", { method: "GET" }),
    );
    expect(exportRes.status).toBe(200);
    const zipBytes = new Uint8Array(await exportRes.arrayBuffer());

    const fresh = await createTestHarness();
    const importRes = await fresh.app.request(
      new Request("http://localhost/v1/backup/import?conflictPolicy=skip", {
        method: "POST",
        headers: { "Content-Type": "application/zip" },
        body: zipBytes,
      }),
    );
    expect(importRes.status).toBe(200);
    const importBody = (await importRes.json()) as BackupImportResponse;
    const importedBoardId = importBody.idMaps.boards[board.id];
    expect(importedBoardId).toBeDefined();

    const importedBoardRes = await fresh.app.request(jsonRequest(`/v1/boards/${importedBoardId}`));
    expect(importedBoardRes.status).toBe(200);
    const importedDetail = (await importedBoardRes.json()) as BoardDetailResponse;
    expect(importedDetail.board.workflow.presetId).toBe("agent_autonomous");
    expect(importedDetail.board.workflow.lanes.map((l) => l.id)).toContain("ready_to_merge");
    expect(importedDetail.board.workflow.operationalPolicy.deploy.mode).toBe("agent_with_gates");

    const importedFeatureId = importBody.idMaps.cards[feature.id];
    const importedCardRes = await fresh.app.request(
      jsonRequest(`/v1/boards/${importedBoardId}/cards/${importedFeatureId}`),
    );
    expect(importedCardRes.status).toBe(200);
    const importedCardDetail = (await importedCardRes.json()) as BoardCardDetailResponse;
    expect(importedCardDetail.approvals).toHaveLength(1);
    expect(importedCardDetail.approvals[0]?.commitSha).toBe("2222bbbb");
  }, 30_000);
});
