import { isCodexActivity } from "./codexActivity";
import { isDelegation, managedSubagents } from "./subagentRounds";
import { isCompletionTriggerCall } from "./completionTriggerDisplay";
import { t } from "./i18n/index";
import { isActiveSessionState } from "./zotigod";
import type { CommandImageMetadata, DisplayDelta, DisplayItem, DisplaySubagent, DisplayToolCall, DisplayToolResult, SessionCommandResponse, SessionState, ZotigoSession } from "./zotigod";
import type { DaemonSessionBinding } from "./clientTypes";

export interface EphemeralDisplayBlock {
  beforeInputID?: string;
  id: string;
  partType: "text" | "reasoning" | "tool_progress";
  text: string;
  createdAt: string;
  toolCallID?: string;
  toolName?: string;
  subagent?: DisplaySubagent;
}

export interface ToolRenderProjection {
  subagents?: ReturnType<typeof managedSubagents>;
  runningSpawns: Set<string>;
  runningActivities: Set<string>;
  // Keyed by call location, or by the provisional result while the call is off-page.
  resultsByCall: Map<string, DisplayToolResult>;
  progressByCall: Map<string, string>;
  consumedResults: Set<string>;
  previousTurnResults: Set<string>;
}

export interface OptimisticPromptInput {
  id: string;
  text: string;
  images?: CommandImageMetadata[];
  skills?: string[];
  steering: boolean;
  createdAt: string;
}

export interface PendingHumanRequestIDs {
  approvals: Set<string>;
  interactions: Set<string>;
}

export type TimelineDisplayGroup =
  | { kind: "item"; item: DisplayItem }
  | { kind: "tools"; items: DisplayItem[]; active: boolean }
  | { kind: "reasoning"; items: DisplayItem[] };

export type ReasoningDisplayGroup =
  | { kind: "item"; item: DisplayItem }
  | { kind: "reasoning"; items: DisplayItem[] };

const toolProgressPreviewLimit = 16 * 1024;

export function sessionAllowsActiveTurn(state: SessionState | undefined): boolean {
  return state === undefined || isActiveSessionState(state);
}

export function authoritativeSessionItems(
  items: DisplayItem[],
  selectedSessionId: string | undefined,
  loadedSessionId: string | null,
): DisplayItem[] {
  return selectedSessionId && selectedSessionId === loadedSessionId ? items : [];
}

export function selectedSessionItemsNeedRefresh(
  selectedSessionId: string | undefined,
  loadedSessionId: string | null,
  eventsConnected: boolean,
  historyBackfillNeeded: boolean,
): boolean {
  return Boolean(
    selectedSessionId
    && (!eventsConnected || selectedSessionId !== loadedSessionId || historyBackfillNeeded),
  );
}

export function pendingHumanRequestIDs(items: DisplayItem[], state?: SessionState): PendingHumanRequestIDs {
  const interactions = new Set<string>();
  let openTurnID = "";
  let start = 0;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const turnID = item.turn?.id;
    if ((item.type === "turn_started" || item.type === "turn_paused") && turnID) {
      openTurnID = turnID;
    } else if (isTerminalDisplayItem(item) && (!turnID || turnID === openTurnID)) {
      start = index + 1;
      openTurnID = "";
    }
  }
  if (!openTurnID) return { approvals: new Set(), interactions };
  for (let index = items.length - 1; index >= start; index -= 1) {
    if (items[index].type === "turn_started" && items[index].turn?.id === openTurnID) {
      start = index;
      break;
    }
  }

  const approvals = new Set<string>();
  for (const item of items.slice(start)) {
    const approvalID = item.approval?.id;
    if (approvalID) {
      if (item.type === "approval_request") approvals.add(approvalID);
      if (item.type === "approval_decision") approvals.delete(approvalID);
    }
    const interactionID = item.interaction?.id;
    if (interactionID && (!item.interaction?.reply_as_message || (item.interaction.turn_id === openTurnID && sessionAllowsActiveTurn(state)))) {
      if (item.type === "interaction_request") interactions.add(interactionID);
      if (item.type === "interaction_response") interactions.delete(interactionID);
    }
  }
  return { approvals, interactions };
}

