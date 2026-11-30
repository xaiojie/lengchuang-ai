import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { chooseModel, modelPicker } from "../workspace-controls.mjs";

const catalog = JSON.parse(await readFile(new URL("../../services/harness/models.json", import.meta.url)));
const groups = catalog.filter(g => ["deepseek","openai"].includes(g.provider)).map(g => ({
  ...g, models: g.models.filter(m => g.provider === "deepseek" || /^gpt-6\.[12]-/.test(m.id)),
}));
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
    calls.created.push({prompt:values.get("prompt"), provider, model, reasoningEffort:values.get("reasoningEffort"), requestId:values.get("requestId")});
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
    if (path === "/api/session") return ok({user:{email:"studio-ui@example.invalid",membershipTier:"vip"}});
    if (path === "/api/projects" && !post) return ok({projects:[project]});
    if (path === "/api/projects" && post) { calls.created.push(post); return ok({project}); }
    if (path === "/api/projects/"+projectId) { calls.details++; return ok(detail()); }
    if (path === "/api/projects/"+projectId+"/threads") return ok({threads:[thread()]});
    if (path === "/api/projects/"+projectId+"/messages" && post) {
      calls.messages.push(post); queued=false; mode={provider:post.provider,model:post.model,reasoningEffort:post.reasoningEffort};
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
    if (path === "/api/account/model") return ok({account:{id:"a",email:"studio-ui@example.invalid",createdAt:when,displayName:"阿禾",membershipTier:"vip",keyProviders:[...configured]},counts:{projects:1,published:0,bytes:20}});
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
  await chooseModel(page,"生成模型",encoded(altModel));
  assert.equal(await page.locator('input[name="provider"]').inputValue(),altModel.provider);
  assert.match(await page.locator(".model-readiness").first().textContent(),/平台暂不可用/);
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
  const picker = modelPicker(page,"下一轮模型");
  await chooseModel(page,"下一轮模型",encoded(altModel));
  await page.getByLabel("补充需求").fill("增加归还日期");
  await page.waitForResponse(response => new URL(response.url()).pathname === "/api/projects/"+projectId);
  assert.ok(calls.details >= 2);
  assert.equal(await picker.getAttribute("value"), encoded(altModel));
  assert.equal(await page.getByLabel("补充需求").inputValue(),"增加归还日期");
  assert.equal(calls.messages.length,0);
  await Promise.all([page.waitForResponse(response => new URL(response.url()).pathname.endsWith("/messages")),
    page.getByRole("button",{name:"发送",exact:true}).click()]);
  assert.deepEqual([calls.messages[0].provider,calls.messages[0].model],[altModel.provider,altModel.model]);
  await page.getByRole("button",{name:"运行状态"}).click();
  await page.getByRole("heading",{name:"本对话调用记录"}).waitFor();
  await page.getByText("135",{exact:true}).waitFor();
  assert.equal(await page.locator(".usage-tokens").first().innerText(),"输入 135\n输出 未知\n缓存命中 未知\n缓存写入 未知\n用量不完整");
  await page.getByRole("button",{name:"更多记录"}).click();
  await page.getByText("失败",{exact:true}).waitFor();
  await page.getByText("供应商限流 · HTTP 429",{exact:true}).waitFor();
  assert.equal(await page.locator(".usage-tokens").last().innerText(),"输入 未知\n输出 0\n缓存命中 未知\n缓存写入 未知\n用量不完整");
});

test("workspace creates with the chosen model and account settings isolate vendor keys", async t => {
  const {page,calls} = await setup(t);
  await page.goto(base+"/workspace");
  await page.getByRole("button",{name:"做一个公司官网"}).click();
  await chooseModel(page,"生成模型",encoded(altModel));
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
  assert.equal(body.get("reasoningEffort"), "");
  assert.equal(body.get("prompt"),"做一张排练表");
});

async function dragDivider(page, name, distance) {
  const handle = page.getByRole("separator", {name});
  const box = await handle.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + distance, y, {steps:8}); await page.mouse.up();
}

