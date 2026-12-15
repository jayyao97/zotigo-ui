import { useCallback, useEffect, useState } from "react";
import { AccessibilityInfo, LayoutAnimation, Platform } from "react-native";

export function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (active) setReduced(value);
    });
    const listener = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (value) => {
        setReduced(value);
      },
    );
    return () => {
      active = false;
      listener.remove();
    };
  }, []);
  return reduced;
}

export function useLayoutTransition() {
  const reduced = useReducedMotion();
  return useCallback(() => {
    if (!reduced && Platform.OS !== "web")
      LayoutAnimation.configureNext({
        duration: 220,
        update: { type: "easeInEaseOut" },
        create: { type: "easeInEaseOut", property: "opacity" },
        delete: { type: "easeInEaseOut", property: "opacity" },
      });
  }, [reduced]);
}
