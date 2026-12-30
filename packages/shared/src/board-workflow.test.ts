import { describe, expect, it } from "vitest";
import {
  BOARD_COLUMNS,
  type BoardCardApproval,
  type BoardWorkflowConfig,
  computeAvailableTransitions,
  createAgentAutonomousWorkflow,
  createDefaultBoardWorkflow,
  createDeliveryGatedWorkflow,
  evaluateTransitionPolicy,
  getWorkflowPreset,
  listWorkflowPresets,
  validateBoardWorkflowConfig,
} from "./board-workflow.js";

describe("board workflow schemas, presets, validation & policy evaluation", () => {
  it("preserves exact 6-lane parity in the default preset", () => {
    const wf = createDefaultBoardWorkflow();
    expect(wf.lanes.map((l) => l.id)).toEqual([...BOARD_COLUMNS]);
    expect(wf.lanes.map((l) => l.label)).toEqual([
      "Backlog",
      "Ready",
      "In Progress",
      "Needs Input",
      "In Review",
      "Done",
    ]);
    expect(wf.defaults.intakeLaneId).toBe("backlog");
    expect(wf.defaults.queueLaneId).toBe("ready");
    expect(wf.defaults.activeLaneId).toBe("in_progress");
    expect(wf.defaults.inputRequiredLaneId).toBe("needs_input");
    expect(wf.defaults.reviewLaneId).toBe("in_review");
    expect(wf.defaults.approveTargetLaneId).toBe("done");
    expect(wf.defaults.changesRequestedLaneId).toBe("ready");
    expect(wf.defaults.terminalLaneIds).toEqual(["done"]);
    expect(wf.operationalPolicy.merge.mode).toBe("human_only");
    expect(wf.operationalPolicy.deploy.mode).toBe("human_only");
    expect(validateBoardWorkflowConfig(wf).valid).toBe(true);
  });

  it("validates all built-in presets cleanly", () => {
    const presets = listWorkflowPresets();
    expect(presets.map((p) => p.id)).toEqual(["default", "delivery_gated", "agent_autonomous"]);
    for (const preset of presets) {
      const validation = validateBoardWorkflowConfig(preset.workflow);
      expect(validation.valid, `Preset ${preset.id} errors: ${validation.errors.join("; ")}`).toBe(
        true,
      );
      expect(getWorkflowPreset(preset.id).presetId).toBe(preset.id);
    }
  });

  it("rejects invalid workflow configurations (dead-ends, unknown defaults, unreachable terminal)", () => {
    const broken: BoardWorkflowConfig = {
      ...createDeliveryGatedWorkflow(),
      transitions: [
        {
          from: "backlog",
          to: "ready",
          actorPolicy: "both",
          requiresApproval: false,
          requiredChecks: [],
          operationalAction: "none",
        },
      ],
    };

    const result = validateBoardWorkflowConfig(broken);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("No terminal lane is reachable"))).toBe(true);
    expect(result.errors.some((e) => e.includes("has no outgoing transitions"))).toBe(true);
  });

  it("enforces human_only transitions, approval freshness, commit binding, and operational checks", () => {
    const workflow = createDeliveryGatedWorkflow();
    const card = {
      id: "crd_01mb39pwq5jn15v5eywp1d964n",
      column: "in_review",
      revision: 2,
      blocked: false,
      blockedByCardIds: [],
      linkedArtifactIds: [],
      externalLinks: [{ label: "PR", url: "https://github.com/org/repo/pull/1" }],
      workflowEvidence: {
        commitSha: "abc1234",
        ciStatus: "passed" as const,
        reviewStatus: "approved" as const,
      },
    };

    // Agent cannot move in_review -> ready_to_merge (human_only + requiresApproval)
    const agentReviewApprove = evaluateTransitionPolicy({
      workflow,
      card,
      toLaneId: "ready_to_merge",
      actorType: "agent",
      approvals: [],
    });
    expect(agentReviewApprove.allowed).toBe(false);
    expect(agentReviewApprove.reasons.some((r) => r.includes("human_only"))).toBe(true);

    // Human CAN move in_review -> ready_to_merge
    const humanReviewApprove = evaluateTransitionPolicy({
      workflow,
      card,
      toLaneId: "ready_to_merge",
      actorType: "human",
      approvals: [],
    });
    expect(humanReviewApprove.allowed).toBe(true);

    // From ready_to_merge -> deploying (agent_with_gates merge): requires fresh human approval + CI + review
    const mergeCard = { ...card, column: "ready_to_merge" };
    const withoutApproval = evaluateTransitionPolicy({
      workflow,
      card: mergeCard,
      toLaneId: "deploying",
      actorType: "agent",
      approvals: [],
    });
    expect(withoutApproval.allowed).toBe(false);
    expect(withoutApproval.approvalStatus).toBe("missing");

    const freshApproval: BoardCardApproval = {
      id: "apr_01mb39pwq5jn15v5eywp1d964n",
      boardId: "brd_01mb2g6grdcn2jaqs6b5mr434h",
      cardId: card.id,
      fromLaneId: "ready_to_merge",
      toLaneId: "deploying",
      scope: "merge",
      decision: "approved",
      approverType: "human",
      approverId: "usr_01mb39pwq5jn15v5eywp1d964n",
      approverName: "Owner",
      cardRevision: 2,
      commitSha: "abc1234",
      evidence: null,
      stale: false,
      staleReason: null,
      createdAt: "2026-12-30T11:00:00.000Z",
    };

    const withFreshApproval = evaluateTransitionPolicy({
      workflow,
      card: mergeCard,
      toLaneId: "deploying",
      actorType: "agent",
      approvals: [freshApproval],
    });
    expect(withFreshApproval.allowed).toBe(true);
    expect(withFreshApproval.approvalStatus).toBe("approved");

    // Material change (revision bumped or commit SHA changed) makes approval stale!
    const afterCommitChange = evaluateTransitionPolicy({
      workflow,
      card: {
        ...mergeCard,
        workflowEvidence: { ...mergeCard.workflowEvidence, commitSha: "def5678" },
      },
      toLaneId: "deploying",
      actorType: "agent",
      approvals: [freshApproval],
    });
    expect(afterCommitChange.allowed).toBe(false);
    expect(afterCommitChange.approvalStatus).toBe("stale");
  });

  it("enforces deployment evidence and operational autonomy on agent_autonomous preset", () => {
    const workflow = createAgentAutonomousWorkflow();
    const card = {
      id: "crd_01mb39pwq5jn15v5eywp1d964n",
      column: "deploying",
      revision: 1,
      blocked: false,
      blockedByCardIds: [],
      linkedArtifactIds: [],
      externalLinks: [{ label: "PR", url: "https://github.com/org/repo/pull/2" }],
      workflowEvidence: {
        commitSha: "abc1234",
        ciStatus: "passed" as const,
        reviewStatus: "approved" as const,
      },
    };

    // Moving deploying -> done without deployment evidence is denied!
    const missingDeployEvidence = evaluateTransitionPolicy({
      workflow,
      card,
      toLaneId: "done",
      actorType: "agent",
      approvals: [],
    });
    expect(missingDeployEvidence.allowed).toBe(false);
    expect(missingDeployEvidence.reasons.some((r) => r.includes("deployment evidence"))).toBe(true);

    // Once deploymentUrl/Sha is recorded, autonomous deploy transition succeeds
    const withDeployEvidence = evaluateTransitionPolicy({
      workflow,
      card: {
        ...card,
        workflowEvidence: {
          ...card.workflowEvidence,
          deploymentUrl: "https://app.example.com",
          deploymentSha: "abc1234",
        },
      },
      toLaneId: "done",
      actorType: "agent",
      approvals: [],
    });
    expect(withDeployEvidence.allowed).toBe(true);

    // computeAvailableTransitions exposes accurate canActAsHuman / canActAsAgent flags
    const transitions = computeAvailableTransitions({
      workflow,
      card: { ...card, column: "needs_input" },
      approvals: [],
    });
    const toReady = transitions.find((t) => t.toLaneId === "ready");
    expect(toReady?.canActAsHuman).toBe(true);
    expect(toReady?.canActAsAgent).toBe(false);
  });
});
