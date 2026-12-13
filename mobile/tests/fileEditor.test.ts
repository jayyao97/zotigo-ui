import test from "node:test";
import assert from "node:assert/strict";
import {
  canEditFile,
  fileMarkdownHref,
  previewChunks,
  previewLanguage,
  daemonPath,
  fileSaveInput,
  imagePreviewUri,
} from "../src/core/fileEditor";
import { highlightCode } from "../src/core/codeHighlight";

test("editing requires both write permissions and a snapshot no larger than 256 KiB", () => {
  const file = { path: "/a", name: "a", content: "", readOnly: false, mtimeMs: 1, sizeBytes: 256 * 1024 };
  assert.equal(canEditFile(file, true), true);
  assert.equal(canEditFile(file, false), false);
  assert.equal(canEditFile({ ...file, readOnly: true }, true), false);
  assert.equal(canEditFile({ ...file, sizeBytes: file.sizeBytes + 1 }, true), false);
});

test("Markdown renders within budget, code stays source and plain text is lossless", () => {
  for (const ext of ["MD", "markdown", "mkd", "mdown"])
    assert.equal(previewLanguage("readme." + ext, "# Title"), "markdown");
  for (const text of ["x".repeat(20001), "line\n".repeat(501), "|".repeat(501), "![a](a)".repeat(13)])
    assert.equal(previewLanguage("README.md", text), "");
  for (const [ext, text] of Object.entries({
    ts: "const x: number = 42", js: "let x = 1", py: "print(42)", go: "func main() {}",
    json: '{"key":true}', yaml: "a: true", css: "body { color: red; }", html: "<h1>Title</h1>",
  })) {
    const spans = highlightCode(text, previewLanguage("example." + ext, text));
    assert.ok(spans.some(span => span.color), ext);
    assert.equal(spans.map(span => span.text).join(""), text);
  }
  const plain = "  <b>\n\n\t# literal";
  const spans = highlightCode(plain, previewLanguage("notes.txt", plain));
  assert.equal(spans.map(span => span.text).join(""), plain);
  assert.ok(spans.every(span => !span.color));
});

test("sparse Markdown tables cannot expand into thousands of native cells", () => {
  const table = [Array(125).fill("x").join("|"), Array(125).fill("---").join("|"), "row|x\n".repeat(248)].join("\n");
  assert.equal(previewLanguage("data.md", table), "");
});

test("Markdown file links keep encoded filenames and external query strings", () => {
  assert.equal(fileMarkdownHref("../docs/setup.md#first"), "../docs/setup.md");
  assert.equal(fileMarkdownHref("photo%23a%3F.png?v=2"), "photo%23a%3F.png");
  assert.equal(fileMarkdownHref("file:///tmp/test.md#L40"), "/tmp/test.md");
  for (const href of ["https://example.org/?v=2#a", "mailto:me@example.org?subject=Title", "#heading"])
    assert.equal(fileMarkdownHref(href), href);
});

test("long previews prefer line breaks and bound a single long line without splitting emoji", () => {
  const first = "   line\r\n".repeat(700);
  const text = first + "x".repeat(8191) + "🙂" + "y".repeat(20000);
  const chunks = previewChunks(text);
  assert.equal(chunks[0], first);
  assert.equal(chunks.join(""), text);
  assert.ok(chunks.every(chunk => chunk.length <= 8193 && !/[\uD800-\uDBFF]$/.test(chunk)));
});

test("file saves preserve the opened revision and never manufacture a new baseline", () => {
  const file = {
    path: "/repo/a.ts",
    name: "a.ts",
    content: "old",
    contentRevision: "old-hash",
    sizeBytes: 3,
    mtimeMs: 123,
    readOnly: false,
  };
  assert.deepEqual(fileSaveInput(file, "draft", "s1"), {
    path: "/repo/a.ts",
    content: "draft",
    expectedMtimeMs: 123,
    expectedContentRevision: "old-hash",
    sessionId: "s1",
  });
  assert.throws(() => fileSaveInput({ ...file, readOnly: true }, "edit"));
});
test("remote paths cannot turn into a phone URL", () => {
  for (const path of [
    "file:///etc/passwd",
    "https://other.example/image",
    "data://foo",
    "/repo/\0secret",
  ])
    assert.throws(() => daemonPath(path));
  assert.equal(daemonPath("/repo/file.ts"), "/repo/file.ts");
  assert.equal(daemonPath("C:\\repo\\file.ts"), "C:\\repo\\file.ts");
});
test("image previews embed only bounded daemon-provided raster bytes", () => {
  const file = {
    path: "/repo/image",
    name: "image",
    mediaType: "image/png",
    dataBase64: "YWJj",
    sizeBytes: 3,
    mtimeMs: 1,
  };
  assert.equal(imagePreviewUri(file), "data:image/png;base64,YWJj");
  assert.throws(() => imagePreviewUri({ ...file, mediaType: "image/svg+xml" }));
  assert.throws(() =>
    imagePreviewUri({ ...file, dataBase64: "https://attacker.example" }),
  );
});

test("relative file requests carry daemon session directory and explicit user-open intent", async () => {
  const { DaemonClient } = await import("../src/core/client");
  let body: unknown;
  const client = new DaemonClient(
    {
      id: "home",
      name: "Home",
      baseUrl: "https://home.test",
      token: "home-token",
    },
    async (url, init) => {
      assert.equal(url, "https://home.test/files/open");
      body = JSON.parse(String(init?.body));
      return Response.json({
        code: "ok",
        data: {
          kind: "text",
          file: {
            path: "/repo/src/main.ts",
            name: "main.ts",
            content: "",
            sizeBytes: 0,
            mtimeMs: 1,
            readOnly: false,
          },
        },
      });
    },
  );
  await client.openFile("src/main.ts", "session-a", true, {
    basePath: "/repo",
    baseKind: "directory",
  });
  assert.deepEqual(body, {
    path: "src/main.ts",
    sessionId: "session-a",
    explicitOpen: true,
    includeVideo: true,
    basePath: "/repo",
    baseKind: "directory",
  });
});