test("the conversation opens first, each desktop pane resizes and a mobile user can return to chat", async t => {
  const {page} = await setup(t);
  await page.goto(base+"/workspace");
  await page.getByRole("heading",{name:"想做什么？说一句话就行"}).waitFor();
  const side = page.getByRole("complementary",{name:"工作台导航"});
  const initial = (await side.boundingBox()).width;
  await dragDivider(page,"调整项目导航宽度",54);
  const wider = (await side.boundingBox()).width;
  assert.equal(wider,initial+54);
  await page.getByRole("button",{name:"收起侧栏"}).click();
  assert.ok((await side.boundingBox()).width < initial);
  await page.getByRole("button",{name:"展开侧栏"}).click();
  assert.equal((await side.boundingBox()).width,wider);

  await page.goto(base+"/workspace/"+projectId);
  await modelPicker(page,"下一轮模型").waitFor();
  const chat = page.getByRole("region",{name:"项目对话"});
  const tools = page.getByRole("region",{name:"项目工具"});
  const rail = tools.getByRole("navigation",{name:"项目面板"});
  const preview = rail.getByRole("button",{name:"应用预览"});
  assert.equal(await preview.getAttribute("aria-expanded"),"false");
  assert.equal(await page.locator(".ws-output iframe").count(),0);
  assert.ok((await tools.boundingBox()).width < 60 && (await chat.boundingBox()).width > 900);
  assert.equal((await side.boundingBox()).width,wider);
  await preview.click();
  await page.frameLocator(".ws-frame").getByRole("heading",{name:"今日预订"}).waitFor();
  const first = (await tools.boundingBox()).width;
  await dragDivider(page,"调整工具面板宽度",86);
  assert.equal((await tools.boundingBox()).width,first-86);
  const splitter = page.getByRole("separator",{name:"调整工具面板宽度"});
  await splitter.press("ArrowLeft");
  const resized = (await tools.boundingBox()).width;
  assert.equal(resized,first-70);
  await preview.click(); assert.equal(await preview.getAttribute("aria-expanded"),"false");
  await rail.getByRole("button",{name:"展开工具面板"}).click();
  assert.equal((await tools.boundingBox()).width,resized);
  await page.reload(); await modelPicker(page,"下一轮模型").waitFor();
  assert.equal(await preview.getAttribute("aria-expanded"),"false");
  await preview.click(); assert.equal((await tools.boundingBox()).width,resized);

  await chat.getByRole("button",{name:"源码",exact:true}).click();
  const editor = tools.getByRole("textbox",{name:"网页源码"});
  await editor.fill("<h1>还在编辑</h1>");
  await rail.getByRole("button",{name:"收起工具面板"}).click();
  await chat.getByRole("button",{name:"源码",exact:true}).click();
  assert.equal(await editor.inputValue(),"<h1>还在编辑</h1>");
  for (const width of [1024,851,700]) {
    await page.setViewportSize({width,height:800});
    assert.ok((await chat.boundingBox()).width >= 300);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth &&
      document.querySelector(".ws-log").scrollWidth <= document.querySelector(".ws-log").clientWidth));
  }
  await rail.getByRole("button",{name:"收起工具面板"}).click();
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("button",{name:"预览与工具"}).click();
  await rail.getByRole("button",{name:"应用预览"}).click();
  await page.frameLocator(".ws-frame").getByRole("heading").waitFor();
  await page.getByRole("button",{name:"返回项目对话"}).click();
  await page.getByRole("textbox",{name:"补充需求"}).waitFor();
  assert.ok(await page.evaluate(()=>document.activeElement?.textContent?.includes("预览与工具")));
});

test("workspace pricing opens in place, restores focus and preserves the draft on desktop and mobile", async t => {
  const {page} = await setup(t);
  const address = base+"/workspace/"+projectId;
  await page.goto(address);
  const input = page.getByLabel("补充需求");
  await input.fill("还没发送的需求");
  const purchase = page.getByRole("dialog",{name:"购买方案"}), entry = page.getByRole("button",{name:"价格方案",exact:true});
  await entry.click(); await purchase.waitFor();
  assert.equal(await purchase.getByRole("button",{name:"暂未开放购买"}).isDisabled(),true);
  assert.equal(await purchase.getByRole("link", {name:/查看全部方案与价格/}).getAttribute("href"), "/#pricing");
  await page.keyboard.press("Escape"); await purchase.waitFor({state:"hidden"});
  assert.equal(await entry.evaluate(el => el === document.activeElement),true);
  assert.equal(page.url(),address); assert.equal(await input.inputValue(),"还没发送的需求");
  const account = page.getByRole("button",{name:"账户菜单"});
  await account.click();
  await page.locator(".ws-account-menu").getByRole("button",{name:"价格方案"}).click();
  await purchase.getByRole("button",{name:"返回工作台"}).click();
  assert.equal(await account.evaluate(el => el === document.activeElement),true);
  await page.setViewportSize({width:360,height:720});
  await page.getByRole("button",{name:"打开工作台导航"}).click();
  await entry.click();
  const box=await purchase.boundingBox();
  assert.ok(box.x>=0 && box.x+box.width<=360);
  await page.mouse.click(2,2); await purchase.waitFor({state:"hidden"});
  await page.getByRole("button",{name:"收起侧栏"}).click();
  assert.equal(page.url(),address); assert.equal(await input.inputValue(),"还没发送的需求");
});

