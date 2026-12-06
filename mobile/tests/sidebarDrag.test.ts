import assert from "node:assert/strict";
import test from "node:test";
import {
  abandonSidebarDrag, holdSidebarDrag, moveSidebarDrag, releaseSidebarDrag, startSidebarDrag,
} from "../src/core/sidebarDrag";

const frame = 1024;

test("a horizontal drag commits the clamped width on release", () => {
  let drag = startSidebarDrag(320);
  drag = moveSidebarDrag(drag, 3, 0, frame);
  assert.equal(drag.dragging, false, "a jitter is not a drag");
  drag = moveSidebarDrag(drag, 60, 4, frame);
  assert.equal(drag.dragging, true);
  assert.equal(releaseSidebarDrag(drag), 380);
  assert.equal(releaseSidebarDrag(moveSidebarDrag(drag, 900, 0, frame)), 480);
});

test("a vertical slide neither drags nor resets on a long press", () => {
  let drag = startSidebarDrag(420);
  drag = moveSidebarDrag(drag, 0, 60, frame);
  assert.equal(drag.dragging, false);
  assert.equal(drag.holdCancelled, true);
  assert.equal(holdSidebarDrag(drag).commit, undefined);
  assert.equal(releaseSidebarDrag(drag), undefined);
});

test("after a long-press reset the rest of the touch is ignored", () => {
  let drag = startSidebarDrag(420);
  const held = holdSidebarDrag(drag);
  assert.equal(held.commit, 320);
  drag = moveSidebarDrag(held.drag, 8, 0, frame);
  // Moving on must not commit 428, measured from the width before the reset.
  assert.equal(releaseSidebarDrag(drag), undefined);
});

test("a window resize mid-drag drops the drag", () => {
  let drag = moveSidebarDrag(startSidebarDrag(320), 160, 0, frame);
  drag = abandonSidebarDrag(drag);
  assert.equal(releaseSidebarDrag(moveSidebarDrag(drag, 200, 0, 768)), undefined);
  // A resize with no drag under way changes nothing.
  assert.deepEqual(abandonSidebarDrag(startSidebarDrag(320)), startSidebarDrag(320));
});

test("a tap commits nothing", () => {
  assert.equal(releaseSidebarDrag(startSidebarDrag(320)), undefined);
});

test("a diagonal drag starts as soon as it moves sideways", () => {
  // A finger rarely moves straight; the edge follows once dx passes 4 pt.
  const drag = moveSidebarDrag(startSidebarDrag(320), 5, 12, frame);
  assert.equal(drag.dragging, true);
  assert.equal(releaseSidebarDrag(drag), 325);
});
