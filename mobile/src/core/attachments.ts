import {
  attachmentReference,
  attachmentSizeError,
  parseMessageFiles,
  type MessageFileInput,
} from "@zotigo/shared/messageFiles";
import { decodedBase64Size } from "@zotigo/shared/messageImages";
import type { MessageImageInput } from "@zotigo/shared/zotigod";
export interface DraftFile extends MessageFileInput {
  path?: string;
  mimeType?: string;
}
export function validateAttachments(
  images: MessageImageInput[],
  files: DraftFile[],
) {
  parseMessageFiles(files);
  if (
    files.some(
      (file) =>
        (file.path !== undefined &&
          (typeof file.path !== "string" || !file.path.startsWith("/"))) ||
        (file.mimeType !== undefined && typeof file.mimeType !== "string"),
    )
  )
    throw new Error("Invalid saved attachment.");
  validateAttachmentSizes(images, files);
}
export function validateAttachmentSizes(
  images: MessageImageInput[],
  files: DraftFile[],
  additions: { size: number; image: boolean }[] = [],
) {
  const error = attachmentSizeError([
    ...images.map((image) => ({
      size: decodedBase64Size(image.data_base64),
      image: true,
    })),
    ...files.map((file) => ({
      size: decodedBase64Size(file.data_base64),
      image: false,
    })),
    ...additions,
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
