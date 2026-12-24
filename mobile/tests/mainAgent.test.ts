import assert from "node:assert/strict";
import { test } from "node:test";
import { mainQuery, mainUsageRows, mainUsageSum } from "@zotigo/shared/mainAgent";
import { DaemonClient } from "../src/core/client";

const connection = { id: "a", name: "Home", baseUrl: "https://home.test", token: "t" };
const ok = (data: unknown) => Response.json({ code: "ok", data });

test("task context uses one snapshot and falls back to session titles only on older hosts", async () => {
  for (const status of [200, 404, 405, 403]) {
    const paths: string[] = [];
    const client = new DaemonClient(connection, async address => {
      const path = new URL(address).pathname;
      paths.push(path);
      if (path === "/catalog/sessions") return ok({sessions: []});
      return status === 200 ? ok({sessions: [], workspaces: [{id: "w", title: "Client"}]}) : new Response("", {status});
    });
    const result = client.taskCatalog(new AbortController().signal);
    if (status === 403) await assert.rejects(result);
    else assert.equal((await result).workspaces.length, status === 200 ? 1 : 0);
    assert.deepEqual(paths, status === 404 || status === 405 ? ["/catalog/snapshot", "/catalog/sessions"] : ["/catalog/snapshot"]);
  }
});

test("reading settings and reports never provisions a conversation", async () => {
  const requests: string[] = [];
  const client = new DaemonClient(connection, async (address, init) => {
    const url = new URL(address);
    assert.equal(url.origin, connection.baseUrl);
    requests.push(init?.method + " " + url.pathname);
    if (url.pathname.endsWith("/settings")) {
      if (init?.method === "PATCH") assert.deepEqual(JSON.parse(String(init.body)), { enabled: true });
      return ok({ enabled: init?.method === "PATCH", initial_profile: "", current_profile: "",
        review_enabled: false, review_profile: "" });
    }
    if (init?.method === "POST") return ok({ session_id: "main" });
    assert.equal(url.searchParams.get("view"), "usage");
    assert.equal(url.searchParams.get("since"), mainQuery("usage", "2026-12-17").since);
    return ok({ view: "usage", events: [], turns: [{ id: "turn", status: "completed",
      generations: [{ stage: "main", model: "sample", calls: 2, failures: 0, missing: 1, duration_ms: 30,
        usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15, reasoning_tokens: 3 } }] }] });
  });
  assert.equal((await client.mainSettings()).enabled, false);
  assert.equal((await client.changeMainSettings({ enabled: true })).review_enabled, false);
  const rows = mainUsageRows(await client.mainOverview(mainQuery("usage", "2026-12-17")));
  assert.equal(mainUsageSum(rows, r => r.cost.usage?.total_tokens), "≥ 15");
  assert.equal(mainUsageSum(rows, r => r.cost.usage?.reasoning_tokens), "≥ 3");
  assert.equal(mainUsageSum(rows, r => r.cost.usage?.cache_read_input_tokens), "—");
  assert.deepEqual(requests, ["GET /main-agent/settings", "PATCH /main-agent/settings", "GET /main-agent"]);
  assert.equal(await client.openMainAgent(), "main");
  assert.equal(requests.at(-1), "POST /main-agent");
  client.dispose();
});

test("reject mismatched report windows and never replay a failed write", async () => {
  let attempts = 0;
  const client = new DaemonClient(connection, async (_, init) => {
    if (init?.method === "GET") return ok({ view: "board", events: [] });
    attempts++;
    throw new Error("offline");
  });
  await assert.rejects(client.mainOverview({ view: "attention" }));
  await assert.rejects(client.changeMainSettings({ review_enabled: true }));
  assert.equal(attempts, 1);
  client.dispose();
});

test("task decisions target the inspected revision and do not retry stale writes", async () => {
  const attempts: unknown[] = [];
  const client = new DaemonClient(connection, async (address, init) => {
    assert.equal(new URL(address).pathname, "/main-agent/task");
    assert.equal(init?.method, "POST");
    attempts.push(JSON.parse(String(init.body)));
    return Response.json({ code: "conflict", message: "Version changed" }, { status: 409 });
  });
  await assert.rejects(client.decideTask("task_release", 2, "close"));
  assert.deepEqual(attempts, [{ task_id: "task_release", task_version: 2, action: "close" }]);
  client.dispose();
});
