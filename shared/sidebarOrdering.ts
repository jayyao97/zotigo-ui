export type DropPosition = "before" | "after";

export function orderSidebarItems<T extends { id: string; created_at: string }>(
  items: T[],
  savedIds: string[],
): T[] {
  const positions = new Map(savedIds.map((id, index) => [id, index]));
  return [...items].sort((left, right) => {
    const leftPosition = positions.get(left.id);
    const rightPosition = positions.get(right.id);
    if (leftPosition === undefined && rightPosition === undefined) {
      return right.created_at.localeCompare(left.created_at);
    }
    if (leftPosition === undefined) return -1;
    if (rightPosition === undefined) return 1;
    return leftPosition - rightPosition;
  });
}

// The daemon assigns different IDs on each host. A user project may also be named Main Agent.
export function sidebarTree<P extends { id: string }, W extends { id: string; project_id: string }>(
  projects: P[], workspaces: W[], main?: { project_id: string | null; workspace_id: string | null } | null,
) {
  if (!main?.workspace_id) return { projects, workspaces };
  const visible = workspaces.filter(workspace => workspace.id !== main.workspace_id);
  return {
    projects: visible.some(workspace => workspace.project_id === main.project_id)
      ? projects
      : projects.filter(project => project.id !== main.project_id),
    workspaces: visible,
  };
}

// Match the daemon's subset reorder: unseen or pinned rows keep their slots.
export function applySidebarOrder<T extends { id: string }>(rows: T[], orderedIds: string[]): T[] {
  const byId = new Map(rows.map(row => [row.id, row]));
  const ordered = orderedIds.flatMap(id => byId.get(id) ?? []);
  const moved = new Set(orderedIds);
  let index = 0;
  return rows.map(row => moved.has(row.id) ? ordered[index++] : row);
}

export function reorderSidebarIds(
  ids: string[],
  draggedId: string,
  targetId: string,
  position: DropPosition,
): string[] {
  if (draggedId === targetId || !ids.includes(draggedId) || !ids.includes(targetId)) return ids;
  const withoutDragged = ids.filter((id) => id !== draggedId);
  const targetIndex = withoutDragged.indexOf(targetId);
  const insertionIndex = position === "after" ? targetIndex + 1 : targetIndex;
  const reordered = [...withoutDragged];
  reordered.splice(insertionIndex, 0, draggedId);
  return reordered;
}
