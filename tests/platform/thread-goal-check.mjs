import assert from "node:assert/strict";
import {setTimeout as sleep} from "node:timers/promises";

export async function threadGoalCheck(t, fixture) {
  const deliveries = [];
  const {call, db} = await fixture(t, {outboundService: async request => {
    assert.ok(request.url.endsWith("/__lingchuang/handoff"));
    deliveries.push(await request.json());
    return Response.json({status: "accepted", sessionId: "simulated-goal-generator"});
  }});
  const first = {prompt: " 做一个小店客户登记工具，支持保存和查找。\n", requestId: "goal-first"};
  const {data, cookie} = await call("/api/projects", {body: first, status: 201});
  const id = data.project.id, project = "/api/projects/" + id, goalPath = project + "/goal?thread=" + id;
  const initial = {revision: 0, objective: first.prompt, criteria: []};
  assert.deepEqual((await call(project, {cookie})).data.goal, initial);
  assert.deepEqual((await call(goalPath, {cookie})).data.goal, initial);
  const other = (await call("/api/session")).cookie;
  await call(goalPath, {cookie: other, status: 404});
  await call(goalPath, {cookie: other, body: initial, status: 404});
  await call(project + "/goal?thread=" + crypto.randomUUID(), {cookie, status: 404});
  const edit = {revision: 0, objective: "管理客户及跟进", criteria: ["按状态筛选", "刷新后能看到保存的客户"]};
  const pinned = {...edit, revision: 1};
  assert.deepEqual((await call(goalPath, {cookie, body: edit})).data.goal, pinned);
  assert.deepEqual((await call(goalPath, {cookie, body: edit})).data.goal, pinned);
  await call(goalPath, {cookie, body: {...edit, objective: "过时编辑"}, status: 409});
  await call(goalPath, {cookie, body: {...pinned, criteria: ["两条\n条件"]}, status: 400});
  await call(goalPath, {cookie, body: {...pinned, criteria: Array(13).fill("要求")}, status: 400});
  const followup = {prompt: "在列表旁加筛选。", requestId: "goal-next"};
  const sent = await call(project + "/messages", {cookie, body: followup});
  const revised = {objective: "加入提醒", criteria: [], revision: 2};
  await call(goalPath, {cookie, body: {...revised, revision: 1}});
  const replay = await call(project + "/messages", {cookie, body: followup});
  assert.equal(sent.data.submittedTaskId, replay.data.submittedTaskId);
  assert.deepEqual(replay.data.goal, revised);
  assert.deepEqual(replay.data.messages.map(item => item.content), [first.prompt, followup.prompt]);
  const jobs = await db.prepare("SELECT goal_snapshot AS goal FROM jobs WHERE project_id=? ORDER BY seq").bind(id).all();
  assert.deepEqual(jobs.results.map(row => JSON.parse(row.goal)), [initial, pinned]);

  const branch = (await call(project + "/threads", {cookie, body: {title: "独立分支", baseVersionId: null, requestId: "goal-branch"}, status: 201})).data.thread.id;
  const q = "?thread=" + branch;
  assert.deepEqual((await call(project + "/goal" + q, {cookie})).data.goal, {objective: "", criteria: [], revision: 0});
  const third = {prompt: "整理库存", requestId: "goal-inventory"};
  await call(project + "/messages" + q, {cookie, body: third});
  // Simulate data created before goal snapshots existed. Its own first message stays
  // available as a default without retroactively assigning a goal to its queued job.
  await db.prepare("UPDATE project_threads SET goal_spec=NULL WHERE id=?").bind(branch).run();
  await db.prepare("UPDATE jobs SET goal_snapshot=NULL WHERE thread_id=?").bind(branch).run();
  assert.deepEqual((await call(project + "/goal" + q, {cookie})).data.goal, {revision: 0, objective: third.prompt, criteria: []});
  assert.deepEqual((await call(goalPath, {cookie})).data.goal, revised);

  process.env.DSH_ORIGIN_TEMPLATE = "https://{projectId}.runner.example";
  process.env.DSH_PROJECT_SECRET = "goal-fixture-only".repeat(3);
  // Handoffs reserve slots and persist acknowledgements across multiple MySQL
  // round trips. A remote test DB can take several seconds per reservation.
  const finish = Date.now() + 60_000;
  while (deliveries.length < 3 && Date.now() < finish) {
    await call("/api/runner/" + id + "/dispatch", {cookie, body: {}});
    await sleep(30);
  }
  assert.equal(deliveries.length, 3);
  assert.deepEqual(deliveries.find(item => item.prompt === first.prompt)?.goal, initial);
  assert.deepEqual(deliveries.find(item => item.prompt === followup.prompt)?.goal, pinned);
  const legacy = deliveries.find(item => item.prompt === third.prompt);
  assert.equal(legacy?.projectId, branch);
  assert.equal(Object.hasOwn(legacy, "goal"), false);
}
