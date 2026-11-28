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


if __name__ == "__main__":
    unittest.main()
