import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runAppCheck } from "./check-app.mjs";
import { isolatedUnits } from "./isolated-units.mjs";

test("the private unit forwards checks to the configured site through its own gateway", async t => {
  const channels = await mkdtemp(join(tmpdir(), "lc-gate-"));
  const id = "unit-a";
  await mkdir(join(channels, id, "gate"), { recursive: true });
  const platform = createServer((req, res) => {
    req.resume();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ host: req.headers.host, forwarded: req.headers["x-forwarded-host"],
      protocol: req.headers["x-forwarded-proto"], turn: req.headers["x-lingchuang-turn"], path: req.url }));
  });
  platform.listen(0, "127.0.0.1");
  await once(platform, "listening");
  const oldOrigin = process.env.LC_SITE_ORIGIN;
  process.env.LC_SITE_ORIGIN = "https://studio.example.invalid";
  const parentToken = "fixture-unit-signature";
  const units = isolatedUnits(channels, "http://127.0.0.1:" + platform.address().port, () => parentToken);
  t.after(async () => {
    units.detach(id);
    await new Promise(resolve => platform.close(resolve));
    if (oldOrigin === undefined) delete process.env.LC_SITE_ORIGIN;
    else process.env.LC_SITE_ORIGIN = oldOrigin;
    await rm(channels, { recursive: true, force: true });
  });
  await units.attach(id);
  const path = "/api/inference/" + id + "/check";
  const credential = createHmac("sha256", parentToken).update("lingchuang-inference/v1").digest("hex");
  const data = await new Promise((resolve, reject) => {
    const post = request({ socketPath: join(channels, id, "gate", "inference.sock"), path, method: "POST",
      headers: { host: "localhost", authorization: "Bearer " + credential, "x-lingchuang-turn": "turn-a" } }, res => {
      let raw = "";
      res.setEncoding("utf8").on("data", part => { raw += part; });
      res.once("error", reject).once("end", () => resolve({ status: res.statusCode, raw }));
    });
    post.once("error", reject).end("{}");
  });
  assert.equal(data.status, 200);
  assert.deepEqual(JSON.parse(data.raw), { host: "studio.example.invalid", forwarded: "studio.example.invalid",
    protocol: "https", turn: "turn-a", path });
});

test("the source check locates real syntax and entry errors without running project code", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "lc-check-"));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const check = () => runAppCheck({ mode: "source" }, { workspace, signal: new AbortController().signal });
  assert.equal((await check()).code, "structure");
  await writeFile(join(workspace, "index.html"), "<!doctype html><h1>页面</h1>\n<script>\nconst list = ;\n</script>");
  const html = await check();
  assert.deepEqual([html.status, html.code, html.path, html.line], ["failed", "syntax", "index.html", 3]);
  await writeFile(join(workspace, "index.html"), '<script type="application/json">{"template":"const = "}</script><p>页面</p>');
  await writeFile(join(workspace, "lengchuang.json"), '{"format":"lengchuang.web.v1","runtime":"node"}');
  const node = join(workspace, "server.mjs");
  await writeFile(node, "import 'node:fs'; import './missing.mjs'; export default function handle() {}");
  assert.equal((await check()).code, "structure");
  await writeFile(node, "export default function handle(){\n const broken = ;\n}");
  assert.deepEqual((({code,path,line}) => [code,path,line])(await check()), ["syntax", "server.mjs", 2]);
  const sentinel = join(workspace, "unexpected.txt");
  await writeFile(node, "import {writeFileSync} from 'node:fs'; writeFileSync(" + JSON.stringify(sentinel) + ",'must never run'); export default function handle() {}");
  assert.equal((await check()).status, "done");
  await assert.rejects(readFile(sentinel), { code: "ENOENT" });
  await rm(node);
  await writeFile(join(workspace, "lengchuang.json"), '{"format":"lengchuang.web.v1","runtime":"python"}');
  await writeFile(join(workspace, "server.py"), "def handle(request, state):\n    value = )\n");
  const python = await check();
  assert.equal(python.code, "syntax");
  assert.equal(python.path, "server.py");
  assert.equal(python.line, 2);
  await writeFile(join(workspace, "server.py"), "def handle(request, state):\n    return {'status': 200, 'body': None}\n");
  assert.equal((await check()).status, "done");
});

test("an unavailable checker and invalid API assertions cannot be reported as a passing test", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "lc-api-check-"));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  await writeFile(join(workspace, "index.html"), "<p>计数</p>");
  await writeFile(join(workspace, "lengchuang.json"), '{"format":"lengchuang.web.v1","runtime":"node"}');
  await writeFile(join(workspace, "server.mjs"), "export default () => ({status:200,body:{count:1}})");
  let status = 503, calls = 0;
  const server = createServer((_request, response) => {
    calls++;
    response.writeHead(status, { "Content-Type": "application/json" }).end('{"ok":true,"passed":1,"total":2,"code":"ok","private":"ignored"}');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(done => server.close(done)));
  const context = { workspace, signal: new AbortController().signal, endpoint: "http://127.0.0.1:" + server.address().port,
    token: "local-fixture", messageId: "local-fixture" };
  assert.equal((await runAppCheck({ mode: "api", cases: [] }, context)).code, "cases");
  assert.equal(calls, 0);
  const cases = [{ method: "GET", path: "/api/count", expectStatus: 200 }];
  for (status of [503, 429, 200]) {
    const result = await runAppCheck({ mode: "api", cases }, context);
    assert.deepEqual(result, { status: "failed", code: "unavailable", detail: "unavailable" });
  }
});
