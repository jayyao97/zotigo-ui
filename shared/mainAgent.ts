import type { TokenUsage } from "./zotigod";
import { addDays } from "./usageModel";

export interface MainCodex { model: string; reasoning_effort: string }
export type MainRuntime = ({ agent: "codex" } & MainCodex | { agent: "zotigo"; profile: string }) & {
  handoff?: import("./runtimeSwitches").HandoffChoice;
};

export interface MainSettings {
  inbox_supported?: boolean;
  tracking_enabled?: boolean;
  inbox_enabled?: boolean;
  default_dispatch_notify?: boolean;
  task_followup_review?: boolean;
  choose_initial_approval?: boolean;
  runtime_selection?: boolean;
  runtime_handoff_choice?: boolean;
  current_runtime?: MainRuntime;
  initial_codex?: MainCodex;
  review_codex?: MainCodex;
  context_codex?: MainCodex;
  enabled: boolean;
  review_enabled: boolean;
  context_enabled?: boolean;
  context_profile?: string;
  initial_profile: string;
  review_profile: string;
  current_profile: string;
}
export const mainAccessOptions = ["bypass_permissions", "auto"] as const;
export type MainAccess = typeof mainAccessOptions[number];
export type MainSettingsChange = Partial<Omit<MainSettings, "inbox_supported" | "default_dispatch_notify" | "task_followup_review" | "choose_initial_approval" | "current_profile" | "runtime_selection" | "runtime_handoff_choice" | "current_runtime">>
  | { enabled: true; initial_approval_policy: MainAccess }
  | { switch_runtime: MainRuntime };

export interface MainQuery {
  view: "board" | "usage";
  since: string;
  until: string;
}

// Local midnights can be 23 or 25 hours apart. Do calendar arithmetic first.
export function mainQuery(view: MainQuery["view"], day: string, days = 1): MainQuery {
  const midnight = (date: string) => new Date(date + "T00:00:00").toISOString();
  return { view, since: midnight(addDays(day, 1 - days)), until: midnight(addDays(day, 1)) };
}

export const reviewStates = ["waiting", "queued", "running", "recorded", "reviewed", "failed", "interrupted", "cancelled", "expired"] as const;
export const reviewVerdicts = ["verified", "blocked", "needs_user", "uncertain", "partial"] as const;
type Verdict = typeof reviewVerdicts[number];
export type ReviewState = typeof reviewStates[number];

export interface MainCost {
  childUsage?: TokenUsage;
  generations?: { stage: string; model: string; calls: number; duration: number; missing: number; failures: number; usage?: TokenUsage }[];
  usage?: TokenUsage;
  model?: string;
  calls?: number;
  duration?: number;
  firstText?: number;
  contextBytes?: number;
}

export interface MainEvent {
  conversation?: boolean;
  notification?: "pending" | "delivered" | "suppressed";
  id: string;
  title: string;
  handoff?: string;
  activity?: "paused" | "offline" | "busy" | "approval" | "input";
  target?: string;
  task: string;
  source?: string;
  version?: number;
  callback?: string;
  verdict?: Verdict;
  followup?: {
    turn: string;
    sequence: number;
    through: number;
    evidence: string;
    finished: string;
    batch: string;
    previousVerdict?: Verdict;
    previousSummary?: string;
  };
  state: ReviewState;
  created: string;
  fired?: string;
  started?: string;
  finished?: string;
  batch?: string;
  outcome?: string;
  targetTurn?: string;
  targetSequence?: number;
  execution?: MainCost;
  executionFinished?: string;
  review: MainCost;
  retries: number;
  summary?: string;
  error?: string;
}

export const relatedStatuses = ["progress", "attention", "verified", "recorded", "closed", "cancelled", "superseded", "ended"] as const;
export type TaskDecision = "complete" | "close" | "reopen";
export interface TaskVersion {
  title?: string;
  needsAcceptance?: boolean;
  automatic?: boolean;
  completed?: boolean;
  reopened?: boolean;
  relatedStatus?: typeof relatedStatuses[number];
  id: string;
  version: number;
  source: string;
  created: string;
  boardAt?: string;
  goal: string;
  state: "active" | "cancelled" | "closed";
  instruction?: string;
  acceptance?: string;
  notify?: boolean;
}

export interface MainOverview {
  taskActions?: boolean;
  relatedTotal?: number;
  tasks?: Record<string, TaskVersion[]>;
  contextRuns?: (MainCost & { stage?: "inbox"; session: string; sequence: number; finished: string; error?: string })[];
  events: MainEvent[];
  turns: (MainCost & { id: string; status: string; finished?: string })[];
}

