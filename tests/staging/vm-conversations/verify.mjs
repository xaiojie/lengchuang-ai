// Run from the development machine through an SSH tunnel to the private test site.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { chromium, request } from "playwright-core";
import { pageText, witness } from "./fixture.mjs";

const real = process.argv.includes("--real");
const baseURL = "http://127.0.0.1:18754";
const root = process.env.LC_VM_PROOF_ROOT || "/srv/lengchuang-ai/staging/vm-acceptance-1128";
assert.match(root, /^\/srv\/lengchuang-ai\/staging\/[a-zA-Z0-9_-]+$/);
const group = randomUUID();
const report = {run: group, provider: real ? "real-deepseek" : "controlled-fixture", startedAt: new Date().toISOString()};
const log = text => console.error(new Date().toISOString(), text);
const ssh = async command => (await promisify(execFile)("ssh", [
  "-o", "BatchMode=yes", ...(process.env.LC_SSH_CONTROL_PATH ? ["-S", process.env.LC_SSH_CONTROL_PATH] : []),
  "sub2api-US", command], {maxBuffer: 256 * 1024})).stdout.trim();
const prove = async (action, id, extra = "") => {
  assert.match(id, /^[a-f0-9-]{36}$/);
  assert.ok(!extra || ["a", "b"].includes(extra));
  return JSON.parse(await ssh("LC_VM_PROOF_ROOT=" + root + " /usr/bin/python " + root + "/unit-proof.py " + action + " " + id + " " + extra));
};
async function waitFor(label, check, limit = 210_000) {
  const start = Date.now();
  while (Date.now() - start < limit) {
    const value = await check();
    if (value) return value;
    await delay(750);
  }
  throw Error("Timed out: " + label);
}
async function api(p, path, body, status = 200) {
  const res = body === undefined ? await p.ctx.get(path) : await p.ctx.post(path, {data: body});
  if (res.status() !== status) throw Error(path + " returned " + res.status());
  return status === 200 || status === 201 ? res.json() : null;
}
const pair = [];
async function send(p, phase) {
  let prompt = "进行独立项目文件操作并保留结果。VM-PROOF " + group + " " + p.label + " " + phase;
  if (real) {
    const ref = "试用-" + group.slice(0, 8) + "-" + p.label;
    prompt = p.label === "a"
      ? "做个极简摄氏转华氏网页，一个数字输入框和换算按钮，显示数值结果。页面脚注写「" + ref + "」。"
      : "做个极简阅读计划倒计时网页，输入总页数与每天读几页，显示向上取整的天数。页面脚注写「" + ref + "」。";
    const button = p.label === "a" ? "换算" : "计算天数";
    prompt += "用单文件 index.html、带标签的数字输入框和一个「" + button + "」按钮，结果用页面文字展示。本轮验收只做核心功能与源码检查。";
  }
  const result = await api(p, p.path + "/messages", {prompt, requestId: randomUUID(), provider: "deepseek", model: "deepseek-flash"});
  return result.submittedTaskId || result.task.id;
}
const summary = task => ({status: task.status, startedAt: task.startedAt, finishedAt: task.updatedAt,
  queueMs: Date.parse(task.startedAt)-Date.parse(task.createdAt), elapsedMs: Date.parse(task.updatedAt)-Date.parse(task.startedAt)});
