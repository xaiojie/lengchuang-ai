import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { createSourceArchive, unpackProject } from "../../components/studio/source-archive.ts";

import { buildFrontend } from "../../shared/web-build.mjs";
import { componentProject } from "../fixtures/component-project.mjs";

const front = "<!doctype html><title>笔记</title><h1>本地笔记</h1>";
function project(runtime, dataAccess) {
  const manifest = {format: "lengchuang.web.v1", runtime, ...(dataAccess && {dataAccess})};
  const files = {"index.html": front, "lengchuang.json": JSON.stringify(manifest), "README.md": "作品自己的说明", "notes/header.txt":"\uFEFF原始字节"};
  if (runtime === "node") Object.assign(files, {
    "start.mjs": "// user project file",
    "notes/label.mjs": "export const label = text => '笔记 · ' + text;",
    "server.mjs": `import {label} from "./notes/label.mjs";
      export default function handle(req, state) {
        const notes = state.notes || [];
        if (req.method === "POST") return {status: 201, body: {viewer:req.viewer}, state: {notes:[...notes,label(req.body.text)]}};
        if (req.method === "DELETE") return {status: 403, body: false, state: {notes:[]}};
        return {status: 200, body: notes, state: {notes:[]}};
      }`,
  });
  else Object.assign(files, {
    "start.py": "# user project file",
    "notes/label.py": "def label(text):\n    return '笔记 · ' + text\n",
    "server.py": [
      "from notes.label import label", "def handle(req, state):", "    notes = state.get('notes', [])",
      "    if req['method'] == 'POST':",
      "        return {'status':201,'body':{'viewer':req['viewer']},'state':{'notes':notes+[label(req['body']['text'])]}}",
      "    if req['method'] == 'DELETE': return {'status':403,'body':False,'state':{'notes':[]}}",
      "    return {'status':200, 'body':notes, 'state':{'notes':[]}}",
    ].join("\n"),
  });
  return {format: manifest.format, runtime, files};
}

async function start(root, runtime) {
  const child = spawn(runtime === "node" ? process.execPath : "python3",
    [runtime === "node" ? "start.mjs" : "start.py"], {cwd: root, env: {...process.env, PORT:"0"}, stdio:["ignore","pipe","pipe"]});
  let stderr = "";
  child.stderr.on("data", chunk => { stderr += chunk; });
  const exited = once(child, "exit");
  try {
    const url = await Promise.race([
      once(child.stdout, "data").then(([chunk]) => String(chunk).trim()),
      exited.then(() => { throw Error("Launcher exited. " + stderr); }),
    ]);
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
    return {url, stop: async () => { child.kill(); await exited; }};
  } catch (error) { child.kill(); throw error; }
}

test("Node and Python source downloads round-trip all source files and run independently after restart", async t => {
  for (const runtime of ["node", "python"]) for (const access of [undefined, "shared"]) {
    await t.test(runtime + " " + (access ?? "visitor default"), async t => {
      const source = project(runtime, access);
      const zip = createSourceArchive(front, source);
      const all = unzipSync(zip);
      assert.deepEqual(unpackProject(zip.buffer, "作品.zip"), {html:front, bundle:source});
      const repository = zipSync(Object.fromEntries(Object.entries(source.files).map(([name, text]) => ["repository-main/" + name, strToU8(text)])));
      assert.deepEqual(unpackProject(repository.buffer, "repository.zip").bundle, source);
      assert.equal(strFromU8(all["app/README.md"]), "作品自己的说明");
      assert.match(strFromU8(all["README.md"]), runtime === "node" ? /node start\.mjs/ : /python3 start\.py/);
      assert.deepEqual(Object.keys(all).filter(path => path.startsWith("app/")).sort(), Object.keys(source.files).map(path=>"app/"+path).sort());

      const dir = await mkdtemp(join(tmpdir(), "lc-download-test-"));
      t.after(() => rm(dir, {recursive:true, force:true}));
      for (const [name, bytes] of Object.entries(all)) {
        const file = join(dir, name);
        await mkdir(dirname(file), {recursive:true});
        await writeFile(file, bytes);
      }
      let running = await start(dir, runtime);
      t.after(() => running.stop());
      async function visitor() {
        const page = await fetch(running.url);
        assert.equal(await page.text(), front);
        return page.headers.get("set-cookie").split(";")[0];
      }
      const first = await visitor(), second = await visitor();
      assert.notEqual(first, second);
      async function call(cookie, method="GET", body) {
        const response = await fetch(running.url + "/api/notes", {method, headers:{cookie, "content-type":"application/json"}, body:JSON.stringify(body)});
        return {status:response.status, json:await response.json()};
      }
      const written = await call(first,"POST",{text:"第一条"});
      assert.equal(written.status,201); assert.match(written.json.viewer,/^[a-f0-9]{64}$/);
      const reads = () => call(first).then(r=>r.json);
      assert.deepEqual(await reads(),["笔记 · 第一条"]);
      assert.deepEqual((await call(second)).json,access ? ["笔记 · 第一条"] : []);
      assert.equal((await call(first,"DELETE")).status,403);
      await Promise.all(["第二条","第三条"].map(text=>call(first,"POST",{text})));
      await running.stop(); running = await start(dir,runtime);
      assert.deepEqual((await reads()).sort(),["笔记 · 第一条","笔记 · 第二条","笔记 · 第三条"].sort());
      assert.equal((await fetch(running.url + "/app/" + (runtime === "node" ? "server.mjs" : "server.py"))).status,404);
      assert.equal((await fetch(running.url + "/data/shared.json")).status,404);
    });
  }
});

test("component downloads preserve original sources and run their compiled page with either local launcher", async t => {
  for (const runtime of ["static", "node", "python"]) {
    await t.test(runtime, async t => {
      const bundle = componentProject(runtime), html = await buildFrontend(bundle);
      const zip = createSourceArchive(html, bundle), files = unzipSync(zip);
      assert.deepEqual(unpackProject(zip.buffer, "project.zip"), {html: bundle.files["index.html"], bundle});
      assert.equal(strFromU8(files["index.html"]), html);
      assert.equal(strFromU8(files["app/index.html"]), bundle.files["index.html"]);
      if (runtime === "static") return;
      const dir = await mkdtemp(join(tmpdir(), "lc-component-launch-"));
      t.after(() => rm(dir, {recursive:true, force:true}));
      for (const [path, bytes] of Object.entries(files)) {
        await mkdir(dirname(join(dir, path)), {recursive:true});
        await writeFile(join(dir, path), bytes);
      }
      const running = await start(dir, runtime);
      t.after(() => running.stop());
      assert.equal(await (await fetch(running.url)).text(), html);
      assert.deepEqual(await (await fetch(running.url + "/api/health")).json(), {ok:true});
    });
  }
});