// Review cost belongs to the batch. A receipt per watched command does not
// imply a separate model invocation for every command.
export function reviewGroups(events: MainEvent[]): MainEvent[][] {
  const groups = new Map<string, MainEvent[]>();
  for (const event of events) {
    const key = event.batch ?? event.id;
    const group = groups.get(key);
    if (group) group.push(event);
    else groups.set(key, [event]);
  }
  return [...groups.values()];
}

export function contextRunId(run: { stage?: "inbox"; session: string; sequence: number }) {
  return (run.stage ?? "context") + ":" + run.session + ":" + run.sequence;
}

// Use one common window. A batch can have several receipts, and several
// messages queued for a busy target can execute together in one turn.
export function mainUsageRows(data: MainOverview, range?: MainQuery) {
  const includes = (time?: string) => !range || (!!time && Date.parse(time) >= Date.parse(range.since) && Date.parse(time) < Date.parse(range.until));
  const rows: { stage: "inference" | "execution" | "subagent" | "context" | "inbox" | "review" | "classifier" | "compaction"; cost: MainCost; source: string; target?: string; label?: string; missing?: number; failures?: number }[] = [];
  const sources = new Set(data.turns.map(turn => turn.id));
  const executions = new Set<string>();
  function append(stage: "inference" | "execution", cost: MainCost, source: string, event?: MainEvent) {
    const links = { source, target: event?.target, label: event?.title };
    const measured = cost.generations?.some(g => g.stage === "main");
    if (!measured && (!cost.generations?.length || cost.usage)) rows.push({ stage, cost, ...links });
    for (const entry of cost.generations ?? []) {
      const kind = entry.stage === "main" ? stage : entry.stage === "classifier" ? "classifier" : "compaction";
      rows.push({ stage: kind, cost: entry, ...links, missing: entry.missing, failures: entry.failures });
    }
    // The terminal fallback already includes managed child usage.
    if (measured && cost.childUsage) rows.push({ stage: "subagent", cost: { usage: cost.childUsage }, ...links });
  }
  for (const run of data.contextRuns ?? []) {
    if (!includes(run.finished)) continue;
    const links = run.stage === "inbox" ? {} : { target: run.session, label: run.session };
    rows.push({ stage: run.stage ?? "context", cost: run, source: contextRunId(run), ...links, failures: run.error ? 1 : 0 });
  }
  for (const turn of data.turns) append("inference", turn, turn.id);
  for (const group of reviewGroups(data.events)) {
    const first = group[0];
    if (!range && !first.version && !sources.has(first.task)) continue;
    for (const event of group) {
      if (!event.execution || !includes(event.executionFinished ?? event.fired)) continue;
      const key = event.targetTurn && event.target ? event.target + ":" + event.targetTurn : event.id;
      if (executions.has(key)) continue;
      executions.add(key);
      append("execution", event.execution, event.source ?? event.task, event);
    }
    if (first.batch && first.finished && first.started && includes(first.finished)) {
      rows.push({ stage: "review", source: first.source ?? first.task, label: group.map(item => item.title).join(" · "),
        cost: { ...first.review, duration: Date.parse(first.finished) - Date.parse(first.started) } });
    }
  }
  return rows;
}

export const boardColumns = ["progress", "attention", "results", "closed"] as const;
export function boardColumn(event: MainEvent): typeof boardColumns[number] {
  if (event.state === "expired" || event.state === "cancelled") return "closed";
  if (event.activity === "approval" || event.activity === "input") return "attention";
  if (event.notification === "pending") return "attention";
  if (event.verdict && event.verdict !== "verified") return "attention";
  if (event.state === "failed" || event.state === "interrupted" || event.activity === "paused" ||
      event.activity === "offline" || (!event.followup && (event.outcome === "turn_failed" || event.outcome === "turn_interrupted"))) return "attention";
  return event.state === "reviewed" || event.state === "recorded" ? "results" : "progress";
}

