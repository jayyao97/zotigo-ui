import { createContext } from "react";

/** Opens the side-panel transcript for a spawn call when its run is known. */
export interface SubagentNavigationValue {
  has(runId: string): boolean;
  open(runId: string, round?: number): void;
}

export const SubagentNavigation = createContext<SubagentNavigationValue | null>(null);
