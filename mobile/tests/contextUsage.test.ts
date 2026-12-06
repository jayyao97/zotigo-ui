import assert from "node:assert/strict";
import test from "node:test";
import { usableContextUsage } from "@zotigo/shared/contextUsage";

test("only usage with a window and a token count is shown, as on Desktop", () => {
  assert.equal(usableContextUsage(undefined), undefined);
  assert.equal(usableContextUsage({ status: "unavailable" }), undefined, "the daemon's unknown usage");
  assert.equal(usableContextUsage({ tokens: 10, window: 0 }), undefined);
  assert.equal(usableContextUsage({ window: 200000 }), undefined);
  assert.equal(usableContextUsage({ tokens: -1, window: 200000 }), undefined);
  assert.equal(usableContextUsage({ tokens: 10, window: Infinity }), undefined);
  assert.deepEqual(
    usableContextUsage({ status: "available", tokens: 1200, window: 200000, source: "estimate" }),
    { tokens: 1200, window: 200000, source: "estimate" },
  );
});