// A stored receipt describes the review pipeline. Its executor can still have failed.
export function taskStatusKey(event: MainEvent) {
  if (event.conversation) {
    if (event.verdict === "needs_user") return "main.trackingDecision";
    if (event.verdict === "blocked") return "main.trackingBlocked";
    return event.state === "recorded" ? "main.trackingResult" : "main.trackingProgress";
  }
  if (event.state === "cancelled" || event.state === "expired") return `main.state.${event.state}` as const;
  if (!event.followup && event.outcome === "turn_failed") return "main.executionFailed";
  if (!event.followup && event.outcome === "turn_interrupted") return "main.executionInterrupted";
  if (event.state === "recorded" && event.error === "policy") return "main.policyRecorded";
  if (event.activity) return `main.activity.${event.activity}` as const;
  if (event.notification === "pending" && event.verdict === "verified") return "main.completionAlert";
  if (event.verdict) return `main.verdict.${event.verdict}` as const;
  return `main.state.${event.state}` as const;
}

export interface TaskCard {
  id: string;
  created: string;
  current?: TaskVersion;
  events: MainEvent[];
  targets?: string[];
  column: typeof boardColumns[number];
}

// Prefer the latest relevant update without letting a successful part conceal
// an unresolved sibling or replacing the original batch's accounting date.
export function taskHighlight(card: TaskCard) {
  let best: MainEvent | undefined;
  for (const event of card.events) {
    if (boardColumn(event) !== card.column) continue;
    // An outstanding issue takes precedence over a verified result awaiting
    // delivery. Likewise, a recorded result must not be labelled verified.
    if (!best || (best.verdict === "verified" && event.verdict !== "verified")) {
      best = event;
      continue;
    }
    if (best.verdict !== "verified" && event.verdict === "verified") continue;
    if (event.followup && (!best.followup || Date.parse(event.followup.finished) > Date.parse(best.followup.finished))) best = event;
  }
  return best ?? card.events[0];
}

export function allVerified(card: TaskCard) {
  return card.events.length > 0 && card.events.every(e => e.state === "reviewed" && e.verdict === "verified" && boardColumn(e) === "results");
}

export function taskLabelKey(card: TaskCard) {
  const event = taskHighlight(card);
  if (card.current?.completed) return "panel.completed";
  if (card.current?.reopened && !event) return "panel.reopened";
  if (card.current?.needsAcceptance && allVerified(card)) return "panel.acceptance";
  if (card.current?.automatic && allVerified(card)) return "panel.autoDone";
  if (event) return taskStatusKey(event);
  return card.current?.state === "active" ? "main.awaiting" : card.current?.state === "closed" ? "main.closedTask" : "main.state.cancelled";
}

export function taskCards(data: MainOverview, range?: MainQuery): TaskCard[] {
  const since = range ? Date.parse(range.since) : -Infinity;
  const until = range ? Date.parse(range.until) : Infinity;
  const inRange = (date: string) => Date.parse(date) >= since && Date.parse(date) < until;
  const cards = new Map<string, TaskCard>();
  for (const event of data.events) {
    // Legacy receipts used a turn ID and may refer to unrelated goals.
    const current = event.version ? data.tasks?.[event.task]?.[0] : undefined;
    const id = current?.id ?? event.id;
    let card = cards.get(id);
    if (!card) {
      card = { id, created: current?.boardAt ?? current?.created ?? event.created, current, events: [], column: "closed" };
      cards.set(id, card);
    }
    // Older hosts return the whole chain without the date of the matching
    // revision. Use the latest in-range receipt, even on a superseded version.
    if (!current?.boardAt && inRange(event.created) && (!inRange(card.created) || Date.parse(event.created) > Date.parse(card.created))) {
      card.created = event.created;
    }
    if (event.target && !card.targets?.includes(event.target)) (card.targets ??= []).push(event.target);
    if (current && (current.version !== event.version || current.state !== "active")) continue;
    const updated = event.followup?.finished;
    if (updated && !current?.boardAt && inRange(updated) && (!inRange(card.created) || Date.parse(updated) > Date.parse(card.created))) card.created = updated;
    card.events.push(event);
    const next = boardColumn(event);
    if (next === "attention" || card.column === "closed" || (next === "progress" && card.column === "results")) card.column = next;
  }
  for (const card of cards.values()) {
    if (card.current?.needsAcceptance && card.column === "results" && allVerified(card)) card.column = "attention";
    if (card.current?.state === "active" && !card.events.length) card.column = "attention";
  }
  return [...cards.values()].sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
}

type Rows = ReturnType<typeof mainUsageRows>;
export function mainUsageSum(rows: Rows, get: (row: Rows[number]) => number | undefined, tokens = true) {
  const values = rows.map(get).filter(value => value !== undefined);
  if (!values.length) return "—";
  const partial = values.length < rows.length || (tokens && rows.some(row => row.missing));
  return (partial ? "≥ " : "") + values.reduce((a, b) => a + b, 0).toLocaleString();
}
