import { useRef, useState, type SetStateAction } from "react";
import { emptySidePanelTabs, type SidePanelTabsState } from "../shared/sidePanelTabs";

interface SessionSidePanel {
  tabs: SidePanelTabsState;
  treeVisible: boolean;
  expanded: boolean;
  directory: { path: string; sessionId?: string } | null;
}

export type SessionSidePanels = Record<string, SessionSidePanel>;
const emptyPanel: SessionSidePanel = { tabs: emptySidePanelTabs, treeVisible: false, expanded: false, directory: null };

export function useSessionSidePanel(key: string, initial: SessionSidePanels = {}) {
  const [panels, setPanels] = useState(initial);
  const panelsRef = useRef(panels);
  panelsRef.current = panels;
  const panel = panels[key] ?? emptyPanel;

  // Capture the originating session, including for callbacks finishing after navigation.
  function update<K extends keyof SessionSidePanel>(field: K, action: SetStateAction<SessionSidePanel[K]>) {
    setPanels((current) => {
      const previous = current[key] ?? emptyPanel;
      const value = typeof action === "function" ? action(previous[field]) : action;
      const next = { ...previous, [field]: value };
      if (field === "tabs" && previous.tabs.tabs.length > 0 && next.tabs.tabs.length === 0) {
        next.expanded = false;
      }
      return { ...current, [key]: next };
    });
  }

  return {
    panels,
    sidePanelTabs: panel.tabs,
    sidePanelOpen: panel.tabs.tabs.length > 0,
    sidePanelExpanded: panel.expanded,
    treeVisible: panel.treeVisible,
    setTreeVisible: (action: SetStateAction<boolean>) => update("treeVisible", action),
    directoryLocation: panel.directory,
    setSidePanelTabs: (action: SetStateAction<SidePanelTabsState>) => update("tabs", action),
    setSidePanelExpanded: (action: SetStateAction<boolean>) => update("expanded", action),
    setDirectoryLocation: (action: SetStateAction<SessionSidePanel["directory"]>) => update("directory", action),
    fileOpenInOtherSession: (path: string) => Object.entries(panelsRef.current).some(([id, state]) =>
      id !== key && state.tabs.tabs.some((tab) => tab.kind === "file" && tab.path === path)),
  };
}
