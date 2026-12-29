import { relatedStatuses, reviewStates, reviewVerdicts, type MainEvent, type MainSettings, type MainRuntime, type MainOverview } from "./mainAgent";
import type { HandoffPreview } from "./runtimeSwitches";
import { expectBoolean, expectArray, expectNumber, expectOptionalBoolean, expectOptionalNumber, expectOptionalString, expectRecord, expectString } from "./daemonValidation";

function usage(value: unknown) {
  if (value == null) return undefined;
  const row = expectRecord(value, "main agent usage");
  return {
    input_tokens: expectNumber(row.input_tokens, "input"),
    output_tokens: expectNumber(row.output_tokens, "output"),
    reasoning_tokens: expectOptionalNumber(row.reasoning_tokens, "reasoning"),
    total_tokens: expectNumber(row.total_tokens, "total"),
    cache_read_input_tokens: expectOptionalNumber(row.cache_read_input_tokens, "cache read"),
    cache_creation_input_tokens: expectOptionalNumber(row.cache_creation_input_tokens, "cache write"),
  };
}

function generations(value: unknown) {
  return expectArray(value ?? [], "generations").map(entry => {
    const row = expectRecord(entry, "generation");
    const calls = expectNumber(row.calls, "calls");
    const missing = expectNumber(row.missing, "missing");
    return {
      stage: expectString(row.stage, "stage"),
      model: expectString(row.model, "model"),
      calls,
      missing,
      failures: expectNumber(row.failures, "failures"),
      duration: expectNumber(row.duration_ms, "duration"),
      usage: calls === missing ? undefined : usage(row.usage),
    };
  });
}

function parseFollowup(value: unknown): MainEvent["followup"] {
  if (value == null) return;
  const row = expectRecord(value, "task follow-up");
  const finished = required(row.finished_at, "follow-up end");
  const sequence = expectNumber(row.sequence, "evidence sequence");
  const through = expectNumber(row.through, "follow-up terminal");
  if (!Number.isFinite(Date.parse(finished)) || !Number.isSafeInteger(sequence) || sequence < 1 ||
      !Number.isSafeInteger(through) || through <= sequence) throw new Error("Invalid follow-up evidence");
  return {
    finished, sequence, through,
    turn: required(row.turn_id, "follow-up turn"),
    batch: required(row.session_id, "follow-up batch"),
    evidence: required(row.evidence, "follow-up evidence"),
    previousVerdict: reviewVerdicts.find(v => v === row.previous_verdict),
    previousSummary: expectOptionalString(row.previous_summary, "initial assessment"),
  };
}

function parseEvent(value: unknown): MainEvent {
  const item = expectRecord(value, "main agent event");
  const row = expectRecord(item.review, "review");
  const state = reviewStates.find(name => name === row.state);
  if (!state) throw new Error("Invalid review state");
  return {
    ...(item.conversation === true && { conversation: true }),
    id: expectString(item.id, "trigger id"),
    notification: (["pending", "delivered", "suppressed"] as const).find(value => value === row.notification),
    title: expectString(item.title, "event title"),
    handoff: expectOptionalString(item.handoff, "handoff"),
    activity: (["paused", "offline", "busy", "approval", "input"] as const).find(state => state === item.activity),
    target: expectOptionalString(item.target, "target"),
    task: expectString(row.task_id, "task"),
    source: expectOptionalString(row.source_turn, "source turn"),
    version: expectOptionalNumber(row.version, "task version"),
    callback: expectOptionalString(item.untrusted_callback, "external result"),
    verdict: reviewVerdicts.find(v => v === row.verdict),
    followup: parseFollowup(row.followup),
    state,
    created: expectString(row.created_at, "created"),
    fired: expectOptionalString(row.fired_at, "fired"),
    started: expectOptionalString(row.started_at, "started"),
    finished: expectOptionalString(row.finished_at, "finished"),
    batch: expectOptionalString(row.session_id, "batch"),
    outcome: expectOptionalString(row.outcome, "outcome"),
    targetSequence: expectOptionalNumber(row.target_sequence, "target sequence") || undefined,
    targetTurn: expectOptionalString(row.target_turn, "target turn"),
    executionFinished: expectOptionalString(row.execution_finished_at, "execution end"),
    execution: expectOptionalBoolean(row.delegated, "delegated") ? {
      usage: usage(row.execution),
      childUsage: usage(row.child_usage),
      model: expectOptionalString(row.execution_model, "execution model"),
      generations: generations(row.generations),
      duration: expectOptionalNumber(row.execution_ms, "execution duration"),
    } : undefined,
    review: {
      usage: usage(row.usage),
      model: expectOptionalString(row.model, "review model"),
      calls: state === "running" || state === "interrupted" ? undefined : expectNumber(row.calls, "review calls"),
    },
    retries: expectNumber(row.retries, "review retries"),
    summary: expectOptionalString(row.summary, "summary"),
    error: expectOptionalString(row.error, "error"),
  };
}

