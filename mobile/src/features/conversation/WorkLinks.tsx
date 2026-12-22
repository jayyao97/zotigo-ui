import { SaveMark } from "./Attention";
import { useCallback } from "react";
import { Text, View } from "react-native";
import Bell from "lucide-react-native/icons/bell";
import { t } from "@zotigo/shared/i18n/index";
import {
  mainReport,
  reportTime,
  relatedTasks,
  type Dispatch,
  type WorkLink,
} from "@zotigo/shared/workLinks";
import type { DisplayItem } from "@zotigo/shared/zotigod";
import { WorkPreview, type ConversationSheet } from "./WorkPreview";
import { Action, ListRow, colors, space, styles } from "../../components/ui";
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
  if (!report) return null;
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
  const client = useDaemon();
  const load = useCatalogLoad(
    useCallback(
      async (signal: AbortSignal) => {
        if (!(await client.health(signal)).features?.includes("main_agent_links")) return [];
        return relatedTasks(await client.mainOverview({ view: "related", session_id: id }, signal));
      },
      [client, id, revision],
    ),
  );
  return (
    <>
      {!!load.data?.length && (
        <ListRow
          title={t("work.related")}
          value={String(load.data.length)}
          expanded={sheet.listOpen}
          onPress={sheet.openList}
        />
      )}
      <WorkPreview {...sheet} listTitle={sheet.listOpen ? t("work.related") : undefined}>
        {load.data?.map((row) => (
          <ListRow
            key={row.id}
            title={row.goal}
            onPress={() => sheet.show({ task: row.id, version: row.version })}
          />
        ))}
      </WorkPreview>
    </>
  );
}
