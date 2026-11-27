export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.LC_QUEUE_SINCE) {
    const { startQueue } = await import("./lib/runner/queue");
    startQueue(process.env.LC_QUEUE_SINCE);
  }
}
