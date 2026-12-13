import { createContext, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, SectionList, Text, TextInput, View } from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Folder from "lucide-react-native/icons/folder";
import Layers from "lucide-react-native/icons/layers";
import MessageCircle from "lucide-react-native/icons/message-circle";
import Check from "lucide-react-native/icons/check";
import { archiveAction, archiveGroups, archiveIndex, archiveKey, archiveName, archiveTabs, archiveTime, needsConfirm, restoreInfo, type ArchiveItem, type ArchiveTab } from "@zotigo/shared/archives";
import { ArchiveManager, historyPage, successLabel } from "@zotigo/shared/archiveManager";
import { t } from "@zotigo/shared/i18n/index";
import { Action, ListGroup, ListRow, Loading, Notice, colors, errorText, radius, space, styles } from "../components/ui";
import { BottomSheet } from "../components/BottomSheet";
import { touch } from "../theme";
import type { Routes } from "../navigation";
import type { DaemonClient } from "../core/client";
import { useDaemon } from "../platform/context";
import { useLocale } from "../platform/i18n";

const icons = { project: Folder, workspace: Layers, session: MessageCircle };

export const ArchiveNoticeContext = createContext<(notice: { client: DaemonClient; name: string }) => void>(() => {});
export function ArchiveNotice({ name, onView }: { name: string; onView: () => void }) {
  const { bottom } = useSafeAreaInsets();
  return <View accessibilityLiveRegion="polite" style={{ position: "absolute", bottom: bottom + space.md, left: space.lg, right: space.lg,
    backgroundColor: colors.elevated, borderRadius: radius.lg, paddingLeft: space.lg, flexDirection: "row", alignItems: "center" }}>
    <Text style={[styles.text, { flex: 1 }]} numberOfLines={2}>{t("archives.archived", { name })}</Text>
    <Action secondary label={t("archives.view")} onPress={onView}/>
  </View>;
}

