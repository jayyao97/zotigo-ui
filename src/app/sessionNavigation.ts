import type { ClientApi, DesktopState, SessionPage } from "../../shared/clientTypes";
import { t } from "../../shared/i18n/index";
import { loadSessionIntoState } from "../../shared/sessionPages";

// Main Agent can create its session on first open. Other links can point
// outside loaded pages. Only the latest click may navigate or report errors.
export async function navigateToSession(
  navigation: { current: number },
  client: Pick<ClientApi, "openMainAgent" | "getDesktopState" | "querySessions">,
  target: "main" | { id: string; catalog: DesktopState },
  open: (conversation: string, state: DesktopState, page: SessionPage | null) => void,
) {
  const revision = ++navigation.current;
  let id: string;
  let loaded: Awaited<ReturnType<typeof loadSessionIntoState>>;
  try {
    id = target === "main" ? await client.openMainAgent() : target.id;
    if (revision !== navigation.current) return;
    const catalog = target === "main" ? await client.getDesktopState() : target.catalog;
    if (revision !== navigation.current) return;
    loaded = await loadSessionIntoState(catalog, id, client.querySessions);
  } catch (error) {
    if (revision !== navigation.current) return;
    throw error;
  }
  if (revision !== navigation.current) return;
  const { state, page } = loaded;
  const binding = state.bindings.find(value => value.daemon_session_id === id);
  if (!binding || !state.conversations.some(value => value.id === binding.conversation_id)) {
    throw new Error(t("app.sessionNotInCatalog"));
  }
  open(binding.conversation_id, state, page);
}