function isTerminalDisplayItem(item: DisplayItem): boolean {
  return item.type === "turn_completed" || item.type === "turn_failed" || item.type === "turn_interrupted";
}

export function selectedTimelineActivity({
  conversationId,
  sessionId,
  loadedSessionId,
  sessionState,
  loading,
  hasActiveTurn,
}: {
  conversationId?: string;
  sessionId?: string;
  loadedSessionId: string | null;
  sessionState?: SessionState;
  loading: boolean;
  hasActiveTurn: boolean;
}): { conversationId: string; working: boolean } | undefined {
  if (!conversationId || !sessionId || loading || loadedSessionId !== sessionId) return undefined;
  return {
    conversationId,
    working: sessionAllowsActiveTurn(sessionState) && hasActiveTurn,
  };
}

export function workingConversationIds(
  bindings: DaemonSessionBinding[],
  sessions: ZotigoSession[],
  selectedActivity?: { conversationId: string; working: boolean },
  activeSessions?: ReadonlyMap<string, unknown> | null,
): Set<string> {
  const sessionsByID = new Map(sessions.map((session) => [session.id, session]));
  const working = new Set(bindings.flatMap((binding) => {
    if (activeSessions) return activeSessions.has(binding.daemon_session_id) ? [binding.conversation_id] : [];
    const session = sessionsByID.get(binding.daemon_session_id);
    return session?.working && sessionAllowsActiveTurn(session.state) ? [binding.conversation_id] : [];
  }));
  if (selectedActivity) {
    if (selectedActivity.working) {
      working.add(selectedActivity.conversationId);
    } else {
      working.delete(selectedActivity.conversationId);
    }
  }
  return working;
}

export function mergeDisplayItems(current: DisplayItem[], incoming: DisplayItem[]): DisplayItem[] {
  const bySequence = new Map<number, DisplayItem>();
  const sequenceById = new Map<string, number>();
  for (const item of [...current, ...incoming]) {
    const previousSequence = sequenceById.get(item.id);
    if (previousSequence !== undefined && previousSequence !== item.sequence) {
      bySequence.delete(previousSequence);
    }
    const displaced = bySequence.get(item.sequence);
    if (displaced && displaced.id !== item.id) {
      sequenceById.delete(displaced.id);
    }
    bySequence.set(item.sequence, item);
    sequenceById.set(item.id, item.sequence);
  }
  return [...bySequence.values()].sort((left, right) => left.sequence - right.sequence);
}

