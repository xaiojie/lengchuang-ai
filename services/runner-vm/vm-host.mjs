// vm-host.mjs — runs in the Docker container on the host side.
// Launches QEMU, bridges the virtio-serial mux port to the two Unix sockets
// that isolated-units.mjs already knows about (control.sock, inference.sock).
//
// Environment variables injected by unit-manager:
//   LC_DISK_PATH     path to the ext4 work disk image (bind-mounted read-write)
//   LC_PROJECT_ID    runtime UUID
//   LC_PROJECT_TOKEN 64-hex token (passed in kernel cmdline)
//   LC_VM_MEMORY_MB  guest RAM in MiB (default 512)
//   LC_TURN_SECONDS  max seconds per turn
//   LC_EDITOR_SECURE 1|0
//   LC_VM_ACCEL      kvm (default) or tcg
//   LC_PUBLIC_ORIGIN public HTTP origin seen by DSH
import { createConnection, createServer } from 'node:net';
import { unlink, chmod } from 'node:fs/promises';
import { once } from 'node:events';
import { spawn } from 'node:child_process';

const CTRL_BASE      = 0x00; const CTRL_SLOTS  = 64;
const INFER_BASE     = 0x40; const INFER_SLOTS = 64;
const HEADER         = 6;
const READY_FRAME_ID = 0xFF;
const SERIAL_SOCK    = '/run/lc-serial/mux.sock'; // tmpfs, created by unit-manager
const CONTROL_SOCK   = '/run/lc-unit/control.sock';
const INFERENCE_SOCK = '/run/lc-gate/inference.sock';
const STARTUP_MS     = 120_000;
const MAX_FRAME      = 4 * 1024 * 1024 + HEADER;

// ---------------------------------------------------------------------------
// QEMU args — built once at startup
// ---------------------------------------------------------------------------
const disk   = process.env.LC_DISK_PATH;
const uid    = process.env.LC_PROJECT_ID;
const tok    = process.env.LC_PROJECT_TOKEN;
const turn   = process.env.LC_TURN_SECONDS  || '600';
const memMb  = process.env.LC_VM_MEMORY_MB  || '512';
const edSec  = process.env.LC_EDITOR_SECURE || '0';
const origin = process.env.LC_PUBLIC_ORIGIN || 'http://127.0.0.1:3080';

const cmdline = [
  'rdinit=/init', 'console=null', 'quiet', 'loglevel=0', 'panic=-1', 'reboot=t',
  `LC_PROJECT_ID=${uid}`,
  `LC_PROJECT_TOKEN=${tok}`,
  `LC_TURN_SECONDS=${turn}`,
  `LC_EDITOR_SECURE=${edSec}`,
  `LC_PUBLIC_ORIGIN=${origin}`,
].join(' ');

const QEMU_ARGS = [
  '/usr/bin/qemu-system-x86_64',
  '-no-user-config', '-nodefaults',
  '-machine', 'microvm,acpi=off,pcie=off,isa-serial=off,usb=off,graphics=off,rtc=on,mem-merge=off',
  '-accel', process.env.LC_VM_ACCEL === 'tcg' ? 'tcg,thread=single' : 'kvm',
  '-cpu', 'host',
  '-smp', '1', '-m', memMb + 'M',
  '-display', 'none', '-monitor', 'none', '-serial', 'none', '-parallel', 'none',
  '-nic', 'none', '-no-reboot',
  '-drive', `id=work,file=${disk},format=raw,if=none,cache=none,readonly=off`,
  '-device', 'virtio-blk-device,drive=work',
  '-chardev', `socket,id=mux,path=${SERIAL_SOCK},server=on,wait=on`,
  '-device', 'virtio-serial-device,id=portbus,max_ports=2',
  '-device', 'virtserialport,bus=portbus.0,chardev=mux,name=lengchuang.mux',
  '-kernel', '/opt/lingchuang-vm/vmlinuz',
  '-initrd', '/opt/lingchuang-vm/initramfs.zst',
  '-append', cmdline,
];

// ---------------------------------------------------------------------------
// Frame send helper
// ---------------------------------------------------------------------------
let muxSocket = null;
function sendFrame(id, type, payload) {
  if (!muxSocket || muxSocket.destroyed) return;
  const len = payload ? payload.length : 0;
  const hdr = Buffer.allocUnsafe(HEADER);
  hdr[0] = id; hdr[1] = type; hdr.writeUInt32BE(len, 2);
  muxSocket.write(len ? Buffer.concat([hdr, payload]) : hdr);
}

