import { completeCard, targetLabels, taskRows, type TaskRow } from "@zotigo/shared/taskSessions";
import { mainSessionId } from "@zotigo/shared/runtimeSwitches";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import { sessionId, sessionTitle } from "../../core/catalog";
import { BottomSheet, ChoiceRow } from "../../components/BottomSheet";
import { Disclosure, PreviewText, SessionAction, TaskRequirements, TaskSummary } from "../conversation/TaskContent";
import { WorkPreview } from "../conversation/WorkPreview";
import type { Source } from "@zotigo/shared/workLinks";
import { useCallback, useMemo, useState } from "react";
import { FlatList, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import CircleAlert from "lucide-react-native/icons/circle-alert";
import Clock from "lucide-react-native/icons/clock";
import ClipboardList from "lucide-react-native/icons/clipboard-list";
import Archive from "lucide-react-native/icons/archive";
import ChevronLeft from "lucide-react-native/icons/chevron-left";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import { t } from "@zotigo/shared/i18n/index";
import { mainQuery, mainUsageRows, mainUsageSum, taskCards, taskHighlight, taskStatusKey, taskLabelKey,
  type MainQuery, type TaskCard, type TaskVersion, type TaskDecision } from "@zotigo/shared/mainAgent";
import { addDays, formatLongDate, systemTimeZone, todayIn } from "@zotigo/shared/usageModel";
import { Action, EmptyState, IconButton, ListGroup, ListRow, Loading, Notice, Screen, Section, Segmented,
  colors, space, styles } from "../../components/ui";
import type { Routes } from "../../navigation";
import { useDaemon } from "../../platform/context";
import { useLocale } from "../../platform/i18n";
import { useCatalogLoad, useMutation } from "../catalog/hooks";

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

function Task({ row, expanded, toggle, manage, titles, partial }: {
  row: TaskRow; partial: boolean; expanded: boolean; toggle: () => void;
  manage?: () => void; titles?: Map<string, string>;
}) {
  const {card, context} = row;
  const {fontScale} = useWindowDimensions();
  const current = card.current;
  const title = current?.title || current?.goal || taskHighlight(card)?.title || t("main.details");
  const status = t(taskLabelKey(card));
  const showFull = expanded || fontScale > 1.2;
  return <ListGroup>
    <ListRow icon={taskIcons[card.column]} title={title} titleLines={expanded ? 0 : 2}
      subtitle={context ? <View style={{flexDirection: showFull ? "column" : "row", gap: space.xs}}>
        {showFull ? <Text style={styles.muted}>{context.name}{context.more > 0 ? " +" + context.more : ""}</Text>
          : <View style={{flex: 1, minWidth: 0, flexDirection: "row"}}>
            {context.parts.length > 1 && <>
              <Text style={[styles.muted, {maxWidth: "42%"}]} numberOfLines={1}>{context.parts[0]}</Text>
              <Text style={styles.muted}> / </Text>
            </>}
            <Text style={[styles.muted, {flex: 1}]} numberOfLines={1}>{context.parts.at(-1)}</Text>
          </View>}
        {!showFull && context.more > 0 && <Text style={styles.muted}>+{context.more}</Text>}
        <Text style={[styles.muted, !showFull && {maxWidth: "55%", textAlign: "right"}]}>{status}</Text>
      </View> : status} expanded={expanded} onPress={toggle}
      accessory={manage && <IconButton icon={Ellipsis} label={t("panel.more",{title})} onPress={manage}/>} />
    {expanded && <TaskBody receipt={card} title={title} titles={titles} partial={partial && !!current} />}
  </ListGroup>;
}

function TaskBody({receipt, title, titles, partial}: {
  receipt: TaskCard; title: string; titles?: Map<string, string>; partial: boolean;
}) {
  const client = useDaemon();
  const locale = useLocale();
  const nav = useNavigation<NativeStackNavigationProp<Routes>>();
  const [source, setSource] = useState<Source>();
  const open = (id: string) => nav.navigate("Conversation", { id, title: titles?.get(id) || title, main: id === mainSessionId });
  // The attention feed omits successful siblings and the original instruction.
  // Hydrate only expanded alerts, and never mix two revisions of one task.
  const detail = useCatalogLoad(useCallback(async (signal: AbortSignal) => {
    if (!partial) return;
    const data = await client.mainOverview({ view: "task", task_id: receipt.id }, signal);
    return completeCard(receipt, data) ?? null;
  }, [client, receipt, partial]));
  const card = partial && !detail.error && detail.data ? detail.data : receipt;
  const current = card.current;
  const targets = targetLabels(card, id => titles?.get(id));
  return <View style={{ padding: space.lg, gap: space.md }}>
    {partial && (detail.error || detail.data === null
      ? <Notice error text={detail.error || t("work.unavailable")} />
      : !detail.data && <Loading />)}
    {card.events.map(item => {
      const session = targets.find(target => target.id === item.target)?.label;
      const distinguish = targets.length > 1 && session;
      const context = distinguish || item.title;
      return <View key={item.id} style={{ gap: space.sm }}>
        {(item.title !== title || card.events.length > 1) && <Text style={styles.muted}>{item.title} · {t(taskStatusKey(item))}</Text>}
        {!!item.summary && <TaskSummary text={item.summary}/>}
        {item.state === "recorded" && item.error === "policy" ? <Notice text={t("main.policyRecorded")} />
          : !!item.error && <Notice error text={item.error} />}
        {!!item.target && <View style={{flexDirection:"row",flexWrap:"wrap",columnGap:space.lg}}>
          {!!(item.followup || item.targetSequence) && <SessionAction label={t(item.followup ? "work.original" : "work.context")}
            context={t(item.followup ? "work.original" : "work.context") + " · " + context}
            onPress={() => setSource({session:item.target!,sequence:item.followup?.sequence,through:item.targetSequence})}/>}
          <SessionAction jump label={distinguish || t("work.open")} context={t("main.openTarget", { title: context })}
            onPress={() => open(item.target!)} />
        </View>}
        {item.followup && <Disclosure label={t("main.followupEvidence")}>
          <Text style={styles.muted}>{t("main.followup", { time: new Date(item.followup.finished).toLocaleString(locale) })}</Text>
          <PreviewText text={item.followup.evidence}/>
          {item.followup.previousVerdict && <Text style={styles.muted}>
            {t("main.initialReview")} · {t(`main.verdict.${item.followup.previousVerdict}`)}
          </Text>}
        </Disclosure>}
        {card.events.length > 1 && <TaskRequirements handoff={item.handoff}/>}
      </View>;
    })}
    {!card.events.some(event => event.target) && targets.map(({id, label}) =>
      <SessionAction key={id} jump label={label} onPress={() => open(id)}/>)}
    <TaskRequirements goal={current?.goal !== title ? current?.goal : undefined}
      instruction={current?.instruction} acceptance={current?.acceptance}
      handoff={card.events.length === 1 ? card.events[0].handoff : undefined}/>
    {source && <WorkPreview pages={[source]} close={() => setSource(undefined)} show={to => {
      setSource(undefined);
      if ("session" in to) open(to.session);
    }}/>}
  </View>;
}

function TaskMenu({selection, changed, close, refresh}: {
  selection: TaskVersion; changed: boolean; close: () => void; refresh: () => void;
}) {
  const client = useDaemon();
  const mutation = useMutation();
  const decide = (action: TaskDecision) => {
    void mutation.run(async () => {
      try {
        await client.decideTask(selection.id, selection.version, action);
        if (mutation.isCurrent()) close();
      } finally {
        if (mutation.isCurrent()) refresh();
      }
    });
  };
  return <BottomSheet visible title={t("main.details")} disabled={mutation.busy} onClose={close}>
    <Text style={styles.text} numberOfLines={2}>{selection.title || selection.goal}</Text>
    {mutation.error || changed ? <Notice error text={mutation.error || t("panel.updated")}/> : <>
      <Notice text={t("panel.manage")}/>
      {selection.state === "active" ? <>
        <ChoiceRow title={t("panel.complete")} disabled={mutation.busy} onPress={() => decide("complete")}/>
        <ChoiceRow title={t("panel.close")} disabled={mutation.busy} onPress={() => decide("close")}/>
      </> : <ChoiceRow title={t("panel.reopen")} disabled={mutation.busy} onPress={() => decide("reopen")}/>}
    </>}
  </BottomSheet>;
}

export function MainTasksScreen() {
  const [period, setPeriod] = useState("week");
  const [expanded, expand] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const filter = query.trim().toLowerCase();
  const { header, report, range, load } = useReport("board", period);
  const client = useDaemon();
  const catalog = useCatalogLoad(useCallback(async (signal: AbortSignal) => {
    const { sessions, workspaces } = await client.taskCatalog(signal);
    const names = new Map(workspaces.map(w => [w.id, w.title]));
    return {
      titles: new Map(sessions.map(item => [sessionId(item), sessionTitle(item)])),
      workspaces: new Map(sessions.map(item => [sessionId(item), names.get(item.organization?.workspace_id ?? "")])),
    };
  }, [client]), false, client);
  const [selection, select] = useState<TaskVersion>();
  const all = useMemo(() => report ? taskCards(report, range) : [], [report, range]);
  const items = useMemo(() => {
    const cards = taskRows(all, id => catalog.data?.titles.get(id), filter, id => catalog.data?.workspaces.get(id));
    return ["attention", "progress", "results", "closed"].flatMap(column => {
      if (!range && column !== "attention") return [];
      return cards.filter(row => row.card.column === column).map((row, i) => ({ ...row, first: !i }));
    });
  }, [all, range, catalog.data, filter]);
  return <>
    <FlatList style={styles.screen} contentContainerStyle={[styles.content, { maxWidth: 680, width: "100%", alignSelf: "center" }]}
      keyboardShouldPersistTaps="handled" refreshing={load.loading && !!report} onRefresh={() => { load.refresh(); catalog.refresh(); }}
      ListHeaderComponent={<View style={{gap:space.sm}}>
        <Segmented value={period} onChange={setPeriod} label={t("main.range")} choices={[
          { value: "day", label: t("main.single") }, { value: "week", label: t("main.week") },
          { value: "attention", label: t("main.group.attention") },
        ]} />
        {period === "attention" && <Notice text={t("main.alertScope")} />}
        {header}
        <TextInput style={styles.input} accessibilityLabel={t("panel.filter")} placeholder={t("panel.filter")}
          placeholderTextColor={colors.faint} autoCorrect={false} autoCapitalize="none" clearButtonMode="while-editing"
          value={query} onChangeText={setQuery}/>
        {!!catalog.error && <Notice error text={catalog.error}/>}
      </View>}
      data={items} keyExtractor={({card}) => card.id}
      ListEmptyComponent={report && !load.error ? <EmptyState title={t(range || filter ? "main.noMatches" : "main.noAlerts")} /> : null}
      renderItem={({item}) => {
        const {card, first} = item;
        const version = card.current;
        const canManage = report?.taskActions && !load.error && !load.loading &&
          (version?.state === "active" || version?.state === "closed");
        return <View style={{gap:space.sm,marginTop:first ? space.sm : 0}}>
          {first && <Text accessibilityRole="header" style={styles.sectionTitle}>{t(`main.group.${card.column}`)}</Text>}
          <Task key={version?.version} row={item} partial={!range} titles={catalog.data?.titles}
            manage={canManage ? () => select(version) : undefined} expanded={expanded.includes(card.id)}
            toggle={() => expand(prev => prev.includes(card.id) ? prev.filter(id => id !== card.id) : [...prev,card.id])} />
        </View>;
      }} />
    {selection && <TaskMenu selection={selection} close={() => select(undefined)} refresh={load.refresh}
      changed={!report?.taskActions || !all.some(card => card.id === selection.id && card.current?.version === selection.version)}/>}
  </>;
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
