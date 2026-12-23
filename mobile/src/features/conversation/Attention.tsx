import { referenceLabels } from "./mentionDraft";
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
  mentionOptionTitle,
  type MentionScope,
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
import { IconButton, ListRow, Segmented, space, colors, styles } from "../../components/ui";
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
  const saved = !!marks.pins[key];
  function change(op: Parameters<Personal["change"]>[0]) {
    void personal.change(op, key).then(() => {
      if (personal.failed) Alert.alert(t("desk.failed"));
    });
  }
  return (
    <IconButton
      icon={saved ? BookmarkCheck : Bookmark}
      label={[t(saved ? "desk.bookmarkSaved" : "desk.bookmark"), context].filter(Boolean).join(" · ")}
      onPress={() => {
        const later = marks.until[key] > Date.now();
        Alert.alert(
          t("desk.more"),
          t("desk.laterHint"),
          [
            { text: t(saved ? "desk.done" : "desk.save"), onPress: () => change(saved ? "done" : "save") },
            { text: t(later ? "desk.now" : "desk.saveLater"), onPress: () => change(later ? "now" : "saveLater") },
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
      title={row.title}
      subtitle={[caption(row), dueTime(row)].filter(Boolean).join(" ")}
      onPress={() => show(row.to)}
      accessory={
        row.kind === "change" ? undefined : (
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
  const [scope, setScope] = useState<MentionScope>("all");
  useEffect(() => {
    set([]);
    if (term === undefined) { setScope("all"); return; }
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
  if (!m || !links.length) return null;
  const results = references(links, scope);
  const short = results.map(e => mentionOptionTitle(e, m.query) || caption(e));
  const labels = referenceLabels(results.map((e, i) => ({
    href: anchor(e.to),
    label: short.indexOf(short[i]) === short.lastIndexOf(short[i]) ? short[i] : shortMentionTitle(e.title) || caption(e),
  })));
  return (
    <View style={{maxHeight:190}}>
      <Segmented label={t("desk.mention")} value={scope} onChange={setScope} choices={[
        { value: "all", label: t("searchPalette.all") },
        { value: "session", label: t("desk.session") },
        { value: "task", label: t("desk.task") },
      ]}/>
      <ScrollView key={scope} keyboardShouldPersistTaps="always">
      {!results.length && <Text style={styles.muted}>{t("searchPalette.empty")}</Text>}
      {results.map((e, i) => (
        <ListRow
          key={e.key}
          title={labels[i]}
          subtitle={[caption(e), e.status && t(e.status === "awaiting" ? "desk.awaiting" : `work.status.${e.status}`)].filter(Boolean).join(" · ")}
          onPress={() => {
            const next = insertMention(text, m, e);
            change(next.text, next.caret);
          }}
        />
      ))}
      </ScrollView>
    </View>
  );
}
