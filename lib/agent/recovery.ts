import { agentRunManager } from "./run-manager";

export function startSandboxRecovery() {
  const state = globalThis as typeof globalThis & { sandboxRecoveryStarted?: boolean };
  if (state.sandboxRecoveryStarted) return;
  state.sandboxRecoveryStarted = true;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await agentRunManager.recoverSandboxQueue();
    } catch (err) {
      console.error("沙箱任务恢复检查失败", err instanceof Error ? err.name : "Error");
    } finally { running = false; }
  };
  setInterval(tick, 15_000).unref();
  void tick();
}
