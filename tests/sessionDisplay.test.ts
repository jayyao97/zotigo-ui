import assert from "node:assert/strict";
import { test } from "node:test";

import {
  appendDisplayDelta,
  appendDisplayDeltas,
  authoritativeSessionItems,
  buildToolRenderProjection,
  contentLocation,
  createOptimisticPromptId,
  ephemeralDisplayItems,
  groupReasoningItems,
  hasVisibleAssistantContent,
  groupTimelineItems,
  hasUnresolvedTurnItems,
  latestPendingToolCall,
  mergeDisplayItems,
  optimisticPromptDisplayItem,
  acknowledgeOptimisticPrompt,
  openTurnStart,
  orderLateTurnItems,
  pendingHumanRequestIDs,
  reconcileDisplayPreviews,
  reconcileOptimisticSteering,
  sessionAllowsActiveTurn,
  selectedSessionItemsNeedRefresh,
  selectedTimelineActivity,
  visibleDisplayItems,
  workingConversationIds,
} from "../shared/sessionDisplay";
import type { DisplayItem } from "../shared/zotigod";

test("optimistic prompt IDs work without secure-context randomUUID", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;
  const browserCrypto = { getRandomValues: crypto.getRandomValues.bind(crypto) };
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: browserCrypto });
  try {
    const ids = Array.from({ length: 100 }, () => createOptimisticPromptId());
    assert.equal(new Set(ids).size, ids.length);
    for (const id of ids) assert.match(id, /^optimistic-prompt-[0-9a-f]{32}$/);
    const item = optimisticPromptDisplayItem({ id: ids[0], text: "hello", steering: false, createdAt: "2026-09-07T00:00:00Z" });
    assert.equal(item.id, ids[0]);
    assert.deepEqual(item.content, [{ type: "text", text: "hello" }]);
  } finally {
    Object.defineProperty(globalThis, "crypto", descriptor);
  }
});

test("durable items reconcile temporary blocks by id and polling cannot duplicate them", () => {
  const durable = assistant("assistant-1", 3, [{ type: "text", text: "Hello" }]);
  let blocks = appendDisplayDelta([], delta("assistant-1", "Hel"), []);
  blocks = appendDisplayDelta(blocks, delta("assistant-1", "lo"), []);
  assert.equal(blocks[0].text, "Hello");

  const merged = mergeDisplayItems([durable], [durable]);
  blocks = blocks.filter((block) => !merged.some((item) => item.id === block.id));
  assert.equal(merged.length, 1);
  assert.deepEqual(blocks, []);
  assert.deepEqual(appendDisplayDelta(blocks, delta("assistant-1", " late"), merged), []);
});

test("batched display deltas preserve their arrival order", () => {
  const blocks = appendDisplayDeltas([], [
    delta("assistant-1", "one"),
    delta("assistant-1", " two"),
    delta("assistant-1", " three"),
  ], []);

  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].text, "one two three");
});

test("reasoning deltas remain a live reasoning preview while they stream", () => {
  const blocks = appendDisplayDeltas([], [
    { item_id: "thinking-1", role: "assistant", part_type: "reasoning", delta: "step" },
    { item_id: "thinking-1", role: "assistant", part_type: "reasoning", delta: " one" },
  ], []);

  assert.deepEqual(ephemeralDisplayItems(blocks)[0]?.content, [{ type: "reasoning", text: "step one" }]);
});

test("subagent deltas remain off the main timeline and reconcile when spawn completes", () => {
  const subagent = {
    tool_call_id: "spawn-1",
    name: "reviewer",
    status: "running" as const,
  };
  const blocks = appendDisplayDeltas([], [
    { item_id: "subagent-text-1", role: "assistant", part_type: "text", delta: "Reviewing", subagent },
    { item_id: "subagent-text-1", role: "assistant", part_type: "text", delta: " tests", subagent },
  ], []);
  const preview = ephemeralDisplayItems(blocks)[0];
  assert.equal(preview.type, "assistant_message");
  assert.equal(preview.subagent?.tool_call_id, "spawn-1");
  assert.equal(preview.content?.[0]?.text, "Reviewing tests");

  const result = assistant("spawn-result", 4, [{
    type: "tool_result",
    tool_result: { tool_call_id: "spawn-1", tool_name: "spawn", text: "done" },
  }]);
  assert.deepEqual(reconcileDisplayPreviews(blocks, result), []);
});

test("poll and stream items merge by durable sequence despite public sequence gaps", () => {
  const first = assistant("assistant-1", 1, [{ type: "text", text: "one" }]);
  const later = assistant("assistant-2", 4, [{ type: "text", text: "four" }]);
  assert.deepEqual(
    mergeDisplayItems([later], [first]).map((item) => item.sequence),
    [1, 4],
  );
});

test("display item reconciliation stays correct for large histories and moved ids", () => {
  const history = Array.from({ length: 5000 }, (_, index) => assistant(
    `assistant-${index}`,
    index + 1,
    [{ type: "text", text: String(index) }],
  ));
  const moved = assistant("assistant-0", 5001, [{ type: "text", text: "updated" }]);
  const merged = mergeDisplayItems(history, [moved]);

  assert.equal(merged.length, 5000);
  assert.equal(merged.at(-1)?.id, "assistant-0");
  assert.equal(merged.at(-1)?.content?.[0]?.text, "updated");
});

