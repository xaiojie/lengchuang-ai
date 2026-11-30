"""Private one-shot VM executor. The container has no IP network or management socket."""
import asyncio
import ctypes
import fcntl
import hashlib
import json
import os
from pathlib import Path
import resource
import signal
import stat
import struct

from protocol import FRAME_LIMIT, READY, RESULT_LIMIT, encode, parse, validate_result, validate_work

SOCKET = Path("/run/lc/executor.sock")
QEMU = "/usr/bin/qemu-system-x86_64"
ASSETS = Path("/opt/lc/guest")
ACCEL = os.environ.get("LC_APP_ACCEL", "kvm")
SERVICE_PID = os.getpid()
TIME_LIMIT = 8 if ACCEL == "kvm" else 22
QUEUE_WAIT = 6
MAX_WAITING = 2
ERRORS = {
    400: "invalid_request", 404: "not_found", 413: "request_too_large",
    422: "invalid_application", 429: "executor_busy", 502: "application_failed",
    503: "executor_unavailable", 504: "execution_timeout",
}


class Fault(Exception):
    def __init__(self, status):
        self.status = status


def qemu_args(memory="320M"):
    if ACCEL not in ("kvm", "tcg"):
        raise RuntimeError("unsupported accelerator")
    return [
        QEMU, "-no-user-config", "-nodefaults", "-machine",
        "microvm,acpi=off,pcie=off,isa-serial=off,usb=off,graphics=off,rtc=on,mem-merge=off",
        "-accel", "kvm" if ACCEL == "kvm" else "tcg,thread=single",
        "-cpu", "Nehalem-v1", "-smp", "1", "-m", memory,
        "-display", "none", "-monitor", "none", "-serial", "none", "-parallel", "none",
        "-nic", "none", "-no-reboot",
        "-sandbox", "on,obsolete=deny,elevateprivileges=deny,spawn=deny,resourcecontrol=deny",
        "-kernel", str(ASSETS / "vmlinuz"), "-initrd", str(ASSETS / "initramfs.zst"),
        "-append", "rdinit=/init console=null quiet loglevel=0 panic=-1 reboot=t",
        "-chardev", "stdio,id=frame,signal=off,mux=off",
        "-device", "virtio-serial-device,id=portbus,max_ports=2",
        "-device", "virtserialport,bus=portbus.0,chardev=frame,name=lengchuang.request",
    ]


def child_limits(cpu_seconds=TIME_LIMIT):
    # SIGKILL if the service disappears, including outside Docker's PID namespace teardown.
    if ctypes.CDLL(None).prctl(1, signal.SIGKILL, 0, 0, 0) != 0 or os.getppid() != SERVICE_PID:
        os._exit(1)
    resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds, cpu_seconds + 1))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))


async def retire(proc):
    if proc.returncode is None:
        try:
            proc.kill()
        except ProcessLookupError:
            pass
    proc.stdin.close()
    while await proc.stdout.read(65536):
        pass
    await proc.wait()


async def boot():
    proc = None
    launch = asyncio.create_task(asyncio.create_subprocess_exec(
        *qemu_args(), stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL, limit=65536, cwd="/tmp",
        env={"PATH": "/usr/bin:/bin", "HOME": "/tmp", "LANG": "C"},
        preexec_fn=child_limits, start_new_session=True,
    ))
    try:
        async with asyncio.timeout(TIME_LIMIT):
            proc = await asyncio.shield(launch)
            if await proc.stdout.readexactly(len(READY)) != READY:
                raise Fault(502)
            return proc
    except BaseException:
        if proc is None:
            proc = await asyncio.shield(launch)
        await retire(proc)
        raise


async def exchange(proc, raw):
    proc.stdin.write(struct.pack("!I", len(raw)) + raw)
    await proc.stdin.drain()
    size, = struct.unpack("!I", await proc.stdout.readexactly(4))
    if not 0 < size <= RESULT_LIMIT + 64:
        raise Fault(502)
    packet = parse(await proc.stdout.readexactly(size))
    if packet == {"error": "execution_timeout"}:
        raise Fault(504)
    if not isinstance(packet, dict) or "result" not in packet:
        raise Fault(502)
    return validate_result(packet["result"])


