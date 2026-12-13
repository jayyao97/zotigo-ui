import test from "node:test";
import assert from "node:assert/strict";
import { archiveGroups, archiveIndex, readArchives, restorePath, restoreSteps, type ArchiveItem } from "../shared/archives";
import { ArchiveManager } from "../shared/archiveManager";

const project: ArchiveItem = { kind: "project", id: "p", name: "Test", at: 4 };
const workspace: ArchiveItem = { kind: "workspace", id: "w", name: "CLI", project_name: "Test", project_id: "p", project_at: 4, at: 3 };
const hidden: ArchiveItem = { ...workspace, kind: "session", id: "hidden", name: "Hidden", workspace_name: "CLI", workspace_id: "w", workspace_at: 3, inherited: true };
const separate: ArchiveItem = { ...hidden, id: "other", name: "Earlier", at: 2, inherited: false };
const items = [project, workspace, hidden, separate];

test("archive search finds inherited conversations but counts them only once", async () => {
  const result = await readArchives(async cursor => cursor ? { items: [hidden, separate] } : { items: [project, workspace, hidden], next_cursor: "next" });
  assert.deepEqual(result, items);
  const rows = (q: string) => archiveGroups(result, "all", q).flatMap(x => x.data);
  assert.deepEqual(rows(""), [project, workspace, separate]);
  assert.deepEqual(rows("hidden cli"), [hidden]);
  assert.deepEqual(archiveGroups(result, "session", "").flatMap(x => x.data), [hidden, separate]);
  assert.deepEqual(archiveIndex(result).children.get("p"), [workspace]);
  assert.deepEqual(restoreSteps(project), [project]);
  assert.deepEqual(restoreSteps(project, [workspace]), [project, workspace]);
  assert.deepEqual(restoreSteps(hidden).map(x => x.id), ["p", "w"]);
  assert.deepEqual(restoreSteps(separate).map(x => x.id), ["p", "w", "other"]);
  assert.deepEqual(restoreSteps({ ...separate, detached: true }), []);
  await assert.rejects(readArchives(async () => null), /daemon/);
  assert.throws(() => restorePath("other", "id"));
  assert.throws(() => restorePath("session", ".."));
});

test("an interrupted restore reports partial progress and retries only remaining steps", async () => {
  const sent: string[] = [];
  let rows = items;
  const manager = new ArchiveManager(async () => rows, async step => {
    sent.push(step.id);
    if (step.id === "p") rows = rows.slice(1).map(x => ({ ...x, project_at: undefined }));
    if (sent.length === 2) throw Error("missing source");
    if (sent.length === 3) rows = [{ ...separate, workspace_at: undefined, project_at: undefined }];
  });
  const off = manager.subscribe(() => {});
  await manager.refresh();
  await Promise.all([manager.restore(project, [workspace]), manager.restore(project, [workspace])]);
  assert.deepEqual(sent, ["p", "w"]);
  assert.match(manager.snapshot().error!, /Test.*CLI.*missing source/);
  const retry = manager.snapshot().retry!;
  await manager.restore(retry.target, [], retry);
  assert.deepEqual(sent, ["p", "w", "w"]);
  assert.equal(manager.snapshot().success, project);
  assert.equal(manager.snapshot().items[0].id, separate.id);
  off();
});

test("a still archived target never shows a success notice", async () => {
  const manager = new ArchiveManager(async () => [workspace], async () => {});
  const off = manager.subscribe(() => {});
  await manager.refresh();
  await manager.restore(workspace);
  assert.ok(manager.snapshot().error);
  assert.equal(manager.snapshot().success, undefined);
  off();
});

test("new archive, detached history or leaving before preflight prevents writes", async () => {
  for (const change of [{ at: 5 }, { detached: true }, {}]) {
    let writes = 0;
    const manager = new ArchiveManager(async () => [{ ...separate, ...change }], async () => { writes++; });
    const off = manager.subscribe(() => {});
    await manager.refresh();
    const pending = manager.restore(separate);
    if (!Object.keys(change).length) off();
    await pending;
    assert.equal(writes, 0);
    off();
  }
});
