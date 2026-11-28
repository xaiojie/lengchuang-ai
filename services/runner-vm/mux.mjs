// Each slot is one full-duplex byte stream. The allocator reuses a slot only
// after both ends have closed it, so late bytes cannot reach a new request.
const HEADER = 6;
const MAX_DATA = 64 * 1024;
const ADMIN_SLOT = 255;
const OPEN = 0, DATA = 1, END = 2, CLOSE = 3;
export const HELLO = 0, CONFIG = 1, READY = 2, STOP = 3, FAILED = 4;

export function createMux({ input, output, localBase, connectPeer, onAdmin, onError }) {
  const slots = new Map();
  const pausedSources = new Set();
  const blockedDestinations = new Set();
  let buffer = Buffer.alloc(0);
  let cursor = 0;
  let failed = false;

  function fail(error) {
    if (failed) return;
    failed = true;
    for (const { socket } of slots.values()) socket.destroy();
    onError(error);
  }

  function send(id, type, bytes = Buffer.alloc(0)) {
    if (failed) return false;
    const frame = Buffer.allocUnsafe(HEADER + bytes.length);
    frame[0] = id;
    frame[1] = type;
    frame.writeUInt32BE(bytes.length, 2);
    bytes.copy(frame, HEADER);
    return output.write(frame);
  }

  function unblock(socket) {
    if (blockedDestinations.delete(socket) && blockedDestinations.size === 0) input.resume();
  }

  function attach(id, socket) {
    const slot = { socket, localClosed: false, peerClosed: false, peerEnded: false };
    slots.set(id, slot);
    socket.on('data', chunk => {
      if (slot.peerClosed || failed) return;
      for (let offset = 0; offset < chunk.length; offset += MAX_DATA) {
        if (!send(id, DATA, chunk.subarray(offset, offset + MAX_DATA))) {
          pausedSources.add(socket);
          socket.pause();
        }
      }
    });
    socket.on('drain', () => unblock(socket));
    socket.on('end', () => { if (!slot.peerClosed) send(id, END); });
    socket.on('error', () => socket.destroy());
    socket.once('close', () => {
      pausedSources.delete(socket);
      unblock(socket);
      slot.localClosed = true;
      send(id, CLOSE);
      if (slot.peerClosed) slots.delete(id);
    });
    return slot;
  }

  function onFrame(id, type, bytes) {
    if (id === ADMIN_SLOT) return onAdmin(type, bytes);
    if (id >= 128 || type > CLOSE || (type !== DATA && bytes.length) || (type === DATA && !bytes.length)) {
      throw Error('invalid VM stream frame');
    }
    const slot = slots.get(id);
    if (type === OPEN) {
      if (slot || (id >= localBase && id < localBase + 64)) throw Error('invalid VM stream open');
      attach(id, connectPeer());
      return;
    }
    if (!slot || slot.peerClosed) throw Error('unknown VM stream');
    if (type === CLOSE) {
      slot.peerClosed = true;
      if (slot.localClosed) slots.delete(id);
      else slot.socket.destroySoon(); // flush the final HTTP/WS bytes before closing
    } else if (type === END) {
      if (slot.peerEnded) throw Error('duplicate VM stream end');
      slot.peerEnded = true;
      if (!slot.localClosed) slot.socket.end();
    } else if (slot.peerEnded) {
      throw Error('data after VM stream end');
    } else if (!slot.localClosed && !slot.socket.write(bytes)) {
      blockedDestinations.add(slot.socket);
      input.pause();
    }
  }

  input.on('data', chunk => {
    if (failed) return;
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
    try {
      while (buffer.length >= HEADER) {
        const id = buffer[0], type = buffer[1], length = buffer.readUInt32BE(2);
        if (length > (id === ADMIN_SLOT ? 4096 : MAX_DATA)) throw Error('oversized VM frame');
        if (buffer.length < HEADER + length) break;
        const payload = buffer.subarray(HEADER, HEADER + length);
        buffer = buffer.subarray(HEADER + length);
        onFrame(id, type, payload);
      }
    } catch (error) { fail(error); }
  });
  input.once('error', fail);
  input.once('end', () => fail(Error('VM transport ended')));
  output.once('error', fail);
  output.on('drain', () => {
    for (const socket of pausedSources) socket.resume();
    pausedSources.clear();
  });

  return {
    accept(socket) {
      for (let index = 0; !failed && index < 64; index++) {
        const id = localBase + (cursor++ % 64);
        if (slots.has(id)) continue;
        attach(id, socket);
        send(id, OPEN);
        return;
      }
      socket.destroy();
    },
    admin(type, value) {
      send(ADMIN_SLOT, type, value === undefined ? undefined : Buffer.from(JSON.stringify(value)));
    },
  };
}
