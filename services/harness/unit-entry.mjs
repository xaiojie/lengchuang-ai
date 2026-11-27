// The OS network namespace contains only loopback. These two named sockets are the unit's entire transport.
import { chmod, unlink } from "node:fs/promises";
import { createConnection, createServer } from "node:net";
import { once } from "node:events";

function relay(client, address) {
  const upstream = createConnection(address);
  client.on("error", () => upstream.destroy());
  upstream.on("error", () => client.destroy());
  client.on("close", () => upstream.destroy());
  upstream.on("close", () => client.destroy());
  client.pipe(upstream).pipe(client);
}

const control = "/run/lc-unit/control.sock";
const gateway = "/run/lc-gate/inference.sock";
await unlink(control).catch(error => { if (error.code !== "ENOENT") throw error; });
const ingress = createServer(client => relay(client, { host: "127.0.0.1", port: 3080 }));
ingress.listen(control);
await once(ingress, "listening");
await chmod(control, 0o600);
const inference = createServer(client => relay(client, { path: gateway }));
inference.listen(3081, "127.0.0.1");
await once(inference, "listening");
const { child } = await import("./start.mjs");
child.once("exit", () => process.exit(process.exitCode ?? 1));
child.once("error", () => process.exit(1));
