import { z } from "zod";
import { isoTimestampSchema } from "./domain.js";
import { boardCardApprovalIdSchema, boardCardIdSchema, boardIdSchema } from "./ids.js";

// ---------------------------------------------------------------------------
// Lane IDs & Defaults (backward compatible with legacy 6-column boards)
// ---------------------------------------------------------------------------

export const BOARD_COLUMNS = [
  "backlog",
  "ready",
  "in_progress",
  "needs_input",
  "in_review",
  "done",
] as const;

export const DEFAULT_BOARD_COLUMNS = BOARD_COLUMNS;

export type DefaultBoardColumn = (typeof BOARD_COLUMNS)[number];

export const boardLaneIdSchema = z
  .string()
  .trim()
  .min(1, "Lane ID is required")
  .max(64, "Lane ID must be at most 64 characters")
  .regex(
    /^[a-z][a-z0-9_-]*$/,
    "Lane ID must start with a lowercase letter and contain only lowercase letters, numbers, underscores, or hyphens",
  );

export type BoardLaneId = z.infer<typeof boardLaneIdSchema>;

/**
 * Backward-compatible alias: any valid board lane ID (including the 6 default columns).
 */
export type BoardColumn = BoardLaneId;
export const boardColumnSchema = boardLaneIdSchema;

// ---------------------------------------------------------------------------
// Semantic Lane Roles & Colors
// ---------------------------------------------------------------------------

export const WORKFLOW_LANE_ROLES = [
  "backlog",
  "queue",
  "active",
  "input_required",
  "review",
  "merge_ready",
  "deployment",
  "terminal",
  "custom",
] as const;

export type WorkflowLaneRole = (typeof WORKFLOW_LANE_ROLES)[number];
export const workflowLaneRoleSchema = z.enum(WORKFLOW_LANE_ROLES);

export const WORKFLOW_LANE_COLORS = [
  "zinc",
  "sky",
  "indigo",
  "amber",
  "violet",
  "emerald",
  "cyan",
  "rose",
  "orange",
] as const;

export type WorkflowLaneColor = (typeof WORKFLOW_LANE_COLORS)[number];
export const workflowLaneColorSchema = z.enum(WORKFLOW_LANE_COLORS);

export const DEFAULT_COLOR_BY_ROLE: Readonly<Record<WorkflowLaneRole, WorkflowLaneColor>> = {
  backlog: "zinc",
  queue: "sky",
  active: "indigo",
  input_required: "amber",
  review: "violet",
  merge_ready: "cyan",
  deployment: "orange",
  terminal: "emerald",
  custom: "zinc",
};

export const workflowLaneEntryBehaviorSchema = z.object({
  clearLease: z.boolean().optional(),
  requireUnblocked: z.boolean().optional(),
  setAgentStatus: z.enum(["idle", "working", "waiting_input", "blocked"]).optional(),
});

export type WorkflowLaneEntryBehavior = z.infer<typeof workflowLaneEntryBehaviorSchema>;

export const workflowLaneExitBehaviorSchema = z.object({
  releaseLease: z.boolean().optional(),
});

export type WorkflowLaneExitBehavior = z.infer<typeof workflowLaneExitBehaviorSchema>;

export const workflowLaneConfigSchema = z.object({
  id: boardLaneIdSchema,
  label: z.string().trim().min(1).max(64),
  role: workflowLaneRoleSchema,
  description: z.string().max(400).nullable().optional(),
  color: workflowLaneColorSchema.optional(),
  claimable: z.boolean().optional(),
  entryBehavior: workflowLaneEntryBehaviorSchema.optional(),
  exitBehavior: workflowLaneExitBehaviorSchema.optional(),
});

export type WorkflowLaneConfig = z.infer<typeof workflowLaneConfigSchema>;

// ---------------------------------------------------------------------------
// Directed Transitions & Gate Checks
// ---------------------------------------------------------------------------

export const TRANSITION_ACTOR_POLICIES = ["human_only", "agent_autonomous", "both"] as const;
export type TransitionActorPolicy = (typeof TRANSITION_ACTOR_POLICIES)[number];
export const transitionActorPolicySchema = z.enum(TRANSITION_ACTOR_POLICIES);

export const TRANSITION_CHECK_KINDS = [
  "human_approval",
  "unblocked",
  "deliverable_evidence",
  "ci_green",
  "review_approved",
  "deployment_evidence",
] as const;

export type TransitionCheckKind = (typeof TRANSITION_CHECK_KINDS)[number];
export const transitionCheckKindSchema = z.enum(TRANSITION_CHECK_KINDS);

export const OPERATIONAL_ACTION_KINDS = ["none", "merge", "deploy"] as const;
export type OperationalActionKind = (typeof OPERATIONAL_ACTION_KINDS)[number];
export const operationalActionKindSchema = z.enum(OPERATIONAL_ACTION_KINDS);

export const workflowTransitionRuleSchema = z.object({
  from: boardLaneIdSchema,
  to: boardLaneIdSchema,
  actorPolicy: transitionActorPolicySchema.default("both"),
  requiresApproval: z.boolean().default(false),
  requiredChecks: z.array(transitionCheckKindSchema).max(10).default([]),
  operationalAction: operationalActionKindSchema.default("none"),
  label: z.string().trim().min(1).max(80).optional(),
});

export type WorkflowTransitionRule = z.infer<typeof workflowTransitionRuleSchema>;

// ---------------------------------------------------------------------------
// Operational Autonomy Policy (Merge / Deploy separated from lane movement)
// ---------------------------------------------------------------------------

