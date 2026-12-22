import { workLink, type WorkLink } from "@zotigo/shared/workLinks";
import { t } from "@zotigo/shared/i18n/index";
import { parseMarkdownLink } from "@zotigo/shared/markdownLinks";
import { Alert, Linking } from "react-native";
import * as Clipboard from "expo-clipboard";
import { linkActions } from "../core/linkActions";
import { errorText } from "./ui";

export function markdownLinkHandler(
  openFile: (path: string) => void,
  onLocateMessage?: (id: string) => void,
  onWork?: (to:WorkLink) => void,
) {
  return function link(href: string, menu = false) {
    try {
      const work = workLink(href);
      if (work && onWork) { if (!menu) onWork(work); return false; }
      const target = parseMarkdownLink(href);
      const open = () => {
        if (target.kind === "anchor" && target.anchor.startsWith("message-")) {
          onLocateMessage?.(decodeURIComponent(target.anchor.slice(8)));
        } else if (target.kind === "external") {
          void Linking.openURL(target.url).catch((e) =>
            Alert.alert(t("mobile.cannotOpenLink"), errorText(e)),
          );
        } else if (target.kind === "local") openFile(target.path);
      };
      const choice = linkActions(href, menu);
      if (!choice.prompt) {
        if (!choice.ignore) open();
        return false;
      }
      const copyText = choice.copy;
      Alert.alert(
        choice.title,
        choice.message,
        choice.actions.map((action) =>
          action === "open"
            ? { text: t("markdownLink.open"), onPress: open }
            : action === "copy" && copyText
              ? {
                  text: t("markdownLink.copy"),
                  onPress: () =>
                    void Clipboard.setStringAsync(copyText).catch((e) =>
                      Alert.alert(t("mobile.copyFailed"), errorText(e)),
                    ),
                }
              : { text: t("app.cancel"), style: "cancel" as const },
        ),
      );
    } catch (e) {
      Alert.alert(t("mobile.cannotOpenLink"), errorText(e));
    }
    return false;
  };
}