export function visibleDisplayItems(items: DisplayItem[], pendingInteractions = pendingHumanRequestIDs(items).interactions, searchTarget?: number | string): DisplayItem[] {
  // Keep the first row's identity and position while replacing its status.
  // The durable log retains all attempts; replay and live rendering agree.
  const retryGroups = new Map<string, { first: DisplayItem; latest: DisplayItem }>();
  const pendingRetries = new Set<string>();
  for (const item of items) {
    if (item.type === "turn_started") pendingRetries.clear();
    if (isTurnTerminalItem(item)) {
      for (const id of pendingRetries) {
        const group = retryGroups.get(id)!;
        const status = item.type === "turn_failed" ? "failed" : item.type === "turn_completed" ? "recovered" : "canceled";
        group.latest = { ...group.latest, retry: { ...group.latest.retry!, status } };
      }
      pendingRetries.clear();
    }
    if (item.type !== "request_retry" || !item.retry?.request_id) continue;
    const previous = retryGroups.get(item.retry.request_id);
    retryGroups.set(item.retry.request_id, { first: previous?.first ?? item, latest: item });
    if (!item.retry.status || item.retry.status === "waiting" || item.retry.status === "retrying") pendingRetries.add(item.retry.request_id);
    else pendingRetries.delete(item.retry.request_id);
  }
  const resolvedApprovalIds = new Set(
    items
      .filter((item) => item.type === "approval_decision")
      .map((item) => item.approval?.id)
      .filter((id): id is string => Boolean(id)),
  );
  const visibleAsyncQuestion = (item: DisplayItem) => item.type === "interaction_request"
    ? pendingInteractions.has(item.interaction?.id ?? "")
    : item.type === "interaction_response" && item.interaction?.status === "resolved";
  const questionMessageIDs = new Set(items.flatMap(item =>
    item.interaction?.reply_as_message && item.interaction.item_id ? [item.interaction.item_id] : []));
  const resolvedInteractionIds = new Set(
    items
      .filter((item) => item.type === "interaction_response")
      .map((item) => item.interaction?.id)
      .filter((id): id is string => Boolean(id)),
  );
  const duplicateSyncedUserIDs = duplicateSyncedUserItemIDs(items);
  const visibleFailedTurns = new Set<string>();
  const visibleErrors = new Set<string>();

  return items.filter((item) => {
    if (item.type === "request_retry" && item.retry?.request_id && retryGroups.get(item.retry.request_id)?.first !== item) return false;
    if (item.type === "model_usage_updated") return false;
    if (item.subagent) return false;
    if (item.interaction?.reply_as_message && !visibleAsyncQuestion(item)) return false;
    if (item.type === "assistant_message" && (item.followup_question_id || questionMessageIDs.has(item.id))) {
      // Find and message links address the searchable transcript, including options absent from an answered card.
      return item.id === searchTarget || item.sequence === searchTarget;
    }
    if (duplicateSyncedUserIDs.has(item.id)) return false;
    if (item.type === "turn_started") visibleErrors.clear();
    if (item.type === "error" && item.error?.trim()) visibleErrors.add(item.error.trim());
    if (item.type === "turn_failed") {
      const turnID = item.turn?.id;
      if (turnID && visibleFailedTurns.has(turnID)) return false;
      if (turnID) visibleFailedTurns.add(turnID);
      return !item.error?.trim() || !visibleErrors.has(item.error.trim());
    }
    if (isTurnTerminalItem(item)) return false;
    if (item.type === "approval_request" && item.approval?.id && resolvedApprovalIds.has(item.approval.id)) {
      return false;
    }
    if (item.type === "approval_decision") {
      return Boolean(item.approval?.decisions?.some((decision) => !decision.approved));
    }
    if (item.type === "interaction_request" && item.interaction?.id && resolvedInteractionIds.has(item.interaction.id)) {
      return false;
    }
    return true;
  }).map(item => {
    const latest = item.type === "request_retry" && item.retry?.request_id ? retryGroups.get(item.retry.request_id)?.latest : undefined;
    return latest && latest !== item ? { ...item, retry: latest.retry, created_at: latest.created_at } : item;
  });
}

function duplicateSyncedUserItemIDs(items: DisplayItem[]): Set<string> {
  const sequenceItems = [...items].sort((left, right) => left.sequence - right.sequence);
  const localUserKeyByTurn = new Map<string, string>();
  const terminalByTurn = new Map<string, DisplayItem>();
  for (const [index, item] of sequenceItems.entries()) {
    const turnID = item.turn?.id;
    if (item.type === "turn_started" && turnID && index > 0) {
      const previous = sequenceItems[index - 1];
      const key = previous.type === "user_message" && !previous.turn?.id
        ? userContentKey(previous.content)
        : null;
      if (key) localUserKeyByTurn.set(turnID, key);
    }
    if (isTurnTerminalItem(item) && turnID) {
      terminalByTurn.set(turnID, item);
    }
  }

  const duplicateIDs = new Set<string>();
  for (const item of sequenceItems) {
    const turnID = item.turn?.id;
    const terminal = turnID ? terminalByTurn.get(turnID) : undefined;
    if (
      item.type === "user_message"
      && turnID
      && terminal
      && item.sequence > terminal.sequence
      && userContentKey(item.content) === localUserKeyByTurn.get(turnID)
    ) {
      duplicateIDs.add(item.id);
    }
  }
  return duplicateIDs;
}

function userContentKey(content: DisplayItem["content"]): string | null {
  if (!content || content.length === 0) return null;
  const parts: string[] = [];
  for (const part of content) {
    if (part.type === "text") {
      parts.push(`text\0${part.text ?? ""}`);
      continue;
    }
    if (part.type === "image" && part.image?.url) {
      const path = part.image.url.split("?", 1)[0];
      const name = path.split(/[\\/]/).pop();
      if (!name) return null;
      parts.push(`image\0${name}`);
      continue;
    }
    return null;
  }
  return parts.join("\x1e");
}

