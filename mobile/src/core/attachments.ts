import {
  attachmentReference,
  attachmentSizeError,
  parseMessageFiles,
  validateAttachmentName,
  type MessageFileInput,
} from "@zotigo/shared/messageFiles";
import { t } from "@zotigo/shared/i18n/index";
import { decodedBase64Size, maxMessageImageCount } from "@zotigo/shared/messageImages";
import type { MessageImageInput } from "@zotigo/shared/zotigod";
export interface DiskVideo {
  name: string;
  videoCache: string;
  size: number;
  data_base64?: never;
}
export type DraftFile = (DiskVideo | (MessageFileInput & { videoCache?: never })) & {
  path?: string;
  mimeType?: string;
};

export const maxVideoBytes = 512 * 1024 * 1024;
export const maxVideoSnapshotBytes = 32 * 1024 * 1024;

export function validateAttachments(images: MessageImageInput[], files: DraftFile[]) {
  if (!Array.isArray(files)) throw new Error(t("messageFiles.invalidAttachments"));
  for (const file of files) {
    if (file?.videoCache !== undefined) {
      validateAttachmentName(file.name);
      if (typeof file.videoCache !== "string" ||
          !/^zotigo-video-[0-9a-f-]{36}\.(mp4|mov|m4v|webm)$/i.test(file.videoCache) ||
          !/\.(mp4|mov|m4v|webm)$/i.test(file.name) || file.data_base64 !== undefined)
        throw new Error(t("messageFiles.invalidAttachment"));
    }
    if (!file || (file.path !== undefined &&
          (typeof file.path !== "string" || !file.path.startsWith("/"))) ||
        (file.mimeType !== undefined && typeof file.mimeType !== "string"))
      throw new Error("Invalid saved attachment.");
  }
  parseMessageFiles(files.filter(file => file.videoCache === undefined));
  validateAttachmentSizes(images, files);
}

export function validateAttachmentSizes(
  images: MessageImageInput[],
  files: DraftFile[],
  additions: { size: number; image: boolean; diskVideo?: boolean }[] = [],
) {
  if (images.length + files.length + additions.length > maxMessageImageCount)
    throw new Error(t("messageFiles.aMessageCanIncludeAtMost5Attachments"));
  const videoSizes = [
    ...files.flatMap(file => file.videoCache !== undefined ? [file.size] : []),
    ...additions.filter(item => item.diskVideo).map(item => item.size),
  ];
  if (videoSizes.some(size => !Number.isSafeInteger(size) || size <= 0))
    throw new Error(t("messageFiles.invalidAttachmentSize"));
  if (videoSizes.reduce((sum, size) => sum + size, 0) > maxVideoBytes)
    throw new Error(t("mobile.videoTooLarge"));
  const error = attachmentSizeError([
    ...images.map(image => ({ size: decodedBase64Size(image.data_base64), image: true })),
    ...files.flatMap(file => file.videoCache === undefined
      ? [{ size: decodedBase64Size(file.data_base64), image: false }] : []),
    ...additions.filter(item => !item.diskVideo),
  ]);
  if (error) throw new Error(error);
}
export function attachmentPrompt(text: string, files: DraftFile[] = []) {
  if (!files.length) return text;
  if (files.some((file) => !file.path))
    throw new Error("Upload attachments before sending.");
  return [
    text,
    "Attached files (use tools to read or analyze):",
    ...files.map((file) => attachmentReference(file.name, file.path!)),
  ]
    .filter(Boolean)
    .join("\n\n");
}

const videoTypes = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  m4v: "video/x-m4v",
  webm: "video/webm",
};

export function videoMediaType(name: string, mimeType?: string) {
  const extension = name.match(/\.(mp4|mov|m4v|webm)$/i)?.[1].toLowerCase();
  return extension ? videoTypes[extension as keyof typeof videoTypes] : mimeType;
}

// Photos can withhold the original name. Keep the exported file extension
// so that the daemon recognizes the uploaded file on a later open.
export function pickedVideo(
  asset: { uri: string; fileName?: string | null; mimeType?: string },
  index: number,
) {
  const name = asset.fileName?.trim() || `video-${index + 1}`;
  const uri = asset.uri.split(/[?#]/)[0];
  const mimeType = videoMediaType(name, videoMediaType(uri, asset.mimeType));
  const extension = Object.entries(videoTypes).find(([, type]) => type === mimeType)?.[0];
  return {
    name: extension && !/\.[^.]+$/.test(name) ? `${name}.${extension}` : name,
    mimeType,
  };
}
