import { useEffect, useMemo, useRef, useState } from "react";
import type { ClientApi, DesktopConversation, DesktopWorkspace, SessionPage } from "../shared/clientTypes";
import type { TaskCard } from "../shared/mainAgent";
import { destinations } from "../shared/taskSessions";

export function sessionIndex(page: Pick<SessionPage, "conversations" | "bindings">) {
  const conversations = new Map(page.conversations.map(c => [c.id, c]));
  const sessions = new Map<string, DesktopConversation>();
  for (const binding of page.bindings) {
    const id = binding.daemon_session_id;
    const conversation = conversations.get(binding.conversation_id);
    if (id && conversation && !sessions.has(id)) sessions.set(id, conversation);
  }
  return sessions;
}

type Client = Pick<ClientApi, "querySessions">;

// A paged sidebar may never open the workspace containing a task. Supplement
// its session names locally without inserting task results into sidebar pages.
export function useTaskSessions(client: Client, active: boolean, cards: TaskCard[] | undefined,
  sessionTitle?: (id: string) => string | undefined, pagedWorkspaces?: DesktopWorkspace[]) {
  const [extra, setExtra] = useState<{client: Client; sessions: Map<string, DesktopConversation>}>();
  const retry = useRef<() => void>(undefined);
  const missing = active && client.querySessions && pagedWorkspaces && cards
    ? [...new Set(cards.flatMap(card => destinations(card, "row")))].filter(id => !sessionTitle?.(id)).sort().join(",")
    : "";

  useEffect(() => {
    if (!missing || !client.querySessions) return;
    let live = true;
    const query = client.querySessions;
    const ids = missing.split(",");
    async function load(pending: string[]) {
      retry.current = undefined;
      const failed: string[] = [];
      const resolved = new Map<string, DesktopConversation | undefined>();
      for (let offset = 0; offset < pending.length && live; offset += 200) {
        const batch = pending.slice(offset, offset + 200);
        try {
          const page = await query({ids: batch, limit: batch.length});
          const index = sessionIndex(page);
          for (const id of batch) resolved.set(id, index.get(id));
        } catch {
          failed.push(...batch);
        }
      }
      if (!live) return;
      if (failed.length) retry.current = () => void load(failed);
      setExtra(previous => {
        const sessions = new Map<string, DesktopConversation>();
        const cached = previous?.client === client ? previous.sessions : undefined;
        for (const id of ids) {
          const conversation = resolved.has(id) ? resolved.get(id) : cached?.get(id);
          if (conversation) sessions.set(id, conversation);
        }
        return {client, sessions};
      });
    }
    void load(ids);
    return () => { live = false; retry.current = undefined; };
  }, [client, missing]);

  // Retry with the next board poll without interrupting a slow lookup.
  useEffect(() => { retry.current?.(); }, [cards]);

  const sessions = pagedWorkspaces && extra?.client === client ? extra.sessions : undefined;
  const workspaces = useMemo(() => new Map(pagedWorkspaces?.map(w => [w.id, w.title])), [pagedWorkspaces]);
  return {
    title: (id: string) => sessionTitle?.(id) ?? sessions?.get(id)?.title,
    workspace: (id: string) => sessionTitle?.(id) === undefined
      ? workspaces.get(sessions?.get(id)?.workspace_id ?? "") : undefined,
  };
}
