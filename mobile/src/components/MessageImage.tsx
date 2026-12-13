import { t } from "@zotigo/shared/i18n/index";
import { useLocale } from "../platform/i18n";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, Text, View } from "react-native";
import { useImagePreview } from "./ImagePreviewProvider";
import { useDaemon } from "../platform/context";
import { messageImage } from "../core/messageImages";
import RefreshCw from "lucide-react-native/icons/refresh-cw";
import { Action, IconButton, colors, errorText, styles } from "./ui";

export function MessageImage({
  url,
  sessionId,
  filePath,
  thumbnail = false,
}: {
  url: string;
  sessionId?: string;
  filePath?: string;
  thumbnail?: boolean;
}) {
  useLocale();
  const client = useDaemon();
  const [uri, setUri] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [approved, setApproved] = useState("");
  const [attempt, setAttempt] = useState(0);
  const openImage = useImagePreview();
  const [ratio, setRatio] = useState(1.5);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    let active = true;
    setUri("");
    setRatio(1.5);
    setError("");
    setConfirm(false);
    void messageImage(client, url, sessionId, approved === url, filePath)
      .then((value) => {
        if (!active) return;
        if (value === null) setConfirm(true);
        else {
          setUri(value);
          Image.getSize(
            value,
            (w, h) => {
              if (active && w && h) setRatio(w / h);
            },
            () => {
              /* The rendered image owns load errors and retry. */
            },
          );
        }
      })
      .catch((e) => {
        if (active) setError(errorText(e));
      });
    return () => {
      active = false;
    };
  }, [client, url, sessionId, filePath, attempt, approved]);
  return (
    <View
      // Rounded, and an equal value bails out of the render: the sidebar
      // drag relays every visible row each frame.
      onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))}
      style={thumbnail ? { width: 80 } : { width: "100%" }}
    >
      {uri && !error ? (
        <View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("mobile.previewImage")}
            disabled={!openImage}
            onPress={() => openImage?.(uri)}
          >
            <Image
              source={{ uri, cache: attempt > 0 ? "reload" : "default" }}
              resizeMode="contain"
              accessibilityLabel={t("mobile.conversationAttachment")}
              onError={() => setError(t("imagePreview.imageCouldNotBeLoaded"))}
              style={{
                width: "100%",
                height: thumbnail ? 80 : Math.min(400, width / ratio),
                borderRadius: 10,
                backgroundColor: colors.surface,
              }}
            />
          </Pressable>
          <View style={{ alignItems: "flex-end" }}>
            <IconButton icon={RefreshCw} label={t("mobile.retryImage")} onPress={() => setAttempt(n => n + 1)} />
          </View>
        </View>
      ) : error || confirm ? (
        <View>
          <Text style={styles.muted}>
            {confirm ? t("mobile.imageOutsideWorkspace") : error}
          </Text>
          <Action
            label={confirm ? t("mobile.allowImagePreview") : t("mobile.retryImage")}
            onPress={() => {
              if (confirm) setApproved(url);
              else setAttempt((n) => n + 1);
            }}
          />
        </View>
      ) : (
        <View
          style={{ height: thumbnail ? 80 : 120, justifyContent: "center" }}
        >
          <ActivityIndicator
            color={colors.muted}
            accessibilityLabel={t("mobile.loadingImage")}
          />
        </View>
      )}
    </View>
  );
}
