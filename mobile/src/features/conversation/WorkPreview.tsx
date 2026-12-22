import { useCallback, type ReactNode, type RefObject } from "react";
import { Text, View } from "react-native";
import { t } from "@zotigo/shared/i18n/index";
import { workDetail, type WorkLink } from "@zotigo/shared/workLinks";
import { BottomSheet } from "../../components/BottomSheet";
import { Action, ListRow, Loading, Notice, space, styles } from "../../components/ui";
import { useDaemon } from "../../platform/context";
import { useCatalogLoad } from "../catalog/hooks";

type Preview = {
  to?: WorkLink;
  show: (target: WorkLink) => void;
  close: () => void;
  back?: () => void;
  anchor?: RefObject<View | null>;
};

export type ConversationSheet = Preview & { listOpen: boolean; openList: () => void };

// One native Modal for the whole drill-down. Presenting a second Modal
// before UIKit finishes dismissing the first can lose the destination.
export function WorkPreview({
  to, show, close, back, anchor, listTitle, children,
}: Preview & { listTitle?: string; children?: ReactNode }) {
  if (!to && !listTitle) return null;
  return (
    <BottomSheet
      anchorRef={anchor}
      visible
      title={to ? t("task" in to ? "work.task" : to.sequence ? "work.original" : "work.context") : listTitle!}
      onClose={close}
    >
      {to && back && <Action secondary label={t("work.back")} onPress={back} />}
      {to ? <Detail key={JSON.stringify(to)} to={to} show={show} /> : children}
    </BottomSheet>
  );
}

function Detail({ to, show }: { to: WorkLink; show: Preview["show"] }) {
  const client = useDaemon();
  const { data, error } = useCatalogLoad(
    useCallback(
      (signal: AbortSignal) =>
        workDetail(to, {
          task: (task_id) => client.mainOverview({ view: "task", task_id }, signal),
          window: (id, n) => client.itemWindow(id, n, signal),
        }),
      [client, to],
    ),
  );
  return (
    <>
      {error ? (
        <Notice error text={t("work.unavailable")} />
      ) : !data ? (
        <Loading />
      ) : (
        <View style={{ gap: space.md }}>
          <Text style={styles.text}>{data.heading}</Text>
          {!!data.before && (
            <Text numberOfLines={4} style={styles.muted}>
              {data.before}
            </Text>
          )}
          {data.paragraphs.map((text, i) => (
            <Text key={i} selectable style={styles.text}>
              {text}
            </Text>
          ))}
          {!!data.after && (
            <Text numberOfLines={4} style={styles.muted}>
              {data.after}
            </Text>
          )}
          {data.links.map((l, i) => (
            <ListRow key={i} title={l.title || t("work.open")} onPress={() => show(l.to)} />
          ))}
        </View>
      )}
      {"session" in to && (
        <Action block label={t("work.open")} onPress={() => show({ session: to.session })} />
      )}
    </>
  );
}
