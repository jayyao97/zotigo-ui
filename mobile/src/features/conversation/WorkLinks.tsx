import { SaveMark } from "./Attention";
import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import Bell from "lucide-react-native/icons/bell";
import { t } from "@zotigo/shared/i18n/index";
import {
  mainReport,
  reportTime,
  relatedFilters,
  relatedPage,
  relatedQuery,
  relatedSubtitle,
  type RelatedFilter,
  type Dispatch,
  type WorkLink,
} from "@zotigo/shared/workLinks";
import type { DisplayItem } from "@zotigo/shared/zotigod";
import { WorkPreview, type ConversationSheet } from "./WorkPreview";
import { Action, ListRow, Loading, Notice, Segmented, colors, space, styles } from "../../components/ui";
import { useDaemon } from "../../platform/context";
import { useCatalogLoad } from "../catalog/hooks";

type Show = (target: WorkLink) => void;

export function ReportHeading({ item, id }: { item: DisplayItem; id: string }) {
  const report = mainReport(id, item);
  if (!report) return null;
  return (
    <View
      style={{
        marginHorizontal: space.lg,
        marginTop: space.xl,
        paddingTop: space.md,
        borderTopWidth: 1,
        borderColor: colors.border,
        flexDirection: "row",
        alignItems: "center",
        gap: space.sm,
        flexWrap: "wrap",
      }}
    >
      <Bell size={15} color={colors.muted} />
      <Text style={styles.muted}>{t(report.kind === "task" ? "work.report" : "work.inbox")}</Text>
      <Text style={styles.muted}>{reportTime(item)}</Text>
      {!report.task_id && !report.sources?.length && <SaveMark session={id} item={item} />}
      {!!report.title && (
        <Text numberOfLines={2} style={styles.text}>
          {report.title}
        </Text>
      )}
    </View>
  );
}

export function ReportLinks({ item, id, show }: { item: DisplayItem; id: string; show: Show }) {
  const report = mainReport(id, item);
  const sources = report?.sources ?? [];
  if (!report || (!report.task_id && !sources.length)) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", paddingHorizontal: space.sm }}>
      {sources.map((s, i) => (
        <Action
          secondary
          key={s.session}
          onPress={() => show(s)}
          label={
            sources.length > 1
              ? t("work.source", { number: i + 1 })
              : t(s.sequence ? "work.original" : s.through ? "work.context" : "work.open")
          }
        />
      ))}
      {report.task_id && (
        <Action
          secondary
          label={t("work.task")}
          onPress={() => show({ task: report.task_id!, version: report.version })}
        />
      )}
      <SaveMark session={id} item={item} />
    </View>
  );
}

export function DispatchLinks({ rows, show }: { rows: Dispatch[]; show: Show }) {
  return (
    <View>
      {rows.map((row) => (
        <ListRow
          key={row.command}
          title={row.title || t("work.open")}
          subtitle={t(`work.${row.status}`)}
          onPress={() => show({ session: row.session })}
          accessory={
            row.task && (
              <Action
                secondary
                label={t("work.task")}
                onPress={() => show({ task: row.task!, version: row.version })}
              />
            )
          }
        />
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
