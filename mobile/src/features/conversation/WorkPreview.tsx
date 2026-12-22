import { useCallback, type ReactNode, type RefObject } from "react";
import { ScrollView, Text, View } from "react-native";
import ArrowUpRight from "lucide-react-native/icons/arrow-up-right";
import FileText from "lucide-react-native/icons/file-text";
import { t } from "@zotigo/shared/i18n/index";
import { workDetail, type WorkDetail, type WorkLink } from "@zotigo/shared/workLinks";
import { BottomSheet } from "../../components/BottomSheet";
import { Action, IconButton, ListGroup, ListRow, Loading, Notice, Section, space, styles } from "../../components/ui";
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
            {!!detail.before && <Text numberOfLines={4} style={styles.muted}>{detail.before}</Text>}
            {detail.paragraphs.map((text, i) => <Text key={i} selectable style={styles.text}>{text}</Text>)}
            {!!detail.after && <Text numberOfLines={4} style={styles.muted}>{detail.after}</Text>}
          </View>}
    </Page>
  );
}

function TaskDetail({ detail, show, single }: {
  detail: WorkDetail; show: Preview["show"]; single: boolean;
}) {
  const task = detail.task!;
  const links = detail.links.filter(({ to }) => !single || to.sequence || to.through);
  return (
    <View style={{ gap: space.lg }}>
      <View style={{ gap: space.xs }}>
        <Text selectable style={styles.title}>{detail.heading}</Text>
        <Text style={styles.muted}>{task.status} · {task.version}</Text>
      </View>
      {!!links.length && (
        <ListGroup>
          {links.map(({ title, to }, index) => {
            const preview = t(to.sequence ? "work.original" : "work.previewConversation");
            const name = title && title !== detail.heading ? title : t("work.source", { number: index + 1 });
            return single ? (
              <ListRow key={index} icon={FileText} title={preview}
                subtitle={links.length > 1 || title !== detail.heading ? name : undefined}
                onPress={() => show(to)} />
            ) : (
              <ListRow key={index} title={name} icon={ArrowUpRight} chevron={false}
                onPress={() => show({ session: to.session })}
                accessory={!!(to.sequence || to.through) && (
                  <IconButton icon={FileText} label={t("work.previewSource", { number: index + 1 })} onPress={() => show(to)} />
                )} />
            );
          })}
        </ListGroup>
      )}
      {!!task.instruction && <Section title={t("main.instruction")}><Text selectable style={styles.text}>{task.instruction}</Text></Section>}
      {!!task.acceptance && <Section title={t("main.criteria")}><Text selectable style={styles.text}>{task.acceptance}</Text></Section>}
      {task.summaries.map((text, i) => <Text key={i} selectable style={styles.text}>{text}</Text>)}
    </View>
  );
}
