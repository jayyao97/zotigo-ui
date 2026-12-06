import { useEffect, useRef } from "react";

export type ConversationHeaderAction = "search" | "details";
type Listener = (action: ConversationHeaderAction) => void;

/**
 * The conversation header's buttons are part of the route options, so the
 * native bar lays them out once with the screen. Setting them from the
 * screen after mount swapped a placeholder for the real buttons, and the
 * bar visibly resized them on every switch. Taps reach the screen through
 * this channel, keyed by route.
 */
const listeners = new Map<string, Listener>();

export function emitConversationHeaderAction(routeKey: string, action: ConversationHeaderAction) {
  listeners.get(routeKey)?.(action);
}

/** Registers the screen of `routeKey`; the returned function removes it. */
export function listenConversationHeaderActions(routeKey: string, listener: Listener): () => void {
  listeners.set(routeKey, listener);
  return () => {
    if (listeners.get(routeKey) === listener) listeners.delete(routeKey);
  };
}

export function useConversationHeaderActions(routeKey: string, onAction: Listener) {
  const latest = useRef(onAction);
  latest.current = onAction;
  useEffect(
    () => listenConversationHeaderActions(routeKey, (action) => latest.current(action)),
    [routeKey],
  );
}
