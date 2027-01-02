import { t } from "@zotigo/shared/i18n/index";
import { mergeReadState } from "@zotigo/shared/sessionReadState";
import { cachedHistory, cacheHistory, forgetHistory } from "./historyCache";
import type {
  DisplayItem,
  SessionDisplayEvent,
  ZotigoSession,
} from "@zotigo/shared/zotigod";
import {
  appendDisplayDelta,
  hasUnresolvedTurnItems,
  openTurnStart,
  ephemeralDisplayItems,
  mergeDisplayItems,
  pendingHumanRequestIDs,
  reconcileDisplayPreviews,
  type EphemeralDisplayBlock,
} from "@zotigo/shared/sessionDisplay";
import { ApiError, type DaemonClient } from "./client";
import { EventDecoder } from "./events";
import { historyBackfillCursor } from "./historyBackfill";
import { readSessionHistoryTail } from "@zotigo/shared/sessionHistoryTail";
import { usableContextUsage } from "@zotigo/shared/contextUsage";
export interface TimelineSnapshot {
  items: DisplayItem[];
  previews: DisplayItem[];
  session: ZotigoSession | null;
  status: "loading" | "connected" | "reconnecting" | "offline";
  error: string;
  more: boolean;
  loadingOlder: boolean;
}
const terminal = new Set(["turn_completed", "turn_failed", "turn_interrupted"]);
export function activeTurn(items: DisplayItem[]): string | undefined {
  return openTurnStart(items, true)?.turn?.id;
}
/** The daemon sends a heartbeat every 15 s; three missed means the stream is dead. */
export const streamIdleMilliseconds = 45_000;

