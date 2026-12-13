import { t } from "@zotigo/shared/i18n/index";
import { useLocale } from "../platform/i18n";
import { useEffect, useState } from "react";
import { AppState, Platform, View } from "react-native";
import { useIsFocused } from "@react-navigation/native";
import { File, Paths } from "expo-file-system";
import { randomUUID } from "expo-crypto";
import { useVideoPlayer, VideoView } from "expo-video";
import { maxVideoSnapshotBytes, type DiskVideo } from "../core/attachments";
import type { VideoStream } from "../core/client";
import { useDaemon } from "../platform/context";
import { openStream, videoUri } from "../platform/videoTransfer";
import { decodedBase64Size } from "@zotigo/shared/messageImages";
import { Notice, errorText } from "./ui";
function Player({ uri }: { uri: string }) {
  useLocale();
  const focused = useIsFocused();
  const player = useVideoPlayer(uri);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!focused) player.pause();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") player.pause();
    });
    const status = player.addListener("statusChange", (event) => {
      if (event.status === "error")
        setError(t(uri.startsWith("zotigo-video:") ? "mobile.videoStreamFailed" : "mobile.thisVideosEncodingCannotBePlayedOnThisDevice"));
    });
    return () => {
      subscription.remove();
      status.remove();
    };
  }, [player, focused, uri]);
  return (
    <View>
      <Notice text={error} error />
      <VideoView
        player={player}
        nativeControls
        contentFit="contain"
        style={{ width: "100%", height: 280 }}
      />
    </View>
  );
}
export function VideoPreview(props:
  | { data: string; mediaType: string }
  | { local: DiskVideo }
  | { remote: { stream: VideoStream; explicit: boolean }; sessionId?: string }
) {
  const client = useDaemon();
  const local = "local" in props ? props.local : undefined;
  const remote = "remote" in props ? props.remote : undefined;
  const sessionId = "sessionId" in props ? props.sessionId : undefined;
  const { data, mediaType } = "data" in props ? props : { data: "", mediaType: "" };
  useLocale();
  const [uri, setUri] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    setUri("");
    setError("");
    if (local || remote) {
      try {
        if (remote) {
          const stream = openStream(client, remote.stream, sessionId, remote.explicit);
          setUri(stream.uri);
          return stream.close;
        }
        if (local) setUri(videoUri(local));
      } catch (e) {
        setError(errorText(e));
      }
      return;
    }
    if (
      !["video/mp4", "video/quicktime", "video/webm", "video/x-m4v"].includes(
        mediaType,
      )
    ) {
      setError(t("mobile.unsupportedVideoFormat"));
      return;
    }
    if (decodedBase64Size(data) > maxVideoSnapshotBytes) {
      setError(t("mobile.videoPreviewIsLimitedTo32MiB"));
      return;
    }
    if (Platform.OS === "web") {
      setUri(`data:${mediaType};base64,${data}`);
      return;
    }
    const extension =
      mediaType === "video/quicktime"
        ? "mov"
        : mediaType === "video/webm"
          ? "webm"
          : "mp4";
    const file = new File(
      Paths.cache,
      `zotigo-preview-${randomUUID()}.${extension}`,
    );
    try {
      file.write(data, { encoding: "base64" });
      setUri(file.uri);
    } catch (e) {
      setError(errorText(e));
    }
    return () => {
      if (file.exists) file.delete();
    };
  }, [client, data, mediaType, remote, local, sessionId]);
  return (
    <View>
      <Notice text={error} error />
      {uri ? (
        <Player key={uri} uri={uri} />
      ) : (
        !error && <Notice text={t("mobile.loadingVideo")} />
      )}
    </View>
  );
}
