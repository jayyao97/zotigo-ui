/** Explicit opt-in: ZOTIGO_MOBILE_TEST_DAEMON=/absolute/path/zotigod pnpm --filter @zotigo/mobile exec tsx --test tests/daemon.integration.ts
 * Starts only a fresh child daemon; never accepts a user daemon URL. No worker is started.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdtemp, mkdir, writeFile, rm, truncate } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { ApiError, DaemonClient } from "../src/core/client";

const binary = process.env.ZOTIGO_MOBILE_TEST_DAEMON;
test(
  "mobile public client interoperates with isolated real daemon",
  { skip: !binary, timeout: 45000 },
  async () => {
    assert.ok(
      binary && path.isAbsolute(binary),
      "Supply an absolute daemon binary path.",
    );
    await access(binary);
    const root = await mkdtemp(
      path.join(tmpdir(), "zotigo-mobile-integration-"),
    );
    const home = path.join(root, "home");
    const source = path.join(root, "source");
    const config = path.join(home, ".zotigo");
    await mkdir(config, { recursive: true });
    await writeFile(path.join(config, "config.yaml"), JSON.stringify({
      default_profile: "local",
      profiles: { local: { provider: "openai", model: "fixture", api_key: "fixture", base_url: "http://127.0.0.1:1/v1" } },
    }));
    await mkdir(source);
    await writeFile(path.join(source, "sample.txt"), "original\n");
    const token = randomBytes(32).toString("hex");
    const tokenPath = path.join(root, "token");
    await writeFile(tokenPath, token, { mode: 0o600 });
    const probe = createServer();
    probe.listen(0, "127.0.0.1");
    await once(probe, "listening");
    const address = probe.address();
    assert.ok(address && typeof address !== "string");
    const port = address.port;
    await new Promise<void>((resolve, reject) =>
      probe.close((error) => (error ? reject(error) : resolve())),
    );
    // Child-only environment: never modify the developer shell's HOME or import credentials/config.
    const child = spawn(
      binary,
      ["--addr", `127.0.0.1:${port}`, "--auth-token-file", tokenPath],
      {
        cwd: root,
        env: {
          NODE_ENV: "test",
          PATH: "/usr/bin:/bin",
          HOME: home,
          XDG_CONFIG_HOME: path.join(root, "config"),
          XDG_CACHE_HOME: path.join(root, "cache"),
          XDG_DATA_HOME: path.join(root, "data"),
          CODEX_HOME: path.join(root, "codex"),
        },
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    let log = "";
    child.stderr.on("data", (chunk) => {
      log = (log + String(chunk)).slice(-10000);
    });
    const client = new DaemonClient(
      {
        id: "integration",
        name: "Temporary test daemon",
        baseUrl: `http://127.0.0.1:${port}`,
        token,
      },
      fetch,
    );
    try {
      let ready = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        if (child.exitCode !== null)
          throw new Error(`Isolated daemon exited: ${log}`);
        try {
          const health = (await client.health()) as {
            status: string;
            process_id?: string;
          };
          assert.equal(
            health.process_id,
            String(child.pid),
            "Refuse to test a daemon not spawned by this harness.",
          );
          assert.equal(health.status, "ok");
          ready = true;
          break;
        } catch (error) {
          if (error instanceof assert.AssertionError) throw error;
          await delay(100);
        }
      }
      assert.ok(ready, `Daemon did not become ready: ${log}`);
      const anonymous = new DaemonClient(
        { ...client.connection, token: "" },
        fetch,
      );
      await assert.rejects(
        anonymous.projects(),
        (error: unknown) => error instanceof ApiError && error.status === 401,
      );
      await assert.rejects(anonymous.modelFavorites(), (error: unknown) => error instanceof ApiError && error.status === 401);
      anonymous.dispose();
      const other = new DaemonClient({ ...client.connection, id: "second-device" }, fetch);
      const codex = { agent: "codex", model: "test", reasoningEffort: "high" } as const;
      const profile = { agent: "zotigo", profile: "project" } as const;
      try {
        assert.deepEqual(await client.modelFavorites(), []);
        await client.modelFavorites({ action: "add", items: [codex] });
        assert.deepEqual(await other.modelFavorites({ action: "add", items: [profile] }), [codex, profile]);
        await other.modelFavorites({ action: "remove", items: [codex] });
        assert.deepEqual(await client.modelFavorites(), [profile]);
        assert.deepEqual(await client.modelFavorites({ action: "add", items: [codex] }), [profile, codex]);
      } finally {
        other.dispose();
      }
      assert.deepEqual(await client.projects(), []);
      const project = await client.createProject("Mobile integration");
      assert.equal(
        (await client.renameProject(project.id, "Renamed integration")).name,
        "Renamed integration",
      );
      const inspection = await client.inspectSource(source);
      assert.equal(inspection.kind, "folder");
      const registered = await client.addSource(
        project.id,
        inspection.canonical_path,
        "reference",
      );
      assert.equal(
        (await client.project(project.id)).sources[0]?.id,
        registered.id,
      );
      const folders = await client.listDirectory(root, undefined, true);
      assert.ok(folders.entries.some((entry) => entry.path === source));
      const workspace = await client.createWorkspace(project.id, "Workspace", [
        { source_id: registered.id, mode: "reference" },
      ]);
      assert.ok(
        (await client.workspaces(project.id)).some(
          (item) => item.id === workspace.id,
        ),
      );
      assert.equal(
        (await client.renameWorkspace(workspace.id, "Renamed workspace")).title,
        "Renamed workspace",
      );
      assert.equal(
        (await client.workspaceSources(workspace.id))[0]?.source.id,
        registered.id,
      );
      const listing = await client.listDirectory(source);
      assert.ok(listing.entries.some((entry) => entry.name === "sample.txt"));
      const opened = await client.openFile(path.join(source, "sample.txt"));
      assert.equal(opened.kind, "text");
      if (opened.kind !== "text") throw new Error("Expected text snapshot");
      const mov = Buffer.from("0000001466747970717420200000000071742020", "hex");
      const videoPath = path.join(source, "recording.MOV");
      await writeFile(videoPath, mov);
      const videoPreview = await client.openFile(videoPath);
      assert.equal(videoPreview.kind, "video");
      if (videoPreview.kind !== "video") throw new Error("Expected video snapshot");
      assert.equal(videoPreview.file.mediaType, "video/quicktime");
      assert.equal(videoPreview.file.dataBase64, mov.toString("base64"));
      // Exercise the streaming contract over real HTTP without allocating a
      // 512 MiB fixture or reading a full response into memory.
      await truncate(videoPath, 512 << 20);
      const streaming = new DaemonClient(client.connection, fetch, async () => {
        throw new Error("Unexpected upload");
      });
      const metadata = await streaming.openFile(videoPath);
      assert.equal(metadata.kind, "videoStream");
      if (metadata.kind !== "videoStream") throw new Error("Expected a stream");
      assert.equal(metadata.file.sizeBytes, 512 << 20);
      const { url, headers } = streaming.videoRequest(metadata.file, undefined, false);
      headers.set("Range", "bytes=4-7");
      const clip = await fetch(url, { headers });
      assert.equal(clip.status, 206);
      assert.equal(clip.headers.get("Content-Range"), "bytes 4-7/536870912");
      assert.equal(await clip.text(), "ftyp");
      headers.set("Range", "bytes=536870911-536870911");
      const last = await fetch(url, { headers });
      assert.equal(last.status, 206);
      assert.equal((await last.arrayBuffer()).byteLength, 1);
      streaming.dispose();
      const baseline = opened.file;
      const saved = await client.saveFile({
        path: baseline.path,
        content: "mobile edit\n",
        expectedMtimeMs: baseline.mtimeMs,
        expectedContentRevision: baseline.contentRevision,
      });
      assert.equal(saved.content, "mobile edit\n");
      await assert.rejects(
        client.saveFile({
          path: baseline.path,
          content: "stale edit",
          expectedMtimeMs: baseline.mtimeMs,
          expectedContentRevision: baseline.contentRevision,
        }),
        (error: unknown) => error instanceof ApiError && error.status === 409,
      );
      assert.deepEqual(await client.catalog(), []);
      // A stale client-side ID must disappear when the daemon filters activity.
      const activity = await client.activitySessions([{
        organization: null,
        availability: "ready",
        runtime: { id: "sess_removed", state: "paused", working: false, live: false, created_at: new Date().toISOString() },
      }], "pinned");
      assert.deepEqual(activity, { sessions: [], supported: true });
      const preview = await client.archivePreview(workspace.id);
      assert.equal(preview.workspace_id, workspace.id);
      assert.equal(
        (await client.archiveWorkspace(workspace.id)).status,
        "archived",
      );
      const archived = (await client.listArchives()).find(item => item.kind === "workspace" && item.id === workspace.id);
      assert.ok(archived);
      assert.equal(archived.project_name, "Renamed integration");
      await client.restoreArchive(archived);
      assert.deepEqual(await client.listArchives(), []);
      await client.archiveWorkspace(workspace.id);
      await client.removeSource(project.id, registered.id);
      assert.equal((await client.project(project.id)).sources.length, 0);

      // Opening Main Agent provisions a session with no display items.
      // The daemon rejects after=0 even though a fresh subscription is valid.
      await client.changeMainSettings({ enabled: true });
      const main = await client.openMainAgent();
      assert.equal(main, "sess_main_agent");
      assert.deepEqual((await client.items(main)).items, []);
      const catalog = await client.catalog();
      assert.ok(catalog.some(entry => entry.runtime?.id === main));
      assert.deepEqual((await client.activitySessions(catalog, "all")).sessions, []);
      const stream = await client.stream(main, 0, client.signal);
      try {
        assert.equal(stream.status, 200);
        assert.match(stream.headers.get("content-type") ?? "", /text\/event-stream/);
      } finally {
        await stream.body?.cancel();
      }
    } finally {
      client.dispose();
      if (child.exitCode === null) {
        child.kill("SIGTERM");
        await Promise.race([once(child, "exit"), delay(3000)]);
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGKILL");
          await once(child, "exit");
        }
      }
      await rm(root, { recursive: true, force: true });
    }
  },
);
