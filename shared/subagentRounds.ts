import type { DisplayItem, DisplaySubagent } from "./zotigod";

export interface SubagentRound {
  id: string;
  number: number;
  name: string;
  task?: string;
  workdir?: string;
  status: NonNullable<DisplaySubagent["status"]>;
  items: DisplayItem[];
}

export function isDelegation(name?: string): boolean {
  return !!name && /^(?:zotigo(?:__?|\.))?(?:spawn_subagent|send_subagent_message)$/.test(name);
}

// A launch receipt completes the parent tool immediately. Only the child
// events and parent turn boundary determine the status of each round.
export function managedSubagents(items: DisplayItem[], location: (id: string, index: number) => string) {
  const threads = new Map<string, SubagentRound[]>();
  const links = new Map<string, SubagentRound>();
  const calls = new Map<string, { key: string; task?: string }>();
  const active = new Set<SubagentRound>();
  for (const item of items) {
    if (["turn_started", "turn_completed", "turn_failed", "turn_interrupted"].includes(item.type)) {
      for (const round of active) round.status = "interrupted";
      active.clear();
      calls.clear();
    }
    const child = item.subagent;
    if (!child) {
      for (const [index, part] of (item.content ?? []).entries()) {
        const call = part.tool_call;
        if (!call?.id || !isDelegation(call.name)) continue;
        let task: string | undefined;
        try {
          const message = JSON.parse(call.arguments ?? "{}")?.message;
          if (typeof message === "string") task = message;
        } catch { /* A partial call can still link to a durable round. */ }
        calls.set(call.id, { key: location(item.id, index), task });
      }
      continue;
    }
    if (!child.subagent_id || !child.round) continue;
    const id = child.subagent_id;
    const rounds = threads.get(id) ?? [];
    const call = calls.get(child.tool_call_id);
    let round = rounds.find(entry => entry.number === child.round);
    if (!round) {
      round = { id, number: child.round, name: child.name || "subagent", workdir: child.workdir,
        task: call?.task || child.description, status: "running", items: [] };
      rounds.push(round);
      threads.set(id, rounds);
      active.add(round);
    }
    if (call) links.set(call.key, round);
    if (!active.has(round)) continue;
    round.status = child.status ?? round.status;
    if (round.status !== "running" && round.status !== "waiting_approval") active.delete(round);
    if (item.content?.length || item.error) {
      // Feed each round to its own tool projection. Child IDs can repeat.
      round.items.push({ ...item, subagent: undefined, content: item.content?.length
        ? item.content : [{ type: "text", text: item.error }] });
    }
  }
  return { threads, links };
}
