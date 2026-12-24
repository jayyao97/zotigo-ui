import { SessionAction, TaskSummary } from "./TaskContent";
import type { ReactNode } from "react";
import { SaveMark } from "./Attention";
import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import Check from "lucide-react-native/icons/check";
import ListChecks from "lucide-react-native/icons/list-checks";
import Bell from "lucide-react-native/icons/bell";
import { t } from "@zotigo/shared/i18n/index";
import {
  mainReport,
  reportTime,
  dispatchLabel,
  relatedFilters,
  relatedPage,
  relatedQuery,
  relatedSubtitle,
  type RelatedFilter,
  type Dispatch,
  type Report,
  type WorkLink,
} from "@zotigo/shared/workLinks";
import type { DisplayItem } from "@zotigo/shared/zotigod";
import { WorkPreview, type ConversationSheet } from "./WorkPreview";
import { Action, IconButton, ListRow, Loading, Notice, Segmented, colors, space, styles } from "../../components/ui";
import { useDaemon } from "../../platform/context";
import { useCatalogLoad } from "../catalog/hooks";

type Show = (target: WorkLink) => void;

type ReportProps = { item: DisplayItem; id: string };

export function ReportRow({ item, id, show, onToggle, children }: ReportProps & {
  show: Show; onToggle: () => void; children: ReactNode;
}) {
  const report = mainReport(id, item);
  if (!report) return children;
  const part = item.content?.length === 1 && item.content[0];
  const summary = report.kind === "task" && part && part.type === "text" && part.text;
  // An inverted FlatList reverses the direct children of each native cell.
  // Keep the heading, body and controls together in a single normal column.
  return (
    <View collapsable={false}>
      <ReportHeading item={item} id={id} report={report} />
      {summary ? <TaskSummary text={summary} onToggle={onToggle}>{children}</TaskSummary> : children}
      <ReportLinks item={item} id={id} report={report} show={show} />
    </View>
  );
}

function ReportHeading({ item, id, report }: ReportProps & { report: Report }) {
  return (
    <View
      style={{
        marginHorizontal: space.lg,
        marginTop: space.xl,
        paddingTop: space.md,
        borderTopWidth: 1,
        borderColor: colors.border,
        gap: space.sm,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" }}>
        <Bell size={15} color={colors.muted} />
        <Text style={styles.muted}>{t(report.kind === "task" ? "work.report" : "work.inbox")}</Text>
        <Text style={[styles.muted, { marginLeft: "auto" }]}>{reportTime(item)}</Text>
        {!report.task_id && !report.sources?.length && <SaveMark session={id} item={item} context={report.title || reportTime(item)} />}
      </View>
      {!!report.title && (
        <Text style={[styles.text, { fontWeight: "600" }]}>
          {report.title}
        </Text>
      )}
    </View>
  );
}

function ReportLinks({ item, id, report, show }: ReportProps & { report: Report; show: Show }) {
  const sources = report.sources ?? [];
  if (!report.task_id && !sources.length) return null;
  const context = report.title || reportTime(item);
  const describe = (label: string) => context ? label + " · " + context : label;
  const single = sources.length === 1 ? sources[0] : undefined;
  const task = report.task_id ? { task: report.task_id, version: report.version } : undefined;
  return (
    <View style={{ paddingHorizontal: space.sm }}>
      {sources.length > 1 && (
        <View style={{ marginHorizontal: space.sm }}>
          {sources.map((source, index) => (
            <View key={source.session} style={{flexDirection:"row", flexWrap:"wrap", columnGap:space.md}}>
              {!!(source.sequence || source.through) && <SessionAction
                label={t("work.previewSource", {number:index+1})}
                context={describe(t("work.previewSource", {number:index+1}))} onPress={() => show(source)}/>}
              <SessionAction jump label={t("work.openSource", {number:index+1})}
                context={describe(t("work.openSource", {number:index+1}))} onPress={() => show({session:source.session})}/>
            </View>
          ))}
        </View>
      )}
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap:space.md, paddingLeft:space.sm }}>
        {single && !!(single.sequence || single.through) && <SessionAction
          label={t(single.sequence ? "work.original" : "work.previewConversation")}
          context={describe(t(single.sequence ? "work.original" : "work.previewConversation"))} onPress={() => show(single)}/>}
        {single && <SessionAction jump label={t("work.open")} context={describe(t("work.open"))}
          onPress={() => show({session:single.session})}/>}
        <View style={{ marginLeft: "auto", flexDirection: "row" }}>
          {task && <IconButton icon={ListChecks} label={describe(t("work.task"))} onPress={() => show(task)} />}
          <SaveMark session={id} item={item} context={context} />
        </View>
      </View>
    </View>
  );
}

