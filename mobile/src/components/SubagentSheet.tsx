import { useEffect, useMemo, useRef, type ComponentProps } from "react";
import { FlatList, Platform, Text, View } from "react-native";
import { stateLabel } from "@zotigo/shared/i18n/display";
import { t } from "@zotigo/shared/i18n/index";
import { buildToolRenderProjection, hasVisibleAssistantContent } from "@zotigo/shared/sessionDisplay";
import type { SubagentRound } from "@zotigo/shared/subagentRounds";
import { useLocale } from "../platform/i18n";
import { Action, ListRow, space, styles } from "./ui";
import { BottomSheet } from "./BottomSheet";
import { MessageCard } from "./MessageCard";

export function SubagentSheet({ threads, selected, select, sessionId, openFile, onSelection }: {
  threads: Map<string, SubagentRound[]>;
  selected?: { id: string; round?: number };
  select: (target?: { id: string; round?: number }) => void;
  onSelection: NonNullable<ComponentProps<typeof MessageCard>["onSelectText"]>;
  sessionId: string;
  openFile: (path: string) => void;
}) {
  useLocale();
  const rounds = selected?.id ? threads.get(selected.id) : undefined;
  const afterDismiss = useRef<(() => void) | undefined>(undefined);
  function leave(action: () => void) {
    select();
    if (Platform.OS === "ios") afterDismiss.current = action;
    else action();
  }
  const rows = useMemo(() => rounds?.flatMap(round => {
    const projection = buildToolRenderProjection(round.items);
    return [
      { key: String(round.number), round, item: undefined, projection },
      ...round.items.filter(item => hasVisibleAssistantContent(item, projection))
        .map(item => ({ key: item.id, round, item, projection })),
    ];
  }), [rounds]);
  const list = useRef<FlatList<NonNullable<typeof rows>[number]>>(null);
  const pendingIndex = useRef<number | undefined>(undefined);
  const attempts = useRef(0);
  useEffect(() => {
    const index = rows?.findIndex(row => !row.item && row.round.number === selected?.round);
    pendingIndex.current = index !== undefined && index > 0 ? index : undefined;
    attempts.current = 0;
    const frame = requestAnimationFrame(positionRound);
    return () => cancelAnimationFrame(frame);
  }, [selected]);
  function positionRound() {
    if (!list.current || pendingIndex.current === undefined) return;
    const index = pendingIndex.current;
    pendingIndex.current = undefined;
    list.current.scrollToIndex({ index, animated: false });
  }
  return (
    <BottomSheet visible={!!selected} onDismiss={() => {
      const action = afterDismiss.current;
      afterDismiss.current = undefined;
      action?.();
    }} scroll={false} title={rounds?.[0].name ?? t("app.subagents")} onClose={() => select()}>
      {rows ? (
        <>
          <Action secondary label={t("subagentPanel.backToSubagents")} onPress={() => select({ id: "" })} />
          <FlatList
            key={selected?.id}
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
                openFile={path => leave(() => openFile(path))}
                onSelectText={value => leave(() => onSelection(value))} />
            ) : (
              <View style={{ padding: space.lg, gap: space.sm }}>
                <Text style={styles.muted}>{t("subagentPanel.round", { n: row.round.number })} · {stateLabel(row.round.status)}</Text>
                {!!row.round.task && <Text selectable style={styles.text}>{row.round.task}</Text>}
              </View>
            )}
          />
        </>
      ) : (
        <FlatList
          data={[...threads.values()]}
          keyExtractor={entries => entries[0].id}
          renderItem={({ item: entries }) => {
            const latest = entries[entries.length - 1];
            return <ListRow title={latest.name} subtitle={latest.task}
              value={t("subagentPanel.round", { n: latest.number }) + " · " + stateLabel(latest.status)}
              onPress={() => select({ id: latest.id })} />;
          }}
        />
      )}
    </BottomSheet>
  );
}