test("late synchronized items render inside their original completed turn", () => {
  const started: DisplayItem = {
    id: "started-1", sequence: 1, type: "turn_started", turn: { id: "turn-1" }, created_at: new Date(0).toISOString(),
  };
  const paused: DisplayItem = {
    id: "paused-1", sequence: 2, type: "turn_paused", turn: { id: "turn-1" }, created_at: new Date(0).toISOString(),
  };
  const terminal: DisplayItem = {
    id: "terminal-1", sequence: 3, type: "turn_interrupted", turn: { id: "turn-1" }, created_at: new Date(0).toISOString(),
  };
  const nextUser: DisplayItem = {
    id: "user-2", sequence: 4, type: "user_message", role: "user", content: [{ type: "text", text: "next" }], created_at: new Date(0).toISOString(),
  };
  const lateAnswer = {
    ...assistant("answer-1", 5, [{ type: "text", text: "late answer" }]),
    turn: { id: "turn-1" },
  };

  assert.deepEqual(
    orderLateTurnItems([started, paused, terminal, nextUser, lateAnswer]).map((item) => item.id),
    ["started-1", "paused-1", "answer-1", "terminal-1", "user-2"],
  );
});

test("a paused turn does not move optimistic steering ahead of resumed activity", () => {
  const started: DisplayItem = {
    id: "started-1", sequence: 1, type: "turn_started", turn: { id: "turn-1" }, created_at: new Date(0).toISOString(),
  };
  const paused: DisplayItem = {
    id: "paused-1", sequence: 3, type: "turn_paused", turn: { id: "turn-1" }, created_at: new Date(1).toISOString(),
  };
  const resumedTool = assistant("resumed-tool", 4, [
    { type: "tool_call", tool_call: { id: "call-1", name: "shell" } },
  ]);
  const steering: DisplayItem = {
    id: "steering-1",
    sequence: Number.MAX_SAFE_INTEGER,
    type: "steering_message",
    role: "user",
    content: [{ type: "text", text: "skip the test" }],
    turn: { id: "turn-1" },
    command: { type: "steering", text: "skip the test", images: undefined, turn_id: "turn-1" },
    created_at: new Date(2).toISOString(),
  };

  assert.deepEqual(
    orderLateTurnItems([started, paused, resumedTool, steering]).map((item) => item.id),
    ["started-1", "paused-1", "resumed-tool", "steering-1"],
  );
});

test("a Codex history prompt does not repeat the local prompt before its turn", () => {
  const localUser: DisplayItem = {
    id: "local-user", sequence: 1, type: "user_message", role: "user", content: [{ type: "text", text: "question" }], created_at: new Date(0).toISOString(),
  };
  const started: DisplayItem = {
    id: "started-1", sequence: 2, type: "turn_started", turn: { id: "turn-1" }, created_at: new Date(0).toISOString(),
  };
  const terminal: DisplayItem = {
    id: "terminal-1", sequence: 3, type: "turn_completed", turn: { id: "turn-1" }, created_at: new Date(0).toISOString(),
  };
  const syncedUser: DisplayItem = {
    id: "codex-user", sequence: 4, type: "user_message", role: "user", turn: { id: "turn-1" }, content: [{ type: "text", text: "question" }], created_at: new Date(0).toISOString(),
  };

  assert.deepEqual(
    visibleDisplayItems(orderLateTurnItems([localUser, started, terminal, syncedUser])).map((item) => item.id),
    ["local-user", "started-1"],
  );
  assert.deepEqual(
    visibleDisplayItems(orderLateTurnItems([localUser, started, terminal, { ...syncedUser, content: [{ type: "text", text: "question again" }] }])).map((item) => item.id),
    ["local-user", "started-1", "codex-user"],
  );
});

test("turn-bound history requests older pages only when its start is missing", () => {
  const answer = {
    ...assistant("answer-1", 5, [{ type: "text", text: "answer" }]),
    turn: { id: "turn-1" },
  };
  assert.equal(hasUnresolvedTurnItems([answer]), true);
  assert.equal(hasUnresolvedTurnItems([{
    id: "started-1", sequence: 1, type: "turn_started", turn: { id: "turn-1" }, created_at: new Date(0).toISOString(),
  }, answer]), false);
});

test("terminal durable state keeps accepted steering visible until its durable item arrives", () => {
  const steering: DisplayItem = {
    id: "late-steering",
    sequence: Number.MAX_SAFE_INTEGER,
    type: "steering_message",
    role: "user",
    content: [{ type: "text", text: "too late" }],
    turn: { id: "turn-1" },
    command: { type: "steering", text: "too late", images: undefined, turn_id: "turn-1" },
    created_at: new Date(0).toISOString(),
  };
  const terminal: DisplayItem = {
    id: "turn-completed",
    sequence: 4,
    type: "turn_completed",
    turn: { id: "turn-1" },
    created_at: new Date(1).toISOString(),
  };
  assert.deepEqual(reconcileOptimisticSteering([steering], [terminal]), [steering]);
  assert.deepEqual(reconcileOptimisticSteering([steering], [{ ...steering, sequence: 5 }, terminal]), []);
});

