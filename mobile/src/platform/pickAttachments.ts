import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import { t } from "@zotigo/shared/i18n/index";
import { maxMessageImageCount } from "@zotigo/shared/messageImages";
import { modelImageTypes } from "@zotigo/shared/messageFiles";
import type { MessageImageInput } from "@zotigo/shared/zotigod";
import { pickedImageInput } from "../core/imageInput";
import { pickedVideo, validateAttachmentSizes, validateAttachments, type DraftFile } from "../core/attachments";

async function chooseVideos(remaining: number) {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["videos"],
    allowsMultipleSelection: true,
    selectionLimit: remaining,
    shouldDownloadFromNetwork: true,
    // Native video assets expose a local URI, even when base64 is requested.
    base64: Platform.OS === "web",
  });
  return result.assets?.map((asset, index) => ({
    ...pickedVideo(asset, index),
    uri: asset.uri,
    size: asset.fileSize,
    base64: asset.base64 ?? undefined,
  }));
}

export async function pickAttachments(
  images: MessageImageInput[],
  files: DraftFile[],
  source: "files" | "videos" = "files",
) {
  const remaining = maxMessageImageCount - images.length - files.length;
  if (remaining <= 0) throw new Error(t("messageFiles.aMessageCanIncludeAtMost5Attachments"));
  const assets = source === "videos"
    ? await chooseVideos(remaining)
    : (await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true })).assets;
  if (!assets?.length) return;
  const cached = assets.map((asset) =>
    Platform.OS === "web" ? undefined : new File(asset.uri),
  );
  try {
    // Check the entire selection before reading native videos into the JS heap.
    validateAttachmentSizes(images, files, assets.map((asset, index) => ({
      size: cached[index]?.size ?? asset.size ?? NaN,
      image: modelImageTypes.has(asset.mimeType ?? ""),
    })));
    const nextImages = [...images],
      nextFiles = [...files];
    for (const [index, asset] of assets.entries()) {
      const file = cached[index];
      const base64 = file
        ? await file.base64()
        : asset.base64?.replace(/^data:[^,]*,/, "");
      if (!base64) throw new Error(t("messageFiles.invalidAttachmentData"));
      if (modelImageTypes.has(asset.mimeType ?? ""))
        nextImages.push(pickedImageInput({ base64 }));
      else
        nextFiles.push({
          name: asset.name,
          data_base64: base64,
          mimeType: asset.mimeType,
        });
    }
    validateAttachments(nextImages, nextFiles);
    return { images: nextImages, files: nextFiles };
  } finally {
    for (const file of cached) {
      if (file?.uri.startsWith(Paths.cache.uri.replace(/\/?$/, "/")) && file.exists) file.delete();
    }
  }
}
