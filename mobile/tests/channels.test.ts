import { test } from "node:test";
import assert from "node:assert/strict";
import { DaemonClient } from "../src/core/client";

const connection = { id: "a", name: "Home", baseUrl: "https://home.test", token: "secret-a" };
const ok = (data: unknown) => Response.json({ code: "ok", data });

test("channel lists accept the daemon's null for an empty Go slice", async () => {
  // The Channels screen called .length/.find on these and crashed the app
  // when a device had no channel connections or conversations yet.
  const client = new DaemonClient(connection, async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === "/channels/connections") return ok({ connections: null });
    if (path === "/channels/conversations") return ok({ conversations: null });
    return ok({ messages: null });
  });
  assert.deepEqual(await client.connections(), []);
  assert.deepEqual(await client.channelConversations(), []);
  assert.deepEqual(await client.channelMessages("room"), []);
});