// The log is append-only. A correction updates the first terminal in place,
// even if the daemon wrote intervening turns before it synced the correction.
export function orderLateTurnItems(items: DisplayItem[]): DisplayItem[] {
  const anchors = new Map<string, DisplayItem>();
  const corrections = new Map<string, DisplayItem>();
  const loadedTurns = new Set<string>();
  const deferred = new Set<DisplayItem>();
  let current: string | undefined;
  for (const item of items) {
    const id = item.turn?.id;
    if (!id) continue;
    if (item.type === "turn_started" || item.type === "turn_paused") {
      loadedTurns.add(id);
      current = id;
    } else if (isFinalTurnItem(item)) {
      // A page can start between the original terminal and its correction.
      // Codex uses the status suffix only for a previously finished turn.
      if (anchors.has(id) || (current && current !== id) || item.id.startsWith(`codex-turn-finished-${id}-`)) {
        corrections.set(id, item);
        deferred.add(item);
      } else {
        anchors.set(id, item);
        loadedTurns.add(id);
        current = undefined;
      }
    }
  }

  const lateByTurn = new Map<string, DisplayItem[]>();
  for (const item of items) {
    const id = item.turn?.id;
    if (!id || isTurnTerminalItem(item) || item.type === "turn_started") continue;
    const anchor = anchors.get(id);
    if (anchor && item.sequence > anchor.sequence) {
      const group = lateByTurn.get(id) ?? [];
      group.push(item);
      lateByTurn.set(id, group);
      deferred.add(item);
    } else if (!loadedTurns.has(id) && (item.type === "assistant_message" || item.type === "user_message" || item.type === "context_compacted")) {
      // Keep the raw page in the cache. Never attach a synced answer, tool
      // or prompt to another turn while its original page is still missing.
      deferred.add(item);
    }
  }
  if (!deferred.size) return items;

  const ordered: DisplayItem[] = [];
  for (const item of items) {
    if (deferred.has(item)) continue;
    const id = item.turn?.id;
    if (id && anchors.get(id) === item) {
      ordered.push(...(lateByTurn.get(id) ?? []));
      const correction = corrections.get(id);
      if (correction) {
        ordered.push({ ...correction, sequence: item.sequence });
        continue;
      }
    }
    ordered.push(item);
  }
  return ordered;
}

// A contiguous page containing a start already covers the latest turn.
// Chasing missing starts from older pages or appended corrections can
// otherwise load the entire session on every open.
export function hasUnresolvedTurnItems(items: DisplayItem[]): boolean {
  return !items.some(item => item.type === "turn_started") && items.some(item => Boolean(item.turn?.id));
}

export function openTurnStart(items: DisplayItem[], includePause = false): DisplayItem | null {
  for (let index = items.length - 1; index >= 0; index--) {
    const start = items[index];
    if (start.type !== "turn_started" && !(includePause && start.type === "turn_paused")) continue;
    for (let i = index + 1; i < items.length; i++) {
      const end = items[i];
      if (isFinalTurnItem(end) && (!end.turn?.id || !start.turn?.id || end.turn.id === start.turn.id)) return null;
    }
    return start;
  }
  return null;
}

export function createOptimisticPromptId(): string {
  // Unlike randomUUID, getRandomValues is available on remote HTTP pages.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `optimistic-prompt-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export function optimisticPromptDisplayItem(input: OptimisticPromptInput): DisplayItem {
  const content: NonNullable<DisplayItem["content"]> = [];
  if (input.text) content.push({ type: "text", text: input.text });
  for (const image of input.images ?? []) content.push({ type: "image", image });
  return {
    id: input.id,
    delivery: { state: "sending" },
    sequence: Number.MAX_SAFE_INTEGER,
    type: input.steering ? "steering_message" : "user_message",
    role: "user",
    content,
    command: input.skills?.length ? { skills: input.skills } : undefined,
    created_at: input.createdAt,
  };
}

