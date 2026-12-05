// Scheduled tasks stored by zotigod (`/schedules`).

export type ScheduleTarget = "new_session" | "this_session";
export type ScheduleState = "active" | "paused" | "completed";
// "delivered" and "cancelled" are derived for runs queued into a session.
export type ScheduleRunStatus = "started" | "queued" | "delivered" | "cancelled" | "skipped" | "failed";

export interface ScheduleRun {
  at: string;
  manual?: boolean;
  status: ScheduleRunStatus;
  session_id?: string;
  command_id?: string;
  error?: string;
}

export interface Schedule {
  id: string;
  workspace_id: string;
  target: ScheduleTarget;
  session_id?: string;
  title: string;
  prompt: string;
  at?: string;
  cron?: string;
  timezone?: string;
  agent?: string;
  profile?: string;
  model?: string;
  reasoning_effort?: string;
  approval_policy?: string;
  created_by_session_id?: string;
  state: ScheduleState;
  paused_reason?: string;
  next_run_at?: string;
  created_at: string;
  updated_at: string;
  /** Oldest first, at most 20. */
  runs: ScheduleRun[];
}

export interface ScheduleTiming {
  at?: string;
  cron?: string;
  timezone?: string;
}

export interface ScheduleRuntimeInput {
  agent?: string;
  profile?: string;
  model?: string;
  reasoning_effort?: string;
}

/** Either a new session per run in a workspace, or delivery into an existing session. */
export type ScheduleCreateInput = ScheduleTiming & { title: string; prompt: string } & (
  | ({ workspace_id: string; session_id?: undefined } & ScheduleRuntimeInput)
  | { session_id: string; workspace_id?: undefined }
);

export type ScheduleUpdateInput = ScheduleTiming & ScheduleRuntimeInput & {
  title?: string;
  prompt?: string;
  state?: "active" | "paused";
};

export interface ScheduleFilter {
  workspaceId?: string;
  sessionId?: string;
}