test("a submitted prompt renders immediately and adopts its durable command identity", () => {
  const local = optimisticPromptDisplayItem({
    id: "local-1",
    text: "start now",
    images: [{ url: "blob:preview", mime_type: "image/png" }],
    skills: ["review-taste"],
    steering: false,
    createdAt: new Date(0).toISOString(),
  });
  assert.equal(local.type, "user_message");
  assert.equal(local.sequence, Number.MAX_SAFE_INTEGER);
  assert.deepEqual(local.command?.skills, ["review-taste"]);

  const acknowledged = acknowledgeOptimisticPrompt(local, {
    id: "item-1",
    sequence: 4,
    type: "steering",
    text: "start now",
    skills: ["review-taste"],
    images: [{ url: "/sessions/session-1/images/image.png", mime_type: "image/png" }],
    turn_id: "turn-1",
    created_at: new Date(1).toISOString(),
  }, []);
  assert.ok(acknowledged);
  assert.equal(acknowledged.id, "item-1");
  assert.equal(acknowledged.type, "steering_message");
  assert.equal(acknowledged.turn?.id, "turn-1");
  assert.equal(acknowledged.content?.[1]?.image?.url, "/sessions/session-1/images/image.png");
  assert.deepEqual(acknowledged.command?.skills, ["review-taste"]);
  assert.equal(acknowledgeOptimisticPrompt(local, {
    id: "item-1", sequence: 4, type: "message", text: "start now", created_at: new Date(1).toISOString(),
  }, [{ ...local, id: "item-1", sequence: 4 }]), null);
});

test("sidebar activity follows every daemon session, including paused turns", () => {
  const bindings = [
    { conversation_id: "conversation-1", daemon_session_id: "session-1", created_at: "now" },
    { conversation_id: "conversation-2", daemon_session_id: "session-2", created_at: "now" },
    { conversation_id: "conversation-3", daemon_session_id: "session-3", created_at: "now" },
  ];
  const sessions = [
    { id: "session-1", state: "running" as const, live: true, working: true, approval_policy: "auto" as const, created_at: "now" },
    { id: "session-2", state: "paused" as const, live: true, working: true, approval_policy: "auto" as const, created_at: "now" },
    { id: "session-3", state: "running" as const, live: true, working: false, approval_policy: "auto" as const, created_at: "now" },
  ];

  assert.deepEqual([...workingConversationIds(bindings, sessions)], ["conversation-1", "conversation-2"]);
  assert.deepEqual(
    [...workingConversationIds(bindings, sessions, { conversationId: "conversation-1", working: false })],
    ["conversation-2"],
  );
  assert.deepEqual(
    [...workingConversationIds(bindings, sessions, { conversationId: "conversation-3", working: true })],
    ["conversation-1", "conversation-2", "conversation-3"],
  );
});

test("selected timeline only overrides activity after that session's history loads", () => {
  assert.equal(selectedTimelineActivity({
    conversationId: "conversation-2",
    sessionId: "session-2",
    loadedSessionId: "session-1",
    sessionState: "running",
    loading: false,
    hasActiveTurn: false,
  }), undefined);
  assert.equal(selectedTimelineActivity({
    conversationId: "conversation-2",
    sessionId: "session-2",
    loadedSessionId: "session-2",
    sessionState: "running",
    loading: true,
    hasActiveTurn: false,
  }), undefined);
  assert.deepEqual(selectedTimelineActivity({
    conversationId: "conversation-2",
    sessionId: "session-2",
    loadedSessionId: "session-2",
    sessionState: "running",
    loading: false,
    hasActiveTurn: false,
  }), { conversationId: "conversation-2", working: false });
});

test("cached history remains display-only until the selected session has a fresh snapshot", () => {
  const staleRequest: DisplayItem = {
    id: "stale-request",
    sequence: 2,
    type: "interaction_request",
    created_at: "now",
    turn: { id: "turn-1" },
    interaction: { id: "interaction-1", kind: "user_input", status: "pending", turn_id: "turn-1", questions: [] },
  };
  assert.deepEqual(authoritativeSessionItems([staleRequest], "session-2", "session-1"), []);
  assert.deepEqual(authoritativeSessionItems([staleRequest], "session-2", null), []);
  assert.deepEqual(authoritativeSessionItems([staleRequest], "session-2", "session-2"), [staleRequest]);
});

test("a selected session keeps polling until its snapshot and required backfill are complete", () => {
  assert.equal(selectedSessionItemsNeedRefresh("session-2", null, true, false), true);
  assert.equal(selectedSessionItemsNeedRefresh("session-2", "session-1", true, false), true);
  assert.equal(selectedSessionItemsNeedRefresh("session-2", "session-2", false, false), true);
  assert.equal(selectedSessionItemsNeedRefresh("session-2", "session-2", true, true), true);
  assert.equal(selectedSessionItemsNeedRefresh("session-2", "session-2", true, false), false);
  assert.equal(selectedSessionItemsNeedRefresh(undefined, null, false, true), false);
});

test("terminal and offline sessions cannot keep a stale turn active", () => {
  assert.equal(sessionAllowsActiveTurn("running"), true);
  assert.equal(sessionAllowsActiveTurn("starting"), true);
  assert.equal(sessionAllowsActiveTurn("paused"), true);
  assert.equal(sessionAllowsActiveTurn("failed"), false);
  assert.equal(sessionAllowsActiveTurn("ended"), false);
  assert.equal(sessionAllowsActiveTurn("offline"), false);
  assert.equal(sessionAllowsActiveTurn("created"), false);
});

test("resolved approvals collapse back into the ordinary tool timeline", () => {
  const toolCall = assistant("tool-call", 2, [
    { type: "tool_call", tool_call: { id: "call-1", name: "shell", arguments: "{}" } },
  ]);
  const request: DisplayItem = {
    id: "approval-request",
    sequence: 3,
    type: "approval_request",
    approval: { id: "approval-1", pending: [{ tool_call_id: "call-1" }] },
    created_at: new Date(0).toISOString(),
  };
  const approved: DisplayItem = {
    id: "approval-decision",
    sequence: 4,
    type: "approval_decision",
    approval: { id: "approval-1", decisions: [{ tool_call_id: "call-1", approved: true }] },
    created_at: new Date(0).toISOString(),
  };

  assert.deepEqual(visibleDisplayItems([toolCall, request]).map((item) => item.id), ["tool-call", "approval-request"]);
  assert.deepEqual(visibleDisplayItems([toolCall, request, approved]).map((item) => item.id), ["tool-call"]);
});

