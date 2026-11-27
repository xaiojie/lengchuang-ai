import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { chromium } from "playwright-core";

const groups = JSON.parse(await readFile(new URL("../../services/harness/models.json", import.meta.url)));
const first = groups[0];
const alt = groups[1];
const projectId = "8d5b9468-ab22-4cd0-88b7-0dfaaa31af0c";
const base = process.env.APP_BASE_URL || "http://127.0.0.1:8787";
const defaultModel = { provider:first.provider, model:first.models[0].id };
const altModel = { provider:alt.provider, model:alt.models[0].id };
const when = "2026-10-12T03:00:00.000Z";

// All networked application operations are intercepted for these interface tests,
// including generation, account-key validation and usage. The actual route still renders the UI.
async function setup(t, options = {}) {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || undefined});
  t.after(() => browser.close());
  const context = await browser.newContext({viewport:{width:1440,height:900},...options});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(60000);
  const calls = { created:[], messages:[], keys:[], details:0 };
  await page.route("**/start", route => {
    const values = new URLSearchParams(route.request().postData() || "");
    const [provider, model] = (values.get("modelChoice") || "").split(":");
    calls.created.push({prompt:values.get("prompt"), provider, model, requestId:values.get("requestId")});
    return route.fulfill({status:303,headers:{Location:"/workspace/"+projectId}});
  });
  const configured = new Set();
  let queued = true;
  let mode = defaultModel;
  await page.route("**/api/**", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const post = req.method() === "POST" ? req.postDataJSON() : null;
    const project = { id:projectId, title:"场地借用手记", updatedAt:when, ...mode };
    const thread = () => ({id: projectId, projectId, title: "默认对话", baseVersionId: null, headVersionId: "v1", publishedBaseVersionId: null, ...mode});
    const detail = () => {
      const task = {id:"j", status:queued ? "running":"ready"};
      return {project,thread:thread(),messages:[{id:"m",role:"user",content:"给排练室做借用记录。",createdAt:when}],task,tasks:queued ? [task] : []};
    };
    const ok = body => route.fulfill({json:body});
    if (path === "/api/models") return ok({default:defaultModel,groups:groups.map((group,i) => ({...group,keySource:configured.has(group.provider) ? "personal" : i === 0 ? "platform":null}))});
    if (path === "/api/session") return ok({user:{email:"studio-ui@example.invalid"}});
    if (path === "/api/projects" && !post) return ok({projects:[project]});
    if (path === "/api/projects" && post) { calls.created.push(post); return ok({project}); }
    if (path === "/api/projects/"+projectId) { calls.details++; return ok(detail()); }
    if (path === "/api/projects/"+projectId+"/threads") return ok({threads:[thread()]});
    if (path === "/api/projects/"+projectId+"/messages" && post) {
      calls.messages.push(post); queued=false; mode={provider:post.provider,model:post.model};
      return ok(detail());
    }
    if (path.endsWith("/versions")) return ok({thread:thread(),versions:[{id:"v1",label:"第一版",createdAt:when}],source:"<!doctype html><title>排练室</title><h1>今日预订</h1>",publication:null});
    if (path.endsWith("/dispatch")) return ok({state:"active",canLaunch:false});
    if (path === "/api/account/model" && post) {
      calls.keys.push(post);
      if (post.provider) configured.add(post.provider);
      if (post.remove) configured.delete(post.remove);
      return ok({saved:true});
    }
    if (path === "/api/account/model") return ok({account:{id:"a",email:"studio-ui@example.invalid",createdAt:when,displayName:"阿禾",keyProviders:[...configured]},counts:{projects:1,published:0,bytes:20}});
    if (path === "/api/account/usage") {
      const next = url.searchParams.has("cursor");
      return ok({usage:[{id:next?"u2":"u1",projectId,projectTitle:project.title,...altModel,keySource:"personal",status:next?"failure":"success",
        failureKind:next?"rate_limit":null,upstreamStatus:next?429:null,inputTokens:next?null:135,outputTokens:next?0:null,createdAt:when}],nextCursor:next?null:"more"});
    }
    return route.fulfill({status:404,json:{error:"Unknown fixture route"}});
  });
  return {page,calls};
}
const encoded = selection => selection.provider+":"+selection.model;

