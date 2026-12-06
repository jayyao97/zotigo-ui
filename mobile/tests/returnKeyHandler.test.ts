import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement, StrictMode, Suspense, use, useRef, useState, startTransition } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { useReturnKeyHandler } from "../src/core/returnKeyHandler";
import { skillMenuReturn } from "../src/core/skillMenuReturn";

test("an open skill menu keeps Return under StrictMode, before its matches load, and lets go when it leaves", async () => {
  const dom = new JSDOM("<!doctype html><div id=root></div>");
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  let parentRef!: { current: (() => boolean) | undefined };
  function Menu({ open }: { open: boolean }) {
    useReturnKeyHandler(parentRef, () => skillMenuReturn(open, [], () => {}));
    return null;
  }
  function Composer({ open, menu }: { open: boolean; menu: boolean }) {
    parentRef = useRef<(() => boolean) | undefined>(undefined);
    return menu ? createElement(Menu, { open }) : null;
  }
  const render = (props: { open: boolean; menu: boolean }) =>
    act(async () => root.render(createElement(StrictMode, null, createElement(Composer, props))));
  const root = createRoot(dom.window.document.getElementById("root")!);
  // `/rev` typed, the menu is open, its skills have not arrived yet.
  await render({ open: true, menu: true });
  assert.ok(parentRef.current, "registered despite StrictMode's extra cleanup");
  assert.equal(parentRef.current!(), true, "Return is consumed, nothing is sent");
  // The menu closes: the same handler now lets Return send.
  await render({ open: false, menu: true });
  assert.equal(parentRef.current!(), false);
  await render({ open: false, menu: false });
  assert.equal(parentRef.current, undefined, "removed when the menu unmounts");
  await act(async () => root.unmount());
  dom.window.close();
});

test("Return follows the menu on screen, not a render that has not committed", async () => {
  const dom = new JSDOM("<!doctype html><div id=root></div>");
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const ref: { current: (() => boolean) | undefined } = { current: undefined };
  let close!: () => void;
  const never = new Promise<void>(() => {});
  function Menu({ open }: { open: boolean }) {
    useReturnKeyHandler(ref, () => skillMenuReturn(open, [], () => {}));
    // The closing render suspends, so React never commits it.
    if (!open) use(never);
    return null;
  }
  function Composer() {
    const [open, setOpen] = useState(true);
    close = () => startTransition(() => setOpen(false));
    return createElement(Suspense, { fallback: null }, createElement(Menu, { open }));
  }
  const root = createRoot(dom.window.document.getElementById("root")!);
  await act(async () => root.render(createElement(Composer)));
  assert.equal(ref.current!(), true);
  await act(async () => close());
  // The transition keeps the open menu on screen while it waits.
  assert.equal(ref.current!(), true, "Return still goes to the menu that is showing");
  await act(async () => root.unmount());
  dom.window.close();
});
