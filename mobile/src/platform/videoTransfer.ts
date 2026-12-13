import { requireOptionalNativeModule } from "expo";
import { randomUUID } from "expo-crypto";
import { File, Paths } from "expo-file-system";
import { t } from "@zotigo/shared/i18n/index";
import type { DiskVideo, DraftFile } from "../core/attachments";
import type { DaemonClient, VideoStream, VideoUpload } from "../core/client";

const media = requireOptionalNativeModule<{
  upload(id: string, url: string, headers: Record<string, string>, file: string): Promise<{status: number; body: string}>;
  cancel(id: string): Promise<void>;
  open(url: string, headers: Record<string, string>, size: number, type: string): string;
  close(id: string): void;
}>("ZotigoMediaTransfer");

function fields(headers: Headers) {
  const values: Record<string, string> = {};
  headers.forEach((value, key) => { values[key] = value; });
  return values;
}

export function videoUri(video: DiskVideo) {
  const file = new File(Paths.cache, video.videoCache);
  if (!file.exists || file.size !== video.size) throw new Error(t("mobile.videoExpired"));
  return file.uri;
}

export function discardVideos(files: DraftFile[] = []) {
  for (const item of files) {
    if (!item.videoCache) continue;
    try {
      const file = new File(Paths.cache, item.videoCache);
      if (file.exists) file.delete();
    } catch { /* iOS can evict cache files at any time. */ }
  }
}

export const uploadVideo: VideoUpload | undefined = media && (async (url, init, video) => {
  if (init.signal?.aborted) throw new Error("Cancelled");
  const id = randomUUID();
  const cancel = () => { void media.cancel(id); };
  init.signal?.addEventListener("abort", cancel);
  try {
    const result = await media.upload(id, url, fields(new Headers(init.headers)), videoUri(video));
    return new Response(result.body, { status: result.status });
  } finally {
    init.signal?.removeEventListener("abort", cancel);
  }
}) || undefined;

export function openStream(client: DaemonClient, file: VideoStream, sessionId: string | undefined, explicit: boolean) {
  if (!media || client.signal.aborted) throw new Error(t("mobile.unsupportedVideoFormat"));
  const { url, headers } = client.videoRequest(file, sessionId, explicit);
  const uri = media.open(url, fields(headers), file.sizeBytes, file.mediaType);
  const close = () => {
    client.signal.removeEventListener("abort", close);
    media.close(uri);
  };
  client.signal.addEventListener("abort", close, { once: true });
  return { uri, close };
}
