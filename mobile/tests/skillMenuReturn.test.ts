import assert from "node:assert/strict";
import test from "node:test";

test("Return with the skill menu open picks the first match instead of sending", async () => {
  const { skillMenuReturn } = await import("../src/core/skillMenuReturn");
  const chosen: string[] = [];
  assert.equal(skillMenuReturn(true, ["review", "refactor"], (s) => chosen.push(s)), true);
  assert.deepEqual(chosen, ["review"]);
  assert.equal(skillMenuReturn(true, [], (s) => chosen.push(s)), true, "consumed even with no match");
  assert.equal(skillMenuReturn(false, ["review"], (s) => chosen.push(s)), false, "a closed menu lets Return send");
  assert.deepEqual(chosen, ["review"]);
});
