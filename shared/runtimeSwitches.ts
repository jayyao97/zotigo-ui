import type { MainRuntime } from "./mainAgent";
import type { ZotigoSession } from "./zotigod";

type Selection = Pick<ZotigoSession, "agent" | "profile" | "model" | "reasoning_effort">;

function matches(target: MainRuntime, actual?: Selection) {
  if (!actual || actual.agent !== target.agent) return false;
  // An implicit default profile cannot be verified after a lost response.
  return target.agent === "codex"
    ? actual.model === target.model && actual.reasoning_effort === target.reasoning_effort
    : !!target.profile && actual.profile === target.profile;
}

export const mainSessionId = "sess_main_agent";
export type RuntimeSwitch =
  | { phase: "running"; label: string }
  | { phase: "failed"; label: string; error: string };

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

  async run(id: string, label: string, target: MainRuntime, write: () => Promise<unknown>, read: () => Promise<Selection | undefined>) {
    if (this.states.get(id)?.phase === "running") return;
    this.update(id, { phase: "running", label });
    try {
      await write();
    } catch (error) {
      // A transport error may follow a durable commit. Only retry the read.
      const actual = await read().catch(() => undefined);
      const status = error instanceof Error && "status" in error ? error.status : undefined;
      const rejected = typeof status === "number" && status >= 400 && status < 500;
      if (rejected || !matches(target, actual)) {
        this.update(id, { phase: "failed", label, error: error instanceof Error ? error.message : String(error) });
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
