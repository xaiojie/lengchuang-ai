"""Exercise the actual standby, OS process, framed pipes and local HTTP lifecycle without KVM."""
import asyncio
from importlib import import_module
import json
import os
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import AsyncMock, patch

services = Path(__file__).resolve().parents[2] / "services"
sys.path[:0] = [str(services / "browser-runtime"), str(services / "app-runtime")]
browser = import_module("browser-service")
work = {"document": "<html/>", "bundle": None, "viewport": "mobile", "steps": [{"action": "layout"}]}
success = {"ok": True, "code": "ok", "viewport": "mobile", "passed": 1, "total": 1}
runtime_failure = {**success, "ok": False, "code": "browser", "passed": 0, "reason": "runtime"}


def simulate_guest(mode, trace):
    def receive():
        size, = struct.unpack("!I", sys.stdin.buffer.read(4))
        return json.loads(sys.stdin.buffer.read(size))

    def send(packet):
        data = json.dumps(packet).encode()
        sys.stdout.buffer.write(struct.pack("!I", len(data)) + data)
        sys.stdout.buffer.flush()

    if mode == "working":
        Path(trace).with_name("pid").write_text(str(os.getpid()))
    if mode == "never-ready":
        time.sleep(600)
    if mode == "boot-failure":
        return
    sys.stdout.buffer.write(browser.READY)
    sys.stdout.buffer.flush()
    receive()
    if mode == "setup-hang":
        time.sleep(600)
    if mode == "chromium-failure":
        send({"infrastructure": "chromium"})
        return
    if mode == "before-ack-eof":
        return
    if mode == "bad-protocol":
        send({"unexpected": True})
        return
    send({"start": True})
    assert receive() == {"start": True}
    with open(trace, "a") as log:
        print(mode, file=log)
    if mode == "working":
        time.sleep(600)
    if mode == "after-ack-eof":
        return
    if mode in ("saved-then-eof", "backend-unavailable"):
        send({"backend": {"method": "POST", "path": "/api/count", "body": 1}})
        response = receive()
        if mode == "saved-then-eof":
            assert response["reply"]["status"] == 201
            return
        assert response == {"error": "unavailable"}
        send({"result": {**runtime_failure, "code": "unavailable"}})
    else:
        send({"result": runtime_failure if mode == "page-error" else success})
    time.sleep(600)  # The real guest also stays alive until the host destroys it.


class WarmStandbyTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = Path(self.enterContext(TemporaryDirectory(dir="/tmp")))
        self.trace = directory / "runs"
        self.socket = str(directory / "browser.sock")
        self.modes = []
        self.processes = []
        self.overlapped = False
        create_process = asyncio.create_subprocess_exec

        async def launch(*unused_args, **options):
            self.overlapped |= any(proc.returncode is None for proc in self.processes)
            mode = self.modes.pop(0) if self.modes else "healthy"
            options.pop("preexec_fn")  # Linux prctl is only available inside the deployed service.
            proc = await create_process(sys.executable, "-B", __file__, "--guest", mode, self.trace, **options)
            self.processes.append(proc)
            return proc

        self.enterContext(patch.object(browser.asyncio, "create_subprocess_exec", launch))
        self.service = browser.Verifier()
        self.addAsyncCleanup(self.clean)
        server = await asyncio.start_unix_server(self.service.accept, self.socket)
        await self.enterAsyncContext(server)

    async def clean(self):
        await self.service.close()
        self.assertFalse(self.overlapped, "two guest processes shared the one-VM container")
        self.assertTrue(all(proc.returncode is not None for proc in self.processes))

    async def until(self, predicate):
        async with asyncio.timeout(4):
            while not predicate():
                await asyncio.sleep(.01)

    def runs(self):
        return self.trace.read_text().splitlines() if self.trace.exists() else []

    async def start(self, *modes):
        self.modes.extend(modes)
        self.service.replenish()
        async with asyncio.timeout(4):
            await self.service.first_ready.wait()
        return self.processes[0]

    async def open_request(self):
        reader, writer = await asyncio.open_unix_connection(self.socket)
        body = browser.encode(work)
        writer.write(b"POST /check HTTP/1.1\r\nContent-Type: application/json\r\nContent-Length: " +
                     str(len(body)).encode() + b"\r\n\r\n" + body)
        await writer.drain()
        return reader, writer

    async def request(self):
        reader, writer = await self.open_request()
        try:
            async with asyncio.timeout(5):
                header, body = (await reader.read()).split(b"\r\n\r\n", 1)
            return int(header.split()[1]), json.loads(body)
        finally:
            writer.close()
            await writer.wait_closed()

    async def test_handoff_rejects_second_user_and_reaps_before_replacement(self):
        idle = await self.start("working")
        self.assertEqual(self.runs(), [])
        reader, writer = await self.open_request()
        await self.until(lambda: self.runs() == ["working"])
        self.assertEqual(len(self.processes), 1)
        self.assertEqual((await self.request())[0], 429)
        writer.close()
        await writer.wait_closed()
        await self.until(lambda: idle.returncode is not None and not self.service.running)
        self.assertEqual(await self.request(), (200, success))
        self.assertEqual(self.runs(), ["working", "healthy"])
        self.assertNotEqual(idle.pid, self.processes[1].pid)
        self.assertTrue(reader.at_eof())

    async def test_warm_guest_dies_while_idle_and_is_replaced(self):
        idle = await self.start()
        idle.kill()
        await self.until(lambda: len(self.processes) == 2 and self.service.standby.done())
        await asyncio.sleep(.05)
        self.assertEqual(self.runs(), [])
        self.assertEqual(len(self.processes), 2)
        self.assertEqual(await self.request(), (200, success))

    async def test_request_during_warmup_claims_same_boot(self):
        self.service.replenish()
        owner = self.service.standby
        self.assertEqual(await self.request(), (200, success))
        self.assertEqual(self.runs(), ["healthy"])
        self.assertIs(owner.result(), self.processes[0])
        self.assertIsNotNone(self.processes[0].returncode)

    async def safe_retry(self, failure):
        self.modes.extend([failure, "healthy"])
        self.service.replenish()
        with patch.object(browser, "SETUP_TIMEOUT", .4):
            self.assertEqual(await self.request(), (200, success))
        self.assertEqual(self.runs(), ["healthy"])

    async def test_chromium_setup_failure_retries_in_fresh_vm(self):
        await self.safe_retry("chromium-failure")

    async def test_lost_guest_before_ack_retries_in_fresh_vm(self):
        await self.safe_retry("before-ack-eof")

    async def test_failed_cold_boot_retries_in_fresh_vm(self):
        await self.safe_retry("boot-failure")

    async def test_setup_timeout_retries_in_fresh_vm(self):
        await self.safe_retry("setup-hang")

    async def test_persistent_chromium_failure_is_bounded(self):
        await self.start("chromium-failure", "chromium-failure")
        self.assertEqual((await self.request())[0], 503)
        self.assertEqual(self.runs(), [])
        self.assertEqual(len([p for p in self.processes if p.returncode is not None]), 2)

    async def test_page_fault_and_malformed_protocol_do_not_replay(self):
        await self.start("page-error", "bad-protocol", "after-ack-eof")
        self.assertEqual(await self.request(), (200, runtime_failure))
        self.assertEqual((await self.request())[0], 502)
        self.assertEqual((await self.request())[0], 503)
        self.assertEqual(self.runs(), ["page-error", "after-ack-eof"])

    async def test_post_or_partial_result_cannot_replay_a_scenario(self):
        await self.start("saved-then-eof", "backend-unavailable")
        post = AsyncMock(side_effect=[{"status": 201, "body": 2}, browser.Fault(503)])
        with patch.object(browser, "app_request", post):
            self.assertEqual((await self.request())[0], 503)
            self.assertEqual(await self.request(), (200, {**runtime_failure, "code": "unavailable"}))
        self.assertEqual(post.await_count, 2)
        self.assertEqual(self.runs(), ["saved-then-eof", "backend-unavailable"])

    async def test_whole_request_deadline_covers_both_attempts(self):
        await self.start("setup-hang", "setup-hang")
        with patch.object(browser, "SETUP_TIMEOUT", 1.2), patch.object(browser, "DEADLINE", 2):
            self.assertEqual((await self.request())[0], 504)
        self.assertEqual(self.runs(), [])
        self.assertEqual(len([p for p in self.processes if p.returncode is not None]), 2)

    async def test_shutdown_reaps_booting_guest_and_does_not_refill(self):
        self.modes.append("never-ready")
        self.service.replenish()
        await self.until(lambda: self.processes)
        await self.service.close()
        self.assertIsNone(self.service.standby)
        self.assertIsNotNone(self.processes[0].returncode)

    async def test_shutdown_reaps_assigned_guest_and_closes_client(self):
        await self.start("working")
        reader, writer = await self.open_request()
        await self.until(lambda: self.runs())
        await self.service.close()
        self.assertEqual(await reader.read(), b"")
        self.assertEqual(len(self.processes), 1)
        self.assertIsNotNone(self.processes[0].returncode)
        writer.close()
        await writer.wait_closed()


class ShutdownSignalTest(unittest.IsolatedAsyncioTestCase):
    async def test_sigterm_stops_accepting_and_reaps_the_active_vm(self):
        directory = Path(self.enterContext(TemporaryDirectory(dir="/tmp")))
        proc = await asyncio.create_subprocess_exec(sys.executable, "-B", __file__, "--service", directory,
                                                    stdout=asyncio.subprocess.PIPE)
        writer = None
        try:
            async with asyncio.timeout(5):
                self.assertIn(b'"mode":"warm-vm"', await proc.stdout.readline())
                address = directory / "browser.sock"
                reader, writer = await asyncio.open_unix_connection(address)
                body = browser.encode(work)
                writer.write(b"POST /check HTTP/1.1\r\nContent-Type: application/json\r\nContent-Length: " +
                             str(len(body)).encode() + b"\r\n\r\n" + body)
                await writer.drain()
                while not (directory / "runs").exists():
                    await asyncio.sleep(.01)
                proc.terminate()
                self.assertEqual(await proc.wait(), 0)
                self.assertEqual(await reader.read(), b"")
                self.assertFalse(address.exists())
                with self.assertRaises(ProcessLookupError):
                    os.kill(int((directory / "pid").read_text()), 0)
        finally:
            if writer:
                writer.close()
                await writer.wait_closed()
            if proc.returncode is None:
                proc.kill()
                await proc.wait()
            pid = directory / "pid"
            if pid.exists():
                try:
                    os.kill(int(pid.read_text()), 9)
                except ProcessLookupError:
                    pass


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--guest":
        simulate_guest(sys.argv[2], sys.argv[3])
    elif len(sys.argv) == 3 and sys.argv[1] == "--service":
        directory = Path(sys.argv[2])
        browser.SOCKET = directory / "browser.sock"
        browser.check_environment = lambda assets: None
        browser.child_limits = lambda seconds: None
        browser.qemu_args = lambda memory: [sys.executable, "-B", __file__, "--guest", "working", str(directory / "runs")]
        asyncio.run(browser.main())
    else:
        unittest.main()
