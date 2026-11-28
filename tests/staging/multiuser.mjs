// Run through the loopback SSH tunnel to the dedicated staging stack.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { strFromU8, unzipSync } from "fflate";
import { chromium } from "playwright-core";
import { openTool } from "../workspace-controls.mjs";

const host = "sub2api-US";
const gate = "/srv/lengchuang-ai/staging/multiuser/fixture/signals/release";
const origin = "http://127.0.0.1:18754";
const ssh = (command) => promisify(execFile)("ssh", ["-o", "BatchMode=yes", host, command]);
const stage = await ssh("docker inspect --format '{{.Config.Image}}' lc-multiuser-stage-web");
assert.match(stage.stdout.trim(), /^lengchuang-stage-web:/);
await ssh("if test -f " + gate + "; then mv " + gate + " " + gate + ".previous; fi");

const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
const accountants = await Promise.all(
  ["a", "b"].map(async (label) => ({
    label,
    context: await browser.newContext({ baseURL: origin, viewport: { width: 1440, height: 960 } }),
  })),
);
const plans = [];
const group = randomUUID();
const action = async (ctx, path, body, expected = 200) => {
  const response =
    body === undefined
      ? await ctx.request.get(path)
      : await ctx.request.post(path, {
          data: body,
          headers: { Origin: origin },
        });
  assert.equal(response.status(), expected, path + " returned " + response.status());
  return response.json();
};
async function until(label, check, timeout = 360_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(900);
  }
  throw Error(label + " timed out");
}
const panel = (page, name) => page.getByRole("button", { name, exact: true }).last();
async function publish(page) {
  await openTool(page, "发布");
  await page.getByRole("button", { name: /试跑并(重新)?发布/ }).click();
}
const published = (page) => page.getByText("已发布，可以打开或复制作品链接。").waitFor();
try {
  for (const { label, context } of accountants) {
    await action(context, "/api/session");
    for (let index = 0; index < 2; index++) {
      const project = await action(
        context,
        "/api/projects/import",
        {
          title: "并发验收 " + label + index,
          html: "<main>起始稿 " + label + index + "</main>",
          requestId: randomUUID(),
        },
        201,
      );
      const path = "/api/projects/" + project.id;
      if (index === 0) {
        await action(
          context,
          "/api/auth/register",
          {
            email: label + "-" + group + "@example.invalid",
            password: randomUUID(),
          },
          201,
        );
        await action(context, "/api/account/model", {
          provider: "deepseek",
          key: "fixture-" + label + "-" + group,
        });
      }
      const initial = await action(context, path + "/versions");
      const branch = await action(
        context,
        path + "/threads",
        {
          title: "备选稿",
          baseVersionId: initial.thread.headVersionId,
          requestId: randomUUID(),
        },
        201,
      );
      for (const thread of [project.id, branch.thread.id])
        plans.push({
          label,
          context,
          project: project.id,
          thread,
          root: path,
          query: "?thread=" + thread,
          marker: "lc-fixture-" + label + "-" + randomUUID(),
        });
    }
  }
  await Promise.all(
    plans.map(async (p) => {
      const body = { prompt: "制作便签网页，标题使用 " + p.marker, requestId: randomUUID() };
      const path = p.root + "/messages" + p.query;
      const [first, retry] = await Promise.all([action(p.context, path, body), action(p.context, path, body)]);
      assert.equal(first.task.id, retry.task.id);
      p.job = first.task.id;
    }),
  );
  const snapshot = () => Promise.all(plans.map((p) => action(p.context, p.root + p.query)));
  await until("two occupied places and six in queue", async () => {
    const states = await snapshot();
    const running = states.flatMap((d, i) => (d.task.status === "running" ? [plans[i].label] : []));
    return (
      new Set(running).size === 2 &&
      states.filter((d) => d.task.status === "queued" && d.task.queuePosition > 0).length === 6
    );
  });
  console.log(
    "Two accounts each received one of two places, six tasks queued. Duplicate clicks reused eight job IDs.",
  );
  // Stop and start the private web process while work is in progress. No tab polls dispatch.
  await ssh("docker restart lc-multiuser-stage-web >/dev/null");
  await ssh("touch " + gate);
  await until("eight durable versions", async () => {
    const states = await snapshot();
    const failed = states.filter((d) => ["cancelled", "failed", "waiting_key"].includes(d.task.status));
    assert.deepEqual(
      failed.map((d) => ({ status: d.task.status, detail: d.task.detail })),
      [],
    );
    return states.every((d) => d.task.status === "ready");
  });
  for (const p of plans) {
    const data = await action(p.context, p.root + "/versions" + p.query);
    assert.ok(data.source?.includes("<h1>" + p.marker + "</h1>"), "wrong branch result");
    assert.equal(data.thread.headVersionId, p.job);
    const usage = await action(p.context, "/api/account/usage?projectId=" + p.project + "&thread=" + p.thread);
    const mine = usage.usage.filter((row) => row.jobId === p.job);
    assert.equal(mine.length, 2, "one write tool call plus its follow-up");
    assert.ok(
      mine.every(
        (row) =>
          row.threadId === p.thread &&
          row.keySource === "personal" &&
          row.status === "success" &&
          row.inputTokens === 12,
      ),
    );
  }
  console.log(
    "Eight official Harness results and sixteen simulated inference calls matched their tasks after the web restart.",
  );
  const [first, second] = plans;
  const intruder = accountants[1].context;
  for (const [path, body] of [
    [first.root + first.query],
    [first.root + "/versions" + first.query],
    ["/api/runner/" + first.project + "/preview" + first.query],
    ["/api/runner/" + first.project + "/launch" + first.query, {}],
    ["/api/account/usage?projectId=" + first.project],
  ])
    await action(intruder, path, body, 404);
  const a = await first.context.newPage(),
    b = await second.context.newPage();
  await Promise.all([
    a.goto("/workspace/" + first.project + first.query),
    b.goto("/workspace/" + second.project + second.query),
  ]);
  for (const [page, p] of [
    [a, first],
    [b, second],
  ]) {
    await openTool(page, "应用预览");
    await page.frameLocator('iframe[title="网页运行预览"]').getByRole("heading", { name: p.marker }).waitFor();
  }
  await publish(a);
  await published(a);
  const visitor = await browser.newContext({ baseURL: origin });
  const page = await visitor.newPage(),
    publicPath = origin + "/p/" + first.project;
  await page.goto(publicPath);
  const frame = page.frameLocator('iframe[title="已发布的网页"]');
  await frame.getByRole("heading", { name: first.marker }).waitFor();
  await frame.getByLabel("便签").fill("保留这条验收便签");
  await frame.getByRole("button", { name: "保存" }).click();
  await page.waitForFunction(() =>
    Object.keys(localStorage).some(
      (k) => k.startsWith("lc-published-app:") && localStorage[k].includes("保留这条验收便签"),
    ),
  );
  await publish(b);
  const review = b.getByRole("region", { name: "版本对比" });
  await review.frameLocator("iframe").getByRole("heading", { name: second.marker }).waitFor();
  await review.getByRole("button", { name: "预览线上版本" }).click();
  await review.frameLocator("iframe").getByRole("heading", { name: first.marker }).waitFor();
  await review.getByRole("button", { name: "重新应用并发布" }).click();
  await published(b);
  await page.reload();
  await frame.getByRole("heading", { name: second.marker }).waitFor();
  assert.equal(await frame.locator("output").textContent(), "保留这条验收便签");
  await panel(b, "源码").click();
  const downloading = b.waitForEvent("download");
  await b.getByRole("button", { name: "下载源码" }).click();
  const archive = unzipSync(await readFile(await (await downloading).path()));
  const html = strFromU8(archive["index.html"]);
  assert.equal(html, (await action(second.context, second.root + "/versions" + second.query)).source);
  const folder = await mkdtemp(join(tmpdir(), "lc-test-export-"));
  try {
    const index = join(folder, "index.html");
    await writeFile(index, html);
    const offline = await browser.newContext({ offline: true });
    const independent = await offline.newPage();
    await independent.goto(pathToFileURL(index).href);
    await independent.getByRole("heading", { name: second.marker }).waitFor();
    await independent.getByLabel("便签").fill("离线输入");
    await independent.getByRole("button", { name: "保存" }).click();
    await independent.reload();
    assert.equal(await independent.locator("output").textContent(), "离线输入");
    await offline.close();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  // Reapply the first immutable version (the previous public release) from its own branch.
  await a.reload();
  await publish(a);
  await a.getByRole("button", { name: "重新应用并发布" }).click();
  await published(a);
  await page.reload();
  await frame.getByRole("heading", { name: first.marker }).waitFor();
  assert.equal(page.url(), publicPath);
  assert.equal(await frame.locator("output").textContent(), "保留这条验收便签");
  console.log(
    "Private routes rejected the other account. Real browser preview, publish, conflict review, stable data, rollback and matching source ZIP passed.",
  );
  const pair = [first, plans.find(plan => plan.label === "b")];
  await ssh("mv " + gate + " " + gate + ".previous");
  for (const p of pair) {
    p.restartMarker = "lc-fixture-" + p.label + "-" + randomUUID();
    const task = await action(p.context, p.root + "/messages" + p.query, {
      prompt: "生成新的页面 " + p.restartMarker,
      requestId: randomUUID(),
    });
    p.restartJob = task.submittedTaskId;
    assert.ok(p.restartJob);
  }
  // These markers are emitted only when the isolated unit is waiting on its model.
  await until("both inference connections in flight", async () => {
    const { stdout } = await ssh("docker logs --tail 150 lc-multiuser-stage-web 2>&1 | grep -F 'fixture.awaiting' || true");
    return pair.every(p => stdout.includes(p.restartMarker));
  }, 120_000);
  assert.match(first.thread, /^[a-f0-9-]{36}$/);
  await ssh("docker restart -t 2 lc-unit-stagemulti-" + first.thread + " >/dev/null");
  await ssh("touch " + gate);
  await until("one interrupted task and an independent completed task", async () => {
    const [left, right] = await Promise.all(pair.map(p => action(p.context, p.root + p.query)));
    return left.task.status === "failed" && right.task.status === "ready";
  });
  for (const [index, p] of pair.entries()) {
    const result = await action(p.context, p.root + "/versions" + p.query);
    assert.ok(result.source.includes(index === 0 ? p.marker : p.restartMarker));
    const usage = await action(p.context, "/api/account/usage?projectId=" + p.project + "&thread=" + p.thread);
    const rows = usage.usage.filter(row => row.jobId === p.restartJob);
    assert.equal(rows.length, index === 0 ? 1 : 2);
    assert.ok(rows.every(row => row.status === (index === 0 ? "failure" : "success")));
  }
  console.log("Restarting one active unit preserved the last draft, recorded one interrupted model call and allowed the other owner's project to finish.");
  if (process.env.LC_STAGE_ROLLBACK_PROBE === "1") {
    // The standby is the prior thread-aware binary with the same private test configuration.
    const before = await action(first.context, first.root + "/threads");
    const writable = plans.at(-1);
    const versionsPath = writable.root + "/versions" + writable.query;
    const base = (await action(writable.context, versionsPath)).thread.headVersionId;
    const edit = { action: "save", base, html: "<h1>旧版服务写入的草稿 " + group + "</h1>" };
    const lateEdit = { ...edit, html: "<h1>另一标签页的改动 " + group + "</h1>" };
    const webReady = async () => (await first.context.request.get("/api/models")).status() === 200;
    let saved, retained;
    await ssh("docker stop lc-multiuser-stage-web >/dev/null");
    try {
      await ssh("docker start lc-multiuser-stage-fallback >/dev/null");
      await until("previous version listening", webReady, 30_000);
      const older = await action(first.context, first.root + "/threads");
      assert.deepEqual(older.threads.map(t => t.id).sort(), before.threads.map(t => t.id).sort());
      assert.ok((await action(first.context, first.root + "/versions" + first.query)).source.includes(first.marker));
      saved = (await action(writable.context, versionsPath, edit)).version;
      retained = (await action(writable.context, versionsPath, lateEdit, 409)).retainedVersionId;
      assert.ok(saved && retained && saved !== retained);
      await page.reload();
      assert.equal(await frame.locator("output").textContent(), "保留这条验收便签");
    } finally {
      await ssh("docker stop lc-multiuser-stage-fallback >/dev/null && docker start lc-multiuser-stage-web >/dev/null");
    }
    await until("candidate listening again", webReady, 30_000);
    const recovered = await action(writable.context, versionsPath);
    assert.equal(recovered.thread.headVersionId, saved);
    assert.equal(recovered.source, edit.html);
    assert.equal((await action(writable.context, versionsPath, lateEdit, 409)).retainedVersionId, retained);
    assert.equal((await action(writable.context, versionsPath + "&version=" + retained)).source, lateEdit.html);
    await page.reload();
    await frame.getByRole("heading", { name: first.marker }).waitFor();
    console.log("Verified writable web rollback and return: both branches, both edits (including the retained conflict), the public URL and its data survived.");
  }
} finally {
  await ssh("touch " + gate).catch(() => {});
  await browser.close();
}