export class Timeline {
  private state: TimelineSnapshot = {
    items: [],
    previews: [],
    session: null,
    status: "loading",
    error: "",
    more: false,
    loadingOlder: false,
  };
  private listeners = new Set<() => void>();
  private previews: EphemeralDisplayBlock[] = [];
  private controller?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  private backfill?: AbortController;
  private prevCursor: string | null = null;
  private reader?: ReadableStreamDefaultReader<Uint8Array>;
  private sequence = 0;
  private sessionRead = 0;
  private publishedRead = 0;
  private refreshing?: number;
  private refreshQueued = false;
  private usageRevision = 0;
  constructor(
    readonly client: DaemonClient,
    readonly id: string,
    /** How long the event stream may stay silent before it is reconnected. */
    private idleLimit = streamIdleMilliseconds,
  ) {
    const cached = cachedHistory(client, id);
    if (cached) {
      this.prevCursor = cached.prevCursor;
      this.state = {
        ...this.state,
        items: cached.items,
        session: cached.session,
        more: !!cached.prevCursor,
      };
    }
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<TimelineSnapshot> = {}) {
    if (patch.session)
      patch.session = {
        ...patch.session,
        read_state: mergeReadState(
          this.state.session?.read_state,
          patch.session.read_state,
        ),
      };
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  // A handoff refresh can finish before the initial load, reconnect or poll.
  // Keep their history and connection updates without reverting the model.
  private publishSession(read: number, session: ZotigoSession, patch: Partial<TimelineSnapshot> = {}) {
    if (read < this.publishedRead) {
      if (Object.keys(patch).length) this.publish(patch);
      return;
    }
    this.publishedRead = read;
    this.publish({ ...patch, session });
  }
  stop() {
    this.refreshing = undefined;
    cacheHistory(this.client, this.id, {
      items: this.state.items,
      session: this.state.session,
      prevCursor: this.prevCursor,
    });
    this.backfill = undefined;
    this.controller?.abort();
    this.controller = undefined;
    const reader = this.reader;
    this.reader = undefined;
    if (reader) void reader.cancel().catch(() => {});
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.previews = [];
    this.publish({ previews: [], status: "offline", loadingOlder: false });
  }
  async start() {
    this.stop();
    const controller = new AbortController();
    this.controller = controller;
    const abort = () => controller.abort();
    this.client.signal.addEventListener("abort", abort, { once: true });
    if (this.client.signal.aborted) abort();
    const alive = () =>
      this.controller === controller && !controller.signal.aborted;
    this.publish({ status: "loading", error: "" });
    try {
      const initialRead = ++this.sessionRead;
      const cachedLastSequence = this.state.items.reduce((max, item) => Math.max(max, item.sequence), 0);
      let session: ZotigoSession | undefined;
      if (cachedLastSequence > 0) {
        // Reopened from the cache: read only what came after its last item,
        // page by page and without gaps, like Desktop. The cached rows and
        // their paging cursor stay as they are.
        //
        // The session read alone decides whether the cache still describes
        // this history, so it is always awaited, whichever request finishes
        // or fails first: a rewind must forget the cache even when the tail
        // read failed, or a later open would bring the old rows back.
        const tail: DisplayItem[] = [];
        let rewound = false;
        // Without the session there is nothing to show: stop the tail too.
        let detailsFailed = false;
        const detailsRead = this.client.session(this.id).then((details) => {
          if (alive() && (details.latest_item_sequence ?? cachedLastSequence) < cachedLastSequence) {
            rewound = true;
            forgetHistory(this.client, this.id);
            this.prevCursor = null;
            this.publish({ items: [], more: false });
          }
          return details;
        }, (error: unknown) => {
          detailsFailed = true;
          throw error;
        });
        // The tail read settles without throwing; its error waits for the
        // session read's verdict.
        const tailRead = readSessionHistoryTail(
          cachedLastSequence,
          (query) => this.client.items(this.id, query, controller.signal),
          // A rewound log's tail belongs to the old history, and a failed
          // session read ends this start: stop reading either way.
          () => alive() && !rewound && !detailsFailed,
          (page) => { tail.push(...page.items); },
        ).then(() => undefined, (error: unknown) => ({ error }));
        // A failed session read ends this start at once (the catch below
        // aborts the tail); otherwise both are awaited, in either order.
        const details = await detailsRead;
        // A rewound tail is discarded; its last request need not be waited for.
        const tailOutcome = rewound ? undefined : await tailRead;
        if (!alive()) return;
        if (rewound) {
          // The old tail, failed or not, no longer matters: load afresh below.
          session = details;
        } else {
          if (tailOutcome) throw tailOutcome.error;
          // One merge for the whole tail, not one per page.
          const items = tail.length ? mergeDisplayItems(this.state.items, tail) : this.state.items;
          this.sequence = items.reduce((max, item) => Math.max(max, item.sequence), 0);
          this.publishSession(initialRead, details, { items, more: !!this.prevCursor });
        }
      }
      if (!this.state.items.length) {
        const [page, details] = await Promise.all([
          this.client.items(this.id, { limit: 200 }, controller.signal),
          session ? Promise.resolve(session) : this.client.session(this.id),
        ]);
        if (!alive()) return;
        this.sequence = page.items.at(-1)?.sequence ?? 0;
        this.prevCursor = historyBackfillCursor(
          this.state.items,
          this.prevCursor,
          page.items,
          page.prev_cursor || null,
        );
        this.publishSession(initialRead, details, {
          items: mergeDisplayItems(this.state.items, page.items),
          more: !!this.prevCursor,
        });
      }
      let recoveredItems = this.state.items;
      let recoveredCursor = this.prevCursor;
      // Recover the current turn's approvals even when they precede the recent page.
      while (
        recoveredCursor &&
        (!recoveredItems.some(
          (i) => i.type === "turn_started" || terminal.has(i.type),
        ) ||
          hasUnresolvedTurnItems(recoveredItems))
      ) {
        const before = Number(recoveredCursor);
        if (!before) break;
        const older = await this.client.items(
          this.id,
          { before, limit: 200 },
          controller.signal,
        );
        if (!alive()) return;
        recoveredCursor =
          older.items.length && older.prev_cursor !== recoveredCursor
            ? older.prev_cursor || null
            : null;
        recoveredItems = mergeDisplayItems(older.items, recoveredItems);
      }
      // Publish recovery as one prepend instead of moving visible rows once per
      // page while the list is still measuring its initial viewport.
      if (recoveredItems !== this.state.items) {
        this.prevCursor = recoveredCursor;
        this.publish({ items: recoveredItems, more: !!recoveredCursor });
      }
      let delay = 500;
      while (alive()) {
        this.previews = [];
        this.publish({ previews: [] });
        try {
          const response = await this.client.stream(
            this.id,
            this.sequence,
            controller.signal,
          );
          if (!response.ok) {
            await response.body?.cancel().catch(() => {});
            throw new ApiError(
              `Event stream HTTP ${response.status}`,
              response.status,
              "stream_error",
            );
          }
          if (
            !response.headers
              .get("content-type")
              ?.includes("text/event-stream") ||
            !response.body
          ) {
            await response.body?.cancel().catch(() => {});
            throw new Error("Daemon did not return an event stream.");
          }
          if (!alive()) {
            await response.body.cancel().catch(() => {});
            return;
          }
          const parser = new EventDecoder();
          const decoder = new TextDecoder();
          const reader = response.body.getReader();
          this.reader = reader;
          try {
            if (!alive()) return;
            const read = ++this.sessionRead;
            const session = await this.client.session(this.id);
            if (!alive()) return;
            this.publishSession(read, session, { status: "connected", error: "" });
            while (alive()) {
              // The daemon writes a heartbeat every 15 s, so silence this long
              // means the connection died without closing (say, after moving
              // from Wi-Fi to cellular): give up on it and reconnect.
              let idle: ReturnType<typeof setTimeout> | undefined;
              const next = await Promise.race([
                reader.read(),
                new Promise<{ done: true; value: undefined }>((resolve) => {
                  idle = setTimeout(() => resolve({ done: true, value: undefined }), this.idleLimit);
                }),
              ]).finally(() => clearTimeout(idle));
              if (next.done) break;
              for (const event of parser.push(
                decoder.decode(next.value, { stream: true }),
              )) {
                if (alive()) {
                  this.accept(event);
                  delay = 500;
                }
              }
            }
          } finally {
            if (this.reader === reader) this.reader = undefined;
            await reader.cancel().catch(() => {});
            reader.releaseLock();
          }
          if (alive()) throw new Error("Event stream ended.");
        } catch (error) {
          if (!alive()) return;
          const fatal =
            error instanceof ApiError &&
            [400, 401, 403, 404, 405].includes(error.status);
          // A dropped connection is routine and is retried: it shows as
          // reconnecting, not as an error. Only a refusal stops and reports.
          this.publish(
            fatal
              ? { status: "offline", error: error instanceof Error ? error.message : t("mobile.somethingWentWrong") }
              : { status: "reconnecting", error: "" },
          );
          if (fatal) return;
          await new Promise<void>((resolve) => {
            const done = () => {
              clearTimeout(timer);
              controller.signal.removeEventListener("abort", done);
              resolve();
            };
            const timer = setTimeout(done, delay);
            controller.signal.addEventListener("abort", done, { once: true });
          });
          delay = Math.min(delay * 2, 10000);
        }
      }
    } catch (error) {
      if (alive()) {
        this.publish({
          status: "offline",
          error:
            error instanceof Error
              ? error.message
              : t("mobile.somethingWentWrong"),
        });
        // A request that outlived the failure (a tail read still paging
        // when the session read failed) must not go on.
        controller.abort();
      }
    } finally {
      this.client.signal.removeEventListener("abort", abort);
    }
  }
  accept(event: SessionDisplayEvent) {
    if (event.type === "item") {
      const newer = event.item.sequence > this.sequence;
      this.sequence = Math.max(this.sequence, event.item.sequence);
      const liveUsage = usableContextUsage(event.item.context_usage);
      const updatesUsage = newer && event.item.type === "model_usage_updated" && !!liveUsage && !!this.state.session;
      if (updatesUsage) this.usageRevision++;
      this.previews = reconcileDisplayPreviews(this.previews, event.item);
      this.publish({
        ...(updatesUsage && this.state.session
          ? { session: { ...this.state.session, context_usage: liveUsage } }
          : {}),
        items: mergeDisplayItems(this.state.items, [event.item]),
        previews: ephemeralDisplayItems(this.previews),
      });
      if (
        this.controller &&
        [
          "profile_changed",
          "turn_started",
          "turn_paused",
          "turn_completed",
          "turn_failed",
          "turn_interrupted",
          "approval_decision",
        ].includes(event.item.type)
      )
        void this.refreshSession({
          force: event.item.type === "profile_changed",
          afterCurrent: newer && event.item.type !== "approval_decision",
        }).catch((error) => {
          if (this.controller && !this.controller.signal.aborted)
            this.publish({
              error:
                error instanceof Error
                  ? error.message
                  : t("mobile.somethingWentWrong"),
            });
        });
    } else if (event.type === "delta") {
      if (this.state.items.some((i) => i.id === event.delta.item_id)) return;
      // Previews are disposable; bound memory when the worker never completes a block.
      this.previews = appendDisplayDelta(
        this.previews,
        event.delta,
        this.state.items,
      )
        .slice(-16)
        .map((b) =>
          b.text.length > 128000 ? { ...b, text: b.text.slice(-128000) } : b,
        );
      if (!this.timer)
        this.timer = setTimeout(() => {
          this.timer = undefined;
          this.publish({ previews: ephemeralDisplayItems(this.previews) });
        }, 60);
    }
  }
  async older() {
    const controller = this.controller;
    if (
      this.backfill ||
      this.state.status === "loading" ||
      !this.state.more ||
      !controller ||
      controller.signal.aborted
    )
      return;
    this.backfill = controller;
    this.publish({ loadingOlder: true });
    try {
      const page = await this.client.items(
        this.id,
        { before: Number(this.prevCursor), limit: 200 },
        controller.signal,
      );
      if (controller === this.controller && !controller.signal.aborted) {
        this.prevCursor =
          page.items.length && page.prev_cursor !== this.prevCursor
            ? page.prev_cursor || null
            : null;
        this.publish({
          items: mergeDisplayItems(page.items, this.state.items),
          more: !!this.prevCursor,
          error: "",
        });
      }
    } catch (error) {
      if (!controller.signal.aborted)
        this.publish({
          error:
            error instanceof Error ? error.message : t("mobile.somethingWentWrong"),
        });
    } finally {
      if (this.backfill === controller) this.backfill = undefined;
      if (controller === this.controller) this.publish({ loadingOlder: false });
    }
  }
  async setReadState(version: number | null) {
    const state = await this.client.setSessionReadState(this.id, version);
    if (!this.client.signal.aborted && this.state.session)
      this.publish({ session: { ...this.state.session, read_state: state } });
    return state;
  }
  async refreshSession({ force = false, afterCurrent = false } = {}) {
    if (this.refreshing && !force) {
      // Coalesce replayed turn boundaries into one read after the current one.
      if (afterCurrent) this.refreshQueued = true;
      return;
    }
    const controller = this.controller;
    const active = () => controller === this.controller && !controller?.signal.aborted && !this.client.signal.aborted;
    do {
      const read = ++this.sessionRead;
      this.refreshing = read;
      this.refreshQueued = false;
      const usageRevision = this.usageRevision;
      try {
        const session = await this.client.session(this.id);
        if (this.refreshing !== read || !active()) return;
        if (!this.refreshQueued)
          this.publishSession(read, usageRevision === this.usageRevision
            ? session
            : { ...session, context_usage: this.state.session?.context_usage });
      } catch (error) {
        if (this.refreshing !== read || !active()) return;
        if (!this.refreshQueued && read >= this.publishedRead) throw error;
      } finally {
        if (this.refreshing === read) this.refreshing = undefined;
      }
    } while (this.refreshQueued && active());
  }
  pending() {
    return pendingHumanRequestIDs(this.state.items, this.state.session?.state);
  }
}

/** How long a reconnect behind visible rows may take before it is announced. */
export const quietReconnectMilliseconds = 1500;
/**
 * Whether to show "Connecting…". A conversation reopened from the cache
 * already shows its rows and refreshes quietly, as on Desktop, so the notice
 * waits a moment; with nothing to show it appears at once.
 */
export function showsConnecting(status: TimelineSnapshot["status"], hasRows: boolean, waitedLong: boolean): boolean {
  return status !== "connected" && (!hasRows || waitedLong);
}