export const OPERATIONAL_AUTONOMY_MODES = [
  "disabled",
  "human_only",
  "agent_with_gates",
  "agent_autonomous",
] as const;

export type OperationalAutonomyMode = (typeof OPERATIONAL_AUTONOMY_MODES)[number];
export const operationalAutonomyModeSchema = z.enum(OPERATIONAL_AUTONOMY_MODES);

export const operationalGateConfigSchema = z.object({
  mode: operationalAutonomyModeSchema.default("human_only"),
  requireHumanApproval: z.boolean().default(true),
  requireCiGreen: z.boolean().default(true),
  requireReviewApproval: z.boolean().default(true),
  requireApprovedCommitMatch: z.boolean().default(true),
  requireDeploymentEvidence: z.boolean().default(false),
  allowedEnvironments: z.array(z.string().trim().min(1).max(64)).max(16).default([]),
  policyNotes: z.string().max(1000).nullable().default(null),
});

export type OperationalGateConfig = z.infer<typeof operationalGateConfigSchema>;

export const workflowOperationalPolicySchema = z.object({
  merge: operationalGateConfigSchema,
  deploy: operationalGateConfigSchema,
  respectTaskLevelRestrictions: z.boolean().default(true),
  note: z.string().max(1000).nullable().default(null),
});

export type WorkflowOperationalPolicy = z.infer<typeof workflowOperationalPolicySchema>;

// ---------------------------------------------------------------------------
// Workflow Defaults & Full Board Workflow Config
// ---------------------------------------------------------------------------

export const WORKFLOW_PRESET_IDS = ["default", "delivery_gated", "agent_autonomous"] as const;
export type WorkflowPresetId = (typeof WORKFLOW_PRESET_IDS)[number];
export const workflowPresetIdSchema = z.enum(WORKFLOW_PRESET_IDS);

export const workflowDefaultsSchema = z.object({
  intakeLaneId: boardLaneIdSchema,
  queueLaneId: boardLaneIdSchema,
  activeLaneId: boardLaneIdSchema,
  inputRequiredLaneId: boardLaneIdSchema.nullable(),
  reviewLaneId: boardLaneIdSchema.nullable(),
  approveTargetLaneId: boardLaneIdSchema,
  changesRequestedLaneId: boardLaneIdSchema,
  terminalLaneIds: z.array(boardLaneIdSchema).min(1).max(10),
});

export type WorkflowDefaults = z.infer<typeof workflowDefaultsSchema>;

export const boardWorkflowConfigSchema = z.object({
  version: z.literal(1).default(1),
  presetId: workflowPresetIdSchema.nullable().default("default"),
  lanes: z.array(workflowLaneConfigSchema).min(2).max(20),
  transitions: z.array(workflowTransitionRuleSchema).max(200),
  defaults: workflowDefaultsSchema,
  operationalPolicy: workflowOperationalPolicySchema,
});

export type BoardWorkflowConfig = z.infer<typeof boardWorkflowConfigSchema>;

// ---------------------------------------------------------------------------
// Card Evidence & Auditable Approval Records
// ---------------------------------------------------------------------------

export const cardWorkflowEvidenceSchema = z.object({
  commitSha: z.string().trim().min(4).max(64).nullable().optional(),
  ciStatus: z.enum(["unknown", "pending", "passed", "failed"]).optional(),
  ciUrl: z.string().trim().min(1).max(2048).nullable().optional(),
  reviewStatus: z.enum(["none", "pending", "approved", "changes_requested"]).optional(),
  prUrl: z.string().trim().min(1).max(2048).nullable().optional(),
  deploymentUrl: z.string().trim().min(1).max(2048).nullable().optional(),
  deploymentEnvironment: z.string().trim().min(1).max(64).nullable().optional(),
  deploymentSha: z.string().trim().min(4).max(64).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});

export type CardWorkflowEvidence = z.infer<typeof cardWorkflowEvidenceSchema>;

export const APPROVAL_SCOPES = ["transition", "merge", "deploy"] as const;
export type ApprovalScope = (typeof APPROVAL_SCOPES)[number];
export const approvalScopeSchema = z.enum(APPROVAL_SCOPES);

export const APPROVAL_DECISIONS = ["approved", "rejected", "revoked"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];
export const approvalDecisionSchema = z.enum(APPROVAL_DECISIONS);

export const boardCardApprovalSchema = z.object({
  id: boardCardApprovalIdSchema,
  boardId: boardIdSchema,
  cardId: boardCardIdSchema,
  fromLaneId: boardLaneIdSchema,
  toLaneId: boardLaneIdSchema,
  scope: approvalScopeSchema,
  decision: approvalDecisionSchema,
  approverType: z.literal("human"),
  approverId: z.string().min(1).nullable(),
  approverName: z.string().min(1).max(120),
  cardRevision: z.number().int().positive(),
  commitSha: z.string().min(4).max(64).nullable(),
  evidence: cardWorkflowEvidenceSchema.nullable(),
  stale: z.boolean(),
  staleReason: z.string().max(500).nullable(),
  createdAt: isoTimestampSchema,
});

export type BoardCardApproval = z.infer<typeof boardCardApprovalSchema>;

export const grantCardApprovalRequestSchema = z.object({
  toLaneId: boardLaneIdSchema,
  scope: approvalScopeSchema.default("transition"),
  decision: z.enum(["approved", "rejected"]).default("approved"),
  commitSha: z.string().trim().min(4).max(64).nullable().optional(),
  evidence: cardWorkflowEvidenceSchema.nullable().optional(),
  note: z.string().max(2000).optional(),
  approverName: z.string().trim().min(1).max(120).optional(),
});

export type GrantCardApprovalRequest = z.infer<typeof grantCardApprovalRequestSchema>;

