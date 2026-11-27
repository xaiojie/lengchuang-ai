import { getDb } from "@/db";
import { dispatchNext } from "./gateway";

// The cutover date excludes dormant demo jobs imported from the former development site.
export function startQueue(since: string) {
  const state = globalThis as typeof globalThis & { lengchuangQueue?: boolean };
  if (state.lengchuangQueue) return;
  if (!Number.isFinite(Date.parse(since))) throw Error("LC_QUEUE_SINCE must be an ISO timestamp");
  state.lengchuangQueue = true;
  const cutoff = new Date(since).toISOString();
  let polling = false;
  const timer = setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      const db = getDb();
      const { results } = await db.prepare(
        "SELECT project_id AS id FROM jobs WHERE created_at>=? AND status IN ('queued','running') " +
        "GROUP BY project_id ORDER BY MIN(updated_at),project_id LIMIT 12",
      ).bind(cutoff).all<{id: string}>();
      for (let index=0; index<results.length; index+=3) {
        await Promise.allSettled(results.slice(index,index+3).map(({id}) => dispatchNext(db,id)));
      }
    } catch (error) {
      console.error("生成队列暂时无法读取", error instanceof Error ? error.name : "Error");
    } finally { polling = false; }
  }, 2500);
  timer.unref();
}