test("denied approvals keep only a compact decision marker", () => {
  const request: DisplayItem = {
    id: "approval-request",
    sequence: 2,
    type: "approval_request",
    approval: { id: "approval-1", pending: [{ tool_call_id: "call-1" }] },
    created_at: new Date(0).toISOString(),
  };
  const denied: DisplayItem = {
    id: "approval-decision",
    sequence: 3,
    type: "approval_decision",
    approval: { id: "approval-1", decisions: [{ tool_call_id: "call-1", approved: false }] },
    created_at: new Date(0).toISOString(),
  };

  assert.deepEqual(visibleDisplayItems([request, denied]).map((item) => item.id), ["approval-decision"]);
});

test("resolved questions replace their pending form with a compact marker", () => {
  const request: DisplayItem = {
    id: "question-request", sequence: 1, type: "interaction_request", created_at: "now",
    interaction: { id: "interaction-1", kind: "user_input", status: "pending", turn_id: "turn-1", questions: [{ id: "mode", question: "Choose" }] },
  };
  const response: DisplayItem = {
    id: "question-response", sequence: 2, type: "interaction_response", created_at: "now",
    interaction: { id: "interaction-1", kind: "user_input", status: "resolved", turn_id: "turn-1", answers: { mode: ["Safe"] } },
  };
  assert.deepEqual(visibleDisplayItems([request, response]).map((item) => item.id), ["question-response"]);
});

test("tool results pair across assistant items, across pause, but not across turns", () => {
  const call = assistant("call-item", 2, [
    { type: "tool_call", tool_call: { id: "call-1", name: "shell", arguments: "{}" } },
  ]);
  const result = assistant("result-item", 4, [
    { type: "tool_result", tool_result: { tool_call_id: "call-1", text: "ok" } },
  ]);
  const reusedResult = assistant("reused-result", 8, [
    { type: "tool_result", tool_result: { tool_call_id: "call-1", text: "wrong turn" } },
  ]);
  const projection = buildToolRenderProjection([
    turn("turn_started", 1),
    call,
    turn("turn_paused", 3),
    result,
    turn("turn_completed", 5),
    turn("turn_started", 6),
    reusedResult,
  ]);

  assert.equal(projection.resultsByCall.get(contentLocation(call.id, 0))?.text, "ok");
  assert.equal(projection.consumedResults.has(contentLocation(result.id, 0)), true);
  assert.equal(hasVisibleAssistantContent(result, projection), false);
  assert.equal(hasVisibleAssistantContent(call, projection), true);
  assert.equal(projection.consumedResults.has(contentLocation(reusedResult.id, 0)), false);
});

test("a generated image is visible assistant content", () => {
  const item = assistant("generated-image", 1, [{
    type: "image",
    image: {
      url: "/sessions/session-1/images/generated.png",
      media_type: "image/png",
      width: 1024,
      height: 1024,
    },
  }]);

  assert.equal(hasVisibleAssistantContent(item, buildToolRenderProjection([item])), true);
});

test("live tool progress attaches to its shell call and is removed by the final result", () => {
  const call = assistant("call-item", 2, [
    { type: "tool_call", tool_call: { id: "call-1", name: "shell", arguments: "{\"command\":\"go test ./...\"}" } },
  ]);
  const previews = appendDisplayDelta([], {
    item_id: "tool-progress:call-1",
    role: "assistant",
    part_type: "tool_progress",
    delta: "building...\n",
    tool_call_id: "call-1",
    tool_name: "shell",
  }, []);
  const projection = buildToolRenderProjection([turn("turn_started", 1), call, ...ephemeralDisplayItems(previews)]);
  assert.equal(projection.progressByCall.get("call-1"), "building...\n");
  assert.equal(latestPendingToolCall([turn("turn_started", 1), call], "shell")?.id, "call-1");

  const result = assistant("result-item", 3, [
    { type: "tool_result", tool_result: { tool_call_id: "call-1", tool_name: "shell", text: "ok" } },
  ]);
  assert.deepEqual(reconcileDisplayPreviews(previews, result), []);
  assert.equal(latestPendingToolCall([turn("turn_started", 1), call, result], "shell"), null);
});

test("historical and active consecutive tool calls form separate folded activity groups", () => {
  const items = [
    turn("turn_started", 1),
    assistant("call-1", 2, [{ type: "tool_call", tool_call: { id: "call-1", name: "read_file" } }]),
    assistant("result-1", 3, [{ type: "tool_result", tool_result: { tool_call_id: "call-1" } }]),
    assistant("reasoning-between", 3.5, [{ type: "reasoning", text: "next tool" }]),
    assistant("call-2", 4, [{ type: "tool_call", tool_call: { id: "call-2", name: "shell" } }]),
    assistant("result-2", 5, [{ type: "tool_result", tool_result: { tool_call_id: "call-2" } }]),
    turn("turn_started", 10),
    assistant("active-call-1", 11, [{ type: "tool_call", tool_call: { id: "active-1", name: "read_file" } }]),
    assistant("active-call-2", 12, [{ type: "tool_call", tool_call: { id: "active-2", name: "shell" } }]),
  ];
  const groups = groupTimelineItems(items, 10);
  assert.equal(groups[1]?.kind, "tools");
  assert.equal(groups[1]?.kind === "tools" ? groups[1].active : true, false);
  assert.deepEqual(groups[1]?.kind === "tools" ? groups[1].items.map((item) => item.id) : [], ["call-1", "result-1", "reasoning-between", "call-2", "result-2"]);
  assert.equal(groups[3]?.kind, "tools");
  assert.deepEqual(groups[3]?.kind === "tools" ? groups[3].items.map((item) => item.id) : [], ["active-call-1", "active-call-2"]);
  assert.equal(groups[3]?.kind === "tools" ? groups[3].active : false, true);
});

