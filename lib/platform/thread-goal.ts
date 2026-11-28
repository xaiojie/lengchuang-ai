import type { PlatformDatabase } from "@/db";
import { parseThreadGoal, type ThreadGoal } from "@/shared/thread-goal.mjs";
import { ApiError } from "./http";

const spec = (goal: ThreadGoal) => JSON.stringify({objective: goal.objective, criteria: goal.criteria});

// Legacy and newly branched conversations take their own first user message as the
// initial goal. A blank branch does not inherit a different conversation's instructions.
export async function readThreadGoal(db: PlatformDatabase, projectId: string, threadId: string, freezeDefault = false): Promise<ThreadGoal> {
  const row = await db.prepare(`SELECT goal_spec AS spec,goal_revision AS revision,
    IF(goal_spec IS NULL,(SELECT m.content FROM messages m WHERE m.project_id=t.project_id AND m.request_thread_id=t.id
      AND m.role='user' ORDER BY m.seq LIMIT 1),NULL) AS original
    FROM project_threads t WHERE t.project_id=? AND t.id=?`).bind(projectId, threadId)
    .first<{spec: string | null; revision: number; original: string | null}>();
  if (!row) throw new ApiError(404, "找不到这个项目中的对话。");
  if (row.spec !== null) {
    const goal = parseThreadGoal({...JSON.parse(row.spec), revision: row.revision});
    if (!goal) throw new Error("Invalid persisted thread goal");
    return goal;
  }
  const goal = {revision: row.revision, objective: row.original ?? "", criteria: []};
  if (freezeDefault && goal.objective) {
    await db.prepare("UPDATE project_threads SET goal_spec=? WHERE id=? AND project_id=? AND goal_spec IS NULL")
      .bind(spec(goal), threadId, projectId).run();
  }
  return goal;
}

export async function updateThreadGoal(db: PlatformDatabase, projectId: string, threadId: string, data: unknown) {
  const next = parseThreadGoal(data);
  if (!next) throw new ApiError(400, "请填写 8000 字以内的目标，验收条件最多 12 条，每条最多 240 字且独占一行。");
  const current = await readThreadGoal(db, projectId, threadId);
  if (spec(current) === spec(next)) return current; // A retry after a lost response is idempotent.
  if (next.revision !== current.revision) throw new ApiError(409, "另一处已更新对话目标，请核对最新内容再保存。");
  const result = await db.prepare("UPDATE project_threads SET goal_spec=?,goal_revision=goal_revision+1 WHERE project_id=? AND id=? AND goal_revision=?")
    .bind(spec(next), projectId, threadId, current.revision).run();
  if (!result.meta.changes) throw new ApiError(409, "对话目标已更新，请重新读取。");
  return {...next, revision: current.revision + 1};
}
