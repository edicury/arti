import {
  type BoardColumnCounts,
  type BoardSummary,
  type BoardWorkflowConfig,
  DEFAULT_COLOR_BY_ROLE,
  listWorkflowPresets,
  OPERATIONAL_ACTION_KINDS,
  OPERATIONAL_AUTONOMY_MODES,
  type OperationalActionKind,
  type OperationalAutonomyMode,
  type OperationalGateConfig,
  TRANSITION_ACTOR_POLICIES,
  TRANSITION_CHECK_KINDS,
  type TransitionActorPolicy,
  type TransitionCheckKind,
  validateBoardWorkflowConfig,
  WORKFLOW_LANE_COLORS,
  WORKFLOW_LANE_ROLES,
  type WorkflowLaneColor,
  type WorkflowLaneConfig,
  type WorkflowLaneRole,
  type WorkflowPresetId,
  type WorkflowTransitionRule,
} from "@arti/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  GitMerge,
  Layers,
  Loader2,
  Plus,
  Rocket,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ApiClientError, apiClient } from "../../lib/api-client";
import { Badge, Button, cn, Input, Select, Textarea } from "../ui";
import { WORKFLOW_LANE_COLOR_DOT_CLASS } from "./board-helpers";

export interface WorkflowEditorModalProps {
  readonly open: boolean;
  readonly boardId: string;
  readonly workflow: BoardWorkflowConfig;
  readonly cardCounts: BoardColumnCounts;
  readonly onClose: () => void;
  readonly onSaved?: (updated: BoardSummary) => void;
}

type EditorTab = "lanes" | "transitions" | "autonomy";

const ROLE_LABELS: Readonly<Record<WorkflowLaneRole, string>> = {
  backlog: "Backlog",
  queue: "Queue (Claimable)",
  active: "Active Work",
  input_required: "Input Required",
  review: "Review",
  merge_ready: "Merge Ready",
  deployment: "Deployment",
  terminal: "Terminal (Done)",
  custom: "Custom",
};

const ACTOR_POLICY_LABELS: Readonly<Record<TransitionActorPolicy, string>> = {
  both: "Human & Agent",
  human_only: "Human Only",
  agent_autonomous: "Agent Autonomous",
};

const CHECK_KIND_LABELS: Readonly<Record<TransitionCheckKind, string>> = {
  human_approval: "Human Approval",
  unblocked: "Unblocked",
  deliverable_evidence: "Deliverable",
  ci_green: "CI Green",
  review_approved: "Review Approved",
  deployment_evidence: "Deploy Evidence",
};

const OPERATIONAL_ACTION_LABELS: Readonly<Record<OperationalActionKind, string>> = {
  none: "None",
  merge: "Merge",
  deploy: "Deploy",
};

const AUTONOMY_MODE_LABELS: Readonly<Record<OperationalAutonomyMode, string>> = {
  disabled: "Disabled",
  human_only: "Human Only",
  agent_with_gates: "Agent with Gates",
  agent_autonomous: "Agent Autonomous",
};

function slugifyLaneId(label: string): string {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (slug.length === 0) return "";
  return /^[a-z]/.test(slug) ? slug.slice(0, 64) : `lane_${slug}`.slice(0, 64);
}

function cloneWorkflow(workflow: BoardWorkflowConfig): BoardWorkflowConfig {
  return structuredClone(workflow);
}

