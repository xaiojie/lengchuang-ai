import assert from "node:assert/strict";
import test from "node:test";
import { MAX_FILE_EVENTS, MAX_PLAN_STEPS, sanitizeActivity } from "../../shared/job-activity.mjs";

test("public plans and relative source actions are bounded and have an allowlisted shape", () => {
  const step = { text:"实现客户名单", status:"active", scratchpad:"private" };
  const event = { id:3, path:"server/routes.py",kind:"edit",status:"running",arguments:{},output:"private" };
  const input = { revision:8,plan:[step,...["/srv/private", "输出 Bearer example", "line\nbreak"].map(text=>({...step,text}))],
    events:[event, {...event,status:"failed"}, ...["/private/foo.py",".env","../session.js","access-token.json"].map(path=>({...event,id:4,path}))] };
  assert.deepEqual(sanitizeActivity(input),{revision:8,plan:[{text:step.text,status:step.status}],
    events:[{id:3,path:event.path,kind:"edit",status:"failed"}]});
  assert.equal(sanitizeActivity({revision:-2,plan:[],events:[]}),null);
  assert.equal(sanitizeActivity({revision:1,plan:[],events:null}),null);
  const many = sanitizeActivity({ revision:300,plan:Array(25).fill(step),
    events:Array.from({length:100},(_,id)=>({...event,id})) });
  assert.equal(many.plan.length,MAX_PLAN_STEPS);
  assert.equal(many.events.length,MAX_FILE_EVENTS);
  assert.equal(many.events[0].id,100-MAX_FILE_EVENTS);
});

test("public browser evidence separates widths and revisions and keeps only bounded counts and reasons", () => {
  const base = { kind: "browser", viewport: "desktop", status: "done", code: "ok", passed: 20, total: 20 };
  const older = { id: 10, ...base, current: false };
  const failure = { id: 14, kind: "browser", viewport: "mobile", status: "failed", code: "browser", passed: 4, total: 8, reason: "overflow", current: true };
  const unavailable = { id: 15, kind: "browser", viewport: "desktop", status: "failed", code: "unavailable", current: true };
  const raw = { path: "form.html", line: 42, url: "https://private.invalid", target: "保存", value: "虚构客户", steps: ["fixture"], digest: "private" };
  const activity = sanitizeActivity({ revision: 19, plan: [], events: [], checks: [
    { ...failure, ...raw }, { ...older, ...raw }, { ...unavailable, ...raw },
    { id: 20, ...base, passed: 19 }, { id: 21, ...base, total: 21, passed: 21 }, { id: 22, ...base, viewport: "wide" },
    { ...failure, id: 23, passed: 8 }, { ...failure, id: 24, reason: "private text" }, { id: 25, ...base, reason: "assertion" },
  ] });
  assert.deepEqual(activity.checks, [older, failure, unavailable]);
});

test("source hints, browser and API diagnostics, model reasoning and tool text never enter public checks", async () => {
  const { sanitizeActivity } = await import("../../shared/job-activity.mjs");
  const privateData = { hint: "private-source-line", diagnostic: "private-test-body", reasoning_content: "private-thought", toolOutput: "private-call" };
  const checks = [
    { id: 1, kind: "source", status: "failed", code: "syntax", path: "index.html", line: 4 },
    { id: 2, kind: "api", status: "failed", code: "cases", passed: 0, total: 1 },
    { id: 3, kind: "browser", status: "failed", code: "browser", viewport: "mobile", reason: "overflow", passed: 0, total: 1 },
  ];
  const clean = { revision: 1, plan: [], events: [], checks };
  assert.deepEqual(sanitizeActivity({ ...clean, ...privateData, checks: checks.map(c => ({ ...c, ...privateData })) }), clean);
});

test("a full plan allows one fixed delivery step without extending author-controlled text", () => {
  const steps = Array.from({length:MAX_PLAN_STEPS}, (_,i) => ({text:"原始步骤" + i,status:"pending"}));
  const clean = extra => sanitizeActivity({revision:1,events:[],plan:[...steps,...extra]}).plan;
  for (const final of [{text:"构建源码并生成预览",status:"done"},{text:"核对尚未通过的检查",status:"pending"}]) {
    assert.deepEqual(clean([{...final,raw:"private"}]), [...steps,final]);
  }
  assert.deepEqual(clean([{text:"任意额外事项",status:"done"}]), steps);
  assert.deepEqual(clean([{text:"核对尚未通过的检查",status:"done"}]), steps);
  assert.deepEqual(clean([{text:"构建源码并生成预览",status:"done"},...steps]), steps);
});
