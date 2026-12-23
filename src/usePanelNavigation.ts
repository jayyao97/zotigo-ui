import { useEffect, useState } from "react";

// The App remounts on host changes. Only visibility is shared across hosts in this window.
export function usePanelNavigation(host: string, session: string, available: boolean, hasLocalTabs: boolean) {
  const storageKey = "zotigo:task-tab:" + host;
  const [hidden, setHidden] = useState(() => {
    try { return sessionStorage.getItem("zotigo:panel-hidden") === "true"; } catch { return false; }
  });
  const [mode, setMode] = useState<"closed" | "active" | "background">(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved === "active" || saved === "background") return saved;
    } catch { /* Storage is optional. */ }
    return "closed";
  });
  const [selectedIn, setSelectedIn] = useState(() => new Set<string>());
  const taskTab = available && mode !== "closed";
  // An empty session can show Tasks as a fallback. That alone must not
  // override the file the user was reading when they navigate back.
  const following = taskTab && (mode === "active" || selectedIn.has(session));
  const tasksShown = taskTab && (following || !hasLocalTabs);
  const sidePanelOpen = !hidden && (taskTab || hasLocalTabs);

  useEffect(() => {
    if (following && !hidden && mode !== "active") setMode("active");
  }, [following, hidden, mode]);
  useEffect(() => {
    try {
      sessionStorage.setItem("zotigo:panel-hidden", String(hidden));
      sessionStorage.setItem(storageKey, mode);
    } catch { /* Keep the in-memory state. */ }
  }, [storageKey, mode, hidden]);

  function selectLocal() {
    setHidden(false);
    setMode(current => current === "closed" ? current : "background");
    setSelectedIn(current => {
      if (!current.has(session)) return current;
      const next = new Set(current);
      next.delete(session);
      return next;
    });
  }
  function selectTasks() {
    setHidden(false);
    setMode("active");
    setSelectedIn(current => new Set(current).add(session));
  }
  function closeTasks() {
    setMode("closed");
    setSelectedIn(new Set());
  }
  return { sidePanelOpen, taskTab, tasksShown, selectLocal, selectTasks, closeTasks, setHidden };
}