test("completed activity and the pending call share the open active group", () => {
  const items = [
    turn("turn_started", 10),
    assistant("active-call-1", 11, [{ type: "tool_call", tool_call: { id: "active-1", name: "read_file" } }]),
    assistant("active-result-1", 12, [{ type: "tool_result", tool_result: { tool_call_id: "active-1" } }]),
    assistant("active-reasoning", 13, [{ type: "reasoning", text: "continue" }]),
    assistant("active-call-2", 14, [{ type: "tool_call", tool_call: { id: "active-2", name: "shell" } }]),
    assistant("active-result-2", 15, [{ type: "tool_result", tool_result: { tool_call_id: "active-2" } }]),
    assistant("pending-call", 16, [{ type: "tool_call", tool_call: { id: "pending", name: "shell" } }]),
  ];
  const groups = groupTimelineItems(items, 10);
  assert.equal(groups[1]?.kind, "tools");
  assert.equal(groups[1]?.kind === "tools" ? groups[1].active : false, true);
  assert.deepEqual(groups[1]?.kind === "tools" ? groups[1].items.map((item) => item.id) : [], [
    "active-call-1",
    "active-result-1",
    "active-reasoning",
    "active-call-2",
    "active-result-2",
    "pending-call",
  ]);
});

test("the current activity group stays open until assistant text closes it", () => {
  const activeItems = [
    turn("turn_started", 10),
    assistant("active-reasoning", 11, [{ type: "reasoning", text: "inspect" }]),
    assistant("active-call", 12, [{ type: "tool_call", tool_call: { id: "active", name: "shell" } }]),
  ];
  const activeGroups = groupTimelineItems(activeItems, 10);
  assert.equal(activeGroups[1]?.kind, "tools");
  assert.equal(activeGroups[1]?.kind === "tools" ? activeGroups[1].active : false, true);

  const closedGroups = groupTimelineItems([
    ...activeItems,
    assistant("active-result", 13, [{ type: "tool_result", tool_result: { tool_call_id: "active" } }]),
    assistant("answer", 14, [{ type: "text", text: "done" }]),
  ], 10);
  assert.equal(closedGroups[1]?.kind, "tools");
  assert.equal(closedGroups[1]?.kind === "tools" ? closedGroups[1].active : true, false);
});

test("a pending approval keeps the preceding active tool group open", () => {
  const items: DisplayItem[] = [
    turn("turn_started", 10),
    assistant("completed-call", 11, [{ type: "tool_call", tool_call: { id: "call-1", name: "read_file" } }]),
    assistant("completed-result", 12, [{ type: "tool_result", tool_result: { tool_call_id: "call-1" } }]),
    assistant("pending-call", 13, [{ type: "tool_call", tool_call: { id: "call-2", name: "shell" } }]),
    {
      id: "approval-request",
      sequence: 14,
      type: "approval_request",
      approval: { id: "approval-1", pending: [{ tool_call_id: "call-2" }] },
      created_at: new Date(0).toISOString(),
    },
  ];

  const groups = groupTimelineItems(items, 10);
  assert.equal(groups[1]?.kind, "tools");
  assert.equal(groups[1]?.kind === "tools" ? groups[1].active : false, true);
  assert.deepEqual(groups[1]?.kind === "tools" ? groups[1].items.map((item) => item.id) : [], [
    "completed-call",
    "completed-result",
    "pending-call",
  ]);
  assert.equal(groups[2]?.kind, "item");
});

test("only unresolved human requests from the current open turn era are actionable", () => {
  const items: DisplayItem[] = [
    { ...turn("turn_started", 1), turn: { id: "old-turn" } },
    {
      id: "stale-approval", sequence: 2, type: "approval_request", created_at: "now",
      approval: { id: "approval-old", turn_id: "old-turn", pending: [{ tool_call_id: "old-call" }] },
    },
    { ...turn("turn_interrupted", 3), turn: { id: "old-turn" } },
    { ...turn("turn_started", 4), turn: { id: "root-turn" } },
    {
      id: "current-approval", sequence: 5, type: "approval_request", created_at: "now",
      approval: { id: "approval-current", turn_id: "child-turn", pending: [{ tool_call_id: "child-call" }] },
    },
    {
      id: "current-interaction", sequence: 6, type: "interaction_request", created_at: "now",
      interaction: { id: "interaction-current", kind: "user_input", status: "pending", turn_id: "other-child-turn", questions: [] },
    },
  ];

  const pending = pendingHumanRequestIDs(items);
  assert.deepEqual([...pending.approvals], ["approval-current"]);
  assert.deepEqual([...pending.interactions], ["interaction-current"]);

  const resolved = pendingHumanRequestIDs([...items, {
    id: "current-decision", sequence: 7, type: "approval_decision", created_at: "now",
    approval: { id: "approval-current", turn_id: "child-turn", decisions: [{ tool_call_id: "child-call", approved: false }] },
  }]);
  assert.deepEqual([...resolved.approvals], []);
  assert.deepEqual([...resolved.interactions], ["interaction-current"]);
});

