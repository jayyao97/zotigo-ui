import type { Schedule, ScheduleRun } from "./schedules";

const completedPageSize = 20;

// A delayed automatic run can be appended after a later manual run.
// For identical timestamps keep the last appended result first.
export function newestRuns(schedule: Schedule) {
  return [...schedule.runs].reverse().sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function latestRun(schedule: Schedule) {
  return schedule.runs.reduce<ScheduleRun | undefined>((last, run) =>
    !last || Date.parse(run.at) >= Date.parse(last.at) ? run : last, undefined);
}

export function groupSchedules(items: readonly Schedule[]) {
  const recurring: Schedule[] = [];
  const once: Schedule[] = [];
  const completed: Schedule[] = [];
  for (const item of items) {
    if (item.state === "completed") completed.push(item);
    else if (item.cron) recurring.push(item);
    else once.push(item);
  }
  function upcoming(item: Schedule) {
    const time = item.next_run_at ?? item.at;
    return item.state === "active" && time ? Date.parse(time) : Infinity;
  }
  const times = new Map(completed.map(item => [item, Date.parse(latestRun(item)?.at ?? item.at ?? item.updated_at)]));
  recurring.sort((a, b) => upcoming(a) - upcoming(b));
  once.sort((a, b) => upcoming(a) - upcoming(b));
  completed.sort((a, b) => times.get(b)! - times.get(a)!);
  return { recurring, once, completed };
}

/** Clamp after a refresh or deletion removes the last page. */
export function completedSchedulePage(completed: readonly Schedule[], page: number) {
  const pageCount = Math.max(1, Math.ceil(completed.length / completedPageSize));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * completedPageSize;
  return { currentPage, pageCount, items: completed.slice(start, start + completedPageSize) };
}

/** Resolve notification links against the current host list, including page boundaries. */
export function completedPageFor(completed: readonly Schedule[], id: string) {
  const index = completed.findIndex(item => item.id === id);
  return index < 0 ? undefined : Math.floor(index / completedPageSize) + 1;
}

/** A completed task may already have new timing saved without being enabled. */
export function canEnableCompleted(schedule: Schedule, now = Date.now()) {
  return schedule.state === "completed" && (!!schedule.cron || (!!schedule.at && Date.parse(schedule.at) > now));
}