test("classic landing keeps its centred brief, orbit, twelve gallery cases and coffee workbench", async t => {
  const {page,calls} = await setup(t);
  await page.goto(base);
  await page.getByRole("heading",{name:/把想法，\s*做成网页。/}).waitFor();
  const geometry = await page.locator("#create").evaluate(el => ({mid:el.getBoundingClientRect().x+el.getBoundingClientRect().width/2,viewport:innerWidth,overflow:document.documentElement.scrollWidth}));
  assert.ok(Math.abs(geometry.mid-geometry.viewport/2) < 2);
  assert.equal(geometry.overflow,geometry.viewport);
  assert.ok(await page.locator(".mk-orbit .mk-orbit-flight").count() > 12);
  await page.locator("#workbench .mk-chapter").evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  await page.waitForFunction(() => document.querySelector("#workbench .mk-chapter")?.dataset.entered === "true");
  await page.getByRole("button",{name:"加张集点卡"}).click();
  await page.getByRole("button",{name:"还原菜单"}).waitFor();
  assert.equal(await page.locator(".mk-cases__item").count(),9);
  await page.getByRole("button",{name:"查看全部案例"}).click();
  assert.equal(await page.locator(".mk-cases__item").count(),12);
  await page.getByRole("button",{name:"查看声形耳机配置器案例"}).click();
  await page.getByRole("dialog").waitFor();
  await page.getByRole("button",{name:"用这个想法开始"}).click();
  await page.waitForFunction(() => document.activeElement?.id === "lc-prompt");
  assert.match(await page.getByLabel("描述你想创建的网页").inputValue(),/耳机/);
  const order = await page.locator("main section[id]").evaluateAll(items=>items.map(el=>el.id));
  assert.deepEqual(order,["how","cases","workbench","services","about","tutorials","pricing"]);
  await page.getByLabel("生成模型").selectOption(encoded(altModel));
  assert.equal(await page.locator('input[name="provider"]').inputValue(),altModel.provider);
  assert.match(await page.locator(".model-readiness").first().textContent(),/配置密钥/);
  await page.goto(base+"/login");
  await page.getByRole("link",{name:"返回首页"}).click();
  await page.waitForFunction(expected => document.querySelector('select[name="modelChoice"]')?.value === expected, encoded(altModel));
  assert.match(await page.getByLabel("描述你想创建的网页").inputValue(),/耳机/);
  await page.getByRole("button",{name:"开始创作"}).click();
  await page.waitForURL("**/workspace/"+projectId);
  assert.equal(calls.created[0].provider,altModel.provider);
  assert.equal(calls.created[0].model,altModel.model);
});

test("mobile reduced-motion layout retains original guides, static orbits and workspace navigation", async t => {
  const {page} = await setup(t,{viewport:{width:390,height:844},reducedMotion:"reduce",hasTouch:true,isMobile:true});
  await page.goto(base);
  await page.getByRole("button",{name:"打开导航"}).click();
  await page.getByRole("navigation",{name:"主导航"}).getByRole("link",{name:"教程"}).click();
  const guide=page.locator("#tutorials summary").nth(1);
  await guide.click();
  assert.equal(await guide.evaluate(el=>el.parentElement.open),true);
  await page.getByRole("button",{name:"加张集点卡"}).click();
  await page.getByRole("button",{name:"还原菜单"}).waitFor();
  const layout=await page.evaluate(()=>({
    width:innerWidth,actual:document.documentElement.scrollWidth,
    animated:document.querySelectorAll(".mk-chapter[data-entered]").length,
    orbit:getComputedStyle(document.querySelector(".mk-orbit-motion")).animationName,
  }));
  assert.equal(layout.actual,layout.width); assert.equal(layout.animated,0); assert.equal(layout.orbit,"none");
  await page.goto(base+"/workspace");
  await page.getByRole("button",{name:"打开工作台导航"}).click();
  await page.getByRole("link",{name:"项目列表",exact:true}).click();
  await page.getByRole("heading",{name:"我的项目"}).waitFor();
});

test("workspace keeps a draft model during polling and shows actual project usage", async t => {
  const {page,calls} = await setup(t);
  await page.goto(base+"/workspace/"+projectId);
  const picker = page.getByLabel("下一轮模型");
  await picker.waitFor(); await picker.selectOption(encoded(altModel));
  await page.getByLabel("补充需求").fill("增加归还日期");
  await page.waitForResponse(response => new URL(response.url()).pathname === "/api/projects/"+projectId);
  assert.ok(calls.details >= 2);
  assert.equal(await picker.inputValue(), encoded(altModel));
  assert.equal(await page.getByLabel("补充需求").inputValue(),"增加归还日期");
  assert.equal(calls.messages.length,0);
  await Promise.all([page.waitForResponse(response => new URL(response.url()).pathname.endsWith("/messages")),
    page.getByRole("button",{name:"发送",exact:true}).click()]);
  assert.deepEqual([calls.messages[0].provider,calls.messages[0].model],[altModel.provider,altModel.model]);
  await page.getByRole("button",{name:"运行状态"}).click();
  await page.getByRole("heading",{name:"本对话调用记录"}).waitFor();
  await page.getByText("135",{exact:true}).waitFor();
  assert.equal(await page.locator(".usage-tokens").first().innerText(),"输入 135\n输出 未知");
  await page.getByRole("button",{name:"更多记录"}).click();
  await page.getByText("失败",{exact:true}).waitFor();
  await page.getByText("供应商限流 · HTTP 429",{exact:true}).waitFor();
  assert.equal(await page.locator(".usage-tokens").last().innerText(),"输入 未知\n输出 0");
});

