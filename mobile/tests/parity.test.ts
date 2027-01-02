import { test } from "node:test";
import assert from "node:assert/strict";
import { DaemonClient, ApiError } from "../src/core/client";
import {
  ComposerStore,
  emptyDraft,
  prepareAttachments,
  submissionAttempt,
  type ComposerState,
} from "../src/core/composer";
import { validateAttachments, attachmentPrompt, pickedVideo, validateAttachmentSizes, videoMediaType } from "../src/core/attachments";
import { localSearch, mergeHits } from "../src/core/conversationSearch";
import type { Storage } from "../src/core/hosts";
import type { DisplayItem } from "@zotigo/shared/zotigod";
const host = {
  id: "home",
  name: "Home",
  baseUrl: "https://home.test",
  token: "home-secret",
};
function memory(): Storage {
  const values = new Map<string, string>();
  return {
    get: async (k) => values.get(k) ?? null,
    set: async (k, v) => {
      values.set(k, v);
    },
    remove: async (k) => {
      values.delete(k);
    },
  };
}
const file = (name: string) => ({ name, data_base64: btoa("hello") });
test("queue attempts retain their mode, payload and ID across restart and settings changes", async () => {
  const draft = { ...emptyDraft(), text: "next turn" };
  const attempt = submissionAttempt({ draft }, "stable-id", false, "queue");
  const store = new ComposerStore(memory(), "home", "s");
  await store.write({ draft, attempt });
  const restored = await store.read();
  assert.deepEqual(submissionAttempt(restored, "other-id", true), attempt);
  const requests: string[] = [];
  const client = new DaemonClient(host, async (url, init) => {
    requests.push(url);
    assert.equal(
      new Headers(init?.headers).get("Authorization"),
      "Bearer home-secret",
    );
    assert.equal(JSON.parse(String(init?.body)).client_message_id, "stable-id");
    return Response.json({ code: "ok", data: {} });
  });
  await client.send("s/1", attempt, attempt.mode);
  assert.deepEqual(requests, ["https://home.test/sessions/s%2F1/queue"]);
});
test("queue edits preserve revision conflicts and never automatically repeat a mutation", async () => {
  let requests = 0;
  const client = new DaemonClient(host, async (_, init) => {
    requests++;
    assert.equal(init?.method, "PATCH");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      revision: 7,
      text: "edited",
    });
    return Response.json(
      { code: "conflict", message: "changed elsewhere" },
      { status: 409 },
    );
  });
  await assert.rejects(
    client.changeQueuedInput("s", "q", 7, "edited"),
    (e) => e instanceof ApiError && e.status === 409,
  );
  assert.equal(requests, 1);
  const unsupported = new DaemonClient(host, async () =>
    Response.json({ code: "missing" }, { status: 404 }),
  );
  assert.equal(await unsupported.queuedInputs("s"), null);
});
test("attachment retries retain successfully uploaded paths and freeze unknown sends", async () => {
  const storage = memory(),
    store = new ComposerStore(storage, "home", "s");
  const current = {
    current: {
      draft: { ...emptyDraft(), files: [file("one.txt"), file("two.txt")] },
    } as ComposerState,
  };
  const uploads: string[] = [];
  let fail = true;
  const client = new DaemonClient(host, async (url, init) => {
    const name = new URL(url).searchParams.get("name")!;
    uploads.push(name);
    assert.equal(
      new Headers(init?.headers).get("Content-Type"),
      "application/octet-stream",
    );
    assert.equal(new TextDecoder().decode(init?.body as ArrayBuffer), "hello");
    if (name === "two.txt" && fail) throw new Error("offline");
    return Response.json({ code: "ok", data: { path: "/uploads/" + name } });
  });
  await assert.rejects(
    prepareAttachments(client, "s", current, store, () => {}),
    /offline/,
  );
  current.current = await store.read();
  assert.equal(current.current.draft.files?.[0].path, "/uploads/one.txt");
  fail = false;
  await prepareAttachments(client, "s", current, store, () => {});
  assert.deepEqual(uploads, ["one.txt", "two.txt", "two.txt"]);
  const attempt = submissionAttempt(current.current, "request", false);
  assert.match(attempt.text, /\[one.txt\]\(<\/uploads\/one.txt>\)/);
  current.current.attempt = attempt;
  await prepareAttachments(client, "s", current, store, () => {});
  assert.equal(uploads.length, 3);
  assert.equal(
    (await new ComposerStore(storage, "other-host", "s").read()).draft.files,
    undefined,
  );
});
test("combined attachment limits apply before upload and unuploaded files cannot be sent", () => {
  assert.throws(
    () =>
      validateAttachments(
        [{ mime_type: "image/png", data_base64: btoa("x") }],
        Array.from({ length: 5 }, (_, i) => file(`${i}.txt`)),
      ),
    /5 attachments/,
  );
  assert.throws(() => attachmentPrompt("hello", [file("x.txt")]), /Upload/);
  assert.throws(
    () =>
      validateAttachments(
        [],
        [{ ...file("x.txt"), path: "https://external.test" }],
      ),
    /Invalid saved/,
  );
});
test("only present inline skills are sent, deletion and undo keep the intended skill payload", () => {
  const draft = {
    ...emptyDraft(),
    text: "Review [$testing] now",
    skills: ["testing", "removed"],
  };
  const attempt = submissionAttempt({ draft }, "id", false);
  assert.deepEqual(attempt.skills, ["testing"]);
  assert.equal(attempt.text, "Review $testing now");
  assert.deepEqual(
    submissionAttempt({ draft: { ...draft, text: "Review now" } }, "id", false)
      .skills,
    [],
  );
  assert.deepEqual(submissionAttempt({ draft }, "id", false).skills, [
    "testing",
  ]);
});
test("legacy skill drafts migrate into inline tokens without rewriting uncertain attempts", async () => {
  const store = new ComposerStore(memory(), "home", "s");
  const draft = { text: "Check", skills: ["testing"], images: [] };
  await store.write({ draft });
  assert.equal((await store.read()).draft.text, "[$testing] Check");
  const attempt = submissionAttempt({ draft }, "id", true);
  await store.write({ draft, attempt });
  assert.deepEqual(await store.read(), { draft, attempt });
});
test("history search merges remote-only hits without mutating the live items or cursor", async () => {
  const items: DisplayItem[] = [
    {
      id: "loaded",
      sequence: 10,
      type: "assistant_message",
      created_at: "",
      content: [{ type: "text", text: "Hello world" }],
    },
  ];
  const before = JSON.stringify(items);
  assert.deepEqual(
    mergeHits(localSearch(items, "HELLO"), [
      { id: "old", sequence: 1 },
      { id: "loaded", sequence: 10 },
    ]),
    [
      { id: "loaded", sequence: 10 },
      { id: "old", sequence: 1 },
    ],
  );
  const urls: string[] = [];
  const client = new DaemonClient(host, async (url) => {
    urls.push(url);
    return Response.json({
      code: "ok",
      data: { items: [], hits: [], truncated: false },
    });
  });
  await client.search("s", "hello & world");
  await client.itemWindow("s", "old/1");
  assert.match(urls[0], /q=hello%20%26%20world$/);
  assert.match(urls[1], /message_id=old%2F1$/);
  assert.equal(JSON.stringify(items), before);
});

