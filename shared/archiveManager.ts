import { archiveKey, archiveName, archivePath, archiveHistory, restoreSteps, type ArchiveItem, type RestoreStep } from "./archives";
import type { SessionItemsResponse } from "./zotigod";
import { t } from "./i18n/index";

type Restore = { target: ArchiveItem; steps: RestoreStep[] };
interface State {
  items: ArchiveItem[];
  loading: boolean;
  busy: boolean;
  error?: string;
  retry?: Restore;
  success?: ArchiveItem;
}
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

// Owned by one host's settings page. Both renderers follow the same restore
// ordering, including a fresh read before retrying an interrupted operation.
export class ArchiveManager {
  private state: State = { items: [], loading: true, busy: false };
  private listeners = new Set<() => void>();
  private ticket = 0;
  constructor(private read: () => Promise<ArchiveItem[]>,
              private write: (step: RestoreStep) => Promise<unknown>) {}
  snapshot = () => this.state;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };
  private update(change: Partial<State>) {
    this.state = { ...this.state, ...change };
    this.listeners.forEach(fn => fn());
  }
  refresh = async () => {
    if (this.state.busy) return;
    const ticket = ++this.ticket;
    this.update({ loading: true, error: undefined, retry: undefined });
    try {
      const items = await this.read();
      if (ticket === this.ticket) this.update({ items, loading: false });
    } catch (err) {
      if (ticket === this.ticket) this.update({ loading: false, error: message(err) });
    }
  };
  restore = async (target: ArchiveItem, selected: ArchiveItem[] = [], retry?: Restore) => {
    if (this.state.busy || this.state.loading || target.detached) return;
    const remaining = [...(retry?.steps ?? restoreSteps(target, selected))];
    if (!remaining.length) return;
    this.update({ busy: true, error: undefined, retry: undefined, success: undefined });
    const completed: string[] = [];
    try {
      const items = await this.read();
      // The project itself has disappeared from the archive after a partial
      // project restore. Verify the next workspace rather than the old project.
      const subject = target.kind === "project" ? remaining[0] : target;
      const current = items.find(row => archiveKey(row) === archiveKey(subject));
      // A different device may have restored, re-archived or deleted the target.
      const available = new Map(items.map(row => [archiveKey(row), row.at]));
      if (current) for (const step of restoreSteps(current)) available.set(archiveKey(step), step.at);
      if (!current || current.detached || current.at !== subject.at || current.inherited !== target.inherited ||
          restoreSteps(current).some(s => !remaining.some(step => archiveKey(s) === archiveKey(step) && s.at === step.at)) ||
          remaining.some(step => available.get(archiveKey(step)) !== step.at)) {
        this.update({ items, error: t("archives.stale") });
        return;
      }
      while (remaining.length && this.listeners.size) {
        await this.write(remaining[0]);
        completed.push(archiveName(remaining.shift()!));
      }
    } catch (err) {
      this.update({
        error: [completed.length && t("archives.restored", { name: completed.join(", ") }),
          t("archives.failed", { name: archiveName(remaining[0]), error: message(err) })].filter(Boolean).join(" "),
        retry: { target, steps: remaining },
      });
    } finally {
      if (this.listeners.size && (completed.length || this.state.retry)) {
        const ticket = ++this.ticket;
        try {
          const items = await this.read();
          if (ticket === this.ticket) {
            const stillArchived = items.some(x => archiveKey(x) === archiveKey(target));
            if (remaining.length) this.update({ items });
            else if (stillArchived) this.update({ items, error: t("archives.stale") });
            else this.update({ items, success: target });
          }
        } catch (err) {
          if (ticket === this.ticket) this.update({ error: [this.state.error, message(err)].filter(Boolean).join(" ") });
        }
      }
      this.update({ busy: false });
    }
  };
  dismiss = () => this.update({ success: undefined });
}

export const successLabel = (item: ArchiveItem) => item.kind === "session"
  ? t("archives.destination", { name: archivePath(item) })
  : t("archives.restored", { name: archiveName(item) });

export async function historyPage(read: () => Promise<SessionItemsResponse>) {
  const page = await read();
  return { messages: archiveHistory(page), before: Number(page.prev_cursor) || undefined };
}