test("the branded model list fits a phone and supports keyboard selection without submitting",async t=>{
  const {page,calls}=await setup(t,{viewport:{width:360,height:740},hasTouch:true});
  await page.goto(base);
  const prompt=page.getByLabel("描述你想创建的网页"), picker=modelPicker(page,"生成模型");
  await prompt.focus();
  assert.equal(await prompt.evaluate(el=>getComputedStyle(el).outlineStyle),"none");
  await picker.press("Enter");
  const menu=page.getByRole("listbox",{name:"生成模型"});
  const bounds=await menu.boundingBox();
  assert.ok(bounds.x>=0 && bounds.y>=0 && bounds.x+bounds.width<=360 && bounds.y+bounds.height<=740);
  assert.equal(await menu.getByRole("group").count(),groups.length);
  const last=groups.at(-1);
  await picker.press("End"); await picker.press("Enter");
  assert.equal(await picker.getAttribute("value"),last.provider+":"+last.models.at(-1).id);
  await picker.press("ArrowDown"); await picker.press("Home"); await picker.press("Escape");
  assert.equal(await picker.getAttribute("value"),last.provider+":"+last.models.at(-1).id);
  assert.equal(calls.created.length,0);
});

test("reasoning sliders follow each model, survive reload and reach first and later turns", async t => {
  const {page, calls} = await setup(t, {viewport:{width:390,height:844},hasTouch:true});
  await page.goto(base);
  const popup = page.getByRole("dialog", {name:"选择推理强度"});
  const trigger = page.getByRole("button", {name:/^推理强度 ·/});
  const range = popup.getByRole("slider", {name:"推理强度"});
  const hidden = page.locator('input[name="reasoningEffort"]');

  await trigger.click();
  const bounds = await popup.boundingBox();
  assert.ok(bounds && bounds.width > 200 && bounds.x >= 0 && bounds.x + bounds.width <= 390);
  const initial = await hidden.inputValue();
  await range.press("End");
  const deepseekHighest = await hidden.inputValue();
  assert.equal(await range.inputValue(), await range.getAttribute("max"));
  await range.press("Home");
  assert.notEqual(await hidden.inputValue(), deepseekHighest);
  await popup.getByRole("button",{name:"恢复默认推理强度"}).click();
  assert.equal(await hidden.inputValue(), initial);
  await page.keyboard.press("Escape");
  await popup.waitFor({state:"hidden"});

  const astra = "openai:gpt-6.2-astra";
  await chooseModel(page, "生成模型", astra);
  await trigger.click();
  await range.press("End");
  const highest = await hidden.inputValue();
  assert.equal(await range.getAttribute("aria-valuetext"), "Ultra");
  assert.equal(highest, "max");
  await page.reload();
  await modelPicker(page,"生成模型").waitFor();
  assert.equal(await modelPicker(page,"生成模型").getAttribute("value"), astra);
  assert.equal(await hidden.inputValue(), highest);
  await page.getByLabel("描述你想创建的网页").fill("做一张排练表");
  await page.getByRole("button",{name:"开始创作"}).click();
  await page.waitForURL("**/workspace/"+projectId);
  assert.equal(calls.created[0].reasoningEffort, highest);
  assert.equal(encoded(calls.created[0]), astra);

  await chooseModel(page, "下一轮模型", encoded(defaultModel));
  await trigger.click();
  await range.press("End");
  await range.press("Escape");
  await popup.waitFor({state:"hidden"});
  await page.getByLabel("补充需求").fill("增加日期筛选");
  await Promise.all([page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/messages")),
    page.getByRole("button",{name:"发送",exact:true}).click()]);
  assert.equal(calls.messages[0].reasoningEffort, deepseekHighest);
  assert.equal(encoded(calls.messages[0]), encoded(defaultModel));
});

test("pricing and workspace show the same non-paying recharge preview and model badges", async t => {
  const {page} = await setup(t);
  for (const [path, width] of [["/#pricing",390],["/workspace",1280]]) {
    await page.setViewportSize({width,height:820});
    await page.goto(base+path);
    if (path.startsWith("/#")) {
      assert.deepEqual(await page.locator("#pricing [data-tier]").allTextContents(), ["免费","VIP","Pro"]);
      assert.equal(await page.locator("#pricing a[href*='#keys']").count(),0);
    }
    const open = page.getByRole("button",{name:"积分充值",exact:true});
    await open.click();
    const sheet=page.getByRole("dialog",{name:"积分充值"});
    await sheet.getByRole("radio",{name:/¥30/}).check();
    assert.ok(await sheet.getByRole("radio",{name:/3,000 积分/}).isChecked());
    assert.ok(await sheet.getByRole("button",{name:"支付待开放"}).isDisabled());
    await page.keyboard.press("Escape");
    await sheet.waitFor({state:"hidden"});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  }
  await page.getByRole("combobox",{name:"生成模型"}).click();
  const options=page.getByRole("listbox",{name:"生成模型"}).getByRole("option");
  const modelCount = groups.reduce((total, group) => total + group.models.length, 0);
  assert.equal(await options.count(),modelCount);
  assert.equal(await options.locator("svg.model-icon").count(),modelCount);
  await page.goto(base+"/workspace?view=profile");
  await page.locator(".profile-person [data-tier=vip]").waitFor();
  assert.equal(await page.locator("#profile-key").isVisible(),false);
  await page.locator("#keys summary").click();
  assert.equal(await page.locator("#profile-key").isVisible(),true);
});