export function acknowledgeOptimisticPrompt(
  item: DisplayItem,
  command: SessionCommandResponse,
  durableItems: DisplayItem[],
): DisplayItem | null {
  if (durableItems.some((durable) => durable.id === command.id)) return null;
  const content: NonNullable<DisplayItem["content"]> = [];
  if (command.text) content.push({ type: "text", text: command.text });
  for (const image of command.images ?? []) content.push({ type: "image", image });
  const steering = command.type === "steering";
  return {
    ...item,
    delivery: undefined,
    id: command.id,
    type: steering ? "steering_message" : "user_message",
    content,
    turn: steering && command.turn_id ? { id: command.turn_id } : undefined,
    command: {
      type: steering ? "steering" : "message",
      text: command.text,
      skills: command.skills,
      images: command.images,
      turn_id: command.turn_id,
    },
    created_at: command.created_at,
  };
}

export interface PromptTimelineAnchor {
  sequence: number;
  previews: string[];
  previousPrompt?: string;
}

// Sequence remains the storage/pagination cursor. Display boundaries come from
// the daemon, so a fresh history load and streaming output use the same order.
export function orderDisplayInputs(items: DisplayItem[]): DisplayItem[] {
  const inputs = new Set(items.filter(item => item.type === "user_message" || item.type === "steering_message" ||
    (item.type === "session_command" && item.command?.type === "steering")).map(item => item.id));
  const before = new Map<string, DisplayItem[]>();
  const moved = new Set<string>();
  for (const item of items) {
    if (item.type !== "assistant_message" || !item.before_input_id || !inputs.has(item.before_input_id)) continue;
    const group = before.get(item.before_input_id) ?? [];
    group.push(item);
    before.set(item.before_input_id, group);
    moved.add(item.id);
  }
  return items.flatMap(item => moved.has(item.id) ? [] : [...(before.get(item.id) ?? []), item]);
}

export function capturePromptTimelineAnchor(sequence: number, previewIDs: string[], anchors: ReadonlyMap<string, PromptTimelineAnchor>): PromptTimelineAnchor {
  const positioned = new Set([...anchors.values()].flatMap(anchor => anchor.previews));
  return {
    sequence,
    previews: previewIDs.filter(id => !positioned.has(id)),
    previousPrompt: [...anchors.keys()].at(-1),
  };
}

// Streaming blocks keep their position across a prompt boundary even when
// their final durable item arrives after the prompt's acknowledgement.
export function anchorPromptTimeline(items: DisplayItem[], anchors: ReadonlyMap<string, PromptTimelineAnchor>): DisplayItem[] {
  let ordered = items;
  for (const [id, anchor] of anchors) {
    const prompt = ordered.find(item => item.id === id);
    if (!prompt) continue;
    const previewIDs = new Set(anchor.previews);
    const before = ordered.filter(item => previewIDs.has(item.id));
    const rest = ordered.filter(item => item.id !== id && !previewIDs.has(item.id));
    let position = 0;
    for (let index = 0; index < rest.length; index++) {
      if (rest[index].sequence <= anchor.sequence || rest[index].id === anchor.previousPrompt) position = index + 1;
    }
    ordered = [...rest.slice(0, position), ...before, prompt, ...rest.slice(position)];
  }
  return ordered;
}

export function reconcileOptimisticSteering(
  optimistic: DisplayItem[],
  durable: DisplayItem[],
): DisplayItem[] {
  const durableIDs = new Set(durable.map((item) => item.id));
  return optimistic.filter((item) => !durableIDs.has(item.id));
}

