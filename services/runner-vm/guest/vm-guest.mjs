// /init opens fd 3, then drops all privileges before starting this bridge and DSH.
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createReadStream, createWriteStream, fstatSync, readFileSync, statSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { release } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { CONFIG, FAILED, HELLO, READY, STOP, createMux } from './mux.mjs';

const id = process.env.LC_PROJECT_ID;
const configuration = Promise.withResolvers();
let configured = false, stopping = false, official;
function stop() {
  if (stopping) return;
  stopping = true;
  // docker restart may allow only two seconds. Flush work already accepted
  // before waiting for the application's shutdown and PID 1's final unmount.
  spawnSync('/bin/sync', [], { stdio: 'ignore' });
  if (!official) process.exit(0);
  official.kill('SIGTERM');
  setTimeout(() => official.kill('SIGKILL'), 3000).unref();
}
function fail(stage) {
  if (!stopping) mux.admin(FAILED, { stage });
  process.exit(1);
}

const mux = createMux({
  input: createReadStream(null, { fd: 3, autoClose: false }),
  output: createWriteStream(null, { fd: 3, autoClose: false }),
  localBase: 64,
  connectPeer: () => createConnection({ host: '127.0.0.1', port: 3080, allowHalfOpen: true }),
  onAdmin(type, bytes) {
    if (type === STOP && !bytes.length) return stop();
    if (type !== CONFIG || configured) throw Error('invalid VM configuration');
    const value = JSON.parse(bytes.toString());
    if (!['lc-agent', 'dsh'].includes(value.engine) || value.id !== id || !/^[a-f0-9]{64}$/.test(value.token) ||
        !Number.isInteger(value.turn) || value.turn < 1 || value.turn > 3600 ||
        !['0', '1'].includes(value.secure) || typeof value.origin !== 'string') throw Error('invalid VM configuration');
    configured = true;
    configuration.resolve(value);
  },
  onError: () => process.exit(1),
});
mux.admin(HELLO);
process.on('SIGTERM', stop);
const config = await configuration.promise;
process.env.LC_PROJECT_TOKEN = config.token;
process.env.LC_AGENT_ENGINE = config.engine;
process.env.LC_TURN_SECONDS = String(config.turn);
process.env.LC_EDITOR_SECURE = config.secure;
process.env.LC_PUBLIC_ORIGIN = config.origin;

const inference = createServer({ allowHalfOpen: true }, socket => mux.accept(socket));
inference.listen(3081, '127.0.0.1');
await once(inference, 'listening');
const portDevice = fstatSync(3).rdev;
process.env.LC_VM_PORT_RDEV = String(portDevice);
process.env.NODE_OPTIONS = '--import=' + new URL('./close-port.mjs', import.meta.url).href;
try {
  ({ child: official } = await import('./start.mjs'));
} catch { fail('harness-start'); }
official.once('error', () => fail('harness-spawn'));
official.once('exit', () => {
  if (stopping) process.exit(0);
  fail('harness-exit');
});

async function verifiedPreview() {
  try {
    const response = await fetch('http://127.0.0.1:3080/__lingchuang/preview', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.token },
      body: JSON.stringify({ projectId: id }), signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) { await response.body?.cancel(); return false; }
    const result = await response.json();
    return result && Object.hasOwn(result, 'html');
  } catch { return false; }
}

const deadline = Date.now() + 75_000;
while (!await verifiedPreview()) {
  if (Date.now() >= deadline) fail('harness-preview');
  await sleep(150);
}
const status = readFileSync('/proc/' + official.pid + '/status', 'utf8');
const inherited = statSync('/proc/' + official.pid + '/fd/3', { throwIfNoEntry: false });
if (inherited?.isCharacterDevice() && inherited.rdev === portDevice) fail('harness-identity');
if (!/^Uid:\s+1000\s+1000\s+1000\s+1000$/m.test(status) ||
    !/^NoNewPrivs:\s+1$/m.test(status) || !/^CapEff:\s+0+$/m.test(status) ||
    !/^CapBnd:\s+0+$/m.test(status)) fail('harness-identity');
mux.admin(READY, {
  kernel: release(),
  bootId: readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(),
  uid: 1000,
});
