// PID 1 passes the raw device into the trusted bridge. If a platform's spawn
// implementation preserves that fd on exec, close it before loading DSH.
import { closeSync, fstatSync } from 'node:fs';

const expectedDevice = Number(process.env.LC_VM_PORT_RDEV);
try {
  const port = fstatSync(3);
  if (port.isCharacterDevice() && port.rdev === expectedDevice) closeSync(3);
} catch (error) {
  if (error.code !== 'EBADF') throw error;
}
delete process.env.LC_VM_PORT_RDEV;
delete process.env.NODE_OPTIONS;
