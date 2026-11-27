// Run inside the candidate image with --network none, a noexec /tmp and an empty temporary data mount.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { access, mkdir } from "node:fs/promises";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

const id = randomUUID();
const secret = randomBytes(32).toString("hex");
const data = "/fixture";
await mkdir(data + "/projects/" + id + "/state", { recursive: true });
const broker = spawn(process.execPath, ["/opt/lingchuang/local-broker.mjs"], {
  stdio: ["ignore", "ignore", "inherit"],
  env: {
    ...process.env,
    LC_LOCAL_DATA: data,
    DSH_PROJECT_SECRET: secret,
    LC_PLATFORM_ORIGIN: "http://127.0.0.1:18753",
    LC_EDITOR_PREFIXED: "1",
    LC_EDITOR_SECURE: "1",
    LC_MAX_INSTANCES: "2",
    LC_SITE_ORIGIN: "https://fixture.invalid",
    LC_BROKER_PORT: "18664",
  },
});
const done = once(broker, "exit");
const base = "http://127.0.0.1:18664";
try {
  let listening = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    if (broker.exitCode !== null) throw Error("The candidate broker exited during startup.");
    try { listening = (await fetch(base + "/")).status === 404; } catch {}
    if (listening) break;
    await delay(100);
  }
  assert(listening, "The candidate broker did not listen on loopback.");
  const token = createHmac("sha256", secret).update("lingchuang-harness:" + id).digest("hex");
  const startedAt = performance.now();
  const preview = await fetch(base + "/__lingchuang/preview", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ projectId: id }),
    signal: AbortSignal.timeout(110_000),
  });
  assert.equal(preview.status, 200, "The official Harness failed to start a project.");
  assert.deepEqual(await preview.json(), { html: null });
  // The project plugin creates this database only after the official runtime has actually loaded it.
  await access(data + "/projects/" + id + "/state/lingchuang.sqlite");
  console.log("Official Harness project preview verified on isolated Linux loopback in", Math.round(performance.now() - startedAt), "ms.");
} finally {
  broker.kill("SIGTERM");
  const timer = setTimeout(() => broker.kill("SIGKILL"), 5000).unref();
  await done;
  clearTimeout(timer);
}
