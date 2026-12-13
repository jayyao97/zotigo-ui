import type {
  ImageFileSnapshot,
  SaveTextFileInput,
  TextFileSnapshot,
} from "@zotigo/shared/clientTypes";

// Remote paths are opaque daemon paths. Never pass them to a phone filesystem API.
export function daemonPath(input: string): string {
  const path = input.trim();
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(path) || path.includes("\0"))
    throw new Error("Enter a path on the daemon, not a URL.");
  return path;
}
export function fileSaveInput(
  file: TextFileSnapshot,
  content: string,
  sessionId?: string,
): SaveTextFileInput {
  if (file.readOnly) throw new Error("This file is read-only.");
  return {
    path: file.path,
    content,
    expectedMtimeMs: file.mtimeMs,
    expectedContentRevision: file.contentRevision,
    sessionId,
  };
}
export function imagePreviewUri(file: ImageFileSnapshot): string {
  // SVG and other active/unsupported formats are deliberately not embedded in a WebView.
  if (
    ![
      "image/png",
      "image/jpeg",
      "image/gif",
      "image/webp",
      "image/avif",
      "image/bmp",
      "image/x-icon",
    ].includes(file.mediaType)
  ) {
    throw new Error("This image format cannot be previewed on mobile.");
  }
  if (
    file.dataBase64.length > 14 * 1024 * 1024 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(file.dataBase64)
  )
    throw new Error("Invalid or oversized image.");
  return `data:${file.mediaType};base64,${file.dataBase64}`;
}

export function canEditFile(file: TextFileSnapshot, write: boolean) {
  return write && !file.readOnly && file.sizeBytes <= 256 * 1024;
}

export const readOnlyPreviewLimit = 128 * 1024;
export const richPreviewLimit = 20000;

// Strip URL suffixes before decoding local filenames, so %23 and %3F survive.
// External addresses and in-page anchors still use conversation link handling.
export function fileMarkdownHref(href: string) {
  if (/^(?:#|https?:|mailto:|data:)/i.test(href)) return href;
  return href.split(/[?#]/, 1)[0].replace(/^file:\/\/(?:localhost)?\//i, "/");
}

export function previewLanguage(name: string, text: string) {
  // Use the same ceiling as codeHighlight. Dense Markdown tables and image
  // galleries can create many native views even in a relatively small file.
  if (text.length > richPreviewLimit) return "";
  if (/\.(?:md|markdown|mdown|mkd)$/i.test(name)) {
    const lines = text.split(/\r\n?|\n/);
    if (lines.length > 501 || (text.match(/!\[/g)?.length ?? 0) > 12) return "";
    // Markdown pads short table rows to the header width.
    const widths = lines.filter(line => line.includes("|")).map(line => line.split("|").length);
    if (widths.length * Math.max(0, ...widths) > 500) return "";
    return "markdown";
  }
  const extension = name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
  return extension === "htm" ? "html" : extension ?? "";
}

// Prefer whole lines. Cap even minified single-line files and keep UTF-16
// pairs together. A newline at a row boundary is supplied by the layout.
export function previewChunks(text: string) {
  const chunks: string[] = [];
  let start = 0;
  while (text.length - start > 8192) {
    let end = start + 8192;
    const newline = text.lastIndexOf("\n", end);
    if (newline >= start + 4096) end = newline + 1;
    else if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    chunks.push(text.slice(start, end));
    start = end;
  }
  if (start < text.length) chunks.push(text.slice(start));
  return chunks;
}
