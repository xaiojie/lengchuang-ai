// The host exposes only the unit's control socket and its own inference gateway.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, lstat, unlink } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { CONFIG, FAILED, HELLO, READY, STOP, createMux } from './mux.mjs';

const controlPath = '/run/lc-unit/control.sock';
const gatePath = '/run/lc-gate/inference.sock';
const assets = '/opt/lingchuang-vm';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
process.umask(0o077);
// docker restart can preserve the channel directory from an abruptly killed unit.
const previous = await lstat(controlPath).catch(error => { if (error.code !== 'ENOENT') throw error; });
if (previous) {
  if (!previous.isSocket()) throw Error('Unexpected entry at the unit control socket');
  await unlink(controlPath);
}
const config = {
  engine: process.env.LC_AGENT_ENGINE ?? 'lc-agent',
  id: process.env.LC_PROJECT_ID, token: process.env.LC_PROJECT_TOKEN,
  turn: Number(process.env.LC_TURN_SECONDS || 600), secure: process.env.LC_EDITOR_SECURE || '0',
  origin: process.env.LC_PUBLIC_ORIGIN || 'http://127.0.0.1:3080',
};
const memory = Number(process.env.LC_VM_MEMORY_MB || 512);
const disk = process.env.LC_DISK_PATH;
const accel = process.env.LC_VM_ACCEL || 'kvm';
if (!['lc-agent', 'dsh'].includes(config.engine) || !uuid.test(config.id) || !/^[a-f0-9]{64}$/.test(config.token) ||
    !Number.isInteger(config.turn) || config.turn < 1 || config.turn > 3600 || !['0', '1'].includes(config.secure) ||
    !Number.isInteger(memory) || memory < 128 || memory > 2048 || disk !== '/work/work.ext4' ||
    !['kvm', 'tcg'].includes(accel)) throw Error('Invalid unit configuration');

const qemu = spawn('/usr/bin/qemu-system-x86_64', [
  '-no-user-config', '-nodefaults',
  '-machine', 'microvm,acpi=off,pcie=off,isa-serial=off,usb=off,graphics=off,rtc=on,mem-merge=off',
  '-accel', accel === 'kvm' ? 'kvm' : 'tcg,thread=single',
  '-cpu', accel === 'kvm' ? 'host' : 'max',
  '-smp', '1', '-m', memory + 'M',
  '-display', 'none', '-monitor', 'none', '-serial', 'none', '-parallel', 'none', '-nic', 'none', '-no-reboot',
  '-sandbox', 'on,obsolete=deny,elevateprivileges=deny,spawn=deny,resourcecontrol=deny',
  '-kernel', assets + '/vmlinuz', '-initrd', assets + '/initramfs.zst',
  '-append', 'rdinit=/init console=null quiet loglevel=0 panic=-1 reboot=t LC_PROJECT_ID=' + config.id,
  '-drive', 'id=os,file=' + assets + '/runner.squashfs,format=raw,if=none,readonly=on',
  '-device', 'virtio-blk-device,drive=os,serial=lc-runner-os',
  '-drive', 'id=work,file=' + disk + ',format=raw,if=none,cache=writeback',
  '-device', 'virtio-blk-device,drive=work,serial=lc-project-work',
  '-chardev', 'stdio,id=mux,signal=off,mux=off',
  '-device', 'virtio-serial-device,id=portbus,max_ports=2',
  '-device', 'virtserialport,bus=portbus.0,chardev=mux,name=lengchuang.mux',
], { stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: '/usr/bin:/bin', HOME: '/tmp', LANG: 'C' } });

let configured = false, ready = false, stopping = false, failed = false, control;
const deadline = setTimeout(() => fail('startup-timeout'), 85_000).unref();

function fail(reason, guestExiting = false) {
  if (stopping || failed) return;
  failed = true;
  console.error('Runner VM failed (' + reason + ')');
  control?.close();
  if (guestExiting) setTimeout(() => qemu.kill('SIGTERM'), 4000).unref();
  else qemu.kill('SIGTERM');
}
function shutdown() {
  if (stopping) return;
  stopping = true;
  clearTimeout(deadline);
  control?.close();
  if (configured) mux.admin(STOP);
  setTimeout(() => qemu.kill('SIGKILL'), 8000).unref();
}
async function listen(proof) {
  control = createServer({ allowHalfOpen: true }, socket => mux.accept(socket));
  control.listen(controlPath);
  await once(control, 'listening');
  await chmod(controlPath, 0o600);
  clearTimeout(deadline);
  if (!stopping) console.log(JSON.stringify({ event: 'vm-ready', bootId: proof.bootId, kernel: proof.kernel, uid: proof.uid }));
}
const stages = new Set(['harness-start', 'harness-spawn', 'harness-exit', 'harness-preview', 'harness-identity']);
const initFailures = { b: 'boot-devices', s: 'system-mount', d: 'work-disk', m: 'guest-mounts', p: 'guest-process' };
const mux = createMux({
  input: qemu.stdout, output: qemu.stdin, localBase: 0,
  connectPeer() {
    if (!configured || stopping) throw Error('inactive inference channel');
    return createConnection({ path: gatePath, allowHalfOpen: true });
  },
  onAdmin(type, bytes) {
    if (type === FAILED) {
      let reason = initFailures[bytes.toString()] || 'guest';
      if (bytes.length > 1) {
        const message = JSON.parse(bytes.toString());
        if (stages.has(message.stage)) reason = message.stage;
      }
      return fail(reason, true);
    }
    if (stopping) {
      if (type === HELLO) mux.admin(STOP);
      return;
    }
    if (type === HELLO && !bytes.length && !configured) {
      configured = true;
      mux.admin(CONFIG, config); // the per-project token never enters QEMU's argv or the guest kernel command line
    } else if (type === READY && configured && !ready) {
      const proof = JSON.parse(bytes.toString());
      if (!uuid.test(proof.bootId) || typeof proof.kernel !== 'string' || !/^[a-zA-Z0-9._+-]{1,96}$/.test(proof.kernel) ||
          proof.uid !== 1000) throw Error('invalid VM readiness proof');
      ready = true;
      listen(proof).catch(() => fail('control-socket'));
    } else throw Error('invalid VM lifecycle frame');
  },
  onError: () => fail('transport'),
});
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
qemu.once('error', () => fail('qemu-start'));
qemu.once('close', code => {
  clearTimeout(deadline);
  control?.close();
  process.exit(stopping && !failed && code === 0 ? 0 : 1);
});
