import { t } from "@zotigo/shared/i18n/index";
import { createContext, useContext, type RefObject } from "react";
import type { DaemonClient } from "../core/client";
// A launch belongs to one automatically restored connection, even if the
// sidebar moves between the phone and tablet layouts during startup.
export const MainLaunchContext = createContext<RefObject<DaemonClient | null> | null>(null);
export const DaemonContext = createContext<DaemonClient | null>(null);
export function useDaemon(): DaemonClient {
  const client = useContext(DaemonContext);
  if (!client) throw new Error(t("mobile.noDeviceSelected"));
  return client;
}
