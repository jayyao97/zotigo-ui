import { mentionDraft, referenceLabels } from "./mentionDraft";
import { radius, space } from "../../theme";
import { BottomSheet, ChoiceRow } from "../../components/BottomSheet";
import type { ComponentProps } from "react";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from "react";
import { FlatList, TextInput, ScrollView, View } from "react-native";
import { useIsFocused } from "@react-navigation/native";
import X from "lucide-react-native/icons/x";
import Check from "lucide-react-native/icons/check";
import Plus from "lucide-react-native/icons/plus";
import { anchor, appendWorkMention, shortMentionTitle } from "@zotigo/shared/attention";
import { workLink } from "@zotigo/shared/workLinks";
import { t } from "@zotigo/shared/i18n/index";
import { sessionId, sessionTitle, visibleSessions } from "../../core/catalog";
import { useDaemon } from "../../platform/context";
import { useCatalogLoad } from "../catalog/hooks";
import { Action, Chip, EmptyState, IconButton, ListRow, Loading, Notice, colors, styles } from "../../components/ui";

type Target = { selected: Set<string>; add: (id: string, title: string) => void };
const Current = createContext<Target | undefined>(undefined);
const Register = createContext<Dispatch<SetStateAction<Target | undefined>> | null>(null);

export function ChatTargetProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<Target>();
  return (
    <Register.Provider value={setTarget}>
      <Current.Provider value={target}>{children}</Current.Provider>
    </Register.Provider>
  );
}

// Only the focused, editable composer owns the draft. Neither the sidebar nor
// the picker reads or writes storage, opens a session or initiates a send.
export function useChatTarget(text: string, enabled: boolean, change: (text: string) => void) {
  const client = useDaemon();
  const focused = useIsFocused();
  const register = useContext(Register);
  const [position, setPosition] = useState(0);
  const draft = useMemo(() => mentionDraft(text), [text]);
  const moveCaret = useCallback((next: string, caret: number) => {
    setPosition(mentionDraft(next).visibleCaret(caret));
  }, []);
  const editor = useRef({ text, change, active: false });
  useLayoutEffect(() => {
    editor.current = { text, change, active: focused && enabled };
    return () => {
      editor.current.active = false;
    };
  });
  // Plain typing should not republish the target to every iPad sidebar row.
  const hrefs = draft.tokens.map((token) => token.href).join(" ");
  const target = useMemo(() => {
    if (!focused || !enabled) return;
    return {
      selected: new Set(hrefs ? hrefs.split(" ") : []),
      add(id: string, title: string) {
        if (client.signal.aborted || !editor.current.active) return;
        const current = editor.current;
        const next = appendWorkMention(current.text, { session: id }, title);
        if (next !== current.text) {
          current.text = next;
          current.change(next);
          moveCaret(next, next.length);
        }
      },
    };
  }, [focused, enabled, hrefs, client, moveCaret]);
  useLayoutEffect(() => {
    if (!target || !register) return;
    register(target);
    return () => register((current) => (current === target ? undefined : current));
  }, [register, target]);
  const labels = referenceLabels(
    draft.tokens.map((token) => ({
      href: token.href,
      label: shortMentionTitle(token.label) || t(`desk.${token.kind}`),
    })),
  );
  const references = draft.tokens.length > 0 && (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="handled"
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.xs }}
    >
      {draft.tokens.map((token, index) => {
        const label = labels[index];
        return (
          <View
            key={token.href + index}
            style={{ maxWidth: 240, borderRadius: radius.pill, backgroundColor: colors.surface }}
          >
            <Chip
              icon={X}
              label={label}
              disabled={!target}
              accessibilityLabel={t("mobile.removeReferenceValue", { p0: label })}
              onPress={() => change(draft.remove(index))}
            />
          </View>
        );
      })}
    </ScrollView>
  );
  return {
    target,
    references,
    moveCaret,
    caret: draft.rawCaret(position),
    input: {
      value: draft.value,
      caret: Math.min(position, draft.value.length),
      onChange: (next: string) => change(draft.edit(next)),
      onCaret: setPosition,
    },
  };
}

