import { reviewStates, type MainEvent, type MainSettings, type MainOverview } from "../../shared/mainAgent";
import { requestJSON, jsonRequest, forgetDaemonFeatures } from "./http";
import { expectBoolean, expectArray, expectNumber, expectOptionalBoolean, expectOptionalNumber, expectOptionalString, expectRecord, expectString } from "./validation";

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

function parseEvent(value: unknown): MainEvent {
  const item = expectRecord(value, "main agent event");
  const row = expectRecord(item.review, "review");
  const state = reviewStates.find(name => name === row.state);
  if (!state) throw new Error("Invalid review state");
  return {
    id: expectString(item.id, "trigger id"),
    title: expectString(item.title, "event title"),
    handoff: expectOptionalString(item.handoff, "handoff"),
    activity: (["paused", "offline", "busy", "approval", "input"] as const).find(state => state === item.activity),
    target: expectOptionalString(item.target, "target"),
    task: expectString(row.task_id, "task"),
    source: expectOptionalString(row.source_turn, "source turn"),
    version: expectOptionalNumber(row.version, "task version"),
    callback: expectOptionalString(item.untrusted_callback, "external result"),
    verdict: (["verified", "blocked", "needs_user", "uncertain"] as const).find(v => v === row.verdict),
    state,
    created: expectString(row.created_at, "created"),
    fired: expectOptionalString(row.fired_at, "fired"),
    started: expectOptionalString(row.started_at, "started"),
    finished: expectOptionalString(row.finished_at, "finished"),
    batch: expectOptionalString(row.session_id, "batch"),
    outcome: expectOptionalString(row.outcome, "outcome"),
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
    tasks: Object.fromEntries(Object.entries(expectRecord(data.tasks ?? {}, "tasks")).map(([id, history]) => [
      id, expectArray(history, "versions").map(value => {
        const v = expectRecord(value, "task version");
        const state = (["active", "cancelled", "closed"] as const).find(s => s === v.state);
        if (!state || id !== v.id) throw new Error("Invalid task version");
        return {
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

export function parseMainSettings(value: unknown): MainSettings {
  const data = expectRecord(value, "main agent settings");
  return {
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

export async function mainSettings(input?: unknown): Promise<MainSettings> {
  const path = "/main-agent/settings";
  if (input == null) return parseMainSettings(await requestJSON(path));
  const change = expectRecord(input, "main agent settings change");
  const data = await requestJSON(path, jsonRequest("PATCH", change));
  forgetDaemonFeatures();
  return parseMainSettings(data);
}

export async function openMainAgent(): Promise<string> {
  const data = expectRecord(await requestJSON("/main-agent", { method: "POST" }), "main agent");
  return expectString(data.session_id, "main session");
}

export async function mainOverview(query?: unknown): Promise<MainOverview> {
  if (query == null) return parseMainOverview(await requestJSON("/main-agent"));
  const input = expectRecord(query, "date range");
  const view = expectString(input.view, "view");
  if (view === "task" || view === "attention") {
    const params = new URLSearchParams({ view });
    if (view === "task") params.set("task_id", expectString(input.task, "task"));
    const data = expectRecord(await requestJSON("/main-agent?" + params), "main agent");
    if (data.view !== view) throw new Error("Unsupported Main Agent view");
    return parseMainOverview(data);
  }
  if (view !== "board" && view !== "usage") throw new Error("Invalid Main Agent view");
  const params = new URLSearchParams({ view, since: expectString(input.since, "since"), until: expectString(input.until, "until") });
  const data = expectRecord(await requestJSON("/main-agent?" + params), "main agent");
  if (data.view !== view) throw new Error("This daemon does not support dated Main Agent views");
  return parseMainOverview(data);
}