export function appendDisplayDelta(
  blocks: EphemeralDisplayBlock[],
  delta: DisplayDelta,
  durableItems: DisplayItem[],
): EphemeralDisplayBlock[] {
  if (durableItems.some((item) => item.id === delta.item_id)) {
    return blocks;
  }
  const index = blocks.findIndex((block) => block.id === delta.item_id);
  if (index === -1) {
    // Reconnecting clients may receive a position update for a preview they
    // never saw. Its durable item will carry the same boundary later.
    if (delta.delta === "") return blocks;
    return [
      ...blocks,
      {
        beforeInputID: delta.before_input_id,
        id: delta.item_id,
        partType: delta.part_type,
        text: delta.delta,
        createdAt: new Date().toISOString(),
        toolCallID: delta.tool_call_id,
        toolName: delta.tool_name,
        subagent: delta.subagent,
      },
    ];
  }
  const next = [...blocks];
  const text = next[index].text + delta.delta;
  next[index] = {
    ...next[index],
    beforeInputID: delta.before_input_id ?? next[index].beforeInputID,
    subagent: delta.subagent ?? next[index].subagent,
    text: delta.part_type === "tool_progress" && text.length > toolProgressPreviewLimit
      ? text.slice(-toolProgressPreviewLimit)
      : text,
  };
  return next;
}

export function appendDisplayDeltas(
  blocks: EphemeralDisplayBlock[],
  deltas: DisplayDelta[],
  durableItems: DisplayItem[],
): EphemeralDisplayBlock[] {
  return deltas.reduce(
    (current, delta) => appendDisplayDelta(current, delta, durableItems),
    blocks,
  );
}

export function reconcileDisplayPreviews(blocks: EphemeralDisplayBlock[], item: DisplayItem): EphemeralDisplayBlock[] {
  const completedToolCalls = new Set(
    (item.content ?? []).map((part) => part.tool_result?.tool_call_id).filter((id): id is string => Boolean(id)),
  );
  return blocks.filter(block => {
    if (block.id === item.id) return false;
    const owner = block.subagent?.tool_call_id;
    if (owner === item.subagent?.tool_call_id) return !completedToolCalls.has(block.toolCallID ?? "");
    // Only a legacy synchronous spawn result ends its child's previews.
    return !!item.subagent || !!block.subagent?.subagent_id || !completedToolCalls.has(owner ?? "");
  });
}

export function ephemeralDisplayItems(blocks: EphemeralDisplayBlock[]): DisplayItem[] {
  return blocks.map((block, index) => ({
    before_input_id: block.beforeInputID,
    id: block.id,
    sequence: Number.MAX_SAFE_INTEGER - blocks.length + index,
    type: "assistant_message",
    role: "assistant",
    content: block.partType === "tool_progress"
      ? [{
          type: "tool_progress",
          tool_result: { tool_call_id: block.toolCallID, tool_name: block.toolName, text: block.text },
        }]
      : [{ type: block.partType, text: block.text }],
    subagent: block.subagent,
    created_at: block.createdAt,
  }));
}

