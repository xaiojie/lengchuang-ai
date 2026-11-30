// Run after npm run build: node --import ./scripts/runtime-env.mjs tests/staging/component-standalone.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { componentProject } from "../fixtures/component-project.mjs";
import { createSourceArchive, unpackProject } from "../../components/studio/source-archive.ts";

const db = new URL(process.env.TEST_DATABASE_URL);
assert.match(db.pathname, /^\/[A-Za-z0-9_]+_test$/);
const stage = await mkdtemp(join(tmpdir(), "lc-component-standalone-"));
let site, browser;
try {
  // Next loads env files from its working directory. The fixture must see only its supplied test configuration.
  await cp(".next/standalone", stage, {recursive: true, filter: path => !/^(?:\.env|\.dev\.vars)(?:\.|$)/.test(basename(path))});
  await cp(".next/static", join(stage, ".next/static"), {recursive: true});
  await cp("public", join(stage, "public"), {recursive: true});
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port, origin = "http://127.0.0.1:" + port;
  await new Promise(resolve => listener.close(resolve));
  site = spawn(process.execPath, ["server.js"], {cwd: stage, stdio: ["ignore", "ignore", "pipe"], env: {
    PATH: process.env.PATH, HOME: stage, HOSTNAME:"127.0.0.1", PORT:String(port), NODE_ENV:"production",
    NEXT_TELEMETRY_DISABLED:"1", DATABASE_URL: db.href, LC_SITE_ORIGIN:origin,
  }});
  let stderr = "";
  site.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-5000); });
  for (let i = 0; i < 80; i++) {
    if (site.exitCode !== null) throw Error("Standalone exited " + stderr);
    try { if ((await fetch(origin + "/api/models")).ok) break; } catch { /* starting */ }
    await delay(150);
  }
  browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || (process.platform === "darwin" ? "chrome" : undefined),
    executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH, headless:true});
  const context = await browser.newContext();
  const api = async (path, data, expected = 200) => {
    const response = data ? await context.request.post(origin + path, {data,headers:{Origin:origin}}) : await context.request.get(origin + path);
    assert.equal(response.status(), expected, path + " " + (await response.text()).slice(0, 300) + " " + stderr.slice(-500));
    return response.json();
  };
  const bundle = componentProject(), requestId = crypto.randomUUID();
  const project = await api("/api/projects/import", {title:"组件独立构建验收", requestId, bundle}, 201);
  const path = "/api/projects/" + project.id + "/versions";
  const first = await api(path), page = await context.newPage();
  assert.deepEqual(first.bundle, bundle);
  assert.match(first.source, /已记录/);
  const zip = createSourceArchive(first.source, first.bundle);
  assert.deepEqual(unpackProject(zip.buffer, "app.zip").bundle, bundle);
  const publish = async (version, last) => (await api(path, {action:"publish",version,basePublishedVersionId:last})).url;
  const publicUrl = await publish(first.thread.headVersionId, null);
  async function see(label) {
    await page.goto(origin + publicUrl);
    const frame = page.frameLocator("iframe");
    await frame.getByText(label + " 0", {exact:true}).waitFor();
    await frame.getByRole("button", {name:"增加"}).click();
    await frame.getByText(label + " 1", {exact:true}).waitFor();
  }
  await see("已记录");
  const next = structuredClone(bundle);
  next.files["src/text.ts"] = 'export const label: string = "第二版";';
  const {html} = await api(path,{action:"compile",bundle:next});
  const second = (await api(path, {action:"save",base:first.thread.headVersionId,html:next.files["index.html"],bundle:next})).version;
  const secondDraft = await api(path);
  assert.equal(secondDraft.source,html);
  assert.deepEqual(secondDraft.bundle,next);
  assert.deepEqual((await api(path + "?version=" + first.thread.headVersionId)).bundle,bundle);
  assert.equal(await publish(second, first.thread.headVersionId),publicUrl);
  await see("第二版");
  const restored = (await api(path, {action:"restore",version:first.thread.headVersionId,base:second})).version;
  const last = await api(path);
  assert.equal(last.source,first.source);
  assert.deepEqual(last.bundle,bundle);
  assert.equal(await publish(restored, second),publicUrl);
  await see("已记录");
  console.log("Standalone HTTP + MySQL + Chrome: import, edit, fixed URL republish, restore, ZIP all passed",Buffer.byteLength(first.source),"bytes");
} finally {
  await browser?.close();
  if (site && site.exitCode === null && site.signalCode === null) {
    const exited = once(site, "exit");
    site.kill();
    await exited;
  }
  await rm(stage, {recursive:true,force:true});
}
