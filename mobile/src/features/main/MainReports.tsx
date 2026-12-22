import { WorkPreview } from "../conversation/WorkPreview";
import type { Source } from "@zotigo/shared/workLinks";
import { useCallback, useMemo, useState } from "react";
import { FlatList, Text, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import CircleAlert from "lucide-react-native/icons/circle-alert";
import Clock from "lucide-react-native/icons/clock";
import ClipboardList from "lucide-react-native/icons/clipboard-list";
import Archive from "lucide-react-native/icons/archive";
import ChevronLeft from "lucide-react-native/icons/chevron-left";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import { t } from "@zotigo/shared/i18n/index";
import { mainQuery, mainUsageRows, mainUsageSum, taskCards, taskHighlight, taskStatusKey,
  type MainQuery, type TaskCard } from "@zotigo/shared/mainAgent";
import { addDays, formatLongDate, systemTimeZone, todayIn } from "@zotigo/shared/usageModel";
import { Action, EmptyState, IconButton, ListGroup, ListRow, Loading, Notice, Screen, Section, Segmented,
  space, styles } from "../../components/ui";
import type { Routes } from "../../navigation";
import { useDaemon } from "../../platform/context";
import { useLocale } from "../../platform/i18n";
import { useCatalogLoad } from "../catalog/hooks";

function useReport(view: MainQuery["view"], period = "day") {
  const client = useDaemon();
  const locale = useLocale();
  const [selected, select] = useState("");
  const zone = systemTimeZone();
  const today = todayIn(zone);
  const day = selected || today;
  const range = useMemo(() => period === "attention" ? undefined :
    mainQuery(view, day, period === "week" ? 7 : 1), [day, view, period, zone]);
  const load = useCatalogLoad(useCallback(async (signal: AbortSignal) => ({
    range, report: await client.mainOverview(range ?? { view: "attention" }, signal),
  }), [client, range]), true);
  const report = load.data?.range === range ? load.data?.report : undefined;
  const header = <>
    {range && <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
      <IconButton icon={ChevronLeft} label={t("main.previous")} onPress={() => select(addDays(day, -1))} />
      <View style={{ flex: 1, alignItems: "center" }}>
        <Text style={styles.text}>{formatLongDate(day, locale)}</Text>
        {day !== today && <Action secondary label={t("main.today")} onPress={() => select("")} />}
      </View>
      <IconButton icon={ChevronRight} label={t("main.next")} disabled={day >= today}
        onPress={() => select(addDays(day, 1))} />
    </View>}
    {load.error ? <>
      <Notice error text={load.error} />
      <Action label={t("app.retry2")} disabled={load.loading} onPress={load.refresh} />
    </> : !report && <Loading />}
  </>;
  return { report, range, zone, header, load };
}

const taskIcons = { attention: CircleAlert, progress: Clock, results: ClipboardList, closed: Archive };

function Task({ card, expanded, toggle }: { card: TaskCard; expanded: boolean; toggle: () => void }) {
  const nav = useNavigation<NativeStackNavigationProp<Routes>>();
  const [source,setSource] = useState<Source>();
  const current = card.current;
  const locale = useLocale();
  const event = taskHighlight(card);
  const title = current?.goal || event?.title || t("main.details");
  const status = !event ? t(current?.state === "active" ? "main.awaiting" :
    current?.state === "closed" ? "main.closedTask" : "main.state.cancelled")
    : t(taskStatusKey(event));
  return <ListGroup>
    <ListRow icon={taskIcons[card.column]} title={title} titleLines={expanded ? 0 : 2} subtitle={status} subtitleLines={expanded ? 0 : 2} expanded={expanded} onPress={toggle} />
    {expanded && <View style={{ padding: space.lg, gap: space.md }}>
      {!!current?.instruction && <Section title={t("main.instruction")}><Text selectable style={styles.text}>{current.instruction}</Text></Section>}
      {!!current?.acceptance && <Section title={t("main.criteria")}><Text selectable style={styles.text}>{current.acceptance}</Text></Section>}
      {card.events.map(item => <View key={item.id} style={{ gap: space.sm }}>
        {(item.title !== title || card.events.length > 1) && <Text style={styles.muted}>{item.title} · {t(taskStatusKey(item))}</Text>}
        {item.followup && <Text style={styles.muted}>{t("main.followup", { time: new Date(item.followup.finished).toLocaleString(locale) })}</Text>}
        {!!item.summary && <Text selectable style={styles.text}>{item.summary}</Text>}
        {item.followup && <>
          <Text style={styles.muted}>{t("main.followupEvidence")}</Text>
          <Text selectable style={styles.text}>{item.followup.evidence}</Text>
          {item.followup.previousVerdict && <Text style={styles.muted}>
            {t("main.initialReview")} · {t(`main.verdict.${item.followup.previousVerdict}`)}
          </Text>}
        </>}
        {!!item.handoff && <Text selectable style={styles.text}>{item.handoff}</Text>}
        {item.state === "recorded" && item.error === "policy" ? <Notice text={t("main.policyRecorded")} />
          : !!item.error && <Notice error text={item.error} />}
        {item.target && !!(item.followup || item.targetSequence) && <Action secondary label={t(item.followup ? "work.original" : "work.context")}
          onPress={() => setSource({session:item.target!,sequence:item.followup?.sequence,through:item.targetSequence})}/>}
        {!!item.target && <Action block label={t("main.openTarget", { title: item.title })}
          onPress={() => nav.navigate("Conversation", { id: item.target!, title: item.title })} />}
      </View>)}
    </View>}
    {source && <WorkPreview pages={[source]} close={() => setSource(undefined)} show={to => {
      setSource(undefined);
      if ("session" in to) nav.navigate("Conversation",{id:to.session,title});
    }}/>}
  </ListGroup>;
}

export function MainTasksScreen() {
  const [period, setPeriod] = useState("week");
  const [expanded, expand] = useState("");
  const { header, report, range, load } = useReport("board", period);
  const items = useMemo(() => {
    const cards = report ? taskCards(report, range) : [];
    return ["attention", "progress", "results", "closed"].flatMap(column => {
      if (!range && column !== "attention") return [];
      return cards.filter(card => card.column === column).map((card, i) => ({ card, first: !i }));
    });
  }, [report, range]);
  return <FlatList style={styles.screen} contentContainerStyle={[styles.content, { maxWidth: 680, width: "100%", alignSelf: "center" }]}
    refreshing={load.loading && !!report} onRefresh={load.refresh}
    ListHeaderComponent={<>
      <Segmented value={period} onChange={setPeriod} label={t("main.range")} choices={[
        { value: "day", label: t("main.single") }, { value: "week", label: t("main.week") },
        { value: "attention", label: t("main.group.attention") },
      ]} />
      {period === "attention" && <Notice text={t("main.alertScope")} />}
      {header}
    </>}
    data={items} keyExtractor={({ card }) => card.id}
    ListEmptyComponent={report && !load.error ? <EmptyState title={t(range ? "main.noMatches" : "main.noAlerts")} /> : null}
    renderItem={({ item: { card, first } }) => <View style={{ gap: space.sm, marginTop: first ? space.sm : 0 }}>
      {first && <Text accessibilityRole="header" style={styles.sectionTitle}>{t(`main.group.${card.column}`)}</Text>}
      <Task card={card} expanded={expanded === card.id} toggle={() => expand(expanded === card.id ? "" : card.id)} />
    </View>} />;
}

export function MainUsageScreen() {
  const { report, range, header, zone } = useReport("usage");
  const rows = report ? mainUsageRows(report, range) : [];
  const [expanded, expand] = useState("");
  const total = (group: typeof rows) => mainUsageSum(group, row => row.cost.usage?.total_tokens);
  return <Screen>
    {header}
    {report && (rows.length ? <>
      <Section title={t("main.window", { zone })} footer={t("main.coverage")}>
        <ListGroup>
          <ListRow title={t("main.observed")} value={total(rows)} />
          <ListRow title={t("main.reasoning")} value={mainUsageSum(rows, r => r.cost.usage?.reasoning_tokens)} />
          <ListRow title={t("main.callCount")} value={mainUsageSum(rows, r => r.cost.calls, false)} />
        </ListGroup>
      </Section>
      <Section title={t("main.stages")}>
        <ListGroup>
          {[...new Set(rows.map(r => r.stage))].map(stage => {
            const group = rows.filter(r => r.stage === stage);
            const shown = expanded === stage;
            return <ListRow key={stage} title={t(`main.${stage}`)} expanded={shown}
              onPress={() => expand(shown ? "" : stage)} subtitleLines={shown ? 0 : 2}
              subtitle={shown ? t("main.tokenDetail", {
                total: total(group), input: mainUsageSum(group, r => r.cost.usage?.input_tokens),
                read: mainUsageSum(group, r => r.cost.usage?.cache_read_input_tokens),
                write: mainUsageSum(group, r => r.cost.usage?.cache_creation_input_tokens),
                output: mainUsageSum(group, r => r.cost.usage?.output_tokens),
                reasoning: mainUsageSum(group, r => r.cost.usage?.reasoning_tokens),
              }) : t("main.count", { value: total(group) })} />;
          })}
        </ListGroup>
      </Section>
    </> : <EmptyState title={t("main.noDailyUsage")} />)}
  </Screen>;
}
