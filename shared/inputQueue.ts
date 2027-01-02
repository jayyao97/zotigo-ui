import type { QueuedInput } from "./zotigod";

type QueueFields = Pick<QueuedInput, "state" | "revision" | "editable" | "cancellable" | "image_editing_supported">;

export function parseQueueFields(item: Partial<Record<keyof QueueFields, unknown>>): QueueFields {
  const { state, revision, editable, cancellable, image_editing_supported } = item;
  if ((state !== "queued" && state !== "paused" && state !== "sending") ||
    typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1 ||
    typeof editable !== "boolean" || (cancellable !== undefined && typeof cancellable !== "boolean")) {
    throw new Error("Invalid input queue.");
  }
  // Older daemons omit flags or ignore image edits. Keep text edits available
  // but require explicit support before sending image indices.
  return { state, revision, editable, cancellable: cancellable ?? editable, image_editing_supported: image_editing_supported === true };
}