export const revokeCardApprovalRequestSchema = z.object({
  reason: z.string().trim().min(1).max(500).optional(),
});

export type RevokeCardApprovalRequest = z.infer<typeof revokeCardApprovalRequestSchema>;

export const updateBoardWorkflowRequestSchema = z.object({
  workflow: boardWorkflowConfigSchema,
  laneRemapping: z.record(boardLaneIdSchema, boardLaneIdSchema).optional(),
});

export type UpdateBoardWorkflowRequest = z.infer<typeof updateBoardWorkflowRequestSchema>;

export const cardTransitionOptionSchema = z.object({
  toLaneId: boardLaneIdSchema,
  toLaneLabel: z.string(),
  toLaneRole: workflowLaneRoleSchema,
  actorPolicy: transitionActorPolicySchema,
  requiresApproval: z.boolean(),
  requiredChecks: z.array(transitionCheckKindSchema),
  operationalAction: operationalActionKindSchema,
  label: z.string().nullable(),
  canActAsHuman: z.boolean(),
  canActAsAgent: z.boolean(),
  humanBlockedReasons: z.array(z.string()),
  agentBlockedReasons: z.array(z.string()),
  approvalStatus: z.enum(["not_required", "missing", "approved", "stale"]),
});

export type CardTransitionOption = z.infer<typeof cardTransitionOptionSchema>;

export const boardWorkflowPresetSummarySchema = z.object({
  id: workflowPresetIdSchema,
  name: z.string(),
  description: z.string(),
  workflow: boardWorkflowConfigSchema,
});

export type BoardWorkflowPresetSummary = z.infer<typeof boardWorkflowPresetSummarySchema>;

// ---------------------------------------------------------------------------
// Built-in Workflow Presets
// ---------------------------------------------------------------------------

function buildCompletePairwiseTransitions(
  laneIds: readonly BoardLaneId[],
  actorPolicy: TransitionActorPolicy = "both",
): WorkflowTransitionRule[] {
  const rules: WorkflowTransitionRule[] = [];
  for (const from of laneIds) {
    for (const to of laneIds) {
      if (from !== to) {
        rules.push({
          from,
          to,
          actorPolicy,
          requiresApproval: false,
          requiredChecks: [],
          operationalAction: "none",
        });
      }
    }
  }
  return rules;
}

export function createDefaultBoardWorkflow(): BoardWorkflowConfig {
  return {
    version: 1,
    presetId: "default",
    lanes: [
      {
        id: "backlog",
        label: "Backlog",
        role: "backlog",
        description: "Planned work not yet ready for pickup",
        color: "zinc",
        claimable: false,
      },
      {
        id: "ready",
        label: "Ready",
        role: "queue",
        description: "Queued and claimable by agents",
        color: "sky",
        claimable: true,
        entryBehavior: { clearLease: true, setAgentStatus: "idle" },
      },
      {
        id: "in_progress",
        label: "In Progress",
        role: "active",
        description: "Actively being worked on",
        color: "indigo",
        claimable: false,
        entryBehavior: { requireUnblocked: false },
      },
      {
        id: "needs_input",
        label: "Needs Input",
        role: "input_required",
        description: "Waiting on human clarification or decision",
        color: "amber",
        claimable: false,
        entryBehavior: { clearLease: true, setAgentStatus: "waiting_input" },
      },
      {
        id: "in_review",
        label: "In Review",
        role: "review",
        description: "Submitted for review",
        color: "violet",
        claimable: false,
        entryBehavior: { clearLease: true, setAgentStatus: "idle" },
      },
      {
        id: "done",
        label: "Done",
        role: "terminal",
        description: "Completed work",
        color: "emerald",
        claimable: false,
        entryBehavior: { clearLease: true, setAgentStatus: "idle" },
      },
    ],
    transitions: buildCompletePairwiseTransitions(BOARD_COLUMNS, "both"),
    defaults: {
      intakeLaneId: "backlog",
      queueLaneId: "ready",
      activeLaneId: "in_progress",
      inputRequiredLaneId: "needs_input",
      reviewLaneId: "in_review",
      approveTargetLaneId: "done",
      changesRequestedLaneId: "ready",
      terminalLaneIds: ["done"],
    },
    operationalPolicy: {
      merge: {
        mode: "human_only",
        requireHumanApproval: true,
        requireCiGreen: true,
        requireReviewApproval: true,
        requireApprovedCommitMatch: true,
        requireDeploymentEvidence: false,
        allowedEnvironments: [],
        policyNotes: "Merging is human-controlled by default.",
      },
      deploy: {
        mode: "human_only",
        requireHumanApproval: true,
        requireCiGreen: true,
        requireReviewApproval: true,
        requireApprovedCommitMatch: true,
        requireDeploymentEvidence: true,
        allowedEnvironments: [],
        policyNotes: "Production deployment requires explicit human action by default.",
      },
      respectTaskLevelRestrictions: true,
      note: "Default 6-lane Arti board workflow. Preserves exact backward-compatible lane behavior.",
    },
  };
}

