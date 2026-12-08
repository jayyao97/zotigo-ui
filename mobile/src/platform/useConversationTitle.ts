import { useEffect, useRef, type RefObject } from "react";
import { useIsFocused } from "@react-navigation/native";
import type { DisplayItem } from "@zotigo/shared/zotigod";
import { useDaemon } from "./context";

// The daemon names a session a few seconds after its first message and again
// after the first turn. These re-reads pick that up without a live stream.
export const DAEMON_TITLE_REREADS_MS = [4000, 12000];

/**
 * Shows the daemon's title as it changes. Sessions are named by the daemon;
 * an older daemon that does not name them leaves the title empty, and lists
 * show the latest prompt instead. `renames` counts renames saved on this
 * screen, bumped synchronously when one succeeds: a read that started before
 * the latest one is dropped, so it cannot bring back the replaced title.
 */
export function useConversationTitle(
  id: string,
  items: DisplayItem[],
  renames: RefObject<number>,
  onTitle: (title: string) => void,
) {
  const client = useDaemon();
  const focused = useIsFocused();
  const callback = useRef(onTitle);
  callback.current = onTitle;
  const completed = items.some((item) => item.type === "turn_completed");
  // Image-only messages have no prompt text but are still named.
  const started = items.some((item) => item.type === "user_message");
  useEffect(() => {
    if (!focused) return;
    let active = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    // Reads overlap; an answer older than one already shown, or older than
    // the latest rename, is dropped.
    let issued = 0;
    let applied = 0;
    const read = async () => {
      const ticket = ++issued;
      const renamesAtStart = renames.current;
      const latest = (await client.catalog()).find(
        (row) => (row.organization?.session_id ?? row.runtime?.id) === id,
      );
      const title = latest?.organization?.title;
      if (!active || ticket < applied || renamesAtStart !== renames.current || !title) return;
      applied = ticket;
      // Always applied, even when equal to the last read: a rename here may
      // have changed the screen since, and another device may have set the
      // title back.
      callback.current(title);
    };
    void read().catch(() => {});
    if (started)
      for (const delay of DAEMON_TITLE_REREADS_MS)
        timers.push(setTimeout(() => void read().catch(() => {}), delay));
    return () => {
      active = false;
      timers.forEach(clearTimeout);
    };
  }, [client, id, focused, completed, started, renames]);
}