export function buildToolRenderProjection(items: DisplayItem[], live = false): ToolRenderProjection {
  const runningActivities = new Set<string>();
  const runningSpawns = new Set<string>();
  const resultsByCall = new Map<string, DisplayToolResult>();
  const progressByCall = new Map<string, string>();
  const consumedResults = new Set<string>();
  const previousTurnResults = new Set<string>();
  let turnIndex = 0;
  let pending = new Map<string, string[]>();
  // A command that outlived its turn first gets a provisional result
  // (running in background, or exit status not received). Later results for
  // the same call, even after the turn, replace it on the original call.
  const provisionalCallLocations = new Map<string, { location: string; turnIndex: number }>();
  const activityCalls = new Set<string>();

  for (const item of items) {
    if (item.type === "turn_started" || isFinalTurnItem(item)) {
      turnIndex++;
      pending = new Map();
      runningSpawns.clear();
      runningActivities.clear();
    }
    if (item.subagent?.tool_call_id) {
      const { tool_call_id, status } = item.subagent;
      if (!status || status === "running") runningSpawns.add(tool_call_id);
      else runningSpawns.delete(tool_call_id);
      continue;
    }
    if (item.type !== "assistant_message") {
      continue;
    }
    for (const [index, part] of (item.content ?? []).entries()) {
      const location = contentLocation(item.id, index);
      const callId = part.tool_call?.id;
      if (part.type === "tool_call" && callId) {
        if (isCodexActivity(part.tool_call)) {
          activityCalls.add(location);
          if (live) runningActivities.add(location);
        }
        pending.set(callId, [...(pending.get(callId) ?? []), location]);
      }
      const result = part.tool_result;
      const resultId = result?.tool_call_id;
      if (part.type === "tool_progress" && resultId && result?.text) {
        progressByCall.set(resultId, result.text);
        continue;
      }
      if (part.type === "tool_result" && result && resultId) {
        runningSpawns.delete(resultId);
        const calls = pending.get(resultId);
        const callLocation = calls?.shift();
        const status = result.json && typeof result.json === "object" && !Array.isArray(result.json)
          ? (result.json as Record<string, unknown>).status : undefined;
        const provisional = status === "background_running" || status === "exit_status_unknown";
        if (callLocation) {
          runningActivities.delete(callLocation);
          resultsByCall.set(callLocation, result);
          consumedResults.add(location);
          if (provisional) provisionalCallLocations.set(resultId, { location: callLocation, turnIndex });
          else provisionalCallLocations.delete(resultId);
        } else {
          const original = provisionalCallLocations.get(resultId);
          if (original) {
            const provisionalLocation = original.location;
            if (original.turnIndex !== turnIndex) previousTurnResults.add(location);
            // History may only know the final status. Keep any activity
            // details received live, with authoritative fields taking precedence.
            const previous = resultsByCall.get(provisionalLocation)?.json;
            const current = result.json;
            if (activityCalls.has(provisionalLocation) && previous && typeof previous === "object" &&
              current && typeof current === "object" && !Array.isArray(previous) && !Array.isArray(current)) {
              resultsByCall.set(provisionalLocation, { ...result, json: { ...previous, ...current } });
            } else {
              resultsByCall.set(provisionalLocation, result);
            }
            consumedResults.add(location);
            if (!provisional) provisionalCallLocations.delete(resultId);
          } else if (provisional) {
            // The page can begin between a background call and its first
            // result. Update this row until the call itself is paged in.
            provisionalCallLocations.set(resultId, { location, turnIndex });
          }
        }
      }
    }
  }
  return { resultsByCall, progressByCall, consumedResults, previousTurnResults, runningSpawns, runningActivities, subagents: managedSubagents(items, contentLocation) };
}

export function latestPendingToolCall(items: DisplayItem[], toolName?: string): DisplayToolCall | null {
  let pending = new Map<string, DisplayToolCall>();
  for (const item of items) {
    if (item.subagent) continue;
    if (item.type === "turn_started" || isFinalTurnItem(item)) {
      pending = new Map();
    }
    for (const part of item.content ?? []) {
      if (part.type === "tool_call" && part.tool_call?.id) {
        pending.set(part.tool_call.id, part.tool_call);
      }
      if (part.type === "tool_result" && part.tool_result?.tool_call_id) {
        pending.delete(part.tool_result.tool_call_id);
      }
    }
  }
  return [...pending.values()].reverse().find((call) => !toolName || call.name === toolName) ?? null;
}

export function contentLocation(itemId: string, index: number): string {
  return `${itemId}:${index}`;
}

export function hasVisibleAssistantContent(item: DisplayItem, projection: ToolRenderProjection): boolean {
  return (item.content ?? []).some((part, index) => {
    if (projection.consumedResults.has(contentLocation(item.id, index))) {
      return false;
    }
    if (part.type === "text") {
      return Boolean(part.text);
    }
    if (part.type === "image") {
      return Boolean(part.image?.url);
    }
    if (part.type === "reasoning" || part.type === "tool_call" || part.type === "tool_result") {
      return true;
    }
    return Boolean(part.text);
  });
}