export function createDeliveryGatedWorkflow(): BoardWorkflowConfig {
  return {
    version: 1,
    presetId: "delivery_gated",
    lanes: [
      {
        id: "backlog",
        label: "Backlog",
        role: "backlog",
        description: "Planned work",
        color: "zinc",
        claimable: false,
      },
      {
        id: "ready",
        label: "Ready",
        role: "queue",
        description: "Scoped and claimable by agents",
        color: "sky",
        claimable: true,
        entryBehavior: { clearLease: true, setAgentStatus: "idle" },
      },
      {
        id: "in_progress",
        label: "In Progress",
        role: "active",
        description: "Implementation in progress",
        color: "indigo",
        claimable: false,
      },
      {
        id: "needs_input",
        label: "Needs Input",
        role: "input_required",
        description: "Blocked waiting for owner input",
        color: "amber",
        claimable: false,
        entryBehavior: { clearLease: true, setAgentStatus: "waiting_input" },
      },
      {
        id: "in_review",
        label: "In Review",
        role: "review",
        description: "PR open and awaiting owner review",
        color: "violet",
        claimable: false,
        entryBehavior: { clearLease: true, setAgentStatus: "idle" },
      },
      {
        id: "ready_to_merge",
        label: "Ready to Merge",
        role: "merge_ready",
        description: "Owner-approved and ready to merge once CI is green",
        color: "cyan",
        claimable: false,
        entryBehavior: { clearLease: true, setAgentStatus: "idle" },
      },
      {
        id: "deploying",
        label: "Deploying",
        role: "deployment",
        description: "Merged and rolling out to target environment",
        color: "orange",
        claimable: false,
      },
      {
        id: "done",
        label: "Deployed",
        role: "terminal",
        description: "Verified and live in target environment",
        color: "emerald",
        claimable: false,
        entryBehavior: { clearLease: true, setAgentStatus: "idle" },
      },
    ],
    transitions: [
      {
        from: "backlog",
        to: "ready",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
        label: "Queue for Work",
      },
      {
        from: "ready",
        to: "backlog",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
        label: "Return to Backlog",
      },
      {
        from: "ready",
        to: "in_progress",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: ["unblocked"],
        operationalAction: "none",
        label: "Start Work",
      },
      {
        from: "in_progress",
        to: "ready",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
        label: "Requeue",
      },
      {
        from: "in_progress",
        to: "needs_input",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
        label: "Request Input",
      },
      {
        from: "needs_input",
        to: "ready",
        actorPolicy: "human_only",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
        label: "Answer & Requeue",
      },
      {
        from: "needs_input",
        to: "in_progress",
        actorPolicy: "human_only",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
        label: "Answer & Resume",
      },
      {
        from: "in_progress",
        to: "in_review",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: ["deliverable_evidence"],
        operationalAction: "none",
        label: "Submit for Review",
      },
      {
        from: "in_review",
        to: "ready",
        actorPolicy: "human_only",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
        label: "Request Changes",
      },
      {
        from: "in_review",
        to: "in_progress",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
        label: "Resume Work",
      },
      {
        from: "in_review",
        to: "ready_to_merge",
        actorPolicy: "human_only",
        requiresApproval: true,
        requiredChecks: ["human_approval"],
        operationalAction: "none",
        label: "Approve for Merge",
      },
      {
        from: "ready_to_merge",
        to: "in_review",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
        label: "Return to Review",
      },
      {
        from: "ready_to_merge",
        to: "deploying",
        actorPolicy: "both",
        requiresApproval: true,
        requiredChecks: ["human_approval", "ci_green", "review_approved"],
        operationalAction: "merge",
        label: "Merge & Start Deploy",
      },
      {
        from: "deploying",
        to: "done",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: ["deployment_evidence"],
        operationalAction: "deploy",
        label: "Confirm Deployed",
      },
      {
        from: "deploying",
        to: "ready_to_merge",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
        label: "Rollback / Retry",
      },
      {
        from: "done",
        to: "ready",
        actorPolicy: "human_only",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
        label: "Reopen",
      },
    ],
    defaults: {
      intakeLaneId: "backlog",
      queueLaneId: "ready",
      activeLaneId: "in_progress",
      inputRequiredLaneId: "needs_input",
      reviewLaneId: "in_review",
      approveTargetLaneId: "ready_to_merge",
      changesRequestedLaneId: "ready",
      terminalLaneIds: ["done"],
    },
    operationalPolicy: {
      merge: {
        mode: "agent_with_gates",
        requireHumanApproval: true,
        requireCiGreen: true,
        requireReviewApproval: true,
        requireApprovedCommitMatch: true,
        requireDeploymentEvidence: false,
        allowedEnvironments: ["main"],
        policyNotes:
          "Agents may merge only after explicit human approval bound to the current revision/commit and green CI.",
      },
      deploy: {
        mode: "human_only",
        requireHumanApproval: true,
        requireCiGreen: true,
        requireReviewApproval: true,
        requireApprovedCommitMatch: true,
        requireDeploymentEvidence: true,
        allowedEnvironments: ["staging", "production"],
        policyNotes:
          "Deployments require human execution unless explicitly switched to agent_with_gates by the board owner.",
      },
      respectTaskLevelRestrictions: true,
      note: "Delivery workflow with Ready to Merge, Deploying, and owner-controlled approval gates.",
    },
  };
}

