// This process owns one offline browser, one serial channel and an empty guest profile.
import {chmod, mkdir, open} from "node:fs/promises";
import {setTimeout as delay} from "node:timers/promises";
import {runBrowserCheck} from "./driver.mjs";

const channelPath = "/dev/vport0p1";
let port;
for (let attempt = 0; attempt < 200; attempt++) {
  try {
    await chmod(channelPath, 0o600);
    port = await open(channelPath, "r+");
    break;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    await delay(20);
  }
}
if (!port) throw Error("Browser VM channel unavailable");

process.setgroups([]);
process.setgid(10000);
process.setuid(10000);
process.umask(0o077);
process.env.HOME = "/tmp/browser-home";
process.env.XDG_RUNTIME_DIR = "/tmp/browser-runtime";
await mkdir(process.env.HOME, {mode: 0o700});
await mkdir(process.env.XDG_RUNTIME_DIR, {mode: 0o700});

async function readBytes(length) {
  const data = Buffer.alloc(length);
  for (let offset = 0; offset < data.length;) {
    const {bytesRead} = await port.read(data, offset, data.length - offset, null);
    if (!bytesRead) throw Error("Browser VM disconnected");
    offset += bytesRead;
  }
  return data;
}
async function readPacket(limit) {
  const size = (await readBytes(4)).readUInt32BE();
  if (size < 1 || size > limit) throw Error("Invalid browser VM frame");
  return JSON.parse((await readBytes(size)).toString("utf8"));
}
async function writeBytes(data) {
  for (let offset = 0; offset < data.length;) {
    const {bytesWritten} = await port.write(data, offset, data.length - offset, null);
    if (!bytesWritten) throw Error("Browser VM disconnected");
    offset += bytesWritten;
  }
}
async function writePacket(value) {
  const data = Buffer.from(JSON.stringify(value)), size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  await writeBytes(Buffer.concat([size, data]));
}

// The guest has no user input, page, context or backend state while advertised as ready.
const {chromium} = await import("playwright-core");
const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium-headless-shell", chromiumSandbox: true, timeout: 18_000,
});
const idleDeath = () => process.exit(1);
browser.once("disconnected", idleDeath);
await writeBytes(Buffer.from("LC-BROWSER-1\n"));
const work = await readPacket(8 * 1024 * 1024);
browser.off("disconnected", idleDeath);
let started = false, chromiumFailed = !browser.isConnected();
let tail = Promise.resolve();
const callBackend = request => {
  const next = tail.then(async () => {
    if (!started) throw Error("Browser handoff incomplete");
    await writePacket({backend: request});
    const response = await readPacket(600 * 1024);
    if (response.error || !response.reply) throw Error("Temporary backend unavailable");
    return response.reply;
  });
  tail = next.catch(() => {});
  return next;
};

let result;
try {
  result = await runBrowserCheck(work, callBackend, {
    preparedBrowser: browser,
    diagnostics: work.diagnostics === true,
    onChromiumFailure() { chromiumFailed = true; },
    async onPageStart() {
      if (!browser.isConnected()) {
        chromiumFailed = true;
        throw Error("Chromium disconnected before navigation");
      }
      // A complete ACK from the host is required before any generated page or backend code runs.
      await writePacket({start: true});
      const ack = await readPacket(64);
      if (ack?.start !== true) throw Error("Browser handoff unavailable");
      started = true;
    },
  });
} catch {
  result = {ok: false, code: "unavailable", reason: "runtime", passed: 0, total: work.steps.length, viewport: work.viewport};
}
await tail;
await writePacket(!started && chromiumFailed ? {infrastructure: "chromium"} : {result});
await new Promise(() => setInterval(() => {}, 60000));