export function parseMainOverview(value: unknown): MainOverview {
  const data = expectRecord(value, "main agent overview");
  return {
    ...(data.task_actions === true && {taskActions: true}),
    relatedTotal: expectOptionalNumber(data.related_total, "related total"),
    tasks: Object.fromEntries(Object.entries(expectRecord(data.tasks ?? {}, "tasks")).map(([id, history]) => [
      id, expectArray(history, "versions").map(value => {
        const v = expectRecord(value, "task version");
        const state = (["active", "cancelled", "closed"] as const).find(s => s === v.state);
        if (!state || id !== v.id) throw new Error("Invalid task version");
        return {
          relatedStatus: relatedStatuses.find(s => v.related_status === s),
          ...(typeof v.task_title === "string" && {title: v.task_title}),
          ...(v.completion_mode === "user" && {needsAcceptance: true}),
          ...(v.completion_mode === "automatic" && {automatic: true}),
          ...(v.user_action === "complete" && {completed: true}),
          ...(v.user_action === "reopen" && {reopened: true}),
          id, state, version: expectNumber(v.version, "version"), goal: expectString(v.goal, "goal"),
          source: expectString(v.source_turn, "source turn"), created: expectString(v.created_at, "created"),
          boardAt: expectOptionalString(v.board_at, "board date"),
          acceptance: expectOptionalString(v.acceptance, "acceptance"), notify: expectOptionalBoolean(v.notify, "notify"),
          instruction: expectOptionalString(v.instruction, "instruction"),
        };
      }),
    ])),
    events: expectArray(data.events, "events").map(parseEvent),
    contextRuns: expectArray(data.context_runs ?? [], "context runs").map(item => {
      const row = expectRecord(item, "context run");
      const interrupted = row.error === "interrupted";
      return {
        ...(row.stage === "inbox" ? { stage: "inbox" as const } : {}),
        session: expectString(row.session_id, "session"),
        sequence: expectNumber(row.sequence, "sequence"),
        finished: expectString(row.finished_at, "finished"),
        model: expectString(row.model, "model"),
        calls: interrupted ? undefined : expectNumber(row.calls, "calls"),
        duration: interrupted ? undefined : expectNumber(row.duration_ms, "duration"),
        error: expectOptionalString(row.error, "error"),
        usage: usage(row.usage),
      };
    }),
    turns: expectArray(data.turns ?? [], "turns").map(item => {
      const turn = expectRecord(item, "turn");
      const runtime = turn.runtime ? expectRecord(turn.runtime, "runtime") : {};
      return {
        id: expectString(turn.id, "turn id"),
        finished: expectOptionalString(turn.finished_at, "finished"),
        status: expectString(turn.status, "turn status"),
        contextBytes: expectOptionalNumber(runtime.context_bytes, "context bytes"),
        model: expectOptionalString(runtime.model, "model"),
        usage: usage(turn.usage),
        childUsage: usage(turn.child_usage),
        generations: generations(turn.generations),
        duration: expectOptionalNumber(turn.duration_ms, "duration"),
        firstText: expectOptionalNumber(turn.first_text_ms, "first text"),
      };
    }),
  };
}

function codexModel(value: unknown) {
  const model = expectRecord(value, "Codex model");
  return {
    model: expectString(model.model, "model"),
    reasoning_effort: expectString(model.reasoning_effort, "reasoning effort"),
  };
}

export function parseSessionRuntime(value: unknown): MainRuntime {
  const row = expectRecord(value, "main runtime");
  if (row.agent === "codex") return { agent: "codex", ...codexModel(row) };
  if (row.agent === "zotigo") return { agent: "zotigo", profile: expectString(row.profile, "profile") };
  throw new Error("Unknown session runtime");
}

function required(value: unknown, name: string) {
  const field = expectString(value, name);
  if (!field.trim()) throw new Error(`Missing ${name}`);
  return field;
}

