export type SidePanelTab =
  | { id: "home"; kind: "home" }
  | { id: "browser"; kind: "browser" }
  | { id: "notifications"; kind: "notifications"; triggerId?: string }
  | { id: "subagents"; kind: "subagents" }
  | { id: `subagent:${string}`; kind: "subagent"; runId: string; round?: number }
  | { id: `file:${string}`; kind: "file"; path: string; line?: number; column?: number };

export interface SidePanelTabsState {
  tabs: SidePanelTab[];
  activeTabId: string | null;
}

export const emptySidePanelTabs: SidePanelTabsState = { tabs: [], activeTabId: null };

export function openSidePanelTab(state: SidePanelTabsState, tab: SidePanelTab): SidePanelTabsState {
  // Choosing a tool consumes the launcher. Selecting an existing tab
  // directly is handled by changing activeTabId without opening a tool.
  if (state.activeTabId === "home" && tab.kind !== "home") state = closeSidePanelTab(state, "home");
  const existingIndex = state.tabs.findIndex((candidate) => candidate.id === tab.id);
  const tabs = existingIndex === -1
    ? [...state.tabs, tab]
    : state.tabs.map((candidate, index) => index === existingIndex ? tab : candidate);
  return { tabs, activeTabId: tab.id };
}

export function closeSidePanelTab(state: SidePanelTabsState, tabId: string): SidePanelTabsState {
  const index = state.tabs.findIndex((candidate) => candidate.id === tabId);
  if (index === -1) return state;
  const tabs = state.tabs.filter((candidate) => candidate.id !== tabId);
  if (state.activeTabId !== tabId) return { tabs, activeTabId: state.activeTabId };
  return { tabs, activeTabId: tabs[Math.min(index, tabs.length - 1)]?.id ?? null };
}

export function subagentSidePanelTab(runId: string, round?: number): SidePanelTab {
  return { id: `subagent:${runId}`, kind: "subagent", runId, ...(round ? { round } : {}) };
}

export function fileSidePanelTab(path: string, line?: number, column?: number): SidePanelTab {
  return { id: `file:${path}`, kind: "file", path, line, column };
}

/** Only file tabs survive a host remount; transcripts are reloaded from the daemon. */
export function retainFileTabs(state: SidePanelTabsState): SidePanelTabsState {
  const tabs = state.tabs.filter((tab) => tab.kind === "file");
  return { tabs, activeTabId: tabs.some((tab) => tab.id === state.activeTabId) ? state.activeTabId : null };
}
