import { t } from "@zotigo/shared/i18n/index";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { storage } from "./storage";
import {
  parseThinkingDisplayMode,
  thinkingDisplayStorageKey,
  type ThinkingDisplayMode,
} from "@zotigo/shared/thinkingDisplay";
import { createFavoritesStore } from "@zotigo/shared/modelFavoritesStore";
import { AppState } from "react-native";
import type { ChannelMode } from "../core/activity";
import type { DaemonClient } from "../core/client";
import { useVisibleEffect } from "./visibility";

const listeners = new Map<string, Set<() => void>>();
function usePreference(key: string) {
  const [value, setValue] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let revision = 0;
    setReady(false);
    setLoaded(false);
    const read = () => {
      const version = ++revision;
      void storage
        .get(key)
        .then((value) => {
          if (active && version === revision) {
            setValue(value);
            setReady(true);
            setLoaded(true);
          }
        })
        .catch(() => {
          if (active && version === revision) {
            setError(t("mobile.couldNotLoadPreferences"));
            setLoaded(true);
          }
        });
    };
    const callbacks = listeners.get(key) ?? new Set<() => void>();
    listeners.set(key, callbacks);
    callbacks.add(read);
    read();
    return () => {
      active = false;
      callbacks.delete(read);
    };
  }, [key]);
  async function save(next: string) {
    setSaving(true);
    try {
      await storage.set(key, next);
      setError("");
      setValue(next);
      listeners.get(key)?.forEach((read) => read());
    } catch {
      setError(t("mobile.couldNotSavePreferences"));
    } finally {
      setSaving(false);
    }
  }
  return { value, loaded, ready: ready && !saving, error, save };
}
export function useMainLaunchPreference(host: string) {
  const pref = usePreference("zotigo.mobile.mainLaunch." + host);
  return { ...pref, enabled: pref.value !== "home", setEnabled: (on: boolean) => pref.save(on ? "main" : "home") };
}
export function useThinkingDisplay() {
  const pref = usePreference(thinkingDisplayStorageKey);
  return {
    ...pref,
    mode: parseThinkingDisplayMode(pref.value),
    setMode: (mode: ThinkingDisplayMode) => pref.save(mode),
  };
}
const favoritesByClient = new WeakMap<DaemonClient, ReturnType<typeof createFavoritesStore>>();

export function useModelFavorites(client: DaemonClient) {
  let store = favoritesByClient.get(client);
  if (!store) {
    store = createFavoritesStore(client.modelFavorites);
    favoritesByClient.set(client, store);
  }
  const state = useSyncExternalStore(store.subscribe, store.snapshot);
  const { refresh, toggle } = store;
  useVisibleEffect(useCallback(() => {
    const reload = () => {
      if (AppState.currentState === "active") void refresh();
    };
    reload();
    const subscription = AppState.addEventListener("change", reload);
    const timer = setInterval(reload, 30000);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [refresh]));
  return { ...state, error: state.error && t(`favorites.${state.error}Error`), toggle, refresh };
}

export function useTranslationSettings(host: string) {
  const language = usePreference(`zotigo.translation-language:${host}`);
  const profile = usePreference(`zotigo.translation-profile:${host}`);
  return {
    language: language.value === "en" ? ("en" as const) : ("zh-CN" as const),
    profile: profile.value ?? "",
    ready: language.ready && profile.ready,
    error: language.error || profile.error,
    setLanguage: (value: "zh-CN" | "en") => language.save(value),
    setProfile: (value: string) => profile.save(value),
  };
}

export function useActivityChannelMode(host: string) {
  const pref = usePreference(`zotigo:activity-channels:${host}`);
  const mode: ChannelMode = pref.value === "all" || pref.value === "none" ? pref.value : "pinned";
  return {
    mode,
    loaded: pref.loaded,
    error: pref.error,
    save: (value: ChannelMode) => pref.save(value),
    saving: !pref.ready && !pref.error,
  };
}

export function useSendMode(host: string) {
  const pref = usePreference(`zotigo.send-mode:${host}`);
  return {
    ...pref,
    mode: pref.value === "queue" ? ("queue" as const) : ("steering" as const),
    setMode: (mode: "queue" | "steering") => pref.save(mode),
  };
}

export function useSidebarWidth() {
  const pref = usePreference("zotigo:sidebar-width");
  const parsed = pref.value === null ? NaN : Number(pref.value);
  return { ...pref, width: Number.isFinite(parsed) ? parsed : 320, setWidth: (width: number) => pref.save(String(width)) };
}
