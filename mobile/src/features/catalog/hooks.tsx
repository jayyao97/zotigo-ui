import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { DaemonClient } from "../../core/client";
import { useLocale } from "../../platform/i18n";
import { useAlwaysVisible, useVisibleEffect } from "../../platform/visibility";
import { Action, colors, errorText, space, styles } from "../../components/ui";

// Focus-bound reads cannot commit after a route blur, host replacement, or newer refresh.
// Coming back to a page with data refreshes it quietly: the list stays as it is
// and changes only if the answer differs. Only the first load and pull to
// refresh show progress.
export function useCatalogLoad<T>(
  load: (signal: AbortSignal) => Promise<T>,
  poll = false,
  /** Refreshes quietly after a change made through this connection. */
  changes?: DaemonClient,
) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);
  const active = useRef(false);
  // The ticket of the request in flight, if any; a quiet refresh skips while
  // the current one is still out.
  const pending = useRef(0);
  const request = useRef<AbortController | null>(null);
  const loaded = useRef(false);
  const refresh = useCallback(
    async (silent = false, fresh = false) => {
      // A poll is skipped while a request is out; a known change is not, since
      // the request in flight may have started before it.
      if (silent && !fresh && pending.current === generation.current && pending.current) return;
      const ticket = ++generation.current;
      pending.current = ticket;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      if (!silent) {
        setLoading(true);
        setError("");
      }
      try {
        const result = await load(controller.signal);
        if (active.current && ticket === generation.current) {
          loaded.current = true;
          setData(result);
          setError("");
        }
      } catch (e) {
        if (active.current && ticket === generation.current)
          setError(errorText(e));
      } finally {
        if (pending.current === ticket) pending.current = 0;
        if (active.current && ticket === generation.current) setLoading(false);
      }
    },
    [load],
  );
  const focus = useCallback(() => {
    active.current = true;
    void refresh(loaded.current);
    const unsubscribe = changes?.onCatalogChange(() => void refresh(true, true));
    const timer = poll
      ? setInterval(() => {
          if (AppState.currentState === "active") void refresh(true);
        }, 10000)
      : undefined;
    return () => {
      if (timer) clearInterval(timer);
      unsubscribe?.();
      active.current = false;
      // Its answer would be dropped, so a return starts a fresh one.
      generation.current++;
      request.current?.abort();
      setLoading(false);
    };
  }, [refresh, poll, changes]);
  // In the iPad sidebar this runs for as long as it is mounted.
  useVisibleEffect(focus);
  return { data, error, loading, refresh: () => refresh() };
}
export function useMutation() {
  const lock = useRef(false);
  const alive = useRef(true);
  const focused = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const always = useAlwaysVisible();
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
      };
    }, []),
  );
  const isCurrent = () => alive.current && (always || focused.current);
  const run = async (work: () => Promise<unknown>) => {
    if (lock.current || !isCurrent()) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      if (alive.current) setError(errorText(e));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return { busy, error, run, isCurrent };
}
/** Title row of a page-sheet modal with its single dismiss action. */
export function SheetHeader({
  title,
  action,
  disabled,
  onAction,
}: {
  title: string;
  action: string;
  disabled?: boolean;
  onAction: () => void;
}) {
  useLocale();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <Action label={action} secondary disabled={disabled} onPress={onAction} />
    </View>
  );
}
export function Footer({ children }: { children: ReactNode }) {
  useLocale();
  const insets = useSafeAreaInsets();
  return (
    <View style={[footerStyle, { paddingBottom: Math.max(16, insets.bottom) }]}>
      {children}
    </View>
  );
}
const footerStyle = {
  paddingHorizontal: space.lg,
  paddingTop: space.sm,
  borderTopWidth: StyleSheet.hairlineWidth,
  borderTopColor: colors.border,
  backgroundColor: colors.background,
};