test("workspace creates with the chosen model and account settings isolate vendor keys", async t => {
  const {page,calls} = await setup(t);
  await page.goto(base+"/workspace");
  await page.getByRole("button",{name:"做一个公司官网"}).click();
  await page.getByLabel("生成模型").selectOption(encoded(altModel));
  await page.getByRole("button",{name:"开始创作"}).click();
  await page.waitForURL("**/workspace/"+projectId);
  assert.deepEqual([calls.created[0].provider,calls.created[0].model],[altModel.provider,altModel.model]);
  await page.goto(base+"/workspace?view=profile#keys");
  await page.getByRole("button",{name:new RegExp(alt.name+".*未设置")}).click();
  await page.getByLabel(alt.name+" API Key").fill("fixture-key-value");
  await page.getByRole("button",{name:"验证并保存"}).click();
  await page.getByText(alt.name+" 个人密钥已保存。").waitFor();
  assert.deepEqual(calls.keys[0],{provider:altModel.provider,key:"fixture-key-value"});
  await page.getByRole("button",{name:"移除个人密钥"}).click();
  await page.getByText(alt.name+" 个人密钥已移除。").waitFor();
  assert.deepEqual(calls.keys[1],{remove:altModel.provider});
  await Promise.all([
    page.waitForRequest(request => {
      const url = new URL(request.url());
      return url.pathname === "/api/account/usage" && url.searchParams.get("projectId") === projectId;
    }),
    page.getByLabel("按项目查看用量").selectOption(projectId),
  ]);
  await page.getByRole("heading",{name:"本项目调用记录"}).waitFor();
});

test("native start form preserves an alternate model choice before hydration", async t => {
  const {page} = await setup(t,{javaScriptEnabled:false});
  await page.route("**/start",route => route.fulfill({contentType:"text/html",body:"<p>已接收测试表单</p>"}));
  await page.goto(base);
  await page.getByLabel("描述你想创建的网页").fill("做一张排练表");
  await page.getByLabel("生成模型").selectOption(encoded(altModel));
  const sent=page.waitForRequest(request => new URL(request.url()).pathname === "/start");
  await page.getByRole("button",{name:"开始创作"}).click();
  const body = new URLSearchParams((await sent).postData());
  assert.equal(body.get("modelChoice"),encoded(altModel));
  assert.equal(body.get("prompt"),"做一张排练表");
});

test("classic workspace retains its collapsible left navigation, split editor and mobile panel switch", async t => {
  const {page} = await setup(t);
  await page.goto(base+"/workspace");
  await page.getByRole("heading",{name:"想做什么？说一句话就行"}).waitFor();
  const side = page.getByRole("complementary",{name:"工作台导航"});
  const initial = await side.boundingBox();
  await page.getByRole("button",{name:"收起侧栏"}).click();
  await page.waitForFunction(() => document.querySelector(".ws-app").classList.contains("is-collapsed"));
  assert.ok((await side.boundingBox()).width < initial.width);
  await page.getByRole("button",{name:"展开侧栏"}).click();
  await page.goto(base+"/workspace/"+projectId);
  await page.getByLabel("下一轮模型").waitFor();
  const chat = await page.getByRole("region",{name:"项目对话"}).boundingBox();
  const preview = await page.getByRole("region",{name:"项目工具"}).boundingBox();
  const rail = await page.getByRole("navigation",{name:"项目面板"}).boundingBox();
  assert.ok(chat.x >= initial.width - 1 && preview.x >= chat.x+chat.width-1);
  assert.ok(rail.x > preview.x && rail.width < 60 && rail.height > 350);
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("button",{name:"预览与工具"}).click();
  await page.getByRole("button",{name:"返回项目对话"}).click();
  await page.getByLabel("补充需求").waitFor();
});
