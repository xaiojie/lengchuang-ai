"""Per-check offline Chromium microVM. Its only callback runs this check's app with disposable state."""
import asyncio
import fcntl
from functools import partial
import os
from pathlib import Path
import signal
import stat
import struct

from executor import ASSETS, ERRORS, Fault, check_environment, child_limits, qemu_args, read_request, reply, retire
from protocol import BODY_LIMIT, RESULT_LIMIT, encode, parse, valid_files, validate_result, validate_work

SOCKET = Path("/run/lc/browser.sock")
APP_SOCKET = "/run/app/executor.sock"
READY = b"LC-BROWSER-1\n"
MAX_ENVELOPE = 8 * 1024 * 1024
MAX_CALLBACKS = 40
MAX_DIAGNOSTIC = 1600
BOOT_TIMEOUT = 30
SETUP_TIMEOUT = 12
DEADLINE = 123
REASONS = {"missing", "ambiguous", "interaction", "assertion", "overflow", "navigation", "runtime", "timeout"}


def scenario(raw):
    work = parse(raw)
    if not isinstance(work, dict) or set(work) != {"document", "bundle", "viewport", "steps"}:
        raise Fault(400)
    if not isinstance(work["document"], str) or not work["document"] or work["viewport"] not in ("desktop", "mobile"):
        raise Fault(400)
    if not isinstance(work["steps"], list) or not 1 <= len(work["steps"]) <= 20 or len(encode(work["steps"])) > 48 * 1024:
        raise Fault(400)
    if work["bundle"] is not None:
        valid_files(work["bundle"])
    return work


def receipt(raw, work, diagnostics=False):
    total = len(work["steps"])
    if not isinstance(raw, dict) or raw.get("viewport") != work["viewport"] or type(raw.get("ok")) is not bool:
        raise Fault(502)
    passed = raw.get("passed")
    if type(passed) is not int or type(raw.get("total")) is not int or raw["total"] != total:
        raise Fault(502)
    fixed = {"ok": raw["ok"], "code": raw.get("code"), "passed": passed, "total": total, "viewport": work["viewport"]}
    if raw["ok"]:
        if fixed["code"] != "ok" or passed != total or "reason" in raw:
            raise Fault(502)
    else:
        if fixed["code"] not in ("browser", "unavailable") or not 0 <= passed < total:
            raise Fault(502)
        if "reason" in raw:
            if raw["reason"] not in REASONS:
                raise Fault(502)
            fixed["reason"] = raw["reason"]
        if diagnostics and fixed["code"] == "browser" and isinstance(raw.get("diagnostic"), str):
            text = raw["diagnostic"]
            if (text.strip() and len(text) <= MAX_DIAGNOSTIC and
                    not any(ord(ch) < 32 or 127 <= ord(ch) <= 159 or 0xD800 <= ord(ch) <= 0xDFFF for ch in text) and
                    len(text.encode("utf-16-le")) <= 2 * MAX_DIAGNOSTIC):
                fixed["diagnostic"] = text.strip()
    return fixed


async def send_packet(proc, value):
    data = encode(value)
    proc.stdin.write(struct.pack("!I", len(data)) + data)
    await proc.stdin.drain()


async def app_request(work, state, request):
    if work["bundle"] is None or not isinstance(request, dict) or set(request) != {"method", "path", "body"}:
        raise Fault(502)
    envelope = {"bundle": work["bundle"], "request": {**request, "viewer": "browser-check"}, "state": state}
    validate_work(envelope)
    body = encode(envelope)
    # Every attempt sees the same disposable state. Only a complete executor
    # capacity/availability reply is retriable. An app's own status arrives inside HTTP 200.
    for attempt in range(3):
        async with asyncio.timeout(19):
            reader, writer = await asyncio.open_unix_connection(APP_SOCKET, limit=8192)
            try:
                writer.write(f"POST /execute HTTP/1.1\r\nHost: private\r\nContent-Type: application/json\r\nContent-Length: {len(body)}\r\nConnection: close\r\n\r\n".encode() + body)
                await writer.drain()
                header = (await reader.readuntil(b"\r\n\r\n"))[:-4].split(b"\r\n")
                status = int(header[0].split()[1])
                if status not in (200, 429, 503):
                    raise Fault(504 if status == 504 else 502)
                lengths = [line.split(b":", 1)[1].strip() for line in header[1:] if line.lower().startswith(b"content-length:")]
                limit = RESULT_LIMIT if status == 200 else 128
                if len(lengths) != 1 or not lengths[0].isdigit() or not 0 < int(lengths[0]) <= limit:
                    raise Fault(502)
                reply_body = parse(await reader.readexactly(int(lengths[0])))
                if status == 200:
                    return validate_result(reply_body)
                if reply_body != {"error": ERRORS[status]}:
                    raise Fault(502)
                if attempt == 2:
                    raise Fault(status)
            finally:
                writer.close()
                await writer.wait_closed()
        await asyncio.sleep(.3 * (attempt + 1))