test("consecutive reasoning items become one collapsed timeline group", () => {
  const groups = groupTimelineItems([
    assistant("reasoning-1", 1, [{ type: "reasoning", text: "first" }]),
    assistant("reasoning-2", 2, [{ type: "reasoning", text: "second" }]),
    assistant("answer", 3, [{ type: "text", text: "done" }]),
  ]);
  assert.equal(groups[0]?.kind, "reasoning");
  assert.deepEqual(groups[0]?.kind === "reasoning" ? groups[0].items.map((item) => item.id) : [], ["reasoning-1", "reasoning-2"]);
  assert.equal(groups[1]?.kind, "item");
});

test("subagent items stay out of the parent timeline without splitting activity groups", () => {
  const child: DisplayItem = {
    ...assistant("child-progress", 2, [{ type: "text", text: "reviewing" }]),
    subagent: { tool_call_id: "spawn-1", name: "reviewer", status: "running" },
  };
  const visible = visibleDisplayItems([
    assistant("reasoning-1", 1, [{ type: "reasoning", text: "first" }]),
    child,
    assistant("reasoning-2", 3, [{ type: "reasoning", text: "second" }]),
  ]);
  assert.deepEqual(visible.map((item) => item.id), ["reasoning-1", "reasoning-2"]);
  const groups = groupTimelineItems(visible);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0]?.kind === "reasoning" ? groups[0].items.map((item) => item.id) : [], ["reasoning-1", "reasoning-2"]);
});

test("reasoning nested in a historical tool group remains independently collapsible", () => {
  const groups = groupReasoningItems([
    assistant("call-1", 1, [{ type: "tool_call", tool_call: { id: "call-1", name: "read_file" } }]),
    assistant("reasoning-1", 2, [{ type: "reasoning", text: "first" }]),
    assistant("reasoning-2", 3, [{ type: "reasoning", text: "second" }]),
    assistant("call-2", 4, [{ type: "tool_call", tool_call: { id: "call-2", name: "shell" } }]),
  ]);
  assert.deepEqual(groups.map((group) => group.kind), ["item", "reasoning", "item"]);
  assert.deepEqual(groups[1]?.kind === "reasoning" ? groups[1].items.map((item) => item.id) : [], ["reasoning-1", "reasoning-2"]);
});

function delta(itemId: string, text: string) {
  return { item_id: itemId, role: "assistant" as const, part_type: "text" as const, delta: text };
}

function assistant(id: string, sequence: number, content: NonNullable<DisplayItem["content"]>): DisplayItem {
  return { id, sequence, type: "assistant_message", role: "assistant", content, created_at: new Date(0).toISOString() };
}

function turn(type: "turn_started" | "turn_paused" | "turn_completed" | "turn_interrupted", sequence: number): DisplayItem {
  return { id: `${type}-${sequence}`, sequence, type, created_at: new Date(0).toISOString() };
}


test("failed turns remain visible with their error and replayed terminal events are deduplicated", () => {
  const failed: DisplayItem = {
    id: "failed", sequence: 2, type: "turn_failed",
    turn: { id: "turn-1", status: "failed" },
    error: "Selected model is at capacity. Please try a different model.",
    created_at: new Date(0).toISOString(),
  };
  const visible = visibleDisplayItems([
    turn("turn_started", 1), failed,
    { ...failed, id: "synced-failed", sequence: 3 },
    { ...failed, id: "retry-failed", sequence: 4, turn: { id: "turn-2", status: "failed" } },
    turn("turn_completed", 5), turn("turn_interrupted", 6),
  ]);
  assert.deepEqual(visible.map((item) => item.id), ["turn_started-1", "failed", "retry-failed"]);
  assert.equal(visible[1].error, failed.error);
  assert.equal(groupTimelineItems(visible).filter((group) => group.kind === "item").length, 3);
});

test("a failed turn without an error or turn ID is still visible", () => {
  const failed: DisplayItem = { id: "failure", sequence: 1, type: "turn_failed", created_at: new Date(0).toISOString() };
  assert.deepEqual(visibleDisplayItems([failed]), [failed]);
});


test("a failed terminal does not repeat the same error already shown in its turn", () => {
  const error: DisplayItem = { id: "error", sequence: 2, type: "error", error: "Provider unavailable", created_at: new Date(0).toISOString() };
  const failed: DisplayItem = { ...error, id: "failed", sequence: 3, type: "turn_failed", turn: { id: "a" } };
  assert.deepEqual(visibleDisplayItems([turn("turn_started", 1), error, failed]).map((item) => item.id), ["turn_started-1", "error"]);
  assert.equal(visibleDisplayItems([error, { ...failed, error: "Different error" }]).length, 2);
  assert.deepEqual(visibleDisplayItems([error, turn("turn_started", 4), { ...failed, sequence: 5 }]).map((item) => item.id), ["error", "turn_started-4", "failed"]);
});

test("a durable push removes the optimistic prompt before the delayed send response arrives", () => {
  const local = optimisticPromptDisplayItem({ id: "optimistic-prompt-request", text: "same text", steering: false, createdAt: new Date(0).toISOString() });
  const durable = { ...local, sequence: 10 };
  assert.deepEqual(reconcileOptimisticSteering([local], [durable]), []);
  assert.equal(acknowledgeOptimisticPrompt(local, {
    id: local.id, sequence: 10, type: "message", text: "same text", created_at: local.created_at,
  }, [durable]), null);
  const repeatedPrompt = { ...local, id: "optimistic-prompt-another-request" };
  assert.deepEqual(reconcileOptimisticSteering([local, repeatedPrompt], [durable]), [repeatedPrompt]);
  assert.deepEqual(reconcileOptimisticSteering([local], [{ ...durable, type: "steering_message" }]), []);
});