async function settled(p, id, status = "ready") {
  let seen;
  return waitFor(p.label + " " + id + " " + status, async () => {
    const data = await api(p, p.path);
    const t = data.task?.id === id ? data.task : data.tasks.find(t => t.id === id);
    if (t && t.status !== seen) { seen = t.status; log(p.label + " " + id + " " + seen); }
    if (!t || !["ready", "failed", "cancelled", "waiting_key"].includes(t.status)) return false;
    assert.equal(t.status, status, p.label + " " + (t.detail || ""));
    return summary(t);
  }, real ? 660_000 : 210_000);
}
const sha = string => createHash("sha256").update(string).digest("hex");
async function verifyContent(p, phase) {
  const v = await api(p, p.path + "/versions");
  assert.equal(v.source, pageText(p.label, phase, group));
  assert.ok(v.bundle?.files);
  const own = witness(p.label, group);
  assert.equal(v.bundle.files[p.label + ".txt"], own);
  assert.equal(v.bundle.files[(p.label === "a" ? "b" : "a") + ".txt"], undefined);
  assert.equal(v.bundle.files["shared-name.txt"], own + (phase === "initial" ? "" : "-" + phase));
  return {version: v.versions[0].id, hash: sha(v.source)};
}
async function bothWaiting() {
  return waitFor("both Harnesses confirmed their written checkpoint", async () => {
    const signals = await prove("signals", group);
    const failure = Object.keys(signals).find(k => k.endsWith("-failed"));
    assert.ok(!failure, failure && failure + ": " + signals[failure]);
    return signals["a-restart-waiting"] && signals["b-restart-waiting"] && signals;
  });
}
async function states() {
  const data = await Promise.all(pair.map(p => prove("status", p.id)));
  for (const state of data) {
    assert.ok(state.ready?.bootId && state.running && state.memoryPeakBytes > 0 && !state.oom);
    assert.equal(state.ready.uid, 1000);
  }
  assert.notEqual(data[0].ready.bootId, data[1].ready.bootId);
  assert.notEqual(data[0].diskInode, data[1].diskInode);
  return data;
}
function overlap(rows) {
  return Math.min(...rows.map(t => Date.parse(t.finishedAt))) - Math.max(...rows.map(t => Date.parse(t.startedAt)));
}
async function liveCalculations(browser, p, job) {
  const ctx = await browser.newContext({baseURL, storageState: await p.ctx.storageState()});
  try {
    const page = await ctx.newPage();
    await page.goto("/workspace/" + p.id);
    await page.getByRole("button", {name: /预览本轮应用 V/}).last().click();
    const preview = page.frameLocator('iframe[title="网页运行预览"]');
    await preview.getByText("试用-" + group.slice(0,8) + "-" + p.label, {exact:false}).first().waitFor();
    const inputs = preview.getByRole("spinbutton");
    const cases = p.label === "a" ? [[[37],98.6],[[17],62.6]] : [[[431,29],15],[[488,23],22]];
    const results = [];
    for (const [values, expected] of cases) {
      const before = await preview.locator("body").innerText();
      for (const [index, value] of values.entries()) await inputs.nth(index).fill(String(value));
      await preview.getByRole("button", {name: /换算|转换|计算|生成计划/}).first().click();
      const number = String(expected).replace(".", "\\.") + (Number.isInteger(expected) ? "(?:\\.0+)?" : "0*");
      const pattern = new RegExp("(?<![0-9.])" + number + "(?![0-9.])");
      const displayed = await waitFor("visible computed result " + expected, async () => {
        const text = await preview.locator("body").innerText();
        return text !== before && text.match(pattern)?.[0];
      }, 8000);
      results.push({inputs: values, expected, displayed});
    }
    return {job, cases: results};
  } finally { await ctx.close(); }
}
async function initialRound() {
  const jobs = await Promise.all(pair.map(p => send(p, "initial")));
  const turns = await Promise.all(pair.map((p,i) => settled(p, jobs[i])));
  const overlapMs = overlap(turns);
  assert.ok(overlapMs > 0, "the two users' turns must actually overlap");
  report.initial = {jobs, turns, overlapMs, guests: await states()};
  if (!real) {
    const signals = await prove("signals", group);
    for (const p of pair) assert.ok(signals[p.label + "-initial-verified"], "missing positive and negative file reads for " + p.label);
    report.initial.versions = await Promise.all(pair.map(p => verifyContent(p, "initial")));
  } else {
    report.initial.usage = [];
    report.initial.previews = [];
    report.initial.versions = [];
    const browser = await chromium.launch({channel: process.env.PLAYWRIGHT_CHANNEL || "chrome"});
    try {
      for (const [i,p] of pair.entries()) {
        const v = await api(p, p.path + "/versions");
        assert.equal(v.thread.headVersionId, jobs[i]);
        assert.ok(v.source?.includes("试用-" + group.slice(0,8) + "-" + p.label));
        report.initial.versions.push({version: jobs[i], hash: sha(v.source)});
        const usage = await waitFor("metered personal inference", async () => {
          const row = (await api(p, p.path)).usage?.[jobs[i]];
          return row?.personal?.calls && !row.personal.pending && row;
        }, 20_000);
        assert.equal(usage.calls, usage.personal.calls);
        assert.equal(usage.platform, null);
        assert.ok(Number(usage.inputTokens) > 0 && Number(usage.outputTokens) > 0);
        report.initial.usage.push(usage);
        report.initial.previews.push(await liveCalculations(browser, p, jobs[i]));
      }
    } finally { await browser.close(); }
  }
}
async function restartRound() {
  const [a,b] = pair;
  const jobs = await Promise.all(pair.map(p => send(p, "restart")));
  await bothWaiting();
  const before = await states();
  assert.equal(await prove("preview", a.id), sha(pageText("a","checkpoint",group)));
  assert.equal((await api(a, a.path + "/versions")).source, pageText("a","initial",group));
  log("Both guests read their checkpoint; restarting only A.");
  const start = Date.now();
  await prove("restart", a.id);
  await waitFor("A boots with a different kernel identity", async () => {
    const s = await prove("status", a.id);
    return s.ready?.bootId && s.ready.bootId !== before[0].ready.bootId;
  }, 120_000);
  const after = await states();
  const restartMs = Date.now() - start;
  assert.notEqual(before[0].pid, after[0].pid);
  assert.equal(before[0].diskInode, after[0].diskInode);
  assert.equal(before[1].pid, after[1].pid);
  assert.equal(before[1].ready.bootId, after[1].ready.bootId);
  // This hash is from the rebooted guest, before a new message can restore a platform version.
  const recovered = await prove("preview", a.id);
  assert.equal(recovered, sha(pageText("a","checkpoint",group)));
  assert.equal((await api(b, b.path)).tasks.find(t => t.id===jobs[1]).status,"running");
  await prove("release", group);
  const interrupted = await settled(a, jobs[0], "failed");
  const resume = await send(a, "resume");
  const continued = await Promise.all([settled(a,resume), settled(b,jobs[1])]);
  const versions = await Promise.all([verifyContent(a,"resumed"),verifyContent(b,"continued")]);
  const signals = await prove("signals", group);
  assert.ok(signals["a-resume-verified"] && signals["b-restart-verified"]);
  report.restart = {jobs, resume, before, after, restartMs, recoveredCheckpointSha256: recovered,
    neighborWasRunning: true, interrupted, continued, versions, finalGuests: await states()};
  log("A recovered the disk-only checkpoint and completed a new turn; B finished its original turn.");
}
try {
  const identity = await ssh("docker inspect --format '{{.Name}}' lc-vm-proof-web && " +
    "docker exec lc-vm-proof-web node -e \"if (!new URL(process.env.DATABASE_URL).pathname.endsWith('_test') || process.env.LC_SITE_ORIGIN!=='" + baseURL + "') process.exit(1)\"");
  assert.equal(identity, "/lc-vm-proof-web");
  assert.ok(!real || process.env.DEEPSEEK_API_KEY, "real mode requires an authorized DeepSeek key");
  for (const label of ["a","b"]) {
    const ctx = await request.newContext({baseURL, extraHTTPHeaders: {Origin: baseURL}, timeout: 25000});
    const p = {ctx,label}; pair.push(p);
    await api(p, "/api/session");
    await api(p, "/api/auth/register", {email:"vm-"+label+"-"+group+"@example.invalid",password:randomUUID()},201);
    p.registered = true;
    await api(p, "/api/account/model", {provider:"deepseek",key:real ? process.env.DEEPSEEK_API_KEY : "fixture-"+label+"-"+group});
    const project=await api(p,"/api/projects/import",{title:"VM 验收 "+label,html:"<main>开始开发</main>",requestId:randomUUID()},201);
    p.id=project.id;p.path="/api/projects/"+p.id;
  }
  report.projects=pair.map(p=>p.id);
  await Promise.all([api(pair[0],pair[1].path,undefined,404),api(pair[1],pair[0].path,undefined,404)]);
  log("Two private test accounts submitted independent projects: " + group);
  await initialRound();
  if (!real) await restartRound();
  report.stoppedUsage = [];
  for (const p of pair) {
    assert.equal((await prove("stop",p.id)).ok,true);
    report.stoppedUsage.push(await prove("usage",p.id));
  }
  if (!real) {
    report.disks = [];
    for (const p of pair) {
      const disk = await prove("disk", p.id, p.label);
      assert.equal(disk.own.uid,1000);assert.equal(disk.own.gid,1000);
      assert.equal(disk.own.content,witness(p.label,group));assert.equal(disk.other,null);
      assert.equal(disk.shared.content,witness(p.label,group)+(p.label==="a" ? "-resumed" : "-continued"));
      report.disks.push(disk);
    }
  }
  report.completedAt = new Date().toISOString();
} finally {
  if (!real) await prove("release", group).catch(()=>{});
  const cleanup = await Promise.allSettled(pair.map(async p => {
    try {
      if (p.registered) await api(p, "/api/account/model", {remove:true, provider:"deepseek"});
    } finally { await p.ctx.dispose(); }
  }));
  assert.ok(cleanup.every(result => result.status === "fulfilled"), "could not clear every fixture account's model key");
}
console.log(JSON.stringify(report,null,2));
