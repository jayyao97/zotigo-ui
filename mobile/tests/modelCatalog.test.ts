import test from "node:test";
import assert from "node:assert/strict";
import { DaemonClient } from "../src/core/client";
import { handoffTarget } from "@zotigo/shared/runtimeSwitches";
const json = (data: unknown) => Response.json({ code: "ok", data });

test("mobile handoff checks capabilities and sends one approved request without automatic retry", async () => {
  const target = { agent: "zotigo", profile: "local" } as const;
  const calls: unknown[] = [];
  let supported = false;
  const client = new DaemonClient(
    { id: "h", name: "H", baseUrl: "https://h.test", token: "" },
    async (url, init) => {
      const path = new URL(url).pathname;
      if (path === "/health") return json({ features: supported ? ["runtime_handoff_choice"] : [] });
      calls.push([init?.method, path, JSON.parse(String(init?.body))]);
      if (path.endsWith("/preview")) return json({
        mode: "summary", visible_messages: 13, has_existing_summary: false, revision: "rev", operation_id: "op",
        source: { agent: "codex", model: "model", reasoning_effort: "high" }, target,
        source_label: "Codex", target_label: "Local",
      });
      if (path.endsWith("/cancel")) return json({ cancelled: true });
      return Response.json({ code: "handoff_changed", message: "handoff_changed: refresh" }, { status: 409 });
    },
  );
  assert.equal(await client.supportsRuntimeHandoff(), false);
  supported = true;
  assert.equal(await client.supportsRuntimeHandoff(), true);
  const approved = handoffTarget(await client.previewSessionRuntime("a", target), "existing_context");
  await assert.rejects(client.switchSessionRuntime("a", approved), /handoff_changed/);
  await client.cancelSessionRuntime("a", "op");
  assert.deepEqual(calls, [
    ["POST", "/sessions/a/runtime/preview", target], ["POST", "/sessions/a/runtime", approved],
    ["POST", "/sessions/a/runtime/cancel", { operation_id: "op" }],
  ]);
  client.dispose();
});

test("model catalog automatically prepares empty discovery, caches per connection and refreshes explicitly", async () => {
  let prepares = 0;
  const connection = {
    id: "home",
    name: "Home",
    baseUrl: "https://home.test",
    token: "",
  };
  const fetcher = async (url: string) =>
    json(
      url.endsWith("/prepare")
        ? { id: "codex", models: [{ id: `model-${++prepares}` }] }
        : { default_agent: "codex", agents: [{ id: "codex", models: [] }] },
    );
  const client = new DaemonClient(connection, fetcher);
  const [a, b] = await Promise.all([
    client.modelCatalog(),
    client.modelCatalog(),
  ]);
  assert.equal(a.agents[0].models?.[0].id, "model-1");
  assert.equal(b, a);
  assert.equal(
    (await client.modelCatalog()).agents[0].models?.[0].id,
    "model-1",
  );
  assert.equal(
    (await client.modelCatalog(true)).agents[0].models?.[0].id,
    "model-2",
  );
  const other = new DaemonClient({ ...connection, id: "work" }, fetcher);
  assert.equal(
    (await other.modelCatalog()).agents[0].models?.[0].id,
    "model-3",
  );
});
test("a failed model read can be retried without retaining a rejected cache", async () => {
  let fail = true;
  const client = new DaemonClient(
    { id: "h", name: "H", baseUrl: "https://h.test", token: "" },
    async () => {
      if (fail) throw new Error("offline");
      return json({
        default_agent: "zotigo",
        agents: [{ id: "zotigo" }],
      });
    },
  );
  await assert.rejects(client.modelCatalog(), /offline/);
  fail = false;
  assert.equal((await client.modelCatalog()).default_agent, "zotigo");
});

test("only offer runtime handoff for a workspace conversation on a capable daemon", async () => {
  const calls: string[] = [];
  let supported = false;
  const client = new DaemonClient(
    { id: "h", name: "H", baseUrl: "https://h.test", token: "" },
    async url => {
      const { pathname, searchParams } = new URL(url);
      calls.push(pathname);
      if (pathname === "/health") return json({ features: supported ? ["session_runtime_switch"] : [] });
      assert.equal(pathname, "/catalog/sessions");
      assert.equal(searchParams.get("page"), "true");
      assert.equal(searchParams.get("limit"), "1");
      assert.equal(searchParams.get("channel"), "none");
      const id = searchParams.get("ids");
      if (id === "missing") return json({ sessions: [] });
      return json({ sessions: [{ organization: {
        session_id: id === "other" ? "unrelated" : id,
        workspace_id: id === "scratch" ? null : "workspace",
      } }] });
    },
  );
  assert.equal(await client.supportsRuntimeSwitch("normal"), false);
  assert.deepEqual(calls, ["/health"]);
  supported = true;
  assert.equal(await client.supportsRuntimeSwitch("scratch"), false);
  assert.equal(await client.supportsRuntimeSwitch("missing"), false);
  assert.equal(await client.supportsRuntimeSwitch("other"), false);
  assert.equal(await client.supportsRuntimeSwitch("normal"), true);
  client.dispose();
});
