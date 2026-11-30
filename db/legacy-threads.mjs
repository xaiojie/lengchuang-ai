// Both the schema upgrade and a later D1 import can encounter writes made by the old server.
// Keep version bodies, ids, sequence numbers, publication targets and timestamps intact.
export async function backfillLegacyThreads(connection, { inTransaction = false } = {}) {
  let cursor = null;
  for (;;) {
    const [rows] = await connection.execute(`
      SELECT p.id,p.seq FROM projects p LEFT JOIN project_threads t ON t.id=p.id AND t.project_id=p.id
        LEFT JOIN publications b ON b.project_id=p.id LEFT JOIN versions v ON v.id=b.version_id AND v.project_id=p.id
       WHERE (? IS NULL OR p.seq>?) AND (
          t.id IS NULL OR t.provider<>p.provider OR t.model<>p.model OR NOT (t.reasoning_effort <=> p.reasoning_effort)
          OR (COALESCE(v.thread_id,v.project_id)=p.id AND NOT (t.published_base_version_id <=> b.version_id))
          OR EXISTS (SELECT 1 FROM messages m WHERE m.project_id=p.id AND m.thread_id IS NULL)
          OR EXISTS (SELECT 1 FROM jobs j WHERE j.project_id=p.id AND j.thread_id IS NULL)
          OR EXISTS (SELECT 1 FROM versions h WHERE h.project_id=p.id AND h.thread_id IS NULL)
          OR EXISTS (SELECT 1 FROM model_usage u WHERE u.project_id=p.id AND u.thread_id IS NULL))
       ORDER BY p.seq LIMIT 100`, [cursor, cursor]);
    if (!rows.length) return;
    const ids = rows.map(p => p.id);
    const batch = "p.id IN (" + ids.map(() => "?").join(",") + ")";
    if (!inTransaction) await connection.beginTransaction();
    try {
      // Take project locks in the same order as normal writes before deriving the default heads.
      await connection.execute("SELECT p.id FROM projects p WHERE " + batch + " ORDER BY p.seq FOR UPDATE", ids);
      await connection.execute(`
        INSERT INTO project_threads (id,project_id,title,provider,model,reasoning_effort,published_base_version_id,created_at,updated_at)
        SELECT p.id,p.id,'默认对话',p.provider,p.model,p.reasoning_effort,b.version_id,p.created_at,p.updated_at
          FROM projects p LEFT JOIN publications b ON b.project_id=p.id
         WHERE ${batch} AND NOT EXISTS (SELECT 1 FROM project_threads t WHERE t.id=p.id)
        ON DUPLICATE KEY UPDATE id=project_threads.id`, ids);
      await connection.execute(`
        UPDATE versions v JOIN projects p ON p.id=v.project_id
          LEFT JOIN publications pub ON pub.project_id=p.id
          LEFT JOIN versions published ON published.id=pub.version_id AND published.project_id=p.id
           SET v.thread_id=p.id,
               v.published_base_version_id=IF(COALESCE(published.thread_id,published.project_id)=p.id
                 AND published.seq<=v.seq, published.id, NULL)
         WHERE ${batch} AND v.thread_id IS NULL`, ids);
      await connection.execute(`
        UPDATE messages m JOIN projects p ON p.id=m.project_id SET m.thread_id=p.id
         WHERE ${batch} AND m.thread_id IS NULL`, ids);
      await connection.execute(`
        UPDATE jobs j JOIN projects p ON p.id=j.project_id
          JOIN messages m ON m.id=j.message_id AND m.project_id=p.id
           SET j.thread_id=COALESCE(m.thread_id,p.id)
         WHERE ${batch} AND j.thread_id IS NULL`, ids);
      await connection.execute(`
        UPDATE model_usage u JOIN projects p ON p.id=u.project_id
          LEFT JOIN jobs j ON j.id=u.job_id AND j.project_id=p.id
           SET u.thread_id=COALESCE(j.thread_id,p.id)
         WHERE ${batch} AND u.thread_id IS NULL`, ids);
      await connection.execute(`
        UPDATE project_threads t JOIN projects p ON t.id=p.id AND t.project_id=p.id
          LEFT JOIN publications b ON b.project_id=p.id
          LEFT JOIN versions v ON v.id=b.version_id AND v.project_id=p.id
           SET t.provider=p.provider,t.model=p.model,t.reasoning_effort=p.reasoning_effort,
               t.updated_at=GREATEST(t.updated_at,
                 COALESCE((SELECT m.created_at FROM messages m WHERE m.project_id=p.id AND m.thread_id=t.id
                           ORDER BY m.seq DESC LIMIT 1),t.updated_at),
                 COALESCE((SELECT h.created_at FROM versions h WHERE h.project_id=p.id AND h.thread_id=t.id
                           ORDER BY h.seq DESC LIMIT 1),t.updated_at)),
               t.head_version_id=(SELECT h.id FROM versions h WHERE h.project_id=p.id AND h.thread_id=t.id
                                  AND h.detached=0 ORDER BY h.seq DESC LIMIT 1),
               t.published_base_version_id=IF(v.thread_id=t.id,v.id,t.published_base_version_id)
         WHERE ${batch}`, ids);
      if (!inTransaction) await connection.commit();
    } catch (error) {
      if (!inTransaction) await connection.rollback();
      throw error;
    }
    cursor = rows.at(-1).seq;
  }
}

// The preceding release already stored the actual generator input on claimed jobs. Other old
// versions have no reliable parent: sequence order does not establish which snapshot was edited.
export async function backfillRecordedParents(connection) {
  let cursor = null;
  for (;;) {
    const [rows] = await connection.execute(`
      SELECT v.id,v.seq FROM versions v JOIN jobs j ON j.id=v.id AND j.project_id=v.project_id
        AND COALESCE(j.thread_id,j.project_id)=COALESCE(v.thread_id,v.project_id)
      JOIN project_threads t ON t.id=COALESCE(v.thread_id,v.project_id) AND t.project_id=v.project_id
      LEFT JOIN versions parent ON parent.id=j.base_version_id AND parent.project_id=v.project_id
       WHERE v.parent_known=0 AND (? IS NULL OR v.seq>?) AND v.label IN ('对话生成','生成草稿（待应用）')
         AND (j.started_at IS NOT NULL OR j.base_version_id IS NOT NULL)
         AND (j.base_version_id IS NULL OR COALESCE(parent.thread_id,parent.project_id)=t.id OR parent.id=t.base_version_id)
       ORDER BY v.seq LIMIT 250`, [cursor,cursor]);
    if (!rows.length) return;
    const ids = rows.map(row => row.id);
    await connection.execute(`UPDATE versions v JOIN jobs j ON j.id=v.id AND j.project_id=v.project_id
      SET v.parent_version_id=j.base_version_id,v.parent_known=1
      WHERE v.parent_known=0 AND v.id IN (${ids.map(() => "?").join(",")})`, ids);
    cursor = rows.at(-1).seq;
  }
}