export function ArchiveScreen() {
  useLocale();
  const client = useDaemon();
  const nav = useNavigation<NativeStackNavigationProp<Routes>>();
  const manager = useMemo(() => new ArchiveManager(client.listArchives, client.restoreArchive), [client]);
  const { items, loading, busy, error, retry, success } = useSyncExternalStore(manager.subscribe, manager.snapshot);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<ArchiveTab>("all");
  const [target, setTarget] = useState<ArchiveItem>();
  const [selected, setSelected] = useState<ArchiveItem[]>([]);
  const index = useMemo(() => archiveIndex(items), [items]);
  const groups = archiveGroups(items, tab, query);
  const info = target && restoreInfo(target, index, selected);
  const disabled = busy || loading;

  useFocusEffect(useCallback(() => { void manager.refresh(); }, [manager]));
  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(manager.dismiss, 7000);
    return () => clearTimeout(timer);
  }, [manager, success]);

  function choose(item: ArchiveItem) {
    if (!item.detached && !needsConfirm(item)) void manager.restore(item);
    else { setSelected([]); setTarget(item); }
  }
  function open(item: ArchiveItem) {
    manager.dismiss();
    const params = { id: item.id, title: archiveName(item) };
    if (item.kind === "session") nav.push("Conversation", params);
    else if (item.kind === "workspace") nav.push("Workspace", params);
    else nav.push("Project", params);
  }
  return <View style={styles.screen}>
    <SectionList sections={groups} keyExtractor={archiveKey}
      stickySectionHeadersEnabled={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      contentContainerStyle={{ width: "100%", maxWidth: 712, alignSelf: "center", padding: space.lg, paddingBottom: space.xxl }}
      refreshing={loading && !!items.length} onRefresh={manager.refresh}
      ListHeaderComponent={<View style={{ gap: space.md }}>
        <Text style={styles.muted}>{client.connection.name} · {t("archives.scope")}</Text>
        <TextInput style={styles.input} accessibilityLabel={t("archives.search")} placeholder={t("archives.search")}
          placeholderTextColor={colors.muted} clearButtonMode="while-editing" autoCorrect={false} autoCapitalize="none" value={query} onChangeText={setQuery}/>
        <View style={{ flexDirection: "row", borderRadius: radius.md, backgroundColor: colors.surface }}>
          {archiveTabs.map(key => <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: key === tab }}
            onPress={() => setTab(key)} style={{ flex: 1, minHeight: touch, justifyContent: "center", paddingHorizontal: space.xs,
              borderRadius: radius.md, backgroundColor: key === tab ? colors.selected : colors.surface }}>
            <Text style={[styles.muted, { textAlign: "center", color: key === tab ? colors.text : colors.muted }]}>{t(`archives.${key}`)}</Text>
          </Pressable>)}
        </View>
      </View>}
      renderSectionHeader={({ section }) => <Text style={[styles.sectionTitle, { marginTop: space.xl, marginBottom: space.sm }]}>{section.title}</Text>}
      renderItem={({ item, index: position, section }) => <View style={{ backgroundColor: colors.surface,
        ...(position === 0 ? { borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg } : {}),
        ...(position === section.data.length - 1 ? { borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg } : {}),
        overflow: "hidden" }}>
        {position > 0 && <View style={[styles.separator, { marginLeft: space.lg }]}/>}
        <ListRow icon={icons[item.kind]} title={archiveName(item)} subtitleLines={0} subtitle={[index.subtitle(item), archiveTime(item.at, section.earlier)].join(" · ")}
          accessory={<Pressable accessibilityRole="button" accessibilityLabel={archiveAction(item) + " " + archiveName(item)}
            disabled={disabled} onPress={() => choose(item)} style={{ minWidth: touch, minHeight: touch, maxWidth: "34%", paddingHorizontal: space.sm, justifyContent: "center" }}>
            <Text style={{ textAlign: "center", color: disabled ? colors.muted : colors.accent }}>{archiveAction(item)}</Text>
          </Pressable>}/>
      </View>}
      ListEmptyComponent={loading ? <Loading/> : error ? null : <View style={{ paddingVertical: space.xxl }}>
        <Notice text={t(query || tab !== "all" ? "archives.noMatch" : "archives.empty")}/>
        {!!(query || tab !== "all") && <Action secondary block label={t("archives.clear")} onPress={() => { setTab("all"); setQuery(""); }}/>}
      </View>}
      ListFooterComponent={<Text style={[styles.muted, { marginTop: space.lg }]}>{t("archives.foot")}</Text>}
    />
    {(busy || error || success) && <View accessibilityLiveRegion="polite" style={{ padding: space.lg, paddingBottom: space.xxl, backgroundColor: colors.surface }}>
      {busy ? <Notice text={t("archives.busy")}/> : error ? <>
        <Notice error text={error}/><Action block secondary disabled={loading} label={t(retry ? "archives.retry" : "app.retry2")}
          onPress={() => retry ? void manager.restore(retry.target, [], retry) : void manager.refresh()}/>
      </> : success && <ListRow title={successLabel(success)} value={t("archives.open")} onPress={() => open(success)}/>}
    </View>}
    <BottomSheet visible={!!target} title={target?.detached ? archiveName(target) : info?.title ?? ""} onClose={() => setTarget(undefined)}>
      {target && info && (target.detached ? <History id={target.id}/> : <>
        <Text style={styles.text}>{info.body}</Text>
        {target.kind === "project" && <ListGroup>{index.children.get(target.id)?.map(w =>
          <Pressable key={w.id} accessibilityRole="checkbox" accessibilityState={{ checked: selected.includes(w) }}
            style={{ flexDirection: "row", alignItems: "center", minHeight: touch, padding: space.md, gap: space.md }}
            onPress={() => setSelected(selected.includes(w) ? selected.filter(s => s !== w) : [...selected, w])}>
            <View style={{ flex: 1 }}><Text style={styles.text}>{w.name}</Text>
              {!!index.impact(w.id) && <Text style={styles.muted}>{index.impact(w.id)}</Text>}</View>
            <View style={{ width: 22, height: 22, borderRadius: space.xs, borderWidth: 1, borderColor: colors.muted }}>
              {selected.includes(w) && <Check size={20} color={colors.accent}/>}</View>
          </Pressable>
        )}</ListGroup>}
        <Action primary block disabled={disabled} label={info.label} onPress={() => { setTarget(undefined); void manager.restore(target, selected); }}/>
      </>)}
    </BottomSheet>
  </View>;
}

function History({ id }: { id: string }) {
  const client = useDaemon();
  const [page, setPage] = useState<Awaited<ReturnType<typeof historyPage>>>();
  const [before, setBefore] = useState<number>();
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    void historyPage(() => client.items(id, { before, limit: 50 })).then(next => {
      if (current) setPage(prev => ({ ...next, messages: [...next.messages, ...(prev?.messages ?? [])] }));
    }, err => { if (current) setError(errorText(err)); });
    return () => { current = false; };
  }, [client, id, before]);
  return <>
    <Notice text={t("archives.historyInfo")}/>
    {!!error && <Notice error text={error}/>}
    {!!page?.before && <Action secondary block disabled={before === page.before} label={t("archives.older")} onPress={() => setBefore(page.before)}/>}
    {page && !page.messages.length && <Notice text={t("archives.unknown")}/>}
    {page?.messages.map(m => <View key={m.id}><Text style={styles.muted}>{t(m.assistant ? "archives.assistant" : "archives.user")}</Text><Text selectable style={styles.text}>{m.text}</Text></View>)}
  </>;
}