test("a rename is explicit, so the daemon stores any text as given", async () => {
  const bodies: unknown[] = [];
  const client = new DaemonClient(host, async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ code: "ok", data: { organization: { session_id: "s", title: "New session" } } });
  });
  const saved = await client.renameSession("s", "New session");
  assert.deepEqual(bodies, [{ title: "New session", explicit: true }]);
  assert.equal(saved.organization?.title, "New session");
});

test("history highlighting treats code punctuation literally and matches across syntax tokens", async () => {
  const { highlightParts } = await import("../src/core/conversationSearch");
  assert.deepEqual(
    highlightParts("const x = fn(a + b); // fn(A + B)", "fn(a + b)"),
    [
      { text: "const x = ", matched: false },
      { text: "fn(a + b)", matched: true },
      { text: "; // ", matched: false },
      { text: "fn(A + B)", matched: true },
      { text: "", matched: false },
    ],
  );
  assert.deepEqual(highlightParts("const x = 1"), [
    { text: "const x = 1", matched: false },
  ]);
});

test("queue send now and image editing use revision-checked public endpoints", async () => {
  const requests: { url: string; method?: string; body: unknown }[] = [];
  const client = new DaemonClient(host, async (url, init) => {
    requests.push({ url, method: init?.method, body: JSON.parse(String(init?.body)) });
    return Response.json({ code: "ok", data: {} });
  });
  await client.sendQueuedInput("s/1", "q/2", 3);
  await client.changeQueuedInput("s/1", "q/2", 4, "", [1]);
  await client.changeQueuedInput("s/1", "q/2", 5, "keep images");
  assert.deepEqual(requests, [
    { url: "https://home.test/sessions/s%2F1/queue/q%2F2/send", method: "POST", body: { revision: 3 } },
    { url: "https://home.test/sessions/s%2F1/queue/q%2F2", method: "PATCH", body: { revision: 4, text: "", image_indices: [1] } },
    { url: "https://home.test/sessions/s%2F1/queue/q%2F2", method: "PATCH", body: { revision: 5, text: "keep images" } },
  ]);
});

