import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Animated, Easing, FlatList, Keyboard, Platform, ScrollView, Text, View } from "react-native";
import ChevronLeft from "lucide-react-native/icons/chevron-left";
import { useReducedMotion } from "./useLayoutTransition";
import { stateLabel } from "@zotigo/shared/i18n/display";
import { t } from "@zotigo/shared/i18n/index";
import { buildToolRenderProjection, hasVisibleAssistantContent } from "@zotigo/shared/sessionDisplay";
import type { SubagentRound } from "@zotigo/shared/subagentRounds";
import { useLocale } from "../platform/i18n";
import { colors, EmptyState, IconButton, ListRow, space, styles } from "./ui";
import { touch } from "../theme";
import { MessageCard } from "./MessageCard";

export type SubagentContentProps = {
  threads?: Map<string, SubagentRound[]>;
  onSelection: NonNullable<ComponentProps<typeof MessageCard>["onSelectText"]>;
  sessionId: string;
  openFile: (path: string) => void;
};

const actionsPage = 0;
const listPage = 1;
const detailPage = 2;

export function SubagentStack({ actions, ...props }: SubagentContentProps & {
  actions: (openList: () => void) => ReactNode;
}) {
  useLocale();
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(actionsPage);
  const [retained, setRetained] = useState(actionsPage);
  const [id, setId] = useState("");
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(actionsPage)).current;
  // One continuous position keeps both pages and the header in sync, even on a quick reversal.
  useLayoutEffect(() => {
    if (reduced) {
      progress.setValue(page);
      setRetained(page);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: page,
      duration: 330,
      easing: Easing.bezier(0.32, 0.72, 0, 1),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start(({ finished }) => {
      if (finished) setRetained(page);
    });
    return () => animation.stop();
  }, [page, progress, reduced]);

  const motion = useMemo(() => [actionsPage, listPage, detailPage].map(index => {
    const inputRange = [index - 1, index, index + 1];
    const translateX = progress.interpolate({
      inputRange, outputRange: [width, 0, -width * 0.28], extrapolate: "clamp",
    });
    const opacity = progress.interpolate({
      inputRange, outputRange: [1, 1, 0.55], extrapolate: "clamp",
    });
    const titleOpacity = progress.interpolate({
      inputRange: [index - 0.5, index, index + 0.5], outputRange: [0, 1, 0], extrapolate: "clamp",
    });
    return { translateX, opacity, titleOpacity };
  }), [progress, width]);
  const backOpacity = useMemo(() => progress.interpolate({
    inputRange: [0.5, 1], outputRange: [0, 1], extrapolate: "clamp",
  }), [progress]);
  const titles = [
    t("mobileUi.conversationActions"), t("app.subagents"),
    props.threads?.get(id)?.[0]?.name ?? t("app.subagent"),
  ];
  // Keep the outgoing transcript intact until it clears the list. The header can still go back.
  const last = Math.max(page, retained);
  const activeBody = page === last ? page : undefined;
  function push(next: number) {
    setRetained(next);
    setPage(next);
  }
  function body(index: number) {
    if (index === actionsPage) return (
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ padding: space.lg, gap: space.sm }}>
        {actions(() => { Keyboard.dismiss(); push(listPage); })}
      </ScrollView>
    );
    if (index === detailPage) return (
      <View style={{ flex: 1, paddingHorizontal: space.lg, paddingBottom: space.md }}>
        <SubagentTranscript key={id} {...props} id={id} />
      </View>
    );
    if (!props.threads?.size) return <EmptyState title={t("subagentPanel.subagentIsUnavailable")} />;
    return (
      <FlatList
        data={[...props.threads.values()]}
        keyExtractor={entries => entries[0].id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.md }}
        renderItem={({ item: entries }) => {
          const latest = entries[entries.length - 1];
          return <ListRow title={latest.name} subtitle={latest.task}
            value={t("subagentPanel.round", { n: latest.number }) + " · " + stateLabel(latest.status)}
            onPress={() => { setId(latest.id); push(detailPage); }} />;
        }}
      />
    );
  }

  return (
    <View style={{ flex: 1 }} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      <View style={{ marginTop: space.sm, minHeight: touch, justifyContent: "center" }}>
        {last !== actionsPage && (
          <Animated.View style={{ position: "absolute", left: space.sm, opacity: backOpacity }}
            pointerEvents={page === actionsPage ? "none" : "auto"}
            accessibilityElementsHidden={page === actionsPage}
            importantForAccessibility={page === actionsPage ? "no-hide-descendants" : "auto"}>
            <IconButton icon={ChevronLeft}
              label={page === detailPage ? t("subagentPanel.backToSubagents") : t("mobileUi.backToConversationActions")}
              onPress={() => setPage(page === detailPage ? listPage : actionsPage)} />
          </Animated.View>
        )}
        {titles.slice(0, last + 1).map((title, index) => (
          <Animated.Text key={index} numberOfLines={1} accessibilityRole="header"
            accessibilityElementsHidden={page !== index}
            importantForAccessibility={page === index ? "auto" : "no-hide-descendants"}
            pointerEvents="none"
            style={[styles.title, {
              position: page === index ? "relative" : "absolute",
              marginLeft: index === actionsPage ? 20 : touch + space.sm, marginRight: touch + space.sm,
              opacity: motion[index].titleOpacity,
            }]}>{title}</Animated.Text>
        ))}
      </View>
      <View style={{ flex: 1, overflow: "hidden" }}>
        {motion.slice(0, last + 1).map(({ translateX, opacity }, index) => (
          <Animated.View key={index} pointerEvents={activeBody === index ? "auto" : "none"}
            accessibilityElementsHidden={activeBody !== index}
            importantForAccessibility={activeBody === index ? "auto" : "no-hide-descendants"}
            style={{ position: "absolute", inset: 0, backgroundColor: colors.background, transform: [{ translateX }] }}>
            <Animated.View style={{ flex: 1, opacity }}>{body(index)}</Animated.View>
          </Animated.View>
        ))}
      </View>
    </View>
  );
}