test("completion notification remains outside collapsed following commands", () => {
  const notification = assistant("callback", 1, [{ type: "tool_call", tool_call: { id: "callback", name: "zotigo.watch_session" } }]);
  const receipt = assistant("receipt", 2, [{ type: "tool_result", tool_result: { tool_call_id: "callback", json: { trigger_id: "cb_1" } } }]);
  const commands = Array.from({ length: 5 }, (_, i) => assistant(`command-${i}`, i + 3, [
    { type: "tool_call", tool_call: { id: `shell-${i}`, name: "shell" } },
    { type: "tool_result", tool_result: { tool_call_id: `shell-${i}`, text: "ok" } },
  ]));
  const groups = groupTimelineItems([notification, receipt, ...commands]);
  assert.deepEqual(groups.map(group => group.kind), ["item", "item", "tools"]);
  const tools = groups[2];
  assert.equal(tools.kind, "tools");
  if (tools.kind === "tools") {
    assert.equal(tools.active, false);
    assert.deepEqual(tools.items, commands);
    const projection = buildToolRenderProjection([notification, receipt, ...commands]);
    assert.deepEqual(projection.resultsByCall.get(contentLocation("callback", 0))?.json, { trigger_id: "cb_1" });
  }
});

test("late tool_result after turn_completed overrides provisional background_running result", () => {
  const items = [
    assistant("call-1", 1, [{ type: "tool_call", tool_call: { id: "exec-1", name: "shell" } }]),
    assistant("bg-res", 2, [{ type: "tool_result", tool_result: { tool_call_id: "exec-1", tool_name: "shell", text: "Running in background", json: { status: "background_running", process_id: "4200" } } }]),
    { id: "turn-done", sequence: 3, type: "turn_completed" as const, created_at: "2026-12-02T00:00:00Z" },
    assistant("late-res", 4, [{ type: "tool_result", tool_result: { tool_call_id: "exec-1", tool_name: "shell", text: "WATCHER_DONE", json: { status: "completed", exit_code: 0 } } }]),
  ];
  const projection = buildToolRenderProjection(items);
  const resolved = projection.resultsByCall.get(contentLocation("call-1", 0));
  assert.equal(resolved?.text, "WATCHER_DONE");
  assert.equal(projection.consumedResults.has(contentLocation("late-res", 0)), true);
});

test("a provisional exit-status-unknown result is replaced by later running and real results", () => {
  const result = (id: string, sequence: number, text: string, json: Record<string, unknown>) =>
    assistant(id, sequence, [{ type: "tool_result", tool_result: { tool_call_id: "exec-2", tool_name: "shell", text, json } }]);
  const items = [
    assistant("call-2", 1, [{ type: "tool_call", tool_call: { id: "exec-2", name: "shell" } }]),
    result("unknown", 2, "Exit status not received", { status: "exit_status_unknown" }),
    { id: "turn-done", sequence: 3, type: "turn_completed" as const, created_at: "2026-12-02T00:00:00Z" },
    result("running", 4, "Running in background", { status: "background_running", process_id: "77" }),
  ];
  const call = contentLocation("call-2", 0);
  assert.equal(buildToolRenderProjection(items).resultsByCall.get(call)?.text, "Running in background");
  const done = [...items, result("done", 5, "done", { status: "completed", exit_code: 0 })];
  const projection = buildToolRenderProjection(done);
  assert.equal(projection.resultsByCall.get(call)?.text, "done");
  assert.equal(projection.consumedResults.has(contentLocation("running", 0)), true);
  assert.equal(projection.consumedResults.has(contentLocation("done", 0)), true);
  const partial = buildToolRenderProjection(done.slice(1));
  assert.equal(partial.resultsByCall.get("unknown:0")?.text, "done");
  assert.deepEqual([...partial.previousTurnResults], ["running:0", "done:0"]);
  assert.deepEqual([...partial.consumedResults], ["running:0", "done:0"]);
  assert.equal(projection.resultsByCall.has("unknown:0"), false);
});

test("tool activity stays scoped when parent and reviewers reuse a call ID", () => {
  const call = assistant("parent", 1, [{ type: "tool_call", tool_call: { id: "call_0", name: "shell" } }]);
  const child = { ...assistant("child", 2, [{ type: "tool_result", tool_result: { tool_call_id: "call_0", text: "ok" } }]),
    subagent: { tool_call_id: "review-1" } };
  const blocks = appendDisplayDeltas([], ["parent", "review-1", "review-2"].map(id => ({
    item_id: id, role: "assistant" as const, part_type: "tool_progress" as const, delta: "test",
    tool_call_id: "call_0", subagent: id === "parent" ? undefined : { tool_call_id: id },
  })), []);
  assert.deepEqual(reconcileDisplayPreviews(blocks, child).map(block => block.id), ["parent", "review-2"]);
  assert.equal(latestPendingToolCall([call, child])?.name, "shell");
});

test("late activities are inserted only once before the authoritative terminal", () => {
  const turn = { id: "corrected" };
  const interrupted: DisplayItem = { id: "interrupted", sequence: 1, type: "turn_interrupted", turn, created_at: "now" };
  const completed: DisplayItem = { ...interrupted, type: "turn_completed", id: "completed", sequence: 2 };
  const call = { ...assistant("web", 3, [{ type: "tool_call", tool_call: { id: "web", name: "codex.webSearch" } }]), turn };
  const result = { ...assistant("result", 4, [{ type: "tool_result", tool_result: { tool_call_id: "web" } }]), turn };
  assert.deepEqual(orderLateTurnItems([interrupted, completed, call, result]).map(i => i.id), ["web", "result", "completed"]);
});