export function groupTimelineItems(items: DisplayItem[], activeTurnSequence?: number): TimelineDisplayGroup[] {
  const groups: TimelineDisplayGroup[] = [];
  const completionCalls = new Set(items.flatMap(item => (item.content ?? []).flatMap(part =>
    isCompletionTriggerCall(part.tool_call) && part.tool_call?.id ? [part.tool_call.id] : [])));
  let pendingActivity: DisplayItem[] = [];

  const flushActivity = (atTimelineTail: boolean) => {
    if (pendingActivity.length === 0) return;
    const callCount = pendingActivity.reduce(
      (count, item) => count + (item.content ?? []).filter((part) => part.type === "tool_call").length,
      0,
    );
    const active = Boolean(
      atTimelineTail &&
      activeTurnSequence !== undefined &&
      pendingActivity.some((item) => item.sequence > activeTurnSequence),
    );
    // A single activity has its own disclosure. Keep adjacent reasoning
    // under the user's normal thinking preference.
    const singleActivity = callCount === 1 && pendingActivity.some(item =>
      item.content?.some(part => isCodexActivity(part.tool_call)));
    if (!singleActivity && callCount > 0 && (pendingActivity.length > 1 || active)) {
      groups.push({ kind: "tools", items: pendingActivity, active });
    } else {
      groups.push(...groupReasoningItems(pendingActivity));
    }
    pendingActivity = [];
  };

  for (const item of items) {
    const content = item.content ?? [];
    const isAssistant = item.type === "assistant_message" && content.length > 0;
    const isReasoning = isReasoningItem(item);
    const isToolActivity = isAssistant &&
      content.every((part) => part.type === "tool_call" || part.type === "tool_result" || part.type === "tool_progress");

    const notification = content.some(part => isDelegation(part.tool_call?.name) || isCompletionTriggerCall(part.tool_call) ||
      (part.tool_result?.tool_call_id && completionCalls.has(part.tool_result.tool_call_id)));
    if (notification) {
      flushActivity(false);
      groups.push({ kind: "item", item });
      continue;
    }

    if (isReasoning || isToolActivity) {
      pendingActivity.push(item);
      continue;
    }
    flushActivity(
      item.type === "approval_request" &&
      activeTurnSequence !== undefined &&
      item.sequence > activeTurnSequence,
    );
    groups.push({ kind: "item", item });
  }
  flushActivity(true);
  return groups;
}

export function groupReasoningItems(items: DisplayItem[]): ReasoningDisplayGroup[] {
  const groups: ReasoningDisplayGroup[] = [];
  let reasoning: DisplayItem[] = [];
  const flushReasoning = () => {
    if (reasoning.length > 0) groups.push({ kind: "reasoning", items: reasoning });
    reasoning = [];
  };
  for (const item of items) {
    if (isReasoningItem(item)) {
      reasoning.push(item);
      continue;
    }
    flushReasoning();
    groups.push({ kind: "item", item });
  }
  flushReasoning();
  return groups;
}

function isReasoningItem(item: DisplayItem): boolean {
  const content = item.content ?? [];
  return item.type === "assistant_message" && content.length > 0 && content.every((part) => part.type === "reasoning");
}

function isFinalTurnItem(item: DisplayItem): boolean {
  return item.type === "turn_completed" || item.type === "turn_failed" || item.type === "turn_interrupted";
}

function isTurnTerminalItem(item: DisplayItem): boolean {
  return isFinalTurnItem(item) || item.type === "turn_paused";
}

export function historicalToolSummary(items: DisplayItem[]): string {
  const counts = new Map<string, number>();
  for (const item of items) {
    for (const part of item.content ?? []) {
      const name = part.tool_call?.name?.toLowerCase();
      if (!name) continue;
      const category = isCodexActivity(part.tool_call) ? "codex"
        : ["read", "read_file"].includes(name) ? "read"
        : ["grep", "glob", "search"].includes(name) ? "search"
        : ["edit", "write", "write_file", "apply_patch"].includes(name) ? "edit"
        : ["shell", "bash", "exec", "exec_command"].includes(name) ? "command"
        : name === "spawn" || isDelegation(name) ? "subagent"
        : "tool";
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
  }
  const labels: string[] = [];
  const keys = {
    read: "timeline.activity.read", search: "timeline.activity.search",
    edit: "timeline.activity.edit", command: "timeline.activity.command",
    subagent: "timeline.activity.subagent", codex: "timeline.activity.codex", tool: "timeline.activity.tool",
  } as const;
  for (const [category, key] of Object.entries(keys)) {
    const count = counts.get(category) ?? 0;
    if (count > 0) labels.push(t(key, { count }));
  }
  return labels.join(" · ") || t("conversationTimeline.toolActivity");
}
