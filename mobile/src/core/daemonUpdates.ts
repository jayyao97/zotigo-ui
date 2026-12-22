import { t } from "@zotigo/shared/i18n/index";
import { branchCommit, type AffectedBackgroundTask, type UpdateChannel, type UpdateStatus } from "@zotigo/shared/updates";
import { ApiError } from "./client";

export type DaemonUpdateAction = "status" | "branches" | "check" | "channel" | "prepare" | "apply" | "cancel";
/** `GET /updates` for `status`, otherwise `POST /updates`. */
export type DaemonUpdateRequest = (
  action: DaemonUpdateAction,
  options?: { channel?: UpdateChannel; expectedCommit?: string; interruptBackgroundTasks?: boolean; timeout?: number },
) => Promise<UpdateStatus>;

/** Status reads while an update runs, as on Desktop. */
export const UPDATE_POLL_MS = 2000;
/** How long a restarting daemon may stay unreachable before we stop waiting. */
export const UPDATE_OUTAGE_MS = 120_000;
const STATUS_TIMEOUT_MS = 10_000;

export const activeUpdatePhase = (status: UpdateStatus) =>
  ["preparing", "waiting", "applying", "verifying"].includes(status.phase);

/** The one action the update button offers for this status. */
export function updateButtonAction(status: UpdateStatus | undefined): "check" | "update" | "cancel" | undefined {
  if (!status) return undefined;
  if (status.phase === "waiting") return "cancel";
  if (activeUpdatePhase(status)) return undefined;
  return status.phase === "ready" || status.target ? "update" : "check";
}

/** The daemon has no update API, or is not a managed installation. */
export function updatesUnsupported(error: unknown) {
  return error instanceof ApiError && [404, 405, 501].includes(error.status);
}

/**
 * The daemon itself answered no: a client error, or 501 (no update support).
 * Other server errors (502, 503, 504 from a gateway) or a dropped connection
 * may hide a restart.
 */
export const refused = (error: unknown) => error instanceof ApiError && (error.status < 500 || error.status === 501);
const backgroundTasksActive = (error: unknown) =>
  error instanceof ApiError && error.status === 409 && error.code === "background_tasks_active";

/** The screen went away or the user declined; nothing to report. */
export class UpdateCancelled extends Error {}
/** Cancelled while it waited for running work: the update stays prepared. */
export class UpdateWaitCancelled extends Error {}
/** Another client is already updating; the screen follows that update instead. */
export class UpdateAlreadyRunning extends Error {}

export interface FollowOptions {
  request: DaemonUpdateRequest;
  onStatus: (status: UpdateStatus) => void;
  /** Status reads fail while the daemon restarts. */
  onReconnecting: (reconnecting: boolean) => void;
  pause?: () => Promise<void>;
  now?: () => number;
  /** True once the screen or connection is gone: stop before the next request. */
  stopped?: () => boolean;
}

export interface UpdateFlow extends FollowOptions {
  expectedCommit?: string;
  /** Running Codex background commands end when the daemon restarts. */
  confirmInterrupt: (tasks: AffectedBackgroundTask[]) => Promise<boolean>;
}

const stopper = (options: FollowOptions) => () => {
  if (options.stopped?.()) throw new UpdateCancelled();
};

/**
 * Reads the status one request at a time until `done`, reporting the
 * statuses in between. A restarting daemon (or its gateway) does not answer
 * for a while; once it has not answered for two minutes this gives up, and
 * no single read outlasts that.
 */
export async function followUpdate(
  options: FollowOptions,
  done: (status: UpdateStatus) => boolean,
): Promise<UpdateStatus> {
  const pause = options.pause ?? (() => new Promise<void>((resolve) => setTimeout(resolve, UPDATE_POLL_MS)));
  const now = options.now ?? Date.now;
  const check = stopper(options);
  let lostAt: number | undefined;
  for (;;) {
    await pause();
    check();
    const started = now();
    const left = lostAt === undefined ? UPDATE_OUTAGE_MS : UPDATE_OUTAGE_MS - (started - lostAt);
    if (left <= 0) throw new Error(t("mobileUi.updateUnreachable"));
    let value: UpdateStatus;
    try {
      value = await options.request("status", { timeout: Math.min(STATUS_TIMEOUT_MS, left) });
    } catch (error) {
      check();
      // A clear answer (403, 404, 501…) will not change by waiting.
      if (refused(error)) {
        options.onReconnecting(false);
        throw error;
      }
      lostAt ??= started;
      options.onReconnecting(true);
      continue;
    }
    check();
    lostAt = undefined;
    options.onReconnecting(false);
    if (done(value)) return value;
    options.onStatus(value);
  }
}

/** The daemon reports "completed" but runs another version than the one prepared. */
export class UpdateMismatch extends Error {
  constructor(message: string, readonly status: UpdateStatus) {
    super(message);
  }
}

