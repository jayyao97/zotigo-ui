import { useEffect, useRef } from "react";

export function mainLaunchKey(host: string) {
  return "zotigo:main-launch:" + host;
}

export function prefersMainLaunch(host: string) {
  try { return localStorage.getItem(mainLaunchKey(host)) !== "restore"; }
  catch { return true; }
}

// Only the initial capability lookup can choose the landing page. A late
// response must yield even to typing that does not change the selection.
export function useMainLaunch(host: string, navigation: { current: number }, open: () => Promise<void>) {
  const startup = useRef({ catalog: false, enabled: false, done: false, revision: 0, opening: -1, detach: () => {} });
  useEffect(() => {
    const state = startup.current;
    state.revision = navigation.current;
    function cancel() {
      state.done = true;
      state.detach();
      if (state.opening === navigation.current) navigation.current++;
    }
    document.addEventListener("pointerdown", cancel, true);
    document.addEventListener("keydown", cancel, true);
    document.addEventListener("input", cancel, true);
    state.detach = () => {
      document.removeEventListener("pointerdown", cancel, true);
      document.removeEventListener("keydown", cancel, true);
      document.removeEventListener("input", cancel, true);
    };
    return state.detach;
  }, [navigation]);
  return (part: "catalog" | "features", allowed: boolean) => {
    const state = startup.current;
    if (state.done) return;
    if (!allowed || state.revision !== navigation.current) {
      state.done = true;
      state.detach();
      return;
    }
    if (part === "catalog") state.catalog = true;
    else state.enabled = true;
    if (!state.catalog || !state.enabled) return;
    state.done = true;
    if (!prefersMainLaunch(host)) return state.detach();
    const request = open();
    state.opening = navigation.current;
    void request.finally(() => { state.detach(); });
  };
}
