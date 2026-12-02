export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.LC_SANDBOX_AGENT !== "0") {
    const { startSandboxRecovery } = await import("./lib/agent/recovery");
    startSandboxRecovery();
  }
}