test("Photos videos preserve names and get a usable extension when iOS omits metadata", () => {
  assert.deepEqual(pickedVideo({ uri: "file:///cache/uuid.MOV", fileName: null }, 0),
    { name: "video-1.mov", mimeType: "video/quicktime" });
  assert.deepEqual(pickedVideo({ uri: "file:///cache/uuid", mimeType: "video/mp4" }, 1),
    { name: "video-2.mp4", mimeType: "video/mp4" });
  assert.deepEqual(pickedVideo({ uri: "file:///cache/uuid.mp4", fileName: "录屏 1.MP4" }, 0),
    { name: "录屏 1.MP4", mimeType: "video/mp4" });
  assert.equal(videoMediaType("preview.WebM", "application/octet-stream"), "video/webm");
  assert.equal(videoMediaType("preview.m4v"), "video/x-m4v");
  assert.equal(videoMediaType("notes.txt", "text/plain"), "text/plain");
});

test("video preflight uses the remaining attachment count and byte budget across all sources", () => {
  const images = [{ mime_type: "image/jpeg" as const, data_base64: btoa("1234") }];
  const files = [file("a.txt")];
  const video = (size: number) => ({ size, image: false });
  const remaining = 20 * 1024 * 1024 - 9;
  validateAttachmentSizes(images, files, [video(remaining)]);
  assert.throws(() => validateAttachmentSizes(images, files, [video(remaining), video(1)]), /20 MiB/);
  assert.throws(() => validateAttachmentSizes(images, files, Array(4).fill(video(1))), /5 attachments/);
});

test("a video-only draft sends the original binary and keeps a file reference across retries", async () => {
  const bytes = Uint8Array.from([0, 0, 0, 20, 102, 116, 121, 112, 113, 116, 32, 32, 128, 255]);
  const name = "录屏.MOV";
  const path = "/workspace/attachments/" + name;
  let count = 0;
  const client = new DaemonClient(host, async (url, init) => {
    count++;
    assert.equal(new URL(url).pathname, "/files/upload");
    assert.equal(new URL(url).searchParams.get("name"), name);
    assert.deepEqual(new Uint8Array(init?.body as ArrayBuffer), bytes);
    return Response.json({ code: "ok", data: { path } });
  });
  const store = new ComposerStore(memory(), "home", "s");
  const current: { current: ComposerState } = { current: { draft: {
    ...emptyDraft(), files: [{ name, mimeType: "video/quicktime", data_base64: btoa(String.fromCharCode(...bytes)) }],
  } } };
  await prepareAttachments(client, "s", current, store, () => {});
  current.current = await store.read();
  await prepareAttachments(client, "s", current, store, () => {});
  assert.equal(count, 1);
  const sent = submissionAttempt(current.current, "video", false);
  assert.deepEqual(sent.images, []);
  assert.ok(sent.text.includes(encodeURI(path)));
  client.dispose();
});

