import { useCallback, useState, useEffect, useSyncExternalStore } from "react";
import { View, Text, Alert, Platform, ScrollView, Pressable } from "react-native";
import Bookmark from "lucide-react-native/icons/bookmark";
import BookmarkCheck from "lucide-react-native/icons/bookmark-check";
import Clock from "lucide-react-native/icons/clock";
import Undo from "lucide-react-native/icons/undo-2";
import Check from "lucide-react-native/icons/check";
import {
  resumeText,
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
import { Action, IconButton, ListRow, Notice, space, colors, styles } from "../../components/ui";
import { WorkPreview, type ConversationSheet } from "./WorkPreview";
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
export function useAgenda(active: boolean) {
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
  const agenda = inbox(data ?? emptyIndex, marks, now);
  const link = agenda.resume?.to;
  const id = link && "session" in link ? link.session : "";
  const seq = link && "session" in link ? link.sequence : undefined;
  const quote = useCatalogLoad(
    useCallback(
      async (signal: AbortSignal) => {
        if (!active || !id || !seq) return;
        const window = await client.itemWindow(id, seq, signal);
        return { id, seq, text: resumeText(window.items, seq) };
      },
      [active, client, id, seq],
    ),
  );
  const excerpt = quote.data?.id === id && quote.data.seq === seq ? quote.data.text : "";
  return { ...agenda, marks, personal, index: data, error, excerpt };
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
      title={(row.kind === "resume" && desk.excerpt) || row.title}
      titleLines={row.kind === "resume" ? 2 : 1}
      subtitle={caption(row) + " " + (row.kind === "resume" && desk.excerpt ? row.title : dueTime(row))}
      onPress={() => show(row.to)}
      accessory={
        row.kind === "resume" || row.kind === "change" ? undefined : (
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
export function DeskHome({
  sheet,
  hidden,
  batch,
}: {
  sheet: ConversationSheet;
  hidden: boolean;
  batch: () => void;
}) {
  const desk = useAgenda(true);
  const [filter, select] = useState<Filter>("due");
  const enabled = desk.index || desk.resume || desk.due.length || desk.later.length || desk.error;
  const changes = desk.index?.changes ?? [];
  const entries =
    filter === "later"
      ? desk.later
      : filter === "due"
        ? desk.due
        : filter === "unread"
          ? changes
          : (desk.index?.links.filter((e) => "session" in e.to) ?? []);
  return (
    <>
      {!hidden && !!enabled && (
        <View style={{ flexDirection: "row", paddingHorizontal: space.md, alignItems: "center" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("desk.today")}
            style={{ flex: 1, minHeight: 44, justifyContent: "center" }}
            onPress={sheet.openList}
          >
            <Text numberOfLines={1} style={styles.muted}>
              {t("desk.today")} · {t("desk.due")} {desk.due.length} · {t("desk.unread")} {changes.length} ›
            </Text>
          </Pressable>
          <Action secondary label={t("desk.batch")} onPress={batch} />
        </View>
      )}
      <WorkPreview {...sheet} listTitle={sheet.listOpen ? t("desk.today") : undefined}>
        {desk.resume && <EntryRow row={desk.resume} desk={desk} show={sheet.show} />}
        {!!desk.marks.resume && (
          <Action secondary label={t("desk.clear")} onPress={() => void desk.personal.change("clear", "")} />
        )}
        <Tabs desk={desk} value={filter} set={select} />
        <Notice
          text={t(
            desk.personal.failed
              ? "desk.failed"
              : desk.error
                ? "desk.error"
                : desk.index?.partial
                  ? "desk.partial"
                  : "desk.device",
          )}
        />
        {filter === "later" ? (
          <Notice text={t(entries.length ? "desk.laterInfo" : "desk.laterEmpty")} />
        ) : (
          !entries.length && <Notice text={t("desk.empty")} />
        )}
        {entries.map((e) => (
          <EntryRow key={e.key} row={e} desk={desk} show={sheet.show} />
        ))}
      </WorkPreview>
    </>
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
