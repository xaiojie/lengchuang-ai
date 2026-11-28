// vm-guest.mjs — runs inside the VM (started by /init)
// Bridges the single virtio-serial mux port to DSH's HTTP port and the
// inference relay, then signals the host when DSH is ready.
//
// Frame layout (all big-endian):
//   [1] conn_id  0x00–0x3F = control (host-opened), 0x40–0x7F = inference (guest-opened),
//               0xFF = ready/ping signal
//   [1] type     0 = open, 1 = data, 2 = close
//   [4] length   payload byte count (0 for open/close frames)
//   [N] payload
import { createConnection, createServer } from 'node:net';
import { openSync, createReadStream, createWriteStream } from 'node:fs';
import { once } from 'node:events';

const CTRL_BASE = 0x00, CTRL_SLOTS = 64;
const INFER_BASE = 0x40, INFER_SLOTS = 64;
const HEADER = 6;
const SERIAL_PATH = '/dev/vport0p1';

// ---------------------------------------------------------------------------
// Serial port streams
// ---------------------------------------------------------------------------
const portFd = openSync(SERIAL_PATH, 'r+');
const serialIn  = createReadStream (null, { fd: portFd, autoClose: false });
const serialOut = createWriteStream(null, { fd: portFd, autoClose: false });

function sendFrame(id, type, payload) {
  const len = payload ? payload.length : 0;
  const header = Buffer.allocUnsafe(HEADER);
  header[0] = id; header[1] = type; header.writeUInt32BE(len, 2);
  serialOut.write(len ? Buffer.concat([header, payload]) : header);
}

// ---------------------------------------------------------------------------
// Connection tables
// ---------------------------------------------------------------------------
const ctrlConns  = new Map(); // conn_id → net.Socket
const inferConns = new Map(); // conn_id → net.Socket
let inferCursor  = 0;

function nextInferSlot() {
  for (let i = 0; i < INFER_SLOTS; i++) {
    const id = INFER_BASE + ((inferCursor + i) % INFER_SLOTS);
    if (!inferConns.has(id)) { inferCursor = (id - INFER_BASE + 1) % INFER_SLOTS; return id; }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Frame dispatcher
// ---------------------------------------------------------------------------
function handleFrame(id, type, payload) {
  if (id === 0xFF) return; // ping from host, ignore

  if (id >= CTRL_BASE && id < CTRL_BASE + CTRL_SLOTS) {
    // Control frames arrive from the host, proxy to DSH on :3080
    if (type === 0) {
      const sock = createConnection({ host: '127.0.0.1', port: 3080 });
      ctrlConns.set(id, sock);
      sock.on('data',  d => sendFrame(id, 1, d));
      sock.on('close', () => { ctrlConns.delete(id); sendFrame(id, 2, null); });
      sock.on('error', () => { ctrlConns.delete(id); sendFrame(id, 2, null); });
    } else if (type === 1) {
      ctrlConns.get(id)?.write(payload);
    } else if (type === 2) {
      const s = ctrlConns.get(id); ctrlConns.delete(id); s?.destroy();
    }
  } else if (id >= INFER_BASE && id < INFER_BASE + INFER_SLOTS) {
    // Inference data replies from host gateway
    if (type === 1) {
      inferConns.get(id)?.write(payload);
    } else if (type === 2) {
      const s = inferConns.get(id); inferConns.delete(id); s?.destroy();
    }
  }
}

// ---------------------------------------------------------------------------
// Incoming serial frame parser
// ---------------------------------------------------------------------------
let buf = Buffer.alloc(0);
serialIn.on('data', chunk => {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= HEADER) {
    const id   = buf[0];
    const type = buf[1];
    const len  = buf.readUInt32BE(2);
    if (buf.length < HEADER + len) break;
    const payload = len ? buf.slice(HEADER, HEADER + len) : null;
    buf = buf.slice(HEADER + len);
    handleFrame(id, type, payload);
  }
});
serialIn.on('error', () => process.exit(1));

// ---------------------------------------------------------------------------
// Inference relay server (:3081) — DSH connects here to reach platform gateway
// ---------------------------------------------------------------------------
createServer(sock => {
  const id = nextInferSlot();
  if (id === null) { sock.destroy(); return; }
  inferConns.set(id, sock);
  sendFrame(id, 0, null); // open
  sock.on('data',  d => sendFrame(id, 1, d));
  sock.on('close', () => { inferConns.delete(id); sendFrame(id, 2, null); });
  sock.on('error', () => { inferConns.delete(id); sendFrame(id, 2, null); });
}).listen(3081, '127.0.0.1');

// ---------------------------------------------------------------------------
// Start DSH, wait for it to accept on :3080, then signal host READY
// ---------------------------------------------------------------------------
async function pollDsh(retries = 300, delayMs = 300) {
  for (let i = 0; i < retries; i++) {
    try {
      const probe = createConnection({ host: '127.0.0.1', port: 3080 });
      await once(probe, 'connect');
      probe.destroy();
      return;
    } catch {
      await new Promise(r => setTimeout(r, delayMs));
    }
  }
  throw new Error('DSH did not start in time');
}

const { child } = await import('/opt/lingchuang/start.mjs');
child.once('exit', () => process.exit(process.exitCode ?? 1));
child.once('error', () => process.exit(1));

await pollDsh();
sendFrame(0xFF, 0, null); // READY — host may now open control.sock
