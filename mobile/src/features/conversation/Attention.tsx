import { useCallback, useState, useEffect, useSyncExternalStore } from "react";
import { View, Text, Alert, Platform, ScrollView, Pressable } from "react-native";
import Bookmark from "lucide-react-native/icons/bookmark";
import BookmarkCheck from "lucide-react-native/icons/bookmark-check";
import Clock from "lucide-react-native/icons/clock";
import Undo from "lucide-react-native/icons/undo-2";
import Check from "lucide-react-native/icons/check";
import {
  isText,
  Personal,
  anchor,
  caption,
  inbox,
  filters,
  emptyIndex,
  dueTime,
  localKey,
  insertMention,
  shortMentionTitle,
  mentionQuery,
  references,
  type Filter,
  type Entry,
} from "@zotigo/shared/attention";
import type { DisplayItem } from "@zotigo/shared/zotigod";
import type { WorkLink } from "@zotigo/shared/workLinks";
import { t } from "@zotigo/shared/i18n/index";
import { storage } from "../../platform/storage";
import { useDaemon } from "../../platform/context";
import type { DaemonClient } from "../../core/client";
import { useCatalogLoad } from "../catalog/hooks";
import { IconButton, ListRow, space, colors, styles } from "../../components/ui";
import X from "lucide-react-native/icons/x";
const stores = new WeakMap<DaemonClient, Personal>();
export function personalFor(client: DaemonClient) {
  let store = stores.get(client);
  if (!store) {
    store = new Personal(storage, localKey(client.connection.id));
    stores.set(client, store);
  }
  return store;
}
type Show = (link: WorkLink) => void;
export function useAgenda(active: boolean, sessionTitle: (id: string) => string | undefined) {
  const client = useDaemon(),
    personal = personalFor(client);
  const marks = useSyncExternalStore(personal.subscribe, personal.snapshot);
  const [now, tick] = useState(Date.now);
  const { data, error } = useCatalogLoad(
    useCallback(
      async (signal: AbortSignal) => {
        if (!active || !(await client.health(signal)).features?.includes("attention")) return;
        return client.attention(undefined, signal);
      },
      [client, active],
    ),
    active,
  );
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => tick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [active]);
  const agenda = inbox(data ?? emptyIndex, marks, now, sessionTitle);
  return { ...agenda, marks, personal, index: data, error };
}
type Desk = ReturnType<typeof useAgenda>;
export function SaveMark({ session, item, context }: { session: string; item: DisplayItem; context?: string }) {
  const personal = personalFor(useDaemon()),
    marks = useSyncExternalStore(personal.subscribe, personal.snapshot);
  if (!isText(item)) return null;
  const key = anchor({ session, sequence: item.sequence });
  const saved = !!marks.pins[key],
    point = marks.resume === key;
  function change(op: Parameters<Personal["change"]>[0]) {
    void personal.change(op, key).then(() => {
      if (personal.failed) Alert.alert(t("desk.failed"));
    });
  }
  return (
    <IconButton
      icon={saved || point ? BookmarkCheck : Bookmark}
      label={[t(saved ? "desk.bookmarkSaved" : point ? "desk.bookmarkResume" : "desk.bookmark"), context].filter(Boolean).join(" · ")}
      onPress={() => {
        const later = marks.until[key] > Date.now();
        Alert.alert(
          t("desk.more"),
          t("desk.laterHint"),
          [
            { text: t(saved ? "desk.done" : "desk.save"), onPress: () => change(saved ? "done" : "save") },
            { text: t(later ? "desk.now" : "desk.saveLater"), onPress: () => change(later ? "now" : "saveLater") },
            { text: t(point ? "desk.clear" : "desk.point"), onPress: () => change(point ? "clear" : "resume") },
            ...(Platform.OS === "android" ? [] : [{ text: t("work.close"), style: "cancel" as const }]),
          ],
          { cancelable: true },
        );
      }}
    />
  );
}
export function Tabs({ desk, value, set }: { desk: Desk; value: Filter; set: (v: Filter) => void }) {
  return (
    <View style={{ flexDirection: "row", paddingHorizontal: space.md }}>
      {filters.map((f) => (
        <Pressable
          key={f}
          accessibilityRole="tab"
          accessibilityState={{ selected: value === f }}
          onPress={() => set(f)}
          style={{ flex: 1, minHeight: 44, justifyContent: "center", alignItems: "center" }}
        >
          <Text style={[styles.muted, { color: value === f ? colors.accent : colors.muted }]}>
            {t(`desk.${f}`)}
            {f === "due" && desk.due.length ? " " + desk.due.length : ""}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
export function EntryRow({ desk, row, show }: { desk: Desk; row: Entry; show: Show }) {
  const later = !!dueTime(row);
  return (
    <ListRow
      title={row.kind === "resume" ? shortMentionTitle(row.title) : row.title}
      subtitle={[caption(row), dueTime(row)].filter(Boolean).join(" ")}
      onPress={() => show(row.to)}
      accessory={
        row.kind === "resume" ? (
          desk.marks.resume && <IconButton icon={X} label={t("desk.clear")}
            onPress={() => void desk.personal.change("clear", row.key)} />
        ) : row.kind === "change" ? undefined : (
          <View style={{ flexDirection: "row" }}>
            <IconButton
              icon={later ? Undo : Clock}
              label={t(later ? "desk.now" : "desk.hour")}
              onPress={() => void desk.personal.change(later ? "now" : "later", row.key)}
            />
            {(row.kind === "decision" || row.kind === "saved") && (
              <IconButton
                icon={Check}
                label={t("desk.done")}
                onPress={() => void desk.personal.change("done", row.key)}
              />
            )}
          </View>
        )
      }
    />
  );
}
export function Mentions({
  text,
  caret,
  change,
}: {
  text: string;
  caret: number;
  change: (value: string, next: number) => void;
}) {
  const client = useDaemon();
  const m = mentionQuery(text, caret);
  const term = m?.query;
  const [links, set] = useState<Entry[]>([]);
  useEffect(() => {
    set([]);
    if (term === undefined) return;
    const ctl = new AbortController();
    const timer = setTimeout(
      () =>
        void client.attention(term.trim(), ctl.signal).then(
          (d) => {
            if (!ctl.signal.aborted) set(d.links);
          },
          () => {},
        ),
      180,
    );
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [term, client]);
  if (!m) return null;
  const results = references(links);
  if (!results.length) return null;
  return (
    <ScrollView keyboardShouldPersistTaps="always" style={{ maxHeight: 146 }}>
      {results.map((e) => (
        <ListRow
          key={e.key}
          title={shortMentionTitle(e.title) || caption(e)}
          subtitle={caption(e)}
          onPress={() => {
            const next = insertMention(text, m, e);
            change(next.text, next.caret);
          }}
        />
      ))}
    </ScrollView>
  );
}