/** A completed update counts only if the daemon now runs the version that was prepared. */
export function verifyUpdate(status: UpdateStatus, target: { version: string; commit: string }) {
  if (status.version === target.version && status.commit === target.commit) return status;
  throw new UpdateMismatch(t("mobileUi.updateMismatch", {
    version: status.version, commit: status.commit.slice(0, 12), target: target.version,
  }), status);
}

/**
 * Settles a status that ended an update toward `target`: completed counts
 * only on that version and commit; back to "ready" means the wait was
 * cancelled and the update stays prepared.
 */
export function settleUpdate(status: UpdateStatus, target: { version: string; commit: string }): UpdateStatus {
  if (status.phase === "ready") throw new UpdateWaitCancelled();
  if (status.phase !== "completed") throw new Error(status.error || t("mobileUi.updateNotCompleted"));
  return verifyUpdate(status, target);
}

/** What an update run did: installed and verified, or found nothing to install. */
export type UpdateOutcome = { installed: true; status: UpdateStatus } | { installed: false; status: UpdateStatus };

/**
 * Prepares (if needed), applies and verifies the daemon's update, following
 * Desktop's daemon steps. Preparing keeps the daemon running; applying waits
 * for running turns and approvals, then restarts it. Never reports an
 * installed update for a version that did not land, or when there was
 * nothing to install (the channel may have changed meanwhile).
 */
export async function runDaemonUpdate(flow: UpdateFlow): Promise<UpdateOutcome> {
  const check = stopper(flow);
  let value = await flow.request("status");
  check();
  flow.onStatus(value);
  if (branchCommit(value) !== flow.expectedCommit) throw new Error(t("updates.changed"));
  if (activeUpdatePhase(value)) throw new UpdateAlreadyRunning(t("updates.alreadyRunning"));
  if (!value.target && value.phase !== "ready") return { installed: false, status: value };
  if (value.phase !== "ready") {
    value = await flow.request("prepare", flow.expectedCommit ? { expectedCommit: flow.expectedCommit } : undefined);
    check();
    flow.onStatus(value);
    if (value.phase === "preparing") {
      value = await followUpdate(flow, (s) => s.phase !== "preparing");
      flow.onStatus(value);
    }
  }
  if (value.phase !== "ready" || !value.target) throw new Error(value.error || t("mobileUi.updateNotPrepared"));
  if (branchCommit(value) !== flow.expectedCommit) throw new Error(t("updates.changed"));
  const target = value.target;
  const confirm = async (tasks: AffectedBackgroundTask[]) => {
    check();
    const accepted = await flow.confirmInterrupt(tasks);
    check();
    if (!accepted) throw new UpdateCancelled();
  };
  let interrupt = !!value.affected_background_tasks?.length;
  if (interrupt) await confirm(value.affected_background_tasks!);
  const apply = async () => {
    check();
    try {
      return await flow.request("apply", { interruptBackgroundTasks: interrupt, ...(flow.expectedCommit ? { expectedCommit: flow.expectedCommit } : {}) });
    } catch (error) {
      if (refused(error)) throw error;
      // A gateway error or a dropped connection: the daemon may already be
      // restarting. Follow it without applying again. Seeing it wait (or
      // run) proves the apply was accepted; otherwise "ready" may just be
      // the apply that never arrived, so the original error stands.
      let accepted = false;
      const after = await followUpdate(
        { ...flow, onStatus: (s) => { accepted ||= activeUpdatePhase(s); flow.onStatus(s); } },
        (s) => !activeUpdatePhase(s),
      );
      if (after.phase === "completed" || accepted) return after;
      flow.onStatus(after);
      throw after.phase === "failed" && after.error ? new Error(after.error) : error;
    }
  };
  try {
    value = await apply();
  } catch (error) {
    if (interrupt || !backgroundTasksActive(error)) throw error;
    // A background command started after the status read: ask once more.
    check();
    const latest = await flow.request("status");
    if (branchCommit(latest) !== flow.expectedCommit) throw new Error(t("updates.changed"));
    await confirm(latest.affected_background_tasks ?? []);
    interrupt = true;
    value = await apply();
  }
  if (activeUpdatePhase(value)) {
    flow.onStatus(value);
    value = await followUpdate(flow, (s) => !activeUpdatePhase(s));
  }
  if (value.phase !== "completed") flow.onStatus(value);
  settleUpdate(value, target);
  flow.onStatus(value);
  return { installed: true, status: value };
}

/**
 * Version mismatches this device found, per daemon state: the screen keeps
 * showing the failure whenever the daemon still reports that state, also
 * after it was closed and opened again.
 */
export class KnownFailures {
  private known?: { key: string; error: Error };
  private key = (status: UpdateStatus) => `${status.phase}:${status.version}:${status.commit}`;
  record(status: UpdateStatus, error: Error) {
    this.known = { key: this.key(status), error };
  }
  /** A new update starts: an earlier failure no longer applies. */
  clear() {
    this.known = undefined;
  }
  get(status: UpdateStatus): Error | undefined {
    return this.known?.key === this.key(status) ? this.known.error : undefined;
  }
}
