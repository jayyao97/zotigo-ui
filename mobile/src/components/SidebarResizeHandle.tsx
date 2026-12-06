import { useEffect, useMemo, useRef } from "react";
import { Animated, PanResponder, View } from "react-native";
import { clampSidebarWidth, sidebarDefaultWidth } from "@zotigo/shared/sidebarWidth";
import { t } from "@zotigo/shared/i18n/index";
import { useLocale } from "../platform/i18n";
import {
  abandonSidebarDrag, holdSidebarDrag, moveSidebarDrag, releaseSidebarDrag, startSidebarDrag,
} from "../core/sidebarDrag";
import { colors } from "./ui";

const longPressMs = 500;

/**
 * Resizes the iPad sidebar, following the finger. While dragging only `live`
 * (the Animated value behind the sidebar's width) changes, so the App and its
 * navigator do not re-render on each move; setting React state per move did,
 * and stuttered. The width reaches React once, on release. The gesture rules
 * are in `core/sidebarDrag`.
 *
 * A plain View owns the gesture: Pressable spreads its own responder
 * handlers after the props, which replaced the pan handlers.
 */
export function SidebarResizeHandle({ width, frameWidth, live, onCommit }: {
  width: number;
  frameWidth: number;
  live: Animated.Value;
  onCommit: (width: number) => void;
}) {
  useLocale();
  const current = useRef({ width, frameWidth, onCommit });
  current.current = { width, frameWidth, onCommit };
  const drag = useRef(startSidebarDrag(width));
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // At most one width change per frame: touch events can arrive faster than
  // frames (more so under Stage Manager), and each change relays both panes.
  const frame = useRef<number | undefined>(undefined);
  const pending = useRef<number | undefined>(undefined);
  const cancelFrame = () => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    pending.current = undefined;
  };
  const scheduleWidth = (value: number) => {
    pending.current = value;
    if (frame.current !== undefined) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined;
      if (pending.current !== undefined) live.setValue(pending.current);
      pending.current = undefined;
    });
  };
  const cancelHold = () => {
    if (hold.current) clearTimeout(hold.current);
    hold.current = undefined;
  };
  const commit = (value: number) => {
    cancelFrame();
    const next = clampSidebarWidth(value, current.current.frameWidth);
    live.setValue(next);
    current.current.onCommit(next);
  };
  // A pending long press must not fire after the handle is gone, e.g. when
  // the window narrows to one pane while it is held.
  useEffect(() => () => { cancelHold(); cancelFrame(); }, []);
  // The window changed size mid-drag (Stage Manager): drop the drag and show
  // the committed width again, clamped to the new frame by the App.
  useEffect(() => {
    const before = drag.current;
    drag.current = abandonSidebarDrag(before);
    if (before.dragging) { cancelFrame(); live.setValue(current.current.width); }
  }, [frameWidth, live]);
  const responder = useMemo(() => PanResponder.create({
    // The strip only exists to resize, so it takes the touch at once; a
    // list or the stack's back swipe must not take it over mid-drag.
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, move) => Math.abs(move.dx) > 4 && Math.abs(move.dx) > Math.abs(move.dy),
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      drag.current = startSidebarDrag(current.current.width);
      cancelHold();
      // Holding still resets to the default width.
      hold.current = setTimeout(() => {
        hold.current = undefined;
        const result = holdSidebarDrag(drag.current);
        drag.current = result.drag;
        if (result.commit !== undefined) commit(result.commit);
      }, longPressMs);
    },
    onPanResponderMove: (_, move) => {
      const before = drag.current;
      const next = moveSidebarDrag(before, move.dx, move.dy, current.current.frameWidth);
      drag.current = next;
      if (next.holdCancelled) cancelHold();
      if (next.dragging && next.target !== before.target) scheduleWidth(next.target);
    },
    onPanResponderRelease: () => {
      cancelHold();
      const value = releaseSidebarDrag(drag.current);
      drag.current = { ...drag.current, dragging: false, done: true };
      if (value !== undefined) commit(value);
    },
    onPanResponderTerminate: () => {
      cancelHold();
      const { dragging } = drag.current;
      drag.current = { ...drag.current, dragging: false, done: true };
      if (dragging) { cancelFrame(); live.setValue(current.current.width); }
    },
    // Handlers read the latest props through refs; `live` is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [live]);
  return <View
    {...responder.panHandlers}
    accessible
    accessibilityRole="adjustable"
    accessibilityHint={t("mobile.resetSidebar")}
    accessibilityLabel={t("sidebarResizeHandle.sidebarWidth")}
    accessibilityValue={{ min: 240, max: clampSidebarWidth(480, frameWidth), now: width }}
    accessibilityActions={[
      { name: "increment" },
      { name: "decrement" },
      { name: "longpress", label: t("sidebarResizeHandle.resetWidth") },
    ]}
    onAccessibilityAction={event => {
      const action = event.nativeEvent.actionName;
      commit(action === "longpress" ? sidebarDefaultWidth : width + (action === "increment" ? 16 : -16));
    }}
    style={{ position: "absolute", right: -22, top: 0, bottom: 0, width: 44, zIndex: 10, alignItems: "center", justifyContent: "center" }}
  >
    <View style={{ width: 3, height: 36, borderRadius: 2, backgroundColor: colors.border }} />
  </View>;
}
