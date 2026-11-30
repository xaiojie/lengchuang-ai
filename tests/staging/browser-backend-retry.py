"""Exercise the browser callback against a disposable Unix-socket executor."""
import asyncio
from importlib import import_module
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

services = Path(__file__).resolve().parents[2] / "services"
sys.path[:0] = [str(services / "browser-runtime"), str(services / "app-runtime")]
browser = import_module("browser-service")


class BrowserBackendTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = self.enterContext(TemporaryDirectory(dir="/tmp"))
        address = str(Path(directory) / "executor.sock")
        self.enterContext(patch.object(browser, "APP_SOCKET", address))
        self.attempts = []
        self.responses = []
        server = await asyncio.start_unix_server(self.reply, address)
        await self.enterAsyncContext(server)

    async def reply(self, reader, writer):
        self.attempts.append(json.loads(await browser.read_request(reader)))
        if self.responses:
            response = self.responses.pop(0)
            if response is not None:
                await browser.reply(writer, *response)
        writer.close()
        await writer.wait_closed()

    async def check(self):
        bundle = {"format": "lengchuang.web.v1", "runtime": "node", "files": {"server.mjs": "export default () => {}"}}
        return await browser.app_request({"bundle": bundle}, {"count": 1},
                                         {"method": "POST", "path": "/api/count", "body": 1})

    async def test_cold_executor_retries_the_same_disposable_state(self):
        result = {"status": 201, "body": 2, "state": {"count": 2}}
        self.responses = [(503, {"error": "executor_unavailable"}), (200, result)]
        self.assertEqual(await self.check(), result)
        self.assertEqual(len(self.attempts), 2)
        self.assertEqual(self.attempts[0], self.attempts[1])

    async def test_repeated_unavailability_is_bounded(self):
        self.responses = [(503, {"error": "executor_unavailable"})] * 3
        with self.assertRaises(browser.Fault) as failure:
            await self.check()
        self.assertEqual(failure.exception.status, 503)
        self.assertEqual(len(self.attempts), 3)

    async def test_an_application_status_is_returned_directly(self):
        result = {"status": 503, "body": {"error": "application busy"}}
        self.responses = [(200, result)]
        self.assertEqual(await self.check(), result)
        self.assertEqual(len(self.attempts), 1)

    async def test_lost_or_unrecognized_replies_are_not_replayed(self):
        for reply in [None, (503, {"other": True}), (504, {"error": "execution_timeout"})]:
            with self.subTest(reply=reply):
                self.attempts.clear()
                self.responses = [reply]
                with self.assertRaises((asyncio.IncompleteReadError, browser.Fault)):
                    await self.check()
                self.assertEqual(len(self.attempts), 1)


class DiagnosticTransportTest(unittest.IsolatedAsyncioTestCase):
    def test_private_diagnostic_limit_matches_browser_utf16_units(self):
        work = {"viewport": "mobile", "steps": [{"action": "layout"}]}
        failure = {"ok": False, "code": "browser", "viewport": "mobile", "reason": "overflow", "passed": 0, "total": 1}
        for text in ("汉" * 1600, "📱" * 800):
            payload = {**failure, "diagnostic": text}
            self.assertEqual(browser.receipt(payload, work, True), payload)
            self.assertEqual(browser.receipt(payload, work), failure)
        for invalid in ("汉" * 1601, "📱" * 801, "x\ud800", "\nprivate"):
            self.assertEqual(browser.receipt({**failure, "diagnostic": invalid}, work, True), failure)

    async def test_only_the_opt_in_header_opens_private_browser_diagnostics(self):
        directory = self.enterContext(TemporaryDirectory(dir="/tmp"))
        address = str(Path(directory) / "browser.sock")
        work = {"document": "<h1>页面</h1>", "bundle": None, "viewport": "mobile", "steps": [{"action": "layout"}]}
        failure = {"ok": False, "code": "browser", "viewport": "mobile", "reason": "overflow", "passed": 0, "total": 1}
        recorded = []

        async def guest(payload, diagnostics):
            self.assertEqual(payload, work)
            recorded.append(diagnostics)
            return browser.receipt({**failure, "diagnostic": "#results 520px"}, work, diagnostics)

        service = browser.Verifier()
        self.enterContext(patch.object(service, "run", guest))
        server = await asyncio.start_unix_server(service.accept, address)
        await self.enterAsyncContext(server)

        async def check(payload, header):
            reader, writer = await asyncio.open_unix_connection(address)
            try:
                body = browser.encode(payload)
                writer.write(b"POST /check HTTP/1.1\r\nContent-Type: application/json\r\n" +
                             header + b"Content-Length: " + str(len(body)).encode() + b"\r\n\r\n" + body)
                await writer.drain()
                headers, body = (await reader.read()).split(b"\r\n\r\n", 1)
                return int(headers.split(b" ")[1]), json.loads(body)
            finally:
                writer.close()
                await writer.wait_closed()

        self.assertEqual(await check(work, b""), (200, failure))
        self.assertEqual(await check(work, b"X-LC-Diagnostics: 0\r\n"), (200, failure))
        self.assertEqual(await check(work, b"X-LC-Diagnostics: 1\r\n"), (200, {**failure, "diagnostic": "#results 520px"}))
        self.assertEqual((await check({**work, "diagnostics": True}, b""))[0], 400)
        self.assertEqual(recorded, [False, False, True])


if __name__ == "__main__":
    unittest.main()