export function createAgentAutonomousWorkflow(): BoardWorkflowConfig {
  return {
    version: 1,
    presetId: "agent_autonomous",
    lanes: [
      {
        id: "backlog",
        label: "Backlog",
        role: "backlog",
        description: "Upcoming tasks",
        color: "zinc",
        claimable: false,
      },
      {
        id: "ready",
        label: "Ready",
        role: "queue",
        description: "Ready for autonomous agent pickup",
        color: "sky",
        claimable: true,
        entryBehavior: { clearLease: true, setAgentStatus: "idle" },
      },
      {
        id: "in_progress",
        label: "In Progress",
        role: "active",
        description: "Active agent implementation",
        color: "indigo",
        claimable: false,
      },
      {
        id: "needs_input",
        label: "Needs Input",
        role: "input_required",
        description: "Escalated to owner (e.g. design approval or ambiguity)",
        color: "amber",
        claimable: false,
        entryBehavior: { clearLease: true, setAgentStatus: "waiting_input" },
      },
      {
        id: "in_review",
        label: "Automated Checks",
        role: "review",
        description: "CI, automated review, and verification checks",
        color: "violet",
        claimable: false,
        entryBehavior: { clearLease: true, setAgentStatus: "idle" },
      },
      {
        id: "ready_to_merge",
        label: "Ready to Merge",
        role: "merge_ready",
        description: "Checks green; eligible for autonomous merge",
        color: "cyan",
        claimable: false,
      },
      {
        id: "deploying",
        label: "Deploying",
        role: "deployment",
        description: "Autonomous rollout in progress",
        color: "orange",
        claimable: false,
      },
      {
        id: "done",
        label: "Deployed",
        role: "terminal",
        description: "Merged and verified live",
        color: "emerald",
        claimable: false,
        entryBehavior: { clearLease: true, setAgentStatus: "idle" },
      },
    ],
    transitions: [
      {
        from: "backlog",
        to: "ready",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
      },
      {
        from: "ready",
        to: "backlog",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
      },
      {
        from: "ready",
        to: "in_progress",
        actorPolicy: "agent_autonomous",
        requiresApproval: false,
        requiredChecks: ["unblocked"],
        operationalAction: "none",
      },
      {
        from: "in_progress",
        to: "ready",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
      },
      {
        from: "in_progress",
        to: "needs_input",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
      },
      {
        from: "needs_input",
        to: "ready",
        actorPolicy: "human_only",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
        label: "Owner Unblock",
      },
      {
        from: "needs_input",
        to: "in_progress",
        actorPolicy: "human_only",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
        label: "Owner Resume",
      },
      {
        from: "in_progress",
        to: "in_review",
        actorPolicy: "agent_autonomous",
        requiresApproval: false,
        requiredChecks: ["deliverable_evidence"],
        operationalAction: "none",
      },
      {
        from: "in_review",
        to: "in_progress",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
      },
      {
        from: "in_review",
        to: "ready",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
      },
      {
        from: "in_review",
        to: "ready_to_merge",
        actorPolicy: "agent_autonomous",
        requiresApproval: false,
        requiredChecks: ["ci_green", "review_approved"],
        operationalAction: "none",
        label: "Pass Checks",
      },
      {
        from: "ready_to_merge",
        to: "in_review",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
      },
      {
        from: "ready_to_merge",
        to: "deploying",
        actorPolicy: "agent_autonomous",
        requiresApproval: false,
        requiredChecks: ["ci_green", "review_approved"],
        operationalAction: "merge",
        label: "Autonomous Merge & Deploy",
      },
      {
        from: "deploying",
        to: "done",
        actorPolicy: "agent_autonomous",
        requiresApproval: false,
        requiredChecks: ["deployment_evidence"],
        operationalAction: "deploy",
        label: "Verify Deployment",
      },
      {
        from: "deploying",
        to: "needs_input",
        actorPolicy: "both",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
        label: "Escalate Deploy Failure",
      },
      {
        from: "done",
        to: "ready",
        actorPolicy: "human_only",
        requiresApproval: false,
        requiredChecks: [],
        operationalAction: "none",
      },
    ],
    defaults: {
      intakeLaneId: "backlog",
      queueLaneId: "ready",
      activeLaneId: "in_progress",
      inputRequiredLaneId: "needs_input",
      reviewLaneId: "in_review",
      approveTargetLaneId: "ready_to_merge",
      changesRequestedLaneId: "ready",
      terminalLaneIds: ["done"],
    },
    operationalPolicy: {
      merge: {
        mode: "agent_with_gates",
        requireHumanApproval: false,
        requireCiGreen: true,
        requireReviewApproval: true,
        requireApprovedCommitMatch: false,
        requireDeploymentEvidence: false,
        allowedEnvironments: ["main"],
        policyNotes: "Autonomous merge permitted once CI and review checks pass.",
      },
      deploy: {
        mode: "agent_with_gates",
        requireHumanApproval: false,
        requireCiGreen: true,
        requireReviewApproval: true,
        requireApprovedCommitMatch: false,
        requireDeploymentEvidence: true,
        allowedEnvironments: ["staging", "production"],
        policyNotes:
          "Autonomous deployment permitted when CI passes and deployment evidence is recorded. Does not override repo/environment security protections.",
      },
      respectTaskLevelRestrictions: true,
      note: "Autonomous project workflow. Task-level restrictions (such as design-only cards requiring explicit owner acceptance before implementation) remain mandatory.",
    },
  };
}

export const DEFAULT_BOARD_WORKFLOW: BoardWorkflowConfig = createDefaultBoardWorkflow();

export function getWorkflowPreset(presetId: WorkflowPresetId): BoardWorkflowConfig {
  switch (presetId) {
    case "default":
      return createDefaultBoardWorkflow();
    case "delivery_gated":
      return createDeliveryGatedWorkflow();
    case "agent_autonomous":
      return createAgentAutonomousWorkflow();
  }
}

export function listWorkflowPresets(): BoardWorkflowPresetSummary[] {
  return [
    {
      id: "default",
      name: "Standard 6-Lane",
      description:
        "Exact parity with classic Arti boards (Backlog, Ready, In Progress, Needs Input, In Review, Done).",
      workflow: createDefaultBoardWorkflow(),
    },
    {
      id: "delivery_gated",
      name: "Delivery with Approval Gates",
      description:
        "Adds Ready to Merge and Deploying lanes with explicit owner approval bound to card revision/commit.",
      workflow: createDeliveryGatedWorkflow(),
    },
    {
      id: "agent_autonomous",
      name: "Autonomous Agent Delivery",
      description:
        "Opt-in autonomous merge and deployment gated by CI, review, and deployment evidence while preserving human-only escalations.",
      workflow: createAgentAutonomousWorkflow(),
    },
  ];
}