class FreshVMRequired(Exception):
    """The guest has not been allowed to load the document or execute a backend callback."""


async def boot():
    # No mutable disk, network device, persistent profile or guest-facing host filesystem.
    args = qemu_args("448M") + [
        "-drive", f"if=none,id=os,format=raw,readonly=on,file={ASSETS / 'browser.squashfs'}",
        "-device", "virtio-blk-device,drive=os",
    ]
    launch = asyncio.create_task(asyncio.create_subprocess_exec(
        *args, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        cwd="/tmp", env={"PATH": "/usr/bin:/bin", "HOME": "/tmp", "LANG": "C"},
        preexec_fn=partial(child_limits, DEADLINE + BOOT_TIMEOUT), start_new_session=True,
    ))
    try:
        async with asyncio.timeout(BOOT_TIMEOUT):
            proc = await asyncio.shield(launch)
            if await proc.stdout.readexactly(len(READY)) != READY:
                raise FreshVMRequired()
            # Freeze the pristine guest until handoff. Idle wall time consumes no VM CPU quota.
            proc.send_signal(signal.SIGSTOP)
            return proc
    except BaseException:
        # Subprocess creation can race shutdown. Join creation before attempting to reap it.
        await reap(launch, cancel=False)
        raise


async def read_packet(proc):
    size, = struct.unpack("!I", await proc.stdout.readexactly(4))
    if not 0 < size <= BODY_LIMIT * 2:
        raise Fault(502)
    payload = await proc.stdout.readexactly(size)
    try:
        return parse(payload)
    except (ValueError, RecursionError):
        raise Fault(502) from None


async def verify(proc, work, diagnostics=False):
    try:
        async with asyncio.timeout(SETUP_TIMEOUT):
            proc.send_signal(signal.SIGCONT)
            await send_packet(proc, {"document": work["document"], "backend": work["bundle"] is not None,
                                     "viewport": work["viewport"], "steps": work["steps"],
                                     **({"diagnostics": True} if diagnostics else {})})
            first = await read_packet(proc)
    except (TimeoutError, OSError, asyncio.IncompleteReadError) as err:
        raise FreshVMRequired() from err
    if first == {"infrastructure": "chromium"}:
        raise FreshVMRequired()
    if isinstance(first, dict) and set(first) == {"result"}:
        result = receipt(first["result"], work, diagnostics)
        if result["ok"] or result["passed"]:
            raise Fault(502)
        return result
    if not isinstance(first, dict) or set(first) != {"start"} or first["start"] is not True:
        raise Fault(502)
    # Sending this ACK is the irrevocable handoff. Even a partial/lost write can mean the
    # page executed, so nothing below this point can cause an entire scenario to be replayed.
    await send_packet(proc, {"start": True})
    state, infra_error = {}, False
    for count in range(MAX_CALLBACKS + 1):
        packet = await read_packet(proc)
        if isinstance(packet, dict) and set(packet) == {"result"}:
            result = receipt(packet["result"], work, diagnostics)
            if infra_error and result["code"] != "unavailable":
                raise Fault(503)
            return result
        if count == MAX_CALLBACKS or not isinstance(packet, dict) or set(packet) != {"backend"}:
            raise Fault(502)
        try:
            response = await app_request(work, state, packet["backend"])
        except (Fault, OSError, TimeoutError, ValueError, asyncio.IncompleteReadError):
            infra_error = True
            await send_packet(proc, {"error": "unavailable"})
            continue
        if response["status"] < 300 and packet["backend"]["method"] not in ("GET", "HEAD") and "state" in response:
            state = response["state"]
        await send_packet(proc, {"reply": {"status": response["status"], "body": response["body"]}})


async def discard(owner, cancel):
    if cancel:
        owner.cancel()
    await asyncio.gather(owner, return_exceptions=True)
    if not owner.cancelled() and owner.exception() is None:
        await retire(owner.result())


async def reap(owner, *, cancel=True):
    # Neither a timeout nor a simultaneous client/server disconnect may interrupt retirement.
    cleanup = asyncio.create_task(discard(owner, cancel))
    cancelled = False
    while not cleanup.done():
        try:
            await asyncio.shield(cleanup)
        except asyncio.CancelledError:
            cancelled = True
    cleanup.result()
    if cancelled:
        raise asyncio.CancelledError()