// ---------------------------------------------------------------------------
// Connection tables
// ---------------------------------------------------------------------------
const ctrlConns  = new Map();
let   ctrlCursor = 0;
const inferConns = new Map();

function nextCtrlSlot() {
  for (let i = 0; i < CTRL_SLOTS; i++) {
    const id = CTRL_BASE + ((ctrlCursor + i) % CTRL_SLOTS);
    if (!ctrlConns.has(id)) { ctrlCursor = (id - CTRL_BASE + 1) % CTRL_SLOTS; return id; }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Incoming frame dispatcher (from VM guest)
// ---------------------------------------------------------------------------
function handleFrame(id, type, payload) {
  if (id === READY_FRAME_ID) {
    openControlServer().catch(err => { console.error('control server error', err.message); process.exit(1); });
    return;
  }

  if (id >= INFER_BASE && id < INFER_BASE + INFER_SLOTS) {
    if (type === 0) {
      const up = createConnection({ path: INFERENCE_SOCK });
      inferConns.set(id, up);
      up.on('data',  d => sendFrame(id, 1, d));
      up.on('close', () => { inferConns.delete(id); sendFrame(id, 2, null); });
      up.on('error', () => { inferConns.delete(id); sendFrame(id, 2, null); });
    } else if (type === 1) {
      inferConns.get(id)?.write(payload);
    } else if (type === 2) {
      const s = inferConns.get(id); inferConns.delete(id); s?.destroy();
    }
  } else if (id >= CTRL_BASE && id < CTRL_BASE + CTRL_SLOTS) {
    if (type === 1) {
      ctrlConns.get(id)?.write(payload);
    } else if (type === 2) {
      const s = ctrlConns.get(id); ctrlConns.delete(id); s?.destroy();
    }
  }
}

// ---------------------------------------------------------------------------
// Serial mux frame reader
// ---------------------------------------------------------------------------
function attachMux(sock) {
  muxSocket = sock;
  let buf = Buffer.alloc(0);
  sock.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= HEADER) {
      const id   = buf[0];
      const type = buf[1];
      const len  = buf.readUInt32BE(2);
      if (len > MAX_FRAME) { sock.destroy(); return; }
      if (buf.length < HEADER + len) break;
      const payload = len ? buf.slice(HEADER, HEADER + len) : null;
      buf = buf.slice(HEADER + len);
      handleFrame(id, type, payload);
    }
  });
  sock.on('error', () => process.exit(1));
  sock.on('close', () => process.exit(0));
}

// ---------------------------------------------------------------------------
// control.sock server — opened only after VM sends the READY frame
// ---------------------------------------------------------------------------
let controlServer = null;
async function openControlServer() {
  if (controlServer) return;
  await unlink(CONTROL_SOCK).catch(e => { if (e.code !== 'ENOENT') throw e; });
  controlServer = createServer(client => {
    const id = nextCtrlSlot();
    if (id === null) { client.destroy(); return; }
    ctrlConns.set(id, client);
    sendFrame(id, 0, null);
    client.on('data',  d => sendFrame(id, 1, d));
    client.on('close', () => { ctrlConns.delete(id); sendFrame(id, 2, null); });
    client.on('error', () => { ctrlConns.delete(id); sendFrame(id, 2, null); });
  });
  controlServer.listen(CONTROL_SOCK);
  await once(controlServer, 'listening');
  await chmod(CONTROL_SOCK, 0o600);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
const qemu = spawn(QEMU_ARGS[0], QEMU_ARGS.slice(1), {
  stdio: ['ignore', 'inherit', 'inherit'],
  env: { PATH: '/usr/bin:/bin', HOME: '/tmp', LANG: 'C' },
});
qemu.once('error', err => { console.error('qemu error', err.message); process.exit(1); });
qemu.once('exit',  ()  => { process.exit(process.exitCode ?? 1); });
process.once('SIGTERM', () => qemu.kill('SIGTERM'));
process.once('SIGINT',  () => qemu.kill('SIGTERM'));

async function connectSerial(retries = 50, delayMs = 200) {
  for (let i = 0; i < retries; i++) {
    try {
      const sock = createConnection({ path: SERIAL_SOCK });
      await once(sock, 'connect');
      return sock;
    } catch {
      await new Promise(r => setTimeout(r, delayMs));
    }
  }
  throw new Error('Serial socket not available after retries');
}

const deadline = setTimeout(() => { console.error('VM startup timeout'); process.exit(1); }, STARTUP_MS).unref();
const serial = await connectSerial();
clearTimeout(deadline);
attachMux(serial);
