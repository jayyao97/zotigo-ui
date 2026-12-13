import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { randomUUID } from "expo-crypto";
import { File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import { t } from "@zotigo/shared/i18n/index";
import { decodedBase64Size, maxMessageImageCount } from "@zotigo/shared/messageImages";
import { modelImageTypes } from "@zotigo/shared/messageFiles";
import type { MessageImageInput } from "@zotigo/shared/zotigod";
import { pickedImageInput } from "../core/imageInput";
import { pickedVideo, validateAttachmentSizes, validateAttachments, type DraftFile } from "../core/attachments";
import { discardVideos, uploadVideo } from "./videoTransfer";

export type AttachmentSource = "library" | "camera" | "files";

async function choose(source: AttachmentSource, remaining: number) {
  if (source === "files") {
    const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    return result.assets?.map(asset => ({ ...asset, image: modelImageTypes.has(asset.mimeType ?? "") }));
  }
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ["images", "videos"],
    quality: 0.8,
    base64: true,
  };
  if (source === "camera" && !(await ImagePicker.requestCameraPermissionsAsync()).granted)
    throw new Error(t("mobile.cameraDenied"));
  const result = source === "camera"
    ? await ImagePicker.launchCameraAsync(options)
    : await ImagePicker.launchImageLibraryAsync({
        ...options,
        allowsMultipleSelection: true,
        selectionLimit: remaining,
        shouldDownloadFromNetwork: true,
      });
  return result.assets?.map((asset, index) => {
    const video = asset.type === "video" || asset.mimeType?.startsWith("video/");
    return {
      ...(video ? pickedVideo(asset, index) : { name: "", mimeType: asset.mimeType }),
      image: !video,
      uri: asset.uri,
      size: asset.fileSize,
      base64: asset.base64 ?? undefined,
    };
  });
}

export async function pickAttachments(
  images: MessageImageInput[],
  files: DraftFile[],
  source: AttachmentSource = "files",
) {
  const remaining = maxMessageImageCount - images.length - files.length;
  if (remaining <= 0) throw new Error(t("messageFiles.aMessageCanIncludeAtMost5Attachments"));
  const assets = await choose(source, remaining);
  if (!assets?.length) return;
  const selected = assets.map(asset => {
    const file = Platform.OS === "web" ? undefined : new File(asset.uri);
    const extension = asset.name.match(/\.(mp4|mov|m4v|webm)$/i)?.[1];
    const diskVideo = !!uploadVideo && !!extension && !asset.image;
    // Expo exports camera and Photos images as JPEG base64 even when the
    // original URI points to a much larger HEIC or PNG file.
    const data = asset.base64?.replace(/^data:[^,]*,/, "");
    const size = data && !diskVideo ? decodedBase64Size(data) : file?.size ?? asset.size ?? NaN;
    return { ...asset, file, data, size, extension, diskVideo };
  });
  const nextImages = [...images];
  const added: DraftFile[] = [];
  try {
    validateAttachmentSizes(images, files, selected);
    for (const { file, image, name, mimeType, data, size, diskVideo, extension } of selected) {
      if (diskVideo && file) {
        const videoCache = `zotigo-video-${randomUUID()}.${extension}`;
        const dest = new File(Paths.cache, videoCache);
        // Only move the picker's private copy, never a user's original.
        if (file.uri.startsWith(Paths.cache.uri.replace(/\/?$/, "/"))) file.move(dest);
        else file.copy(dest);
        added.push({ name, mimeType, videoCache, size });
        continue;
      }
      const base64 = data ?? await file?.base64();
      if (!base64) throw new Error(t("messageFiles.invalidAttachmentData"));
      if (image) nextImages.push(pickedImageInput({ base64 }));
      else added.push({ name, data_base64: base64, mimeType });
    }
    const nextFiles = [...files, ...added];
    validateAttachments(nextImages, nextFiles);
    return { images: nextImages, files: nextFiles };
  } catch (error) {
    discardVideos(added);
    throw error;
  } finally {
    for (const { uri } of assets) {
      if (Platform.OS !== "web" && uri.startsWith(Paths.cache.uri.replace(/\/?$/, "/"))) {
        const file = new File(uri);
        if (file.exists) file.delete();
      }
    }
  }
}