async def read_request(reader, path=b"/execute", limit=FRAME_LIMIT, *, with_headers=False):
    try:
        async with asyncio.timeout(2):
            head = await reader.readuntil(b"\r\n\r\n")
            lines = head[:-4].split(b"\r\n")
            if lines[0] not in (b"POST " + path + b" HTTP/1.1", b"POST " + path + b" HTTP/1.0"):
                raise Fault(404)
            fields = {}
            for line in lines[1:]:
                name, sep, val = line.partition(b":")
                name = name.lower()
                if not sep or not name or name in fields or b" " in name:
                    raise Fault(400)
                fields[name] = val.strip()
            length = fields.get(b"content-length", b"")
            if b"transfer-encoding" in fields or not length.isdigit() or len(length) > 9:
                raise Fault(400)
            size = int(length)
            if not 0 < size <= limit:
                raise Fault(413)
            if fields.get(b"content-type", b"").split(b";")[0].lower() != b"application/json":
                raise Fault(400)
            body = await reader.readexactly(size)
            return (body, fields) if with_headers else body
    except (TimeoutError, asyncio.LimitOverrunError, asyncio.IncompleteReadError):
        raise Fault(400) from None


async def reply(writer, status, value):
    body = encode(value)
    head = (f"HTTP/1.1 {status} Response\r\nContent-Type: application/json\r\n"
            f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n").encode("ascii")
    writer.write(head + body)
    async with asyncio.timeout(1):
        await writer.drain()


class PrivateService:
    def __init__(self):
        self.slot = asyncio.Lock()
        self.connections = 0
        self.standby = None
        self.watchers = set()

    async def prepare(self):
        delay = 1
        while True:
            try:
                return await boot()
            except (OSError, RuntimeError, Fault, TimeoutError, asyncio.IncompleteReadError):
                print('{"service":"app-runtime","event":"guest_boot_failed"}', flush=True)
                await asyncio.sleep(delay)
                delay = min(delay * 2, 30)

    def replenish(self):
        self.standby = asyncio.create_task(self.prepare())
        owner = self.standby

        async def replace_failed_idle_guest():
            proc = await asyncio.shield(owner)
            await proc.wait()
            if self.standby is owner:
                proc.stdin.close()
                self.replenish()

        watcher = asyncio.create_task(replace_failed_idle_guest())
        self.watchers.add(watcher)
        watcher.add_done_callback(self.watchers.discard)

    async def run_job(self, raw):
        try:
            async with asyncio.timeout(QUEUE_WAIT):
                await self.slot.acquire()
        except TimeoutError:
            raise Fault(429) from None
        proc = None
        reason = "failed"
        started = asyncio.get_running_loop().time()
        try:
            async with asyncio.timeout(TIME_LIMIT):
                while True:
                    # A disconnected queued request leaves an unassigned, pristine boot alone.
                    owner = self.standby
                    proc = await asyncio.shield(owner)
                    if self.standby is not owner:
                        proc = None
                        continue
                    self.standby = None
                    if proc.returncode is None:
                        break
                    await retire(proc)
                    proc = None
                    self.replenish()
                result = await exchange(proc, raw)
                reason = "completed"
                return result
        except asyncio.CancelledError:
            reason = "disconnected"
            raise
        except TimeoutError:
            reason = "timeout"
            raise Fault(504 if proc is not None else 503) from None
        except Fault as err:
            if err.status == 504:
                reason = "timeout"
            raise
        except (OSError, ValueError, TypeError, KeyError, RecursionError, asyncio.IncompleteReadError):
            raise Fault(502) from None
        finally:
            if proc is not None:
                await retire(proc)
                elapsed = asyncio.get_running_loop().time() - started
                print(json.dumps({"event": "guest_reaped", "reason": reason, "elapsedMs": round(1000 * elapsed)}), flush=True)
            # A VM that received a request is always gone before the next VM starts.
            if self.standby is None:
                self.replenish()
            self.slot.release()

    async def dispatch(self, reader):
        raw = await read_request(reader)
        try:
            work = parse(raw)
            validate_work(work)
            # The guest receives only the selected contract fields.
            bundle = work["bundle"]
            work["bundle"] = {key: bundle[key] for key in ("format", "runtime", "files")}
            raw = encode(work)
        except (ValueError, TypeError, KeyError, RecursionError):
            raise Fault(422) from None
        job = asyncio.create_task(self.run_job(raw))
        disconnected = asyncio.create_task(reader.read(1))
        try:
            done, _ = await asyncio.wait((job, disconnected), return_when=asyncio.FIRST_COMPLETED)
            if disconnected in done:
                return None
            return await job
        finally:
            for task in (job, disconnected):
                task.cancel()
            await asyncio.gather(job, disconnected, return_exceptions=True)

    async def accept(self, reader, writer):
        self.connections += 1
        try:
            try:
                if self.connections > 1 + MAX_WAITING:
                    raise Fault(429)
                result = await self.dispatch(reader)
                if result is not None:
                    await reply(writer, 200, result)
            except Fault as err:
                await reply(writer, err.status, {"error": ERRORS[err.status]})
            except (OSError, RuntimeError):
                await reply(writer, 503, {"error": ERRORS[503]})
        except (OSError, TimeoutError):
            pass
        finally:
            self.connections -= 1
            writer.close()
            try:
                async with asyncio.timeout(0.5):
                    await writer.wait_closed()
            except (TimeoutError, OSError):
                writer.transport.abort()


def check_environment(images=("vmlinuz", "initramfs.zst")):
    if os.geteuid() == 0 or ACCEL not in ("kvm", "tcg"):
        raise RuntimeError("unprivileged Linux executor required")
    if ACCEL == "kvm":
        with open("/dev/kvm", "r+b", buffering=0) as dev:
            if fcntl.ioctl(dev, 0xAE00, 0) != 12:
                raise RuntimeError("KVM unavailable")
            os.close(fcntl.ioctl(dev, 0xAE01, 0))
    if not os.access(QEMU, os.X_OK):
        raise RuntimeError("incomplete guest")
    sums = {line.split()[1]: line.split()[0] for line in (ASSETS / "SHA256SUMS").read_text().splitlines()}
    for name in images:
        with (ASSETS / name).open("rb") as file:
            if hashlib.file_digest(file, "sha256").hexdigest() != sums.get(name):
                raise RuntimeError("invalid guest image")


async def verify_guest(runtime, file, source):
    work = {"bundle": {"format": "lengchuang.web.v1", "runtime": runtime, "files": {file: source}},
            "request": {"method": "GET", "path": "/api/check", "body": None, "viewer": "startup"}, "state": {}}
    proc = await boot()
    try:
        async with asyncio.timeout(TIME_LIMIT):
            if await exchange(proc, encode(work)) != {"status": 200, "body": True}:
                raise RuntimeError("guest startup verification failed")
    finally:
        await retire(proc)


async def main():
    check_environment()
    # Keep a second service using the same directory from unlinking a live socket.
    lock = open(SOCKET.parent / "executor.lock", "a")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    if SOCKET.exists():
        if not stat.S_ISSOCK(SOCKET.lstat().st_mode):
            raise RuntimeError("unexpected socket path")
        SOCKET.unlink()
    service = PrivateService()
    await verify_guest("node", "server.mjs", "export default () => ({status:200, body:true})")
    await verify_guest("python", "server.py", "def handle(request, state): return {'status':200,'body':True}")
    service.replenish()
    async with asyncio.timeout(TIME_LIMIT + 1):
        await asyncio.shield(service.standby)
    os.umask(0o117)
    server = await asyncio.start_unix_server(service.accept, path=str(SOCKET), limit=8192, backlog=3)
    os.chmod(SOCKET, 0o660)
    print(json.dumps({"service": "app-runtime", "accelerator": ACCEL, "slots": 1, "deadlineSeconds": TIME_LIMIT}), flush=True)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())