export function resolveBoardWorkflow(
  workflow: BoardWorkflowConfig | null | undefined,
): BoardWorkflowConfig {
  return workflow ?? createDefaultBoardWorkflow();
}

// ---------------------------------------------------------------------------
// Workflow Inspection & Validation Helpers
// ---------------------------------------------------------------------------

export function getWorkflowLane(
  workflow: BoardWorkflowConfig,
  laneId: string,
): WorkflowLaneConfig | undefined {
  return workflow.lanes.find((lane) => lane.id === laneId);
}

export function getWorkflowTerminalLaneIds(workflow: BoardWorkflowConfig): Set<string> {
  const ids = new Set<string>(workflow.defaults.terminalLaneIds);
  for (const lane of workflow.lanes) {
    if (lane.role === "terminal") {
      ids.add(lane.id);
    }
  }
  return ids;
}

export function isTerminalLane(workflow: BoardWorkflowConfig, laneId: string): boolean {
  return getWorkflowTerminalLaneIds(workflow).has(laneId);
}

export function getWorkflowInputRequiredLaneIds(workflow: BoardWorkflowConfig): string[] {
  const ids = new Set<string>();
  if (workflow.defaults.inputRequiredLaneId !== null) {
    ids.add(workflow.defaults.inputRequiredLaneId);
  }
  for (const lane of workflow.lanes) {
    if (lane.role === "input_required") {
      ids.add(lane.id);
    }
  }
  return [...ids];
}

export function getWorkflowClaimableLaneIds(workflow: BoardWorkflowConfig): string[] {
  const ids = new Set<string>();
  for (const lane of workflow.lanes) {
    if (lane.claimable === true || (lane.claimable === undefined && lane.role === "queue")) {
      ids.add(lane.id);
    }
  }
  if (ids.size === 0) {
    ids.add(workflow.defaults.queueLaneId);
  }
  return [...ids];
}

export function findTransitionRule(
  workflow: BoardWorkflowConfig,
  fromLaneId: string,
  toLaneId: string,
): WorkflowTransitionRule | undefined {
  return workflow.transitions.find((rule) => rule.from === fromLaneId && rule.to === toLaneId);
}