test("parallel Codex activities follow the live turn or child round independently", () => {
  const calls = ["a", "b"].map((id, i) => assistant(id, i + 1, [
    { type: "tool_call", tool_call: { id, name: "codex.webSearch", codex_activity: true } },
  ]));
  const result = assistant("result", 3, [{ type: "tool_result", tool_result: { tool_call_id: "b" } }]);
  assert.deepEqual([...buildToolRenderProjection(calls, true).runningActivities], ["a:0", "b:0"]);
  assert.deepEqual([...buildToolRenderProjection([...calls, result], true).runningActivities], ["a:0"]);
  assert.equal(buildToolRenderProjection(calls, false).runningActivities.size, 0);
  const boundary: DisplayItem = { id: "end", sequence: 4, type: "turn_interrupted", created_at: "now" };
  assert.equal(buildToolRenderProjection([...calls, boundary], true).runningActivities.size, 0);
});

test("late Codex calls and results stay out of the current group until their turn loads", () => {
  const old = { id: "previous" };
  const current = { id: "current" };
  const start = { ...turn("turn_started", 10), turn: current };
  const shell = assistant("shell", 11, [{ type: "tool_call", tool_call: { id: "shell", name: "shell" } }]);
  const call = { ...assistant("wait", 12, [
    { type: "tool_call", tool_call: { id: "wait", name: "codex.sleep", codex_activity: true } },
  ]), turn: old };
  const result = { ...assistant("done", 13, [
    { type: "tool_result", tool_result: { tool_call_id: "wait", tool_name: "codex.sleep" } },
  ]), turn: old };
  const live = { ...call, id: "live", sequence: 14, turn: current,
    content: [{ type: "tool_call", tool_call: { id: "live", name: "codex.sleep", codex_activity: true } }] };
  // A whole page of synced activities can precede the first loaded boundary.
  assert.deepEqual(orderLateTurnItems([shell, call, result]), [shell]);
  assert.equal(hasUnresolvedTurnItems([shell, call, result]), true);
  const tail = [start, shell, call, result, live];
  assert.deepEqual(orderLateTurnItems(tail), [start, shell, live]);
  assert.deepEqual(orderLateTurnItems([start, shell, result]), [start, shell]);
  assert.equal(hasUnresolvedTurnItems(tail), false);

  const end = { ...turn("turn_completed", 8), turn: old };
  const restored = orderLateTurnItems([end, ...tail]);
  assert.deepEqual(restored, [call, result, end, start, shell, live]);
  const projection = buildToolRenderProjection(restored, true);
  assert.equal(projection.resultsByCall.get("wait:0")?.tool_call_id, "wait");
  assert.deepEqual([...projection.runningActivities], ["live:0"]);
  assert.equal(hasUnresolvedTurnItems([end, ...tail]), false);
});

test("backfill recovers the latest turn without chasing the partial turn at each page edge", () => {
  const firstEnd = { ...turn("turn_completed", 5), turn: { id: "earlier" } };
  const start = { ...turn("turn_started", 6), turn: { id: "latest" } };
  const end = { ...turn("turn_completed", 9), turn: start.turn };
  const answer = { ...assistant("reply", 8, [{ type: "text", text: "answer" }]), turn: start.turn };
  assert.equal(hasUnresolvedTurnItems([answer]), true);
  assert.equal(hasUnresolvedTurnItems([answer, end]), true);
  assert.equal(hasUnresolvedTurnItems([firstEnd, start, answer]), false);
  assert.equal(hasUnresolvedTurnItems([firstEnd, start, answer, end]), false);
});

test("a terminal correction keeps the original position and does not close another live turn", () => {
  const a = { id: "a" }, b = { id: "b" };
  const original = [{ ...turn("turn_started", 1), turn: a }, { ...turn("turn_interrupted", 2), turn: a }];
  const start = { ...turn("turn_started", 10), turn: b };
  const approval: DisplayItem = { id: "approve", sequence: 11, type: "approval_request", created_at: "now",
    approval: { id: "id", turn_id: b.id, pending: [{ tool_call_id: "run" }] } };
  const correction = { ...turn("turn_completed", 16), turn: a, id: "codex-turn-finished-a-completed" };
  const late = [
    { ...assistant("web", 12, [{ type: "tool_call", tool_call: { id: "web", name: "codex.webSearch", codex_activity: true } }]), turn: a },
    { ...assistant("result", 13, [{ type: "tool_result", tool_result: { tool_call_id: "web" } }]), turn: a },
    { ...assistant("reason", 14, [{ type: "reasoning", text: "old" }]), turn: a },
  ];
  const compacted: DisplayItem = { id: "compact", type: "context_compacted", turn: a, sequence: 15, created_at: "now" };
  const tail = [start, approval, ...late, compacted, correction];
  assert.equal(hasUnresolvedTurnItems(tail), false);
  assert.deepEqual(orderLateTurnItems(tail), [start, approval]);
  assert.equal(openTurnStart(tail), start);
  assert.deepEqual([...pendingHumanRequestIDs(tail).approvals], ["id"]);
  const full = orderLateTurnItems([...original, ...tail]);
  assert.deepEqual(full.map(i => i.id), [original[0].id, "web", "result", "reason", "compact", correction.id, start.id, "approve"]);
  assert.equal(buildToolRenderProjection(full, true).resultsByCall.get("web:0")?.tool_call_id, "web");
  assert.deepEqual(orderLateTurnItems([correction]), []);
});
