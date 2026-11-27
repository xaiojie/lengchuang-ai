import { getDb } from "@/db";
import { synchronizeJobs, wakeQueue } from "./gateway";

export function startQueue(since: string) {
  const state = globalThis as typeof globalThis & { lengchuangQueue?: boolean };
  if (state.lengchuangQueue) return;
  if (!Number.isFinite(Date.parse(since))) throw Error("LC_QUEUE_SINCE must be an ISO timestamp");
  state.lengchuangQueue = true;
  let polling = false;
  const tick = async () => {
    if (polling) return;
    polling = true;
    try {
      const db = getDb();
      wakeQueue(db);
      await synchronizeJobs(db);
    } catch (error) {
      console.error("生成队列暂时无法读取", error instanceof Error ? error.name : "Error");
    } finally {
      polling = false;
    }
  };
  const timer = setInterval(tick, 2500);
  timer.unref();
  void tick();
}
