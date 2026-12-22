import { t } from "./i18n/index";
import type { MainRuntime } from "./mainAgent";
import type { ZotigoSession } from "./zotigod";

type Selection = Pick<ZotigoSession, "agent" | "profile" | "model" | "reasoning_effort" | "runtime_switching">;

function matches(target: MainRuntime, actual?: Selection) {
  if (!actual || actual.runtime_switching || actual.agent !== target.agent) return false;
  // An implicit default profile cannot be verified after a lost response.
  return target.agent === "codex"
    ? actual.model === target.model && actual.reasoning_effort === target.reasoning_effort
    : !!target.profile && actual.profile === target.profile;
}

export const mainSessionId = "sess_main_agent";
export type HandoffStrategy = "direct" | "source" | "target" | "existing_context";
export interface HandoffChoice {
  strategy: HandoffStrategy;
  operation_id: string;
  revision: string;
}
export interface HandoffPreview {
  background?: { summaries: boolean; reviews: boolean; reminders: boolean; label?: string };
  mode: "direct" | "summary";
  visible_messages: number;
  has_existing_summary: boolean;
  operation_id: string;
  revision: string;
  source: MainRuntime;
  target: MainRuntime;
  source_label: string;
  target_label: string;
}

// Keep the selected label alongside the endpoint details verified by the daemon.
export function handoffTargetLabel(label: string, preview?: HandoffPreview): string {
  if (!preview) return label;
  const detail = preview.target_label;
  if (preview.target.agent !== "zotigo" || detail === label || detail.startsWith(label + " · ")) return detail;
  return `${label} — ${detail}`;
}

export function stripHandoff({ handoff: _, ...target }: MainRuntime): MainRuntime {
  return target;
}

export function handoffTarget(preview: HandoffPreview, strategy: HandoffStrategy): MainRuntime {
  if ((preview.mode === "direct") !== (strategy === "direct")) throw new Error("Invalid handoff method");
  return { ...preview.target, handoff: { strategy, operation_id: preview.operation_id, revision: preview.revision } };
}

export function handoffOptions(preview: HandoffPreview, sourceShown = false): { strategy: HandoffStrategy; title: string; detail: string }[] {
  if (preview.mode === "direct") return [];
  return [
    { strategy: "source", title: t("handoff.source"), detail: sourceShown ? t("handoff.sourceShortDetail") : t("handoff.sourceDetail", { model: preview.source_label }) },
    { strategy: "target", title: t("handoff.target"), detail: t("handoff.targetDetail") },
    { strategy: "existing_context", title: t("handoff.existing"), detail: t(preview.has_existing_summary ? "handoff.existingDetail" : "handoff.excerptsDetail") },
  ];
}

export function handoffExplanation(preview: HandoffPreview, isMain: boolean, inbox = false, followers = true): string {
  const delivery = preview.mode === "direct"
    ? t(preview.has_existing_summary ? "handoff.directSummary" : "handoff.direct", { count: preview.visible_messages })
    : t("handoff.summary");
  // A different device may change these settings between API reads.
  // Prefer the scope bound to the revision that will actually be confirmed.
  if (isMain && preview.background) {
    const { summaries, reviews, reminders, label } = preview.background;
    const features = [summaries && t("main.context"), reviews && t("main.review"), reminders && t("main.inbox")].filter(Boolean).join(" · ");
    return [t("handoff.history"), delivery, features && label && t("handoff.background", { features, model: label })].filter(Boolean).join(" ");
  }
  return [
    t("handoff.history"), delivery, isMain && followers && t("mobile.runtimeFollowers"),
    isMain && inbox && t("main.inboxSwitch"),
  ].filter(Boolean).join(" ");
}

export type RuntimeSwitch =
  | { phase: "running"; label: string; operationId?: string; cancelling?: boolean; cancelFailed?: boolean }
  | { phase: "failed"; label: string; target: MainRuntime; reason?: "failed" | "blocked" | "changed" | "cancelled" | "pending" | "unknown"; error: string };

export function runtimeFailureText(state: Extract<RuntimeSwitch, { phase: "failed" }>) {
  if (!state.reason) return t("runtime.switchFailed", { model: state.label, error: state.error });
  if (state.reason === "blocked") return state.error;
  return t(`handoff.${state.reason}`, { model: state.label });
}