test("disk videos share five slots but have a separate bounded budget and no inline payload", async () => {
  const video = { name: "clip.mov", videoCache: "zotigo-video-3d7ef104-a740-477e-8a13-488f8c8ddee9.mov", size: 512 << 20 };
  validateAttachments([], [video, file("note")]);
  assert.throws(() => validateAttachments([], [video, { ...video, size: 1 }]), /512 MiB/);
  assert.throws(() => validateAttachments([], [{ ...video, videoCache: "../other.mov" }]));
  assert.throws(() => validateAttachments([], [video, ...Array(5).fill(file("a"))]), /5 attachments/);
  const store = new ComposerStore(memory(), "home", "s");
  const current: { current: ComposerState } = { current: { draft: { ...emptyDraft(), files: [video] } } };
  const headers: string[] = [];
  const client = new DaemonClient(host, async (url) => {
    assert.ok(url.endsWith("/files/capabilities"));
    return Response.json({ code: "ok", data: { video_stream: true } });
  }, async (url, init, asset) => {
    assert.equal(url, "https://home.test/files/upload?sessionId=s&name=clip.mov");
    assert.equal(init.body, undefined);
    assert.equal(asset.size, video.size);
    headers.push(new Headers(init.headers).get("Authorization")!);
    return Response.json({ code: "ok", data: { path: "/video/clip.mov" } });
  });
  await prepareAttachments(client, "s", current, store, () => {});
  current.current = await store.read();
  await prepareAttachments(client, "s", current, store, () => {});
  assert.deepEqual(headers, ["Bearer home-secret"]);
  assert.match(submissionAttempt(current.current, "send", false).text, /clip.mov/);
  assert.ok(JSON.stringify(current.current).length < 512);
  const old = new DaemonClient(host, async () => Response.json({ code: "ok", data: {} }),
    async () => { throw new Error("unexpected upload"); });
  await assert.rejects(old.uploadAttachment("s", video), /20 MiB/);
});

test("video metadata and playback stay on the chosen daemon with the same read scope", async () => {
  const file = { path: "/workspace/a #?&.mov", mediaType: "video/quicktime", sizeBytes: 40 << 20, etag: '"a-1"' };
  const client = new DaemonClient({ ...host, headers: [{ name: "X-Gateway", value: "gateway" }, { name: "If-Match", value: "*" }] }, async (url, init) => {
    assert.ok(url.endsWith("/files/open"));
    assert.equal(JSON.parse(String(init?.body)).streamVideo, true);
    return Response.json({ code: "ok", data: { kind: "videoStream", file } });
  }, async () => { throw new Error("unexpected upload"); });
  assert.deepEqual(await client.openFile(file.path), { kind: "videoStream", file });
  const { url, headers } = client.videoRequest(file, "session-1", false);
  assert.equal(new URL(url).origin, host.baseUrl);
  assert.equal(new URL(url).searchParams.get("path"), file.path);
  assert.equal(new URL(url).searchParams.has("explicitOpen"), false);
  assert.equal(url.includes(host.token), false);
  assert.equal(headers.get("authorization"), "Bearer home-secret");
  assert.equal(headers.get("X-Gateway"), "gateway");
  assert.equal(headers.get("if-match"), file.etag);
  assert.throws(() => client.videoRequest({ ...file, etag: "*" }, undefined, true));
});

test("switching hosts aborts the native video upload without replaying it", async () => {
  const video = { name: "clip.mov", videoCache: "zotigo-video-3d7ef104-a740-477e-8a13-488f8c8ddee9.mov", size: 128 };
  let calls = 0;
  const client = new DaemonClient(host, async () => { throw new Error("unexpected request"); },
    async (_url, init) => new Promise((_resolve, reject) => {
      calls++;
      init.signal!.addEventListener("abort", () => reject(new Error("aborted")));
    }));
  const sent = client.uploadAttachment("s", video);
  client.dispose();
  await assert.rejects(sent, /aborted/);
  assert.equal(calls, 1);
});

test("pausing is distinct from approval and invalid queue flags are rejected", async () => {
  const row = { id: "q", state: "queued", editable: true, revision: 1 };
  let data: unknown = { id: "s", state: "pausing", working: true };
  const client = new DaemonClient(host, async () => Response.json({ code: "ok", data }));
  assert.equal((await client.session("s")).state, "pausing");
  data = { items: [{ ...row, image_editing_supported: "true" }] };
  assert.equal((await client.queuedInputs("s"))?.[0].image_editing_supported, false);
  for (const invalid of [{ revision: 1.5 }, { revision: -1 }, { cancellable: "false" }]) {
    data = { items: [{ ...row, ...invalid }] };
    await assert.rejects(client.queuedInputs("s"), /Invalid input queue/);
  }
});
