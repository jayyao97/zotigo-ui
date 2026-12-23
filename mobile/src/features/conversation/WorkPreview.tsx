import { useCallback, type ReactNode, type RefObject } from "react";
import { ScrollView, Text, View } from "react-native";
import { Disclosure, PreviewText, SessionAction, TaskRequirements, TaskSummary } from "./TaskContent";

import { t } from "@zotigo/shared/i18n/index";
import { workDetail, type WorkDetail, type WorkLink } from "@zotigo/shared/workLinks";
import { BottomSheet } from "../../components/BottomSheet";
import { Action, Loading, Notice, space, styles } from "../../components/ui";
import { useDaemon } from "../../platform/context";
import { useCatalogLoad } from "../catalog/hooks";

type Preview = {
  pages: WorkLink[];
  show: (target: WorkLink) => void;
  close: () => void;
  back?: () => void;
  anchor?: RefObject<View | null>;
};

export type ConversationSheet = Preview & { listOpen: boolean; openList: () => void };

// One native Modal for the whole drill-down. Presenting a second Modal
// before UIKit finishes dismissing the first can lose the destination.
type SheetProps = Preview & { listTitle?: string; children?: ReactNode };

export function WorkPreview(props: SheetProps) {
  return props.pages.length || props.listTitle ? <WorkSheet {...props} /> : null;
}

function useDetail(to?: WorkLink) {
  const client = useDaemon();
  const { data } = useCatalogLoad(
    useCallback(async (signal: AbortSignal) => {
      if (!to) return;
      try {
        const detail = await workDetail(to, {
          task: (task_id) => client.mainOverview({ view: "task", task_id }, signal),
          window: (id, n) => client.itemWindow(id, n, signal),
        });
        return { to, detail };
      } catch {
        return { to, detail: null };
      }
    }, [client, to]),
  );
  // Both success and failure belong only to the requested page.
  return data?.to === to ? data?.detail : undefined;
}

// The only drill-down path is list → task → original. Keep ancestors mounted
// so Back restores their loaded data, selection and scroll position.
function WorkSheet({ pages, show, close, back, anchor, listTitle, children }: SheetProps) {
  const to = pages.at(-1);
  const task = pages.find(page => "task" in page);
  const source = to && "session" in to ? to : undefined;
  const detail = useDetail(task);
  const targets = new Set(detail?.links.map(link => link.to.session));
  const session = source?.session ?? (targets.size === 1 ? detail?.links[0].to.session : undefined);
  const title = to ? t("task" in to ? "main.details" : to.sequence ? "work.originalTitle" : "work.contextTitle") : listTitle!;
  return (
    <BottomSheet
      anchorRef={anchor}
      visible
      scroll="pages"
      title={title}
      onClose={close}
      back={to && back ? { label: t("work.back"), onPress: back } : undefined}
      navigation={to ? {
        contentKey: JSON.stringify(to),
        action: session && <Action secondary label={t("work.open")} onPress={() => show({ session })} />,
      } : undefined}
    >
      {!!listTitle && <Page hidden={!!to}>{children}</Page>}
      {task && (
        <Page hidden={!!source} key={JSON.stringify(task)}>
          {detail === null ? <Notice error text={t("work.unavailable")} /> : !detail ? <Loading />
            : <TaskDetail detail={detail} show={show} single={targets.size === 1} />}
        </Page>
      )}
      {source && <Original key={JSON.stringify(source)} to={source} />}
    </BottomSheet>
  );
}

function Page({ hidden, children }: { hidden?: boolean; children: ReactNode }) {
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      style={hidden && { display: "none" }}
      contentContainerStyle={{ padding: space.lg, gap: space.sm }}
    >
      {children}
    </ScrollView>
  );
}

function Original({ to }: { to: WorkLink }) {
  const detail = useDetail(to);
  return (
    <Page>
      {detail === null ? <Notice error text={t("work.unavailable")} /> : !detail ? <Loading />
        : <View style={{ gap: space.md }}>
            <Text style={styles.muted}>{detail.heading}</Text>
            {!!detail.before && <Disclosure label={t("work.previous")}><PreviewText text={detail.before}/></Disclosure>}
            {detail.paragraphs.map((text, i) => <PreviewText key={i} text={text} />)}
            {!!detail.after && <Disclosure label={t("work.next")}><PreviewText text={detail.after}/></Disclosure>}
          </View>}
    </Page>
  );
}

function TaskDetail({ detail, show, single }: {
  detail: WorkDetail; show: Preview["show"]; single: boolean;
}) {
  const task = detail.task!;
  const links = detail.links.filter(({ to }) => !single || to.sequence || to.through);
  const title = task.title || detail.heading;
  const short = !task.title && Array.from(title).length > 56 ? Array.from(title).slice(0,56).join("") + "…" : title;
  return <View style={{gap: space.md}}>
    <Text selectable style={styles.title}>{short}</Text>
    <Text style={styles.muted}>{task.status} · {task.version}</Text>
    {task.summaries.map(text => <TaskSummary key={text} text={text} />)}
    {links.map(({ title, to }, index) => {
      const fallback = t("work.source", { number: index + 1 });
      const duplicate = links.some((other, i) => i !== index && other.title === title);
      const name = !title ? fallback : duplicate ? fallback + " · " + title : title;
      const preview = t(to.sequence ? "work.original" : "work.previewConversation");
      return <View key={index} style={{gap: space.xs}}>
        {(links.length > 1 || name !== detail.heading) && <Text style={styles.muted}>{name}</Text>}
        <View style={{flexDirection: "row", flexWrap: "wrap", columnGap: space.lg}}>
          {!!(to.sequence || to.through) && <SessionAction label={preview} context={preview + " · " + name}
            onPress={() => show(to)} />}
          {!single && <SessionAction label={t("work.open")} jump context={t("main.openTarget",{title:name})}
            onPress={() => show({session:to.session})} />}
        </View>
      </View>;
    })}
    <TaskRequirements goal={short !== detail.heading ? detail.heading : undefined}
      instruction={task.instruction} acceptance={task.acceptance} />
  </View>;
}
