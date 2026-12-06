import { useLayoutEffect, type MutableRefObject } from "react";

/**
 * Lends `handler` to a parent's ref for as long as the component is mounted.
 * The parent calls `ref.current?.()` (Return on a hardware keyboard).
 *
 * The handler is registered from a layout effect, so the ref always holds the
 * one from the render on screen: a render React has started but not yet
 * committed (say, closing the skill menu) cannot change what Return does
 * while the menu still shows. Registration and removal are paired, which
 * keeps the handler set through React's StrictMode remount, and removal only
 * clears this instance's own handler.
 */
export function useReturnKeyHandler(
  ref: MutableRefObject<(() => boolean) | undefined> | undefined,
  handler: () => boolean,
) {
  useLayoutEffect(() => {
    if (!ref) return;
    ref.current = handler;
    return () => {
      if (ref.current === handler) ref.current = undefined;
    };
  }, [ref, handler]);
}