class Verifier:
    def __init__(self):
        self.running = False
        self.connections = set()
        self.standby = None
        self.watcher = None
        self.first_ready = asyncio.Event()
        self.restart_delay = 1
        self.closing = False

    def replenish(self):
        if self.closing:
            return
        self.standby = asyncio.create_task(boot())
        self.watcher = asyncio.create_task(self.watch_idle(self.standby))

    async def watch_idle(self, owner):
        try:
            proc = await asyncio.shield(owner)
            self.first_ready.set()
            self.restart_delay = 1
            await proc.wait()
            proc.stdin.close()
        except (OSError, RuntimeError, TimeoutError, FreshVMRequired, asyncio.IncompleteReadError):
            print('{"service":"cloud-browser","event":"standby_boot_failed"}', flush=True)
        # Avoid a tight restart loop on a broken host. A request may claim this boot in the meantime.
        delay = self.restart_delay
        self.restart_delay = min(delay * 2, 30)
        await asyncio.sleep(delay)
        if self.standby is owner:
            self.replenish()

    def claim(self):
        # A boot in progress and an already-ready VM both have exactly one owner.
        owner, self.standby = self.standby, None
        if self.watcher:
            self.watcher.cancel()
            self.watcher = None
        return owner if owner is not None else asyncio.create_task(boot())

    async def run(self, work, diagnostics=False):
        try:
            async with asyncio.timeout(DEADLINE):
                for attempt in range(2):
                    owner = self.claim()
                    try:
                        try:
                            proc = await asyncio.shield(owner)
                        except (OSError, RuntimeError, TimeoutError, asyncio.IncompleteReadError) as err:
                            raise FreshVMRequired() from err
                        return await verify(proc, work, diagnostics)
                    except FreshVMRequired:
                        if attempt:
                            raise Fault(503) from None
                    finally:
                        await reap(owner)
        except TimeoutError:
            raise Fault(504) from None
        finally:
            self.replenish()

    async def close(self):
        self.closing = True
        handlers = tuple(self.connections)
        for handler in handlers:
            handler.cancel()
        if self.watcher:
            self.watcher.cancel()
            await asyncio.gather(self.watcher, return_exceptions=True)
        if self.standby is not None:
            await reap(self.standby)
            self.standby = None
        await asyncio.gather(*handlers, return_exceptions=True)

    async def accept(self, reader, writer):
        handler = asyncio.current_task()
        self.connections.add(handler)
        job = watch = None
        try:
            if self.closing:
                raise Fault(503)
            if len(self.connections) > 2:
                raise Fault(429)
            raw_body, headers = await read_request(reader, path=b"/check", limit=MAX_ENVELOPE, with_headers=True)
            diagnostics = headers.get(b"x-lc-diagnostics") == b"1"
            work = scenario(raw_body)
            if self.running:
                raise Fault(429)
            # Reserve before scheduling so two completed request bodies cannot both enter.
            self.running = True
            job = asyncio.create_task(self.run(work, diagnostics))
            watch = asyncio.create_task(reader.read(1))
            done, _ = await asyncio.wait([watch, job], return_when=asyncio.FIRST_COMPLETED)
            if watch not in done:
                await reply(writer, 200, await job)
        except Fault as error:
            await reply(writer, error.status, {"error": ERRORS[error.status]})
        except (ValueError, TypeError, KeyError, RecursionError):
            await reply(writer, 422, {"error": "invalid_application"})
        except (OSError, IndexError, RuntimeError, asyncio.IncompleteReadError, asyncio.LimitOverrunError):
            if not writer.is_closing():
                await reply(writer, 503, {"error": "browser_unavailable"})
        finally:
            waiting = [t for t in (watch, job) if t]
            for task in waiting:
                task.cancel()
            try:
                await asyncio.gather(*waiting, return_exceptions=True)
            finally:
                if job is not None:
                    self.running = False
                self.connections.discard(handler)
                writer.close()


async def main():
    check_environment(("vmlinuz", "initramfs.zst", "browser.squashfs"))
    lock = open(SOCKET.parent / "browser.lock", "a")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    if SOCKET.exists():
        if not stat.S_ISSOCK(SOCKET.lstat().st_mode):
            raise RuntimeError("Unexpected browser socket path")
        SOCKET.unlink()
    os.umask(0o117)
    service = Verifier()
    main_task = asyncio.current_task()
    loop = asyncio.get_running_loop()
    loop.add_signal_handler(signal.SIGTERM, main_task.cancel)
    service.replenish()
    server = None
    try:
        await service.first_ready.wait()
        server = await asyncio.start_unix_server(service.accept, str(SOCKET), limit=8192, backlog=2)
        os.chmod(SOCKET, 0o660)
        print('{"service":"cloud-browser","slots":1,"mode":"warm-vm"}', flush=True)
        await asyncio.Event().wait()
    except asyncio.CancelledError:
        pass
    finally:
        if server:
            server.close()
        await service.close()
        if server:
            await server.wait_closed()
        SOCKET.unlink(missing_ok=True)
        loop.remove_signal_handler(signal.SIGTERM)


if __name__ == "__main__":
    asyncio.run(main())