export function DispatchLinks({ rows, show }: { rows: Dispatch[]; show: Show }) {
  return (
    <View>
      {rows.map((row, index) => (
        <View key={row.command} style={{paddingHorizontal:space.lg, flexDirection:"row", alignItems:"center", flexWrap:"wrap", columnGap:space.md}}>
          {row.status === "accepted"
            ? <Check size={16} color={colors.muted} accessible accessibilityLabel={t("work.accepted")}/>
            : <Text style={styles.muted}>{t(`work.${row.status}`)}</Text>}
          <SessionAction jump label={dispatchLabel(index, rows.length)} onPress={() => show({session:row.session})}/>
          {!!row.task && <IconButton icon={ListChecks} label={t("work.task") + " · " + dispatchLabel(index, rows.length)}
            onPress={() => show({task:row.task!,version:row.version})}/>}
        </View>
      ))}
    </View>
  );
}

export function RelatedTasks({ id, sheet, revision }: { id: string; sheet: ConversationSheet; revision: number }) {
  const [filter, setFilter] = useState<RelatedFilter>("open");
  const [page, setPage] = useState(0);
  useEffect(() => {
    if (!sheet.listOpen) {
      setPage(0);
      setFilter("open");
    }
  }, [sheet.listOpen]);
  return (
    <WorkPreview {...sheet} listTitle={sheet.listOpen ? t("work.related") : undefined}>
      <Segmented
        value={filter}
        label={t("work.related")}
        choices={relatedFilters.map((value) => ({ value, label: t(`work.filter.${value}`) }))}
        onChange={(value) => {
          setFilter(value);
          setPage(0);
        }}
      />
      <Assignments
        key={filter + page}
        id={id}
        revision={revision}
        filter={filter}
        page={page}
        go={setPage}
        show={sheet.show}
      />
    </WorkPreview>
  );
}

function Assignments({
  id,
  revision,
  filter,
  page,
  go,
  show,
}: {
  id: string;
  revision: number;
  filter: RelatedFilter;
  page: number;
  go: (n: number) => void;
  show: Show;
}) {
  const client = useDaemon();
  const { data, error, refresh } = useCatalogLoad(
    useCallback(
      async (signal: AbortSignal) =>
        relatedPage(await client.mainOverview(relatedQuery(id, filter, page), signal), filter, page),
      [client, id, revision, filter, page],
    ),
    true,
  );
  useEffect(() => {
    if (data && page > data.last) go(data.last);
  }, [page, data, go]);
  if (error && !data)
    return (
      <>
        <Notice error text={t("work.unavailable")} />
        <Action secondary label={t("handoff.retry")} onPress={refresh} />
      </>
    );
  if (!data) return <Loading />;
  return (
    <>
      {error && <Notice error text={t("work.unavailable")} />}
      {data.legacy && <Notice text={t("work.legacy")} />}
      <Notice text={data.total ? t("work.related") + " · " + data.total : t("work.none")} />
      {data.rows.map((row) => (
        <ListRow
          key={row.id}
          title={row.goal}
          titleLines={2}
          subtitle={relatedSubtitle(row)}
          subtitleLines={0}
          onPress={() => show({ task: row.id, version: row.version })}
        />
      ))}
      {data.last > 0 && (
        <View
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}
        >
          <Action secondary label={t("schedules.previousPage")} disabled={!page} onPress={() => go(page - 1)} />
          <Text style={styles.muted}>{t("work.page", { current: page + 1, total: data.last + 1 })}</Text>
          <Action
            secondary
            label={t("schedules.nextPage")}
            disabled={page >= data.last}
            onPress={() => go(page + 1)}
          />
        </View>
      )}
    </>
  );
}
