export type UpdateChannel = "stable" | "development" | `branch:${string}` | `paired:${string}`;

export function validBranchName(name: unknown): name is string {
  return typeof name === "string" && /^[A-Za-z0-9_][A-Za-z0-9_./-]{0,199}$/.test(name)
    && name !== "HEAD" && !name.includes("..") && !name.endsWith(".")
    && name.split("/").every(part => part && !part.startsWith(".") && !part.endsWith(".lock"));
}

function validChannel(value: unknown): value is UpdateChannel {
  return value === "stable" || value === "development"
    || (typeof value === "string" && /^(branch|paired):/.test(value) && validBranchName(value.slice(7)));
}

export function branchCommit(status?: UpdateStatus) {
  return status?.channel.includes(":") ? status.target?.commit : undefined;
}

export function updateLabel(status: UpdateStatus) {
  const revision = status.target;
  return revision && (status.branch_build || branchCommit(status)) ? revision.version + " · " + revision.commit.slice(0, 12) : revision?.version;
}

export type UpdateAction = "branches" | "status" | "check" | "channel" | "prepare" | "apply" | "cancel";
// A Codex command still running after its turn; a daemon update ends it.
export interface AffectedBackgroundTask {
  session_id: string;
  session_title?: string;
  item_id: string;
}

export function isBackgroundTasksConflictError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return msg.includes("background_tasks_active");
}

export interface UpdateStatus {
  component: "desktop" | "web" | "daemon";
  version: string;
  commit: string;
  custom: boolean;
  channel: UpdateChannel;
  branch_updates?: boolean;
  branch_build?: boolean;
  branches?: string[];
  checked_ref?: string;
  daemon_commit?: string;
  target?: { version: string; commit: string };
  checked_at?: string;
  phase: "idle" | "preparing" | "ready" | "waiting" | "applying" | "verifying" | "completed" | "failed";
  error?: string;
  affected_background_tasks?: AffectedBackgroundTask[];
}

export function parseUpdateRequest(action: unknown, channel?: unknown): { action: UpdateAction; channel?: UpdateChannel } {
  if (typeof action !== "string" || !["branches", "status", "check", "channel", "prepare", "apply", "cancel"].includes(action)) throw new Error("Invalid update action");
  if (action === "channel" && !validChannel(channel)) throw new Error("Invalid update channel");
  return { action: action as UpdateAction, channel: action === "channel" ? channel as UpdateChannel : undefined };
}

export function parseUpdateStatus(value: unknown): UpdateStatus {
  if (!value || typeof value !== "object") throw new Error("Invalid update status");
  const s = value as UpdateStatus;
  if (!["desktop", "web", "daemon"].includes(s.component) || typeof s.version !== "string" || typeof s.commit !== "string" || typeof s.custom !== "boolean"
    || !validChannel(s.channel) || (s.channel.startsWith("paired:") && s.component !== "daemon")
    || (s.branch_build !== undefined && typeof s.branch_build !== "boolean")
    || (s.branch_updates !== undefined && typeof s.branch_updates !== "boolean")
    || (s.branches !== undefined && (!Array.isArray(s.branches) || !s.branches.every(validBranchName)))
    || [s.checked_ref, s.daemon_commit].some(sha => sha !== undefined && (typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha)))
    || (s.channel.includes(":") && s.target && !/^[0-9a-f]{40}$/.test(s.target.commit)) || !["idle", "preparing", "ready", "waiting", "applying", "verifying", "completed", "failed"].includes(s.phase)
    || (s.target !== undefined && (!s.target || typeof s.target.version !== "string" || typeof s.target.commit !== "string"))
    || (s.error !== undefined && typeof s.error !== "string") || (s.checked_at !== undefined && typeof s.checked_at !== "string")) throw new Error("Invalid update status");
  if (s.affected_background_tasks !== undefined) {
    if (!Array.isArray(s.affected_background_tasks)) throw new Error("Invalid update status");
    for (const task of s.affected_background_tasks) {
      if (!task || typeof task !== "object" || typeof task.session_id !== "string" || typeof task.item_id !== "string") {
        throw new Error("Invalid update status");
      }
    }
  }
  return s;
}
