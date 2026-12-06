import { clampSidebarWidth, sidebarDefaultWidth } from "@zotigo/shared/sidebarWidth";

/** Movement in any direction beyond this cancels the long press. */
export const sidebarDragSlop = 6;
/** Horizontal movement beyond this starts the drag, so the edge follows at once. */
export const sidebarDragStart = 4;

/**
 * One touch on the iPad sidebar handle. Pure, so the rules the gesture
 * follows can be tested without a device:
 *
 * - any movement beyond the slop cancels the long press;
 * - horizontal movement beyond a few points starts the drag, whatever the
 *   vertical drift, so the edge follows the finger without a dead zone;
 * - after a long-press reset, or a drag abandoned because the window
 *   changed size, the rest of the touch is ignored;
 * - releasing commits only a drag that changed the width.
 */
export type SidebarDrag = {
  start: number;
  target: number;
  dragging: boolean;
  /** The touch is finished early: reset by long press, or abandoned. */
  done: boolean;
  holdCancelled: boolean;
};

export function startSidebarDrag(width: number): SidebarDrag {
  return { start: width, target: width, dragging: false, done: false, holdCancelled: false };
}

export function moveSidebarDrag(drag: SidebarDrag, dx: number, dy: number, frameWidth: number): SidebarDrag {
  if (drag.done) return drag;
  const holdCancelled = drag.holdCancelled || Math.hypot(dx, dy) > sidebarDragSlop;
  if (!drag.dragging && Math.abs(dx) <= sidebarDragStart) return { ...drag, holdCancelled };
  return { ...drag, holdCancelled, dragging: true, target: clampSidebarWidth(drag.start + dx, frameWidth) };
}

/** The long press fired: the width to commit, or undefined if it no longer applies. */
export function holdSidebarDrag(drag: SidebarDrag): { drag: SidebarDrag; commit?: number } {
  if (drag.done || drag.holdCancelled || drag.dragging) return { drag };
  return { drag: { ...drag, done: true }, commit: sidebarDefaultWidth };
}

/** The window changed size mid-drag: drop the drag rather than commit a stale width. */
export function abandonSidebarDrag(drag: SidebarDrag): SidebarDrag {
  return drag.dragging ? { ...drag, dragging: false, done: true } : drag;
}

/** The width to commit when the finger lifts, if any. */
export function releaseSidebarDrag(drag: SidebarDrag): number | undefined {
  return drag.dragging && !drag.done && drag.target !== drag.start ? drag.target : undefined;
}
