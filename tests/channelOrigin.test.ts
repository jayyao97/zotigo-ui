import assert from "node:assert/strict";
import test from "node:test";

import { displayOriginText, formatChannelOrigin } from "../shared/channelOrigin";
import type { RequestContext } from "../shared/zotigod";

test("formats trusted channel provenance without changing the message body", () => {
  assert.equal(formatChannelOrigin({
    source: "feishu",
    conversation_name: "Shadow Test",
    external_root_message_id: "om_root",
    external_thread_id: "omt_topic",
    actor: { id: "ou_owner", display_name: "姚填佳", role: "owner" },
  }), "Feishu · Shadow Test · 姚填佳 · Owner");
});

test("falls back to stable provider identifiers for unresolved members", () => {
  assert.equal(formatChannelOrigin({
    source: "feishu",
    external_conversation_id: "oc_test",
    actor: { id: "ou_member", role: "member" },
  }), "Feishu · oc_test · ou_member");
  assert.equal(formatChannelOrigin(undefined), undefined);
});

test("scheduled runs show only their instruction", () => {
  const context = { source: "schedule", conversation_name: "Standup", actor: { id: "sch_1", role: "automation" } } as RequestContext;
  const framed = "Scheduled task run. Framing.\n\nSchedule: Standup (sch_1)\nScheduled time: 2026-12-05T01:00:00Z\n\nInstruction:\nSummarize CI\n\nwith details";
  assert.equal(displayOriginText(context, framed), "Summarize CI\n\nwith details");
  assert.equal(displayOriginText(undefined, framed), framed);
});
