import type { PlatformDatabase } from "@/db";

// Old pending requests remain visible after a migration without spending new provider credit.
export function queueStart() {
  return process.env.LC_QUEUE_SINCE || "0000-01-01T00:00:00.000Z";
}

export async function queuePositions(db: PlatformDatabase, threadId: string) {
  const rows = await db
    .prepare(
      `WITH candidates AS (
      SELECT j.id,COALESCE(j.thread_id,j.project_id) AS threadId,j.seq,
             COALESCE(q.last_started_at,'') AS lastStart,
             ROW_NUMBER() OVER (PARTITION BY COALESCE(o.account_id,o.id) ORDER BY j.seq) AS ownerPosition
      FROM jobs j JOIN projects p ON p.id=j.project_id JOIN owners o ON o.id=p.owner_id
      LEFT JOIN queue_tenants q ON q.tenant_key=COALESCE(o.account_id,o.id)
      WHERE j.status='queued' AND j.created_at>=?
    ), numbered AS (
      SELECT id,threadId, ROW_NUMBER() OVER(ORDER BY ownerPosition,lastStart,seq) AS place FROM candidates
    ) SELECT id,place FROM numbered WHERE threadId=?`,
    )
    .bind(queueStart(), threadId)
    .all<{ id: string; place: number }>();
  return new Map(rows.results.map((row) => [row.id, Number(row.place)]));
}
