export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.LC_SANDBOX_AGENT === "1") {
      const { startSandboxRecovery } = await import("./lib/agent/recovery");
      startSandboxRecovery();
    } else if (process.env.LC_QUEUE_SINCE) {
      const { startQueue } = await import("./lib/runner/queue");
      startQueue(process.env.LC_QUEUE_SINCE);
    }
  }
}