function RoundHeader({ round }: { round: SubagentRound }) {
  return (
    <View style={{ padding: space.lg, gap: space.sm }}>
      <Text style={styles.muted}>{t("subagentPanel.round", { n: round.number })} · {stateLabel(round.status)}</Text>
      {!!round.task && <Text selectable style={styles.text}>{round.task}</Text>}
    </View>
  );
}

export function SubagentTranscript({ threads, id, round: target, sessionId, openFile, onSelection }:
  SubagentContentProps & { id: string; round?: number }) {
  useLocale();
  const rounds = threads?.get(id);
  const rows = useMemo(() => rounds?.flatMap(round => {
    const projection = buildToolRenderProjection(round.items, round.status === "running");
    return [
      { key: String(round.number), round, item: undefined, projection },
      ...round.items.filter(item => hasVisibleAssistantContent(item, projection))
        .map(item => ({ key: item.id, round, item, projection })),
    ];
  }), [rounds]);
  const list = useRef<FlatList<NonNullable<typeof rows>[number]>>(null);
  const pendingIndex = useRef<number | undefined>(undefined);
  const attempts = useRef(0);
  const index = target === undefined ? undefined : rows?.findIndex(row => !row.item && row.round.number === target);
  useEffect(() => {
    pendingIndex.current = index !== undefined && index > 0 ? index : undefined;
    attempts.current = 0;
    const frame = requestAnimationFrame(positionRound);
    return () => cancelAnimationFrame(frame);
  }, [id, target, index]);
  function positionRound() {
    if (!list.current || pendingIndex.current === undefined) return;
    const index = pendingIndex.current;
    pendingIndex.current = undefined;
    list.current.scrollToIndex({ index, animated: false });
  }
  if (!rows || index === -1) return <EmptyState title={t("subagentPanel.subagentIsUnavailable")} />;
  return (
    <FlatList
      key={id}
      ref={list}
      data={rows}
      onContentSizeChange={positionRound}
      onScrollBeginDrag={() => { pendingIndex.current = undefined; }}
      onScrollToIndexFailed={({ index, averageItemLength }) => {
        if (++attempts.current > 5) return;
        pendingIndex.current = index;
        list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
      }}
      keyboardShouldPersistTaps="handled"
      renderItem={({ item: row }) => row.item ? (
        <MessageCard item={row.item} sessionId={sessionId} projection={row.projection}
          openFile={openFile} onSelectText={onSelection} />
      ) : <RoundHeader round={row.round} />}
    />
  );
}