export function useSessionReference(id: string, title: string) {
  const target = useContext(Current);
  const href = anchor({ session: id });
  if (!target || !workLink(href)) return;
  const selected = target.selected.has(href);
  const add = () => target.add(id, title);
  return {
    add,
    button: (
      <IconButton
        icon={selected ? Check : Plus}
        color={selected ? colors.accent : colors.muted}
        label={t(selected ? "desk.referenced" : "desk.addToChat") + " · " + title}
        disabled={selected}
        onPress={add}
      />
    ),
  };
}

function SessionPicker({ target }: { target?: Target }) {
  const client = useDaemon();
  const [query, search] = useState("");
  const load = useCatalogLoad(useCallback(() => client.catalog(), [client]));
  const options = useMemo(() => {
    if (!load.data) return;
    const sessions = visibleSessions(load.data).filter((item) => workLink(anchor({ session: sessionId(item) })));
    const titles = new Set<string>(),
      duplicates = new Set<string>();
    for (const session of sessions) {
      const title = sessionTitle(session);
      if (titles.has(title)) duplicates.add(title);
      titles.add(title);
    }
    return sessions.map((item) => {
      const id = sessionId(item),
        title = sessionTitle(item);
      const context = duplicates.has(title)
        ? ["#" + id.slice(-6), item.runtime?.working_directory].filter(Boolean).join(" · ")
        : undefined;
      return { id, title, context };
    });
  }, [load.data]);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const rows = options?.filter(({ title, context }) =>
    terms.every((term) => (title + " " + (context ?? "")).toLowerCase().includes(term)),
  );
  return (
    <>
      <TextInput
        value={query}
        onChangeText={search}
        autoCorrect={false}
        autoCapitalize="none"
        placeholder={t("app.search")}
        accessibilityLabel={t("app.search")}
        placeholderTextColor={colors.faint}
        style={styles.input}
      />
      {load.error ? (
        <>
          <Notice error text={load.error} />
          <Action label={t("app.retry2")} onPress={load.refresh} />
        </>
      ) : !rows ? (
        <Loading />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<EmptyState title={t("searchPalette.empty")} />}
          renderItem={({ item }) => {
            const { id, title, context } = item;
            const selected = target?.selected.has(anchor({ session: id }));
            return (
              <ListRow
                title={title}
                subtitle={context}
                icon={selected ? Check : Plus}
                chevron={false}
                accessibilityLabel={[t(selected ? "desk.referenced" : "desk.addToChat"), title, context]
                  .filter(Boolean)
                  .join(" · ")}
                disabled={!target || selected}
                onPress={() => target?.add(id, title)}
              />
            );
          }}
        />
      )}
    </>
  );
}

export function AttachmentSheet({
  target,
  children,
  ...props
}: ComponentProps<typeof BottomSheet> & { target?: Target }) {
  const [picking, setPicking] = useState(false);
  useLayoutEffect(() => {
    if (!props.visible) setPicking(false);
  }, [props.visible]);
  return (
    <BottomSheet
      {...props}
      title={picking ? t("desk.addToChat") : props.title}
      scroll={!picking}
      back={picking ? { label: t("work.back"), onPress: () => setPicking(false) } : undefined}
      navigation={
        picking
          ? {
              contentKey: "sessions",
              action: <Action secondary label={t("subagentPanel.done")} onPress={props.onClose} />,
            }
          : undefined
      }
    >
      {picking ? (
        <SessionPicker target={target} />
      ) : (
        <>
          {!!target && <ChoiceRow title={t("desk.addToChat")} onPress={() => setPicking(true)} />}
          {children}
        </>
      )}
    </BottomSheet>
  );
}