// Electron and Web preserve error messages, but strip the HTTP status and code.
// Match only the daemon's known handoff diagnostics. Never render proxy bodies.
function failure(target: MainRuntime, label: string, cause: unknown): Extract<RuntimeSwitch, { phase: "failed" }> {
  const message = cause instanceof Error ? cause.message : String(cause);
  const state = { phase: "failed", label, target, error: "" } as const;
  if (!target.handoff) return { ...state, error: message };
  if (message.startsWith("handoff_blocked:")) {
    const detail = message.slice("handoff_blocked:".length).trim();
    const safe = ["busy", "watches", "schedules", "codex_history", "destination", "storage"] as const;
    const reason = safe.find(key => key === detail) ?? "session";
    return { ...state, reason: "blocked", error: t(`handoff.blocked.${reason}`) };
  }
  if (message.startsWith("handoff_failed:")) {
    const detail = message.slice("handoff_failed:".length).trim();
    const safe = detail === "provider" || detail === "timeout" || detail === "invalid_summary" || detail === "unavailable";
    return { ...state, reason: "failed", error: safe ? t(`handoff.${detail}`) : "" };
  }
  for (const reason of ["changed", "cancelled", "pending"] as const) {
    if (message.startsWith(`handoff_${reason}:`)) return { ...state, reason };
  }
  return { ...state, reason: "unknown" };
}

// Navigation can unmount the initiating picker or the entire conversation.
// The immutable client owns these transient operations. Only the daemon
// writes history, including the final runtime separator.
class RuntimeSwitches {
  private states = new Map<string, RuntimeSwitch>();
  private listeners = new Set<() => void>();

  snapshot = (): ReadonlyMap<string, RuntimeSwitch> => this.states;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private update(id: string, state?: RuntimeSwitch) {
    this.states = new Map(this.states);
    if (state) this.states.set(id, state);
    else this.states.delete(id);
    this.listeners.forEach(listener => listener());
  }

  dismiss(id: string) {
    if (this.states.get(id)?.phase === "failed") this.update(id);
  }

  // A later refresh may show a completed switch after the response was lost.
  // A cached binding alone is insufficient. Confirm with a fresh session read,
  // and never let its response dismiss a newer attempt.
  async reconcile(id: string, expected: RuntimeSwitch | undefined, observed: Selection | undefined, read: () => Promise<Selection>) {
    if (expected?.phase !== "failed" || this.states.get(id) !== expected || !matches(expected.target, observed)) return;
    const fresh = await read().catch(() => undefined);
    if (this.states.get(id) === expected && matches(expected.target, fresh)) this.update(id);
  }

  async cancel(id: string, operationId: string, request: () => Promise<void>) {
    const state = this.states.get(id);
    if (state?.phase !== "running" || state.operationId !== operationId || state.cancelling) return;
    const cancelling = { ...state, cancelling: true, cancelFailed: false };
    this.update(id, cancelling);
    try {
      // An accepted cancellation is not the final result. The original write
      // remains authoritative, including races with a successful commit.
      await request();
    } catch {
      if (this.states.get(id) === cancelling) this.update(id, { ...state, cancelFailed: true });
    }
  }

  async run(id: string, label: string, target: MainRuntime, write: () => Promise<unknown>, read: () => Promise<Selection | undefined>) {
    if (this.states.get(id)?.phase === "running") return;
    this.update(id, { phase: "running", label, operationId: target.handoff?.operation_id });
    try {
      await write();
    } catch (error) {
      // A transport error may follow a durable commit. Only retry the read.
      const actual = await read().catch(() => undefined);
      const status = error instanceof Error && "status" in error ? error.status : undefined;
      const rejected = typeof status === "number" && status >= 400 && status < 500;
      const result = failure(target, label, error);
      if (rejected || (result.reason && result.reason !== "unknown") || !matches(target, actual)) {
        this.update(id, result);
        return;
      }
    }
    this.update(id);
  }
}

const clients = new WeakMap<object, RuntimeSwitches>();
export function runtimeSwitches(client: object) {
  let store = clients.get(client);
  if (!store) {
    store = new RuntimeSwitches();
    clients.set(client, store);
  }
  return store;
}