export function WorkflowEditorModal({
  open,
  boardId,
  workflow,
  cardCounts,
  onClose,
  onSaved,
}: WorkflowEditorModalProps) {
  const queryClient = useQueryClient();
  const presets = useMemo(() => listWorkflowPresets(), []);

  const [activeTab, setActiveTab] = useState<EditorTab>("lanes");
  const [draft, setDraft] = useState<BoardWorkflowConfig>(() => cloneWorkflow(workflow));
  const [laneRemapping, setLaneRemapping] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);

  // Add lane form state
  const [newLaneLabel, setNewLaneLabel] = useState("");
  const [newLaneId, setNewLaneId] = useState("");
  const [newLaneIdTouched, setNewLaneIdTouched] = useState(false);
  const [newLaneRole, setNewLaneRole] = useState<WorkflowLaneRole>("custom");
  const [addLaneError, setAddLaneError] = useState<string | null>(null);

  // Add transition form state
  const [newTransFrom, setNewTransFrom] = useState("");
  const [newTransTo, setNewTransTo] = useState("");
  const [newTransActor, setNewTransActor] = useState<TransitionActorPolicy>("both");
  const [addTransError, setAddTransError] = useState<string | null>(null);

  // Reset draft whenever modal opens
  useEffect(() => {
    if (open) {
      setDraft(cloneWorkflow(workflow));
      setLaneRemapping({});
      setSaveError(null);
      setActiveTab("lanes");
      setNewLaneLabel("");
      setNewLaneId("");
      setNewLaneIdTouched(false);
      setNewLaneRole("custom");
      setAddLaneError(null);
      setAddTransError(null);
      setNewTransFrom(workflow.lanes[0]?.id ?? "");
      setNewTransTo(workflow.lanes[1]?.id ?? "");
    }
  }, [open, workflow]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const draftLaneIds = useMemo(() => new Set(draft.lanes.map((l) => l.id)), [draft.lanes]);

  // Detect any currently occupied lanes that have been removed from the draft
  const removedOccupiedLanes = useMemo(() => {
    const originalLaneMap = new Map(workflow.lanes.map((l) => [l.id, l.label]));
    const occupied: Array<{ readonly id: string; readonly label: string; readonly count: number }> =
      [];
    for (const [laneId, count] of Object.entries(cardCounts)) {
      if (count > 0 && !draftLaneIds.has(laneId)) {
        occupied.push({
          id: laneId,
          label: originalLaneMap.get(laneId) ?? laneId,
          count,
        });
      }
    }
    return occupied;
  }, [cardCounts, draftLaneIds, workflow.lanes]);

  const effectiveRemapping = useMemo(() => {
    const next: Record<string, string> = {};
    for (const removed of removedOccupiedLanes) {
      const target = laneRemapping[removed.id];
      if (target !== undefined && draftLaneIds.has(target)) {
        next[removed.id] = target;
      }
    }
    return next;
  }, [removedOccupiedLanes, laneRemapping, draftLaneIds]);

  const missingRemappings = useMemo(
    () => removedOccupiedLanes.filter((lane) => effectiveRemapping[lane.id] === undefined),
    [removedOccupiedLanes, effectiveRemapping],
  );

  const validation = useMemo(() => validateBoardWorkflowConfig(draft), [draft]);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiClient.updateBoardWorkflow(boardId, {
        workflow: draft,
        ...(Object.keys(effectiveRemapping).length > 0
          ? { laneRemapping: effectiveRemapping }
          : {}),
      }),
    onSuccess: (updated) => {
      setSaveError(null);
      void queryClient.invalidateQueries({ queryKey: ["board", boardId] });
      void queryClient.invalidateQueries({ queryKey: ["boards"] });
      void queryClient.invalidateQueries({ queryKey: ["boards-inbox"] });
      onSaved?.(updated);
      onClose();
    },
    onError: (err) => {
      setSaveError(err instanceof ApiClientError ? err.message : "Failed to save workflow");
    },
  });

  if (!open) {
    return null;
  }

  const handleApplyPreset = (presetId: WorkflowPresetId): void => {
    const preset = presets.find((p) => p.id === presetId);
    if (preset === undefined) return;
    const cloned = cloneWorkflow(preset.workflow);
    setDraft(cloned);
    setSaveError(null);
    setAddLaneError(null);
    setAddTransError(null);
    setNewTransFrom(cloned.lanes[0]?.id ?? "");
    setNewTransTo(cloned.lanes[1]?.id ?? "");
  };

  const updateDraftCustom = (updater: (prev: BoardWorkflowConfig) => BoardWorkflowConfig): void => {
    setDraft((prev) => {
      const next = updater(prev);
      return { ...next, presetId: null };
    });
  };

  const handleMoveLane = (index: number, direction: -1 | 1): void => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= draft.lanes.length) return;
    updateDraftCustom((prev) => {
      const lanes = [...prev.lanes];
      const current = lanes[index];
      const swap = lanes[targetIndex];
      if (current === undefined || swap === undefined) return prev;
      lanes[index] = swap;
      lanes[targetIndex] = current;
      return { ...prev, lanes };
    });
  };

  const handleUpdateLane = (
    laneId: string,
    patch: Partial<Pick<WorkflowLaneConfig, "label" | "role" | "color" | "claimable">>,
  ): void => {
    updateDraftCustom((prev) => ({
      ...prev,
      lanes: prev.lanes.map((lane) => (lane.id === laneId ? { ...lane, ...patch } : lane)),
    }));
  };

  const handleRemoveLane = (laneId: string): void => {
    if (draft.lanes.length <= 2) return;
    const remaining = draft.lanes.filter((l) => l.id !== laneId);
    const fallbackId = remaining[0]?.id ?? "";
    const fallbackTerminal =
      remaining.find((l) => l.role === "terminal")?.id ??
      remaining[remaining.length - 1]?.id ??
      fallbackId;

    // If this lane has cards, pre-select a sensible default remapping target if not set yet
    if ((cardCounts[laneId] ?? 0) > 0 && laneRemapping[laneId] === undefined) {
      setLaneRemapping((prev) => ({
        ...prev,
        [laneId]: remaining.find((l) => l.role === "queue")?.id ?? fallbackId,
      }));
    }

    updateDraftCustom((prev) => {
      const nextLanes = prev.lanes.filter((l) => l.id !== laneId);
      const nextTransitions = prev.transitions.filter(
        (rule) => rule.from !== laneId && rule.to !== laneId,
      );
      const nextTerminalIds = prev.defaults.terminalLaneIds.filter((id) => id !== laneId);
      return {
        ...prev,
        lanes: nextLanes,
        transitions: nextTransitions,
        defaults: {
          intakeLaneId:
            prev.defaults.intakeLaneId === laneId ? fallbackId : prev.defaults.intakeLaneId,
          queueLaneId:
            prev.defaults.queueLaneId === laneId ? fallbackId : prev.defaults.queueLaneId,
          activeLaneId:
            prev.defaults.activeLaneId === laneId ? fallbackId : prev.defaults.activeLaneId,
          inputRequiredLaneId:
            prev.defaults.inputRequiredLaneId === laneId ? null : prev.defaults.inputRequiredLaneId,
          reviewLaneId: prev.defaults.reviewLaneId === laneId ? null : prev.defaults.reviewLaneId,
          approveTargetLaneId:
            prev.defaults.approveTargetLaneId === laneId
              ? fallbackTerminal
              : prev.defaults.approveTargetLaneId,
          changesRequestedLaneId:
            prev.defaults.changesRequestedLaneId === laneId
              ? fallbackId
              : prev.defaults.changesRequestedLaneId,
          terminalLaneIds: nextTerminalIds.length > 0 ? nextTerminalIds : [fallbackTerminal],
        },
      };
    });
  };

  const handleAddLane = (): void => {
    const label = newLaneLabel.trim();
    const id = (newLaneIdTouched ? newLaneId : slugifyLaneId(label)).trim();
    if (label.length === 0) {
      setAddLaneError("Lane label is required.");
      return;
    }
    if (!/^[a-z][a-z0-9_-]*$/.test(id) || id.length > 64) {
      setAddLaneError(
        "Lane ID must start with a lowercase letter and use only lowercase letters, numbers, _ or -.",
      );
      return;
    }
    if (draftLaneIds.has(id)) {
      setAddLaneError(`Lane ID "${id}" already exists.`);
      return;
    }
    setAddLaneError(null);

    const newLane: WorkflowLaneConfig = {
      id,
      label,
      role: newLaneRole,
      color: DEFAULT_COLOR_BY_ROLE[newLaneRole],
      claimable: newLaneRole === "queue",
    };

    // Connect the new lane with sensible default transitions so it isn't immediately isolated
    const lastNonTerminal =
      [...draft.lanes].reverse().find((l) => l.role !== "terminal") ?? draft.lanes[0];
    const firstTerminal =
      draft.lanes.find((l) => l.role === "terminal") ?? draft.lanes[draft.lanes.length - 1];

    updateDraftCustom((prev) => {
      const nextTransitions = [...prev.transitions];
      if (lastNonTerminal !== undefined && lastNonTerminal.id !== id) {
        nextTransitions.push({
          from: lastNonTerminal.id,
          to: id,
          actorPolicy: "both",
          requiresApproval: false,
          requiredChecks: [],
          operationalAction: "none",
        });
      }
      if (newLaneRole !== "terminal" && firstTerminal !== undefined && firstTerminal.id !== id) {
        nextTransitions.push({
          from: id,
          to: firstTerminal.id,
          actorPolicy: "both",
          requiresApproval: false,
          requiredChecks: [],
          operationalAction: "none",
        });
      }
      return {
        ...prev,
        lanes: [...prev.lanes, newLane],
        transitions: nextTransitions,
        defaults:
          newLaneRole === "terminal"
            ? {
                ...prev.defaults,
                terminalLaneIds: [...prev.defaults.terminalLaneIds, id],
              }
            : prev.defaults,
      };
    });

    setNewLaneLabel("");
    setNewLaneId("");
    setNewLaneIdTouched(false);
    setNewLaneRole("custom");
  };

  const handleToggleTerminalLane = (laneId: string): void => {
    updateDraftCustom((prev) => {
      const exists = prev.defaults.terminalLaneIds.includes(laneId);
      const next = exists
        ? prev.defaults.terminalLaneIds.filter((id) => id !== laneId)
        : [...prev.defaults.terminalLaneIds, laneId];
      return {
        ...prev,
        defaults: {
          ...prev.defaults,
          terminalLaneIds: next,
        },
      };
    });
  };

  const handleAddTransition = (): void => {
    if (newTransFrom.length === 0 || newTransTo.length === 0) {
      setAddTransError("Select both source and target lanes.");
      return;
    }
    if (newTransFrom === newTransTo) {
      setAddTransError("Source and target lane cannot be the same.");
      return;
    }
    const exists = draft.transitions.some((t) => t.from === newTransFrom && t.to === newTransTo);
    if (exists) {
      setAddTransError(`Transition ${newTransFrom} -> ${newTransTo} already exists.`);
      return;
    }
    setAddTransError(null);
    updateDraftCustom((prev) => ({
      ...prev,
      transitions: [
        ...prev.transitions,
        {
          from: newTransFrom,
          to: newTransTo,
          actorPolicy: newTransActor,
          requiresApproval: false,
          requiredChecks: [],
          operationalAction: "none",
        },
      ],
    }));
  };

  const handleUpdateTransition = (index: number, patch: Partial<WorkflowTransitionRule>): void => {
    updateDraftCustom((prev) => ({
      ...prev,
      transitions: prev.transitions.map((rule, idx) =>
        idx === index ? { ...rule, ...patch } : rule,
      ),
    }));
  };

  const handleToggleTransitionCheck = (index: number, check: TransitionCheckKind): void => {
    updateDraftCustom((prev) => ({
      ...prev,
      transitions: prev.transitions.map((rule, idx) => {
        if (idx !== index) return rule;
        const has = rule.requiredChecks.includes(check);
        const nextChecks = has
          ? rule.requiredChecks.filter((c) => c !== check)
          : [...rule.requiredChecks, check];
        return {
          ...rule,
          requiredChecks: nextChecks,
          requiresApproval: check === "human_approval" && !has ? true : rule.requiresApproval,
        };
      }),
    }));
  };

  const handleDeleteTransition = (index: number): void => {
    updateDraftCustom((prev) => ({
      ...prev,
      transitions: prev.transitions.filter((_, idx) => idx !== index),
    }));
  };

  const handleUpdateOperationalGate = (
    kind: "merge" | "deploy",
    patch: Partial<OperationalGateConfig>,
  ): void => {
    updateDraftCustom((prev) => ({
      ...prev,
      operationalPolicy: {
        ...prev.operationalPolicy,
        [kind]: {
          ...prev.operationalPolicy[kind],
          ...patch,
        },
      },
    }));
  };

  const laneLabelById = new Map(draft.lanes.map((l) => [l.id, l.label]));
  const canSave = validation.valid && missingRemappings.length === 0 && !saveMutation.isPending;

  const renderOperationalGateCard = (
    kind: "merge" | "deploy",
    title: string,
    subtitle: string,
    gate: OperationalGateConfig,
  ) => (
    <div className="space-y-3 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
            {kind === "merge" ? <GitMerge className="h-4 w-4" /> : <Rocket className="h-4 w-4" />}
          </span>
          <div>
            <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{title}</h4>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">{subtitle}</p>
          </div>
        </div>
        <Select
          aria-label={`${title} mode`}
          value={gate.mode}
          onChange={(e) =>
            handleUpdateOperationalGate(kind, {
              mode: e.target.value as OperationalAutonomyMode,
            })
          }
          className="w-44"
        >
          {OPERATIONAL_AUTONOMY_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {AUTONOMY_MODE_LABELS[mode]}
            </option>
          ))}
        </Select>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {(
          [
            ["requireHumanApproval", "Require human approval record"],
            ["requireCiGreen", "Require CI green evidence"],
            ["requireReviewApproval", "Require review approval"],
            ["requireApprovedCommitMatch", "Require approved commit SHA match"],
            ["requireDeploymentEvidence", "Require deployment evidence"],
          ] as const
        ).map(([field, label]) => (
          <label
            key={field}
            className="flex cursor-pointer items-center gap-2 rounded-md border border-zinc-200/80 px-2.5 py-1.5 text-xs text-zinc-700 transition-colors hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900/60"
          >
            <input
              type="checkbox"
              checked={gate[field]}
              onChange={(e) => handleUpdateOperationalGate(kind, { [field]: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-zinc-300 accent-zinc-900 dark:accent-zinc-100"
            />
            <span>{label}</span>
          </label>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor={`wf-${kind}-envs`}
            className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
          >
            Allowed environments / branches (comma-separated)
          </label>
          <Input
            id={`wf-${kind}-envs`}
            value={gate.allowedEnvironments.join(", ")}
            onChange={(e) => {
              const envs = e.target.value
                .split(",")
                .map((s) => s.trim())
                .filter((s) => s.length > 0);
              handleUpdateOperationalGate(kind, { allowedEnvironments: envs });
            }}
            placeholder={kind === "merge" ? "main, release" : "staging, production"}
            className="h-8 text-xs"
          />
        </div>
        <div>
          <label
            htmlFor={`wf-${kind}-notes`}
            className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
          >
            Policy notes
          </label>
          <Input
            id={`wf-${kind}-notes`}
            value={gate.policyNotes ?? ""}
            onChange={(e) =>
              handleUpdateOperationalGate(kind, {
                policyNotes: e.target.value.trim().length > 0 ? e.target.value : null,
              })
            }
            placeholder="Optional operational guidance…"
            className="h-8 text-xs"
          />
        </div>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5">
      <button
        type="button"
        aria-label="Close workflow editor"
        onClick={onClose}
        className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Board Workflow Editor"
        className="relative z-10 flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white text-zinc-950 shadow-2xl dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-200 px-6 py-4 dark:border-zinc-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold tracking-tight">Board Workflow & Autonomy</h2>
              <Badge variant="outline" className="font-mono text-[11px]">
                {draft.lanes.length} lanes · {draft.transitions.length} rules
              </Badge>
              {draft.presetId !== null ? (
                <Badge variant="secondary" className="text-[11px]">
                  Preset: {presets.find((p) => p.id === draft.presetId)?.name ?? draft.presetId}
                </Badge>
              ) : (
                <Badge variant="secondary" className="text-[11px]">
                  Custom
                </Badge>
              )}
            </div>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Configure lanes, directed transition policies, human approval gates, and merge/deploy
              autonomy.
            </p>
          </div>
          <Button size="icon" variant="ghost" aria-label="Close workflow editor" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Presets Bar */}
        <div className="shrink-0 border-b border-zinc-200 bg-zinc-50/80 px-6 py-3 dark:border-zinc-800 dark:bg-zinc-900/50">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
            <Sparkles className="h-3 w-3" />
            <span>Quick-Apply Workflow Presets</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            {presets.map((preset) => {
              const isSelected = draft.presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleApplyPreset(preset.id)}
                  className={cn(
                    "flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer",
                    isSelected
                      ? "border-zinc-900 bg-white shadow-2xs ring-1 ring-zinc-900/10 dark:border-zinc-200 dark:bg-zinc-950 dark:ring-zinc-200/10"
                      : "border-zinc-200 bg-white/70 hover:border-zinc-400 hover:bg-white dark:border-zinc-800 dark:bg-zinc-950/50 dark:hover:border-zinc-600",
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      {preset.name}
                    </span>
                    <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                      {preset.workflow.lanes.length} lanes
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
                    {preset.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Tabs */}
        <div className="flex shrink-0 items-center gap-1 border-b border-zinc-200 px-6 pt-2 dark:border-zinc-800">
          {(
            [
              { id: "lanes", label: "Lanes", icon: Layers, count: draft.lanes.length },
              {
                id: "transitions",
                label: "Transitions & Gates",
                icon: ArrowRight,
                count: draft.transitions.length,
              },
              { id: "autonomy", label: "Autonomy & Presets", icon: ShieldCheck, count: null },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors cursor-pointer",
                  active
                    ? "border-zinc-900 text-zinc-950 dark:border-zinc-100 dark:text-zinc-50"
                    : "border-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                {tab.count !== null && (
                  <span className="rounded-full bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Occupied Lane Migration Safeguard */}
          {removedOccupiedLanes.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/80 p-4 dark:border-amber-500/40 dark:bg-amber-950/30">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>Migrate cards from removed lanes before saving</span>
              </div>
              <p className="mt-1 text-xs text-amber-800/90 dark:text-amber-300/90">
                Choose a destination lane for existing cards in each removed lane.
              </p>
              <div className="mt-3 space-y-2">
                {removedOccupiedLanes.map((removed) => (
                  <div
                    key={removed.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs dark:border-amber-500/30 dark:bg-zinc-950"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-zinc-900 dark:text-zinc-100">
                        {removed.label}
                      </span>
                      <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                        {removed.id}
                      </code>
                      <Badge variant="warning" className="font-mono text-[10px]">
                        {removed.count} {removed.count === 1 ? "card" : "cards"}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      <ArrowRight className="h-3.5 w-3.5 text-zinc-400" />
                      <Select
                        aria-label={`Destination lane for ${removed.label}`}
                        value={laneRemapping[removed.id] ?? ""}
                        onChange={(e) =>
                          setLaneRemapping((prev) => ({
                            ...prev,
                            [removed.id]: e.target.value,
                          }))
                        }
                        className="w-48"
                      >
                        <option value="">Select destination lane…</option>
                        {draft.lanes.map((lane) => (
                          <option key={lane.id} value={lane.id}>
                            {lane.label} ({lane.id})
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Tab 1: Lanes */}
          {activeTab === "lanes" && (
            <div className="space-y-5">
              {/* Lane List */}
              <div className="space-y-2">
                {draft.lanes.map((lane, index) => {
                  const color = lane.color ?? DEFAULT_COLOR_BY_ROLE[lane.role];
                  const occupiedCount = cardCounts[lane.id] ?? 0;
                  return (
                    <div
                      key={lane.id}
                      className="flex flex-wrap items-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/40"
                    >
                      {/* Reorder buttons */}
                      <div className="flex items-center gap-0.5">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          disabled={index === 0}
                          aria-label={`Move ${lane.label} up`}
                          onClick={() => handleMoveLane(index, -1)}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          disabled={index === draft.lanes.length - 1}
                          aria-label={`Move ${lane.label} down`}
                          onClick={() => handleMoveLane(index, 1)}
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                      </div>

                      {/* Color dot + stable ID badge */}
                      <div className="flex items-center gap-1.5 min-w-[130px]">
                        <span
                          className={cn(
                            "h-2.5 w-2.5 shrink-0 rounded-full",
                            WORKFLOW_LANE_COLOR_DOT_CLASS[color],
                          )}
                        />
                        <code className="truncate rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                          {lane.id}
                        </code>
                        {occupiedCount > 0 && (
                          <span
                            title={`${occupiedCount} active card(s) in this lane`}
                            className="rounded-full bg-zinc-200/80 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                          >
                            {occupiedCount}
                          </span>
                        )}
                      </div>

                      {/* Editable display label */}
                      <Input
                        aria-label={`Label for ${lane.id}`}
                        value={lane.label}
                        onChange={(e) => handleUpdateLane(lane.id, { label: e.target.value })}
                        className="h-8 min-w-[140px] flex-1 text-xs font-medium"
                      />

                      {/* Role select */}
                      <Select
                        aria-label={`Role for ${lane.id}`}
                        value={lane.role}
                        onChange={(e) => {
                          const role = e.target.value as WorkflowLaneRole;
                          handleUpdateLane(lane.id, {
                            role,
                            color: lane.color ?? DEFAULT_COLOR_BY_ROLE[role],
                          });
                        }}
                        className="w-36"
                      >
                        {WORKFLOW_LANE_ROLES.map((role) => (
                          <option key={role} value={role}>
                            {ROLE_LABELS[role]}
                          </option>
                        ))}
                      </Select>

                      {/* Color select */}
                      <Select
                        aria-label={`Color for ${lane.id}`}
                        value={color}
                        onChange={(e) =>
                          handleUpdateLane(lane.id, {
                            color: e.target.value as WorkflowLaneColor,
                          })
                        }
                        className="w-24"
                      >
                        {WORKFLOW_LANE_COLORS.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </Select>

                      {/* Claimable toggle */}
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 px-2 py-1 text-[11px] text-zinc-600 dark:border-zinc-800 dark:text-zinc-300">
                        <input
                          type="checkbox"
                          checked={lane.claimable ?? lane.role === "queue"}
                          onChange={(e) =>
                            handleUpdateLane(lane.id, { claimable: e.target.checked })
                          }
                          className="h-3 w-3 accent-zinc-900 dark:accent-zinc-100"
                        />
                        <span>Claimable</span>
                      </label>

                      {/* Remove button */}
                      <Button
                        size="icon"
                        variant="ghost"
                        disabled={draft.lanes.length <= 2}
                        aria-label={`Remove lane ${lane.label}`}
                        title={
                          draft.lanes.length <= 2
                            ? "At least 2 lanes are required"
                            : `Remove ${lane.label}`
                        }
                        onClick={() => handleRemoveLane(lane.id)}
                        className="h-7 w-7 text-zinc-400 hover:text-red-600 dark:hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  );
                })}
              </div>

              {/* Add Lane form */}
              <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50/70 p-4 dark:border-zinc-700 dark:bg-zinc-900/30">
                <div className="mb-2.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Add Lane
                </div>
                <div className="grid gap-2.5 sm:grid-cols-[1fr_1fr_180px_auto]">
                  <Input
                    value={newLaneLabel}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewLaneLabel(val);
                      if (!newLaneIdTouched) {
                        setNewLaneId(slugifyLaneId(val));
                      }
                    }}
                    placeholder="Display label (e.g. QA Verification)"
                    aria-label="New lane label"
                    className="h-8 text-xs"
                  />
                  <Input
                    value={newLaneId}
                    onChange={(e) => {
                      setNewLaneId(e.target.value);
                      setNewLaneIdTouched(true);
                    }}
                    placeholder="lane_id (auto-slugified)"
                    aria-label="New lane ID"
                    className="h-8 font-mono text-xs"
                  />
                  <Select
                    value={newLaneRole}
                    onChange={(e) => setNewLaneRole(e.target.value as WorkflowLaneRole)}
                    aria-label="New lane role"
                  >
                    {WORKFLOW_LANE_ROLES.map((role) => (
                      <option key={role} value={role}>
                        {ROLE_LABELS[role]}
                      </option>
                    ))}
                  </Select>
                  <Button size="sm" variant="primary" onClick={handleAddLane}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add</span>
                  </Button>
                </div>
                {addLaneError !== null && (
                  <p className="mt-2 text-xs text-red-600 dark:text-red-400">{addLaneError}</p>
                )}
              </div>

              {/* Workflow Defaults */}
              <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/40">
                <h3 className="text-xs font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                  Workflow Lane Defaults
                </h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {(
                    [
                      ["intakeLaneId", "Intake (New Cards)", false],
                      ["queueLaneId", "Queue (Agent Claim)", false],
                      ["activeLaneId", "Active Work", false],
                      ["inputRequiredLaneId", "Input Required", true],
                      ["reviewLaneId", "Review Lane", true],
                      ["approveTargetLaneId", "Approve Target", false],
                      ["changesRequestedLaneId", "Changes Requested", false],
                    ] as const
                  ).map(([field, label, nullable]) => (
                    <div key={field}>
                      <label
                        htmlFor={`wf-default-${field}`}
                        className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
                      >
                        {label}
                      </label>
                      <Select
                        id={`wf-default-${field}`}
                        value={draft.defaults[field] ?? ""}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraftCustom((prev) => ({
                            ...prev,
                            defaults: {
                              ...prev.defaults,
                              [field]: nullable && val === "" ? null : val,
                            },
                          }));
                        }}
                      >
                        {nullable && <option value="">None</option>}
                        {draft.lanes.map((lane) => (
                          <option key={lane.id} value={lane.id}>
                            {lane.label} ({lane.id})
                          </option>
                        ))}
                      </Select>
                    </div>
                  ))}
                </div>

                <div className="mt-4 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                  <span className="mb-2 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    Terminal (Completed) Lanes
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {draft.lanes.map((lane) => {
                      const checked = draft.defaults.terminalLaneIds.includes(lane.id);
                      return (
                        <label
                          key={lane.id}
                          className={cn(
                            "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
                            checked
                              ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                              : "border-zinc-200 bg-zinc-50 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400",
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleTerminalLane(lane.id)}
                            className="h-3 w-3 accent-emerald-600"
                          />
                          <span>{lane.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Tab 2: Transitions & Gates */}
          {activeTab === "transitions" && (
            <div className="space-y-4">
              {/* Add Transition Row */}
              <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50/70 p-4 dark:border-zinc-700 dark:bg-zinc-900/30">
                <div className="mb-2.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Add Transition Rule
                </div>
                <div className="grid gap-2.5 sm:grid-cols-[1fr_1fr_170px_auto]">
                  <Select
                    aria-label="Transition source lane"
                    value={newTransFrom}
                    onChange={(e) => setNewTransFrom(e.target.value)}
                  >
                    <option value="">From lane…</option>
                    {draft.lanes.map((lane) => (
                      <option key={lane.id} value={lane.id}>
                        {lane.label} ({lane.id})
                      </option>
                    ))}
                  </Select>
                  <Select
                    aria-label="Transition target lane"
                    value={newTransTo}
                    onChange={(e) => setNewTransTo(e.target.value)}
                  >
                    <option value="">To lane…</option>
                    {draft.lanes.map((lane) => (
                      <option key={lane.id} value={lane.id}>
                        {lane.label} ({lane.id})
                      </option>
                    ))}
                  </Select>
                  <Select
                    aria-label="Transition actor policy"
                    value={newTransActor}
                    onChange={(e) => setNewTransActor(e.target.value as TransitionActorPolicy)}
                  >
                    {TRANSITION_ACTOR_POLICIES.map((policy) => (
                      <option key={policy} value={policy}>
                        {ACTOR_POLICY_LABELS[policy]}
                      </option>
                    ))}
                  </Select>
                  <Button size="sm" variant="primary" onClick={handleAddTransition}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Rule</span>
                  </Button>
                </div>
                {addTransError !== null && (
                  <p className="mt-2 text-xs text-red-600 dark:text-red-400">{addTransError}</p>
                )}
              </div>

              {/* Transition Rules List */}
              {draft.transitions.length === 0 ? (
                <p className="py-6 text-center text-xs text-zinc-500">
                  No transition rules configured. Add transitions above or apply a preset.
                </p>
              ) : (
                <div className="space-y-2">
                  {draft.transitions.map((rule, index) => (
                    <div
                      key={`${rule.from}->${rule.to}`}
                      className="space-y-2 rounded-xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/40"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-medium">
                          <span className="rounded bg-zinc-100 px-2 py-0.5 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                            {laneLabelById.get(rule.from) ?? rule.from}
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 text-zinc-400" />
                          <span className="rounded bg-zinc-100 px-2 py-0.5 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                            {laneLabelById.get(rule.to) ?? rule.to}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Select
                            aria-label={`Actor policy for ${rule.from} to ${rule.to}`}
                            value={rule.actorPolicy}
                            onChange={(e) =>
                              handleUpdateTransition(index, {
                                actorPolicy: e.target.value as TransitionActorPolicy,
                              })
                            }
                            className="h-7 w-36 text-[11px]"
                          >
                            {TRANSITION_ACTOR_POLICIES.map((policy) => (
                              <option key={policy} value={policy}>
                                {ACTOR_POLICY_LABELS[policy]}
                              </option>
                            ))}
                          </Select>

                          <Select
                            aria-label={`Operational action for ${rule.from} to ${rule.to}`}
                            value={rule.operationalAction}
                            onChange={(e) =>
                              handleUpdateTransition(index, {
                                operationalAction: e.target.value as OperationalActionKind,
                              })
                            }
                            className="h-7 w-28 text-[11px]"
                          >
                            {OPERATIONAL_ACTION_KINDS.map((action) => (
                              <option key={action} value={action}>
                                Action: {OPERATIONAL_ACTION_LABELS[action]}
                              </option>
                            ))}
                          </Select>

                          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 px-2 py-1 text-[11px] text-zinc-700 dark:border-zinc-800 dark:text-zinc-300">
                            <input
                              type="checkbox"
                              checked={rule.requiresApproval}
                              onChange={(e) =>
                                handleUpdateTransition(index, {
                                  requiresApproval: e.target.checked,
                                })
                              }
                              className="h-3 w-3 accent-zinc-900 dark:accent-zinc-100"
                            />
                            <span>Requires Approval</span>
                          </label>

                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`Delete transition ${rule.from} to ${rule.to}`}
                            onClick={() => handleDeleteTransition(index)}
                            className="h-7 w-7 text-zinc-400 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-medium text-zinc-400 uppercase">
                          Checks:
                        </span>
                        {TRANSITION_CHECK_KINDS.map((check) => {
                          const active = rule.requiredChecks.includes(check);
                          return (
                            <button
                              key={check}
                              type="button"
                              onClick={() => handleToggleTransitionCheck(index, check)}
                              className={cn(
                                "rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors cursor-pointer",
                                active
                                  ? "border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                                  : "border-zinc-200 bg-transparent text-zinc-500 hover:border-zinc-300 hover:text-zinc-800 dark:border-zinc-800 dark:text-zinc-400 dark:hover:border-zinc-700",
                              )}
                            >
                              {CHECK_KIND_LABELS[check]}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Autonomy & Presets */}
          {activeTab === "autonomy" && (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/70 p-3.5 text-xs text-sky-900 dark:border-sky-800/70 dark:bg-sky-950/30 dark:text-sky-200">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                <div>
                  <p className="font-semibold">
                    Lane movement is separate from real merge or deploy execution
                  </p>
                  <p className="mt-0.5 text-sky-800/90 dark:text-sky-300/90">
                    Moving a card across lanes never automatically triggers a git merge or
                    production deployment. Operational policies below declare whether agents are
                    authorized to merge or deploy and what evidence gates must pass first.
                  </p>
                </div>
              </div>

              {renderOperationalGateCard(
                "merge",
                "Merge Autonomy",
                "Controls when agents may merge pull requests or branches.",
                draft.operationalPolicy.merge,
              )}

              {renderOperationalGateCard(
                "deploy",
                "Deploy Autonomy",
                "Controls when agents may deploy releases to target environments.",
                draft.operationalPolicy.deploy,
              )}

              <div className="space-y-3 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                  <input
                    type="checkbox"
                    checked={draft.operationalPolicy.respectTaskLevelRestrictions}
                    onChange={(e) =>
                      updateDraftCustom((prev) => ({
                        ...prev,
                        operationalPolicy: {
                          ...prev.operationalPolicy,
                          respectTaskLevelRestrictions: e.target.checked,
                        },
                      }))
                    }
                    className="mt-0.5 h-3.5 w-3.5 rounded border-zinc-300 accent-zinc-900 dark:accent-zinc-100"
                  />
                  <div>
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                      Respect task-level restrictions
                    </span>
                    <p className="mt-0.5 text-zinc-500 dark:text-zinc-400">
                      Card-level guardrails (such as design-only tasks requiring explicit owner
                      sign-off before implementation) remain mandatory even in autonomous mode.
                    </p>
                  </div>
                </label>

                <div>
                  <label
                    htmlFor="wf-policy-note"
                    className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
                  >
                    Board Workflow Notes
                  </label>
                  <Textarea
                    id="wf-policy-note"
                    rows={2}
                    value={draft.operationalPolicy.note ?? ""}
                    onChange={(e) =>
                      updateDraftCustom((prev) => ({
                        ...prev,
                        operationalPolicy: {
                          ...prev.operationalPolicy,
                          note: e.target.value.trim().length > 0 ? e.target.value : null,
                        },
                      }))
                    }
                    placeholder="High-level workflow instructions for humans and agents…"
                    className="min-h-[60px] text-xs"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Live Validation Summary */}
          {(validation.errors.length > 0 ||
            validation.warnings.length > 0 ||
            saveError !== null) && (
            <div className="space-y-2">
              {saveError !== null && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{saveError}</span>
                </div>
              )}
              {validation.errors.length > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50/80 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertCircle className="h-3.5 w-3.5" />
                    <span>Validation errors ({validation.errors.length})</span>
                  </div>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
                    {validation.errors.map((err) => (
                      <li key={err}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}
              {validation.warnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-300">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>Warnings ({validation.warnings.length})</span>
                  </div>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
                    {validation.warnings.map((warn) => (
                      <li key={warn}>{warn}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-zinc-200 bg-zinc-50/70 px-6 py-3.5 dark:border-zinc-800 dark:bg-zinc-900/40">
          <div className="flex items-center gap-2 text-xs">
            {validation.valid && missingRemappings.length === 0 ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Workflow configuration valid</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400">
                <AlertCircle className="h-3.5 w-3.5" />
                <span>
                  {missingRemappings.length > 0
                    ? `Remap ${missingRemappings.length} removed occupied lane(s) to save`
                    : `${validation.errors.length} validation error(s) must be resolved`}
                </span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!canSave}
              onClick={() => saveMutation.mutate()}
            >
              {saveMutation.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Saving…</span>
                </>
              ) : (
                <span>Save Workflow</span>
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
