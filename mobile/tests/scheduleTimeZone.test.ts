import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// Local time depends on the process time zone, which can only be chosen when
// a process starts. Run the check in a child pinned to New York.
test("a local time skipped by a daylight-saving jump is refused", () => {
  const script = `
    const { parseRunAt } = require("./src/core/scheduleForm.ts");
    process.stdout.write(JSON.stringify([parseRunAt("2027-03-14 02:30"), parseRunAt("2027-03-14 03:30")]));
  `;
  const result = spawnSync(process.execPath, ["--import", "tsx", "-e", script], {
    cwd: new URL("..", import.meta.url).pathname,
    env: { ...process.env, TZ: "America/New_York" },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [null, "2027-03-14T03:30"]);
});