export interface WorkflowValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export function validateBoardWorkflowConfig(
  workflow: BoardWorkflowConfig,
): WorkflowValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const laneIds = new Set<string>();
  for (const lane of workflow.lanes) {
    if (laneIds.has(lane.id)) {
      errors.push(`Duplicate lane ID "${lane.id}"`);
    }
    laneIds.add(lane.id);
  }

  const assertLaneExists = (field: string, id: string | null): void => {
    if (id !== null && !laneIds.has(id)) {
      errors.push(`Default "${field}" references unknown lane "${id}"`);
    }
  };

  assertLaneExists("intakeLaneId", workflow.defaults.intakeLaneId);
  assertLaneExists("queueLaneId", workflow.defaults.queueLaneId);
  assertLaneExists("activeLaneId", workflow.defaults.activeLaneId);
  assertLaneExists("inputRequiredLaneId", workflow.defaults.inputRequiredLaneId);
  assertLaneExists("reviewLaneId", workflow.defaults.reviewLaneId);
  assertLaneExists("approveTargetLaneId", workflow.defaults.approveTargetLaneId);
  assertLaneExists("changesRequestedLaneId", workflow.defaults.changesRequestedLaneId);

  if (workflow.defaults.terminalLaneIds.length === 0) {
    errors.push("At least one terminal lane must be configured");
  }
  for (const terminalId of workflow.defaults.terminalLaneIds) {
    if (!laneIds.has(terminalId)) {
      errors.push(`Terminal lane "${terminalId}" does not exist in workflow lanes`);
    }
  }

  const seenEdges = new Set<string>();
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  for (const id of laneIds) {
    outgoing.set(id, []);
    incoming.set(id, []);
  }

  for (const rule of workflow.transitions) {
    if (!laneIds.has(rule.from)) {
      errors.push(`Transition references unknown source lane "${rule.from}"`);
      continue;
    }
    if (!laneIds.has(rule.to)) {
      errors.push(`Transition references unknown target lane "${rule.to}"`);
      continue;
    }
    if (rule.from === rule.to) {
      errors.push(`Self-transition on lane "${rule.from}" is not allowed`);
      continue;
    }
    const edgeKey = `${rule.from}->${rule.to}`;
    if (seenEdges.has(edgeKey)) {
      errors.push(`Duplicate transition rule "${rule.from}" -> "${rule.to}"`);
      continue;
    }
    seenEdges.add(edgeKey);
    outgoing.get(rule.from)?.push(rule.to);
    incoming.get(rule.to)?.push(rule.from);
  }

  const terminalSet = getWorkflowTerminalLaneIds(workflow);

  // Check for dead-end non-terminal lanes and completely isolated lanes
  for (const lane of workflow.lanes) {
    const out = outgoing.get(lane.id) ?? [];
    const inc = incoming.get(lane.id) ?? [];
    if (!terminalSet.has(lane.id) && out.length === 0) {
      errors.push(
        `Non-terminal lane "${lane.label}" (${lane.id}) has no outgoing transitions; cards would be trapped`,
      );
    }
    if (inc.length === 0 && out.length === 0) {
      errors.push(
        `Lane "${lane.label}" (${lane.id}) is isolated with no incoming or outgoing transitions`,
      );
    }
  }

  // BFS from intakeLaneId (and queueLaneId) to ensure at least one terminal lane is reachable
  if (laneIds.has(workflow.defaults.intakeLaneId)) {
    const visited = new Set<string>();
    const queue: string[] = [workflow.defaults.intakeLaneId];
    visited.add(workflow.defaults.intakeLaneId);
    if (laneIds.has(workflow.defaults.queueLaneId) && !visited.has(workflow.defaults.queueLaneId)) {
      queue.push(workflow.defaults.queueLaneId);
      visited.add(workflow.defaults.queueLaneId);
    }
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined) break;
      for (const next of outgoing.get(current) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }

    const terminalReachable = [...terminalSet].some((id) => visited.has(id));
    if (!terminalReachable) {
      errors.push(
        `No terminal lane is reachable from intake lane "${workflow.defaults.intakeLaneId}"`,
      );
    }

    for (const lane of workflow.lanes) {
      if (!visited.has(lane.id)) {
        warnings.push(`Lane "${lane.label}" (${lane.id}) is not reachable from intake/queue lanes`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Transition Policy & Approval Evaluation Engine
// ---------------------------------------------------------------------------

export interface TransitionCardContext {
  readonly id: string;
  readonly column: string;
  readonly revision: number;
  readonly blocked: boolean;
  readonly blockedByCardIds: readonly string[];
  readonly linkedArtifactIds: readonly string[];
  readonly externalLinks: readonly { readonly label: string; readonly url: string }[];
  readonly workflowEvidence: CardWorkflowEvidence | null;
}

export interface EvaluateTransitionParams {
  readonly workflow: BoardWorkflowConfig;
  readonly card: TransitionCardContext;
  readonly toLaneId: string;
  readonly actorType: "human" | "agent";
  readonly approvals: readonly BoardCardApproval[];
  readonly unresolvedBlockerIds?: readonly string[];
  readonly commitShaOverride?: string | null;
}

export interface TransitionEvaluationResult {
  readonly allowed: boolean;
  readonly rule: WorkflowTransitionRule | null;
  readonly approvalStatus: "not_required" | "missing" | "approved" | "stale";
  readonly reasons: readonly string[];
}

export function getApprovalStatusForTransition(params: {
  readonly card: Pick<TransitionCardContext, "column" | "revision" | "workflowEvidence">;
  readonly toLaneId: string;
  readonly approvals: readonly BoardCardApproval[];
  readonly requireCommitMatch?: boolean;
  readonly commitShaOverride?: string | null;
}): "missing" | "approved" | "stale" {
  const matching = params.approvals
    .filter(
      (a) =>
        a.toLaneId === params.toLaneId &&
        (a.fromLaneId === params.card.column || a.scope === "merge" || a.scope === "deploy"),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const latestApproved = matching.find((a) => a.decision === "approved");
  if (latestApproved === undefined) {
    return "missing";
  }

  if (latestApproved.stale || latestApproved.cardRevision !== params.card.revision) {
    return "stale";
  }

  const currentCommitSha =
    params.commitShaOverride ?? params.card.workflowEvidence?.commitSha ?? null;
  if (
    params.requireCommitMatch === true &&
    latestApproved.commitSha !== null &&
    currentCommitSha !== null &&
    latestApproved.commitSha !== currentCommitSha
  ) {
    return "stale";
  }

  return "approved";
}

export function evaluateTransitionPolicy(
  params: EvaluateTransitionParams,
): TransitionEvaluationResult {
  const { workflow, card, toLaneId, actorType, approvals } = params;
  const reasons: string[] = [];

  const targetLane = getWorkflowLane(workflow, toLaneId);
  if (targetLane === undefined) {
    return {
      allowed: false,
      rule: null,
      approvalStatus: "not_required",
      reasons: [
        `Target lane "${toLaneId}" does not exist on this board. Valid lanes: ${workflow.lanes.map((l) => l.id).join(", ")}.`,
      ],
    };
  }

  if (card.column === toLaneId) {
    return {
      allowed: true,
      rule: null,
      approvalStatus: "not_required",
      reasons: [],
    };
  }

  const rule = findTransitionRule(workflow, card.column, toLaneId);
  if (rule === undefined) {
    const allowedTargets = workflow.transitions
      .filter((t) => t.from === card.column)
      .map((t) => t.to);
    return {
      allowed: false,
      rule: null,
      approvalStatus: "not_required",
      reasons: [
        allowedTargets.length > 0
          ? `Transition "${card.column}" -> "${toLaneId}" is not allowed by this board's workflow. Allowed next lanes from "${card.column}": ${allowedTargets.join(", ")}.`
          : `Transition "${card.column}" -> "${toLaneId}" is not allowed; lane "${card.column}" has no outgoing transitions.`,
      ],
    };
  }

  // 1. Actor authorization
  if (rule.actorPolicy === "human_only" && actorType === "agent") {
    reasons.push(
      `Transition "${card.column}" -> "${toLaneId}" is restricted to human_only; agents cannot perform this move.`,
    );
  }

  // 2. Determine approval requirement
  const checks = new Set<TransitionCheckKind>(rule.requiredChecks);
  const opGate =
    rule.operationalAction === "merge"
      ? workflow.operationalPolicy.merge
      : rule.operationalAction === "deploy"
        ? workflow.operationalPolicy.deploy
        : null;

  const needsApproval =
    rule.requiresApproval ||
    checks.has("human_approval") ||
    (opGate !== null && opGate.requireHumanApproval && actorType === "agent");

  const approvalStatus: "not_required" | "missing" | "approved" | "stale" = needsApproval
    ? getApprovalStatusForTransition({
        card,
        toLaneId,
        approvals,
        requireCommitMatch: opGate?.requireApprovedCommitMatch ?? true,
        ...(params.commitShaOverride !== undefined
          ? { commitShaOverride: params.commitShaOverride }
          : {}),
      })
    : "not_required";

  // 3. Operational autonomy policy checks (merge / deploy)
  if (opGate !== null) {
    if (opGate.mode === "disabled") {
      reasons.push(
        `Operational action "${rule.operationalAction}" is disabled by board workflow policy.`,
      );
    } else if (opGate.mode === "human_only" && actorType === "agent") {
      reasons.push(
        `Operational action "${rule.operationalAction}" is configured as human_only; agents are not authorized to advance "${card.column}" -> "${toLaneId}".`,
      );
    }
    if (opGate.requireCiGreen) {
      checks.add("ci_green");
    }
    if (opGate.requireReviewApproval) {
      checks.add("review_approved");
    }
    if (opGate.requireDeploymentEvidence) {
      checks.add("deployment_evidence");
    }
  }

  // 4. Approval check enforcement (humans acting directly satisfy human approval on human_only/both transitions if they are performing the action,
  // EXCEPT when moving into an operational merge/deploy transition or explicit requiresApproval for agent!)
  if (needsApproval && actorType === "agent") {
    if (approvalStatus === "missing") {
      reasons.push(
        `Transition "${card.column}" -> "${toLaneId}" requires an explicit human approval record before an agent can proceed.`,
      );
    } else if (approvalStatus === "stale") {
      reasons.push(
        `Human approval for "${card.column}" -> "${toLaneId}" is stale (the card changed after approval). Re-approval by a human owner is required.`,
      );
    }
  }

  // 5. Check preconditions
  if (checks.has("unblocked")) {
    if (card.blocked) {
      reasons.push("Card is currently marked as blocked.");
    }
    if (params.unresolvedBlockerIds !== undefined && params.unresolvedBlockerIds.length > 0) {
      reasons.push(
        `Card has unresolved dependency blockers: ${params.unresolvedBlockerIds.join(", ")}.`,
      );
    }
  }

  if (checks.has("deliverable_evidence")) {
    const hasDeliverable =
      card.externalLinks.length > 0 ||
      card.linkedArtifactIds.length > 0 ||
      (card.workflowEvidence?.prUrl !== undefined && card.workflowEvidence.prUrl !== null);
    if (!hasDeliverable) {
      reasons.push(
        `Transition "${card.column}" -> "${toLaneId}" requires deliverable evidence (an external link, PR URL, or linked artifact).`,
      );
    }
  }

  if (checks.has("ci_green") && card.workflowEvidence?.ciStatus !== "passed") {
    reasons.push(
      `Transition "${card.column}" -> "${toLaneId}" requires CI green evidence (workflowEvidence.ciStatus = "passed").`,
    );
  }

  if (checks.has("review_approved") && card.workflowEvidence?.reviewStatus !== "approved") {
    reasons.push(
      `Transition "${card.column}" -> "${toLaneId}" requires review approval evidence (workflowEvidence.reviewStatus = "approved").`,
    );
  }

  if (checks.has("deployment_evidence")) {
    const hasDeployEvidence =
      (card.workflowEvidence?.deploymentUrl !== undefined &&
        card.workflowEvidence.deploymentUrl !== null) ||
      (card.workflowEvidence?.deploymentSha !== undefined &&
        card.workflowEvidence.deploymentSha !== null);
    if (!hasDeployEvidence) {
      reasons.push(
        `Transition "${card.column}" -> "${toLaneId}" requires deployment evidence (deploymentUrl or deploymentSha). A lane move alone does not prove deployment succeeded.`,
      );
    }
  }

  return {
    allowed: reasons.length === 0,
    rule,
    approvalStatus,
    reasons,
  };
}

export function computeAvailableTransitions(params: {
  readonly workflow: BoardWorkflowConfig;
  readonly card: TransitionCardContext;
  readonly approvals: readonly BoardCardApproval[];
  readonly unresolvedBlockerIds?: readonly string[];
}): CardTransitionOption[] {
  const { workflow, card, approvals, unresolvedBlockerIds } = params;
  const outgoing = workflow.transitions.filter((rule) => rule.from === card.column);

  return outgoing.map((rule) => {
    const target = getWorkflowLane(workflow, rule.to);
    const humanEval = evaluateTransitionPolicy({
      workflow,
      card,
      toLaneId: rule.to,
      actorType: "human",
      approvals,
      ...(unresolvedBlockerIds !== undefined ? { unresolvedBlockerIds } : {}),
    });
    const agentEval = evaluateTransitionPolicy({
      workflow,
      card,
      toLaneId: rule.to,
      actorType: "agent",
      approvals,
      ...(unresolvedBlockerIds !== undefined ? { unresolvedBlockerIds } : {}),
    });

    return {
      toLaneId: rule.to,
      toLaneLabel: target?.label ?? rule.to,
      toLaneRole: target?.role ?? "custom",
      actorPolicy: rule.actorPolicy,
      requiresApproval: rule.requiresApproval,
      requiredChecks: [...rule.requiredChecks],
      operationalAction: rule.operationalAction,
      label: rule.label ?? null,
      canActAsHuman: humanEval.allowed,
      canActAsAgent: agentEval.allowed,
      humanBlockedReasons: [...humanEval.reasons],
      agentBlockedReasons: [...agentEval.reasons],
      approvalStatus: agentEval.approvalStatus,
    };
  });
}
