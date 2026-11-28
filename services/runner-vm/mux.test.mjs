import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, fstatSync, openSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { createMux } from './mux.mjs';

test('DSH startup closes the inherited bridge device before loading application code', () => {
  const fd = openSync('/dev/zero', 'r');
  try {
    const device = fstatSync(fd).rdev;
    const options = { stdio: ['ignore', 'pipe', 'pipe', fd], encoding: 'utf8' };
    const probe = 'const fs=require("node:fs");try{console.log(fs.fstatSync(3).rdev)}catch{console.log("closed")}';
    const intact = spawnSync(process.execPath, ['-e', probe], options);
    assert.equal(intact.status, 0);
    assert.equal(intact.stdout.trim(), String(device));
    const env = { ...process.env, LC_VM_PORT_RDEV: String(device),
      NODE_OPTIONS: '--import=' + new URL('./guest/close-port.mjs', import.meta.url).href };
    const protectedChild = spawnSync(process.execPath, ['-e', probe], { ...options, env });
    assert.equal(protectedChild.status, 0, protectedChild.stderr);
    assert.notEqual(protectedChild.stdout.trim(), String(device));
  } finally { closeSync(fd); }
});

async function listen(handler, servers) {
  const server = createServer({ allowHalfOpen: true }, handler);
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

test('control and inference preserve large, half-closed streams and reuse slots', { timeout: 15_000 }, async () => {
  const servers = [], failures = [];
  const hostBytes = new PassThrough({ highWaterMark: 2048 });
  const guestBytes = new PassThrough({ highWaterMark: 2048 });
  async function backend(label) {
    return listen(socket => {
      const chunks = [];
      socket.on('data', chunk => chunks.push(chunk));
      socket.on('end', () => socket.end(Buffer.concat([Buffer.from(label), ...chunks])));
    }, servers);
  }
  function bridge(localBase, input, output, port) {
    return createMux({
      localBase, input, output, connectPeer: () => createConnection({ host: '127.0.0.1', port, allowHalfOpen: true }),
      onAdmin: () => assert.fail('unexpected lifecycle frame'), onError: error => failures.push(error),
    });
  }
  async function exchange(port, label, payload) {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.end(payload);
    const response = [];
    for await (const chunk of socket) response.push(chunk);
    assert.deepEqual(Buffer.concat(response), Buffer.concat([Buffer.from(label), payload]));
  }
  try {
    const control = await backend('control/'), inference = await backend('inference/');
    const host = bridge(0, guestBytes, hostBytes, inference);
    const guest = bridge(64, hostBytes, guestBytes, control);
    const ingress = await listen(socket => host.accept(socket), servers);
    const egress = await listen(socket => guest.accept(socket), servers);
    await Promise.all([
      exchange(ingress, 'control/', Buffer.alloc(2 * 1024 * 1024, 17)),
      exchange(egress, 'inference/', Buffer.alloc(1024 * 1024, 29)),
    ]);
    for (let i = 0; i < 70; i++) {
      await Promise.all([
        exchange(ingress, 'control/', Buffer.from('request-' + i)),
        exchange(egress, 'inference/', Buffer.from('response-' + i)),
      ]);
    }
    assert.deepEqual(failures, []);
  } finally {
    for (const server of servers) server.close();
    hostBytes.destroy();
    guestBytes.destroy();
  }
});