export function parseRuntimeSwitch(value: unknown): MainRuntime {
  const runtime = parseSessionRuntime(value);
  const input = expectRecord(value, "runtime switch");
  if (input.handoff === undefined) return runtime;
  const choice = expectRecord(input.handoff, "handoff");
  const strategy = choice.strategy;
  if (strategy !== "source" && strategy !== "target" && strategy !== "existing_context" && strategy !== "direct") {
    throw new Error("Invalid handoff strategy");
  }
  return { ...runtime, handoff: {
    strategy,
    operation_id: required(choice.operation_id, "handoff operation"),
    revision: required(choice.revision, "handoff revision"),
  } };
}

export function parseHandoffPreview(value: unknown): HandoffPreview {
  const data = expectRecord(value, "handoff preview");
  const mode = data.mode;
  if (mode !== "direct" && mode !== "summary") throw new Error("Invalid handoff mode");
  const count = expectNumber(data.visible_messages, "visible messages");
  if (!Number.isSafeInteger(count) || count < 0) throw new Error("Invalid visible message count");
  // A legacy session can lack model metadata. Only the destination must
  // be complete to recover without invoking the original provider.
  const source = expectRecord(data.source, "handoff source");
  const target = parseSessionRuntime(data.target);
  if (target.agent === "codex") {
    required(target.model, "target model");
    required(target.reasoning_effort, "target reasoning effort");
  } else required(target.profile, "target profile");
  let background: HandoffPreview["background"];
  if (data.background !== undefined) {
    const scope = expectRecord(data.background, "background handoff");
    const summaries = expectBoolean(scope.summaries, "summary follower");
    const reviews = expectBoolean(scope.reviews, "review follower");
    const reminders = expectBoolean(scope.reminders, "reminder follower");
    background = { summaries, reviews, reminders };
    if (summaries || reviews || reminders) background.label = required(scope.label, "background recipient");
  }
  return {
    ...(background && { background }),
    mode,
    visible_messages: count,
    has_existing_summary: expectBoolean(data.has_existing_summary, "existing summary"),
    operation_id: required(data.operation_id, "handoff operation"),
    revision: required(data.revision, "handoff revision"),
    source_label: required(data.source_label, "source label"),
    target_label: required(data.target_label, "target label"),
    source: parseSessionRuntime({ profile: "", model: "", reasoning_effort: "", ...source }),
    target,
  };
}

export function parseMainSettings(value: unknown): MainSettings {
  const data = expectRecord(value, "main agent settings");
  return {
    ...(data.tracking_enabled === undefined ? {} : {
      tracking_enabled: expectBoolean(data.tracking_enabled, "conversation tracking"),
    }),
    ...(data.choose_initial_approval === undefined ? {} : {
      choose_initial_approval: expectBoolean(data.choose_initial_approval, "initial access choice"),
    }),
    ...(expectOptionalBoolean(data.inbox_supported, "inbox support") ? {
      inbox_supported: true,
      inbox_enabled: expectBoolean(data.inbox_enabled, "inbox enabled"),
    } : {}),
    ...(data.default_dispatch_notify === undefined ? {} : {
      default_dispatch_notify: expectBoolean(data.default_dispatch_notify, "default dispatch reports"),
    }),
    ...(data.task_followup_review === undefined ? {} : {
      task_followup_review: expectBoolean(data.task_followup_review, "task follow-up review"),
    }),
    ...(data.runtime_handoff_choice === undefined ? {} : {
      runtime_handoff_choice: expectBoolean(data.runtime_handoff_choice, "runtime handoff choice"),
    }),
    ...(data.runtime_selection === undefined ? {} : {
      runtime_selection: expectBoolean(data.runtime_selection, "runtime selection"),
      ...(data.current_runtime ? { current_runtime: parseSessionRuntime(data.current_runtime) } : {}),
      ...(data.initial_codex ? { initial_codex: codexModel(data.initial_codex) } : {}),
      ...(data.review_codex ? { review_codex: codexModel(data.review_codex) } : {}),
      ...(data.context_codex ? { context_codex: codexModel(data.context_codex) } : {}),
    }),
    enabled: expectBoolean(data.enabled, "enabled"),
    ...(data.context_enabled === undefined ? {} : {
      context_enabled: expectBoolean(data.context_enabled, "context enabled"),
      context_profile: expectString(data.context_profile, "context profile"),
    }),
    review_enabled: expectBoolean(data.review_enabled, "review enabled"),
    initial_profile: expectString(data.initial_profile, "initial profile"),
    review_profile: expectString(data.review_profile, "review profile"),
    current_profile: expectString(data.current_profile, "current profile"),
  };
}
