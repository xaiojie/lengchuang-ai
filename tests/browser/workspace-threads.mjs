import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { chromium } from "playwright-core";
import { chooseModel, modelPicker, openTool } from "../workspace-controls.mjs";
import { publishedDocument, publishedPolicy } from "../../components/studio/preview.ts";
import { buildFrontend } from "../../shared/web-build.mjs";
import { componentProject } from "../fixtures/component-project.mjs";
import { createSourceArchive } from "../../components/studio/source-archive.ts";

const base = process.env.APP_BASE_URL || "http://127.0.0.1:8787";
const groups = JSON.parse(await readFile(new URL("../../services/harness/models.json", import.meta.url)));
const models = groups.map(g => ({provider:g.provider, model:g.models[0].id}));
const encoded = m => m.provider + ":" + m.model;
const date = "2026-11-26T10:00:00.000Z";
const url = (project, thread) => base + "/workspace/" + project + (thread ? "?thread=" + thread : "");
const html = title => `<!doctype html><title>${title}</title><h1>${title}</h1><label>笔记<input></label><script>const input=document.querySelector('input');input.value=localStorage.getItem('note')||'';input.oninput=()=>localStorage.setItem('note',input.value);</script>`;
const heading = (page,name) => page.getByRole("heading",{name,exact:true});
const button = (page,name) => page.getByRole("button",{name,exact:true});
const panel = (page,name) => page.getByRole("navigation",{name:"项目面板"}).getByRole("button",{name,exact:true});

// Two browser tabs share this fixture's account and durable project state. Every API operation
// is intercepted, including model key validation, and unknown routes fail closed.
async function setup(t, options={}) {
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || undefined});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:1366,height:860},...options});
  context.setDefaultTimeout(12000);
  // Full document loads include uncached assets over the private staging tunnel.
  context.setDefaultNavigationTimeout(60000);
  const versions=new Map(), threads=new Map(), published=new Map(), messages=new Map(), tasks=new Map(), lists=new Map();
  const calls=[], errors=[], keys=new Set([models[0].provider]);
  const dropped=new Set(), replays=new Map(), runtime=new Map();
  let delayedCreate;
  function holdCreateReply() {
    const committed=Promise.withResolvers(), release=Promise.withResolvers();
    delayedCreate={committed,release};
    return {committed:committed.promise, disconnect:()=>release.resolve()};
  }
  function seedThread(projectId,id,title,head,selection) {
    const thread={id,projectId,title,headVersionId:head,baseVersionId:head,publishedBaseVersionId:published.get(projectId) ?? null,...selection};
    threads.set(id,thread); messages.set(id,[]); tasks.set(id,[]); lists.set(id,head ? [head] : []);
    return thread;
  }
  const projects=Array.from({length:8},(_,i)=>{
    const id=randomUUID(), initial=randomUUID();
    const project={id,title:`项目 ${i+1}`,updatedAt:date};
    versions.set(initial,{id:initial,source:html(`作品 ${i+1}`),label:"起始版本",createdAt:date});
    published.set(id,initial);
    seedThread(id,id,"默认对话",initial,models[i%models.length]);
    messages.get(id).push({id:randomUUID(),role:"user",content:`项目 ${i+1} 的原始要求`,createdAt:date});
    return project;
  });
  function draft(thread, source, label="手动编辑", detached=false, bundle=null) {
    const id=randomUUID(); versions.set(id,{id,label,createdAt:date,source,bundle,threadId:thread.id,detached});
    lists.get(thread.id).unshift(id);
    if (!detached) thread.headVersionId=id;
    return id;
  }
  context.on("page", p=>p.on("pageerror", e=>errors.push(e.message)));
  t.after(()=>assert.deepEqual(errors,[]));
  await context.route("**/runtime/fixture/*",route=>route.fulfill({contentType:"text/plain",body:"测试对话编辑器"}));
  await context.route("**/p/*", route=>{
    const id=new URL(route.request().url()).pathname.split("/").at(-1);
    const version=versions.get(published.get(id));
    const backend = version.bundle && version.bundle.runtime !== "static";
    return route.fulfill({contentType:"text/html",headers:{"Content-Security-Policy":publishedPolicy(Boolean(backend))},
      body:publishedDocument(id,version.source,backend ? version.id : undefined)});
  });
  await context.route("**/api/**",async route=>{
    const req=route.request(), u=new URL(req.url()), path=u.pathname, q=u.searchParams;
    const method=req.method();
    const body=method==="POST" || method==="PATCH" ? req.postDataJSON():null;
    const post=method==="POST" ? body:null;
    calls.push({method,path,thread:q.get("thread"),post,body});
    const ok=json=>route.fulfill({json});
    const fail=(status,error,code)=>route.fulfill({status,json:{error,code}});
    if(path==="/api/models") return ok({default:models[0],groups:groups.map(g=>({...g,keySource:keys.has(g.provider)?"personal":null}))});
    if(path==="/api/session") return ok({user:{email:"threads@example.invalid"}});
    if(path==="/api/projects") return ok({projects});
    if(path==="/api/account/model") {
      if(post?.provider) keys.add(post.provider);
      return ok({account:{id:"tester",email:"threads@example.invalid",displayName:"测试用户",createdAt:date,keyProviders:[...keys]},counts:{projects:8,published:8,bytes:30}});
    }
    if(path==="/api/account/usage") return ok({usage:[],nextCursor:null});
    const [, ,family,id,action]=path.split("/");
    const project=projects.find(x=>x.id===id);
    if(!project) return fail(404,"没有找到这个项目。");
    if(!action && family==="projects" && method==="PATCH") {
      const normalized=typeof body?.title==="string" ? body.title.trim().replace(/\s+/g," ") : "";
      if(!normalized) return fail(400,"请输入项目名称。");
      if(Array.from(normalized).length>96) return fail(400,"项目名称最多 96 个字符。");
      project.title=normalized;
      return ok({project});
    }
    if(!action && family==="projects" && method==="DELETE") {
      const projectThreads=[...threads.values()].filter(x=>x.projectId===id);
      const hasBusy=projectThreads.some(th=>(tasks.get(th.id) ?? []).some(job=>["queued","running","cancelling"].includes(job.status)));
      if(hasBusy) return fail(409,"该项目还有正在执行的任务，请先取消任务后再删除。");
      const idx=projects.findIndex(x=>x.id===id);
      if(idx>=0) projects.splice(idx,1);
      published.delete(id);
      for(const th of projectThreads) {
        threads.delete(th.id);
        messages.delete(th.id);
        tasks.delete(th.id);
        lists.delete(th.id);
      }
      return ok({ok:true,id});
    }
    const thread=threads.get(q.get("thread") ?? id);
    if(action==="threads" && !post) return ok({threads:[...threads.values()].filter(x=>x.projectId===id)});
    if(action==="threads" && post) {
      const current=Object.hasOwn(post,"baseVersionId")?post.baseVersionId:published.get(id);
      const key=id+":create:"+post.requestId;
      if (!replays.has(key)) replays.set(key,seedThread(id,randomUUID(),post.title,current,models[0]));
      if (delayedCreate) {
        const {committed,release}=delayedCreate; delayedCreate=undefined;
        committed.resolve();
        await release.promise;
        return route.abort("connectionreset").catch(() => {});
      }
      if(dropped.delete("threads")) return fail(503,"未收到创建确认。");
      return ok({thread:replays.get(key)});
    }
    if(thread?.projectId!==id) return fail(404,"没有找到这个对话。");
    const jobs=tasks.get(thread.id);
    const detail=()=>({project,thread,task:jobs.at(-1) ?? null,tasks:jobs.filter(t=>!["failed","cancelled","ready"].includes(t.status)),messages:messages.get(thread.id)});
    if(!action && family==="projects") return ok(detail());
    if(action==="dispatch") return ok({state:runtime.has(thread.id)?"active":"idle",canLaunch:runtime.has(thread.id)});
    if(action==="preview") return ok({html:runtime.get(thread.id) ?? null});
    if(action==="launch" && runtime.has(thread.id)) return ok({url:"/runtime/fixture/"+thread.id});
    if(action==="versions" && !post) {
      const selected=q.get("version") || thread.headVersionId;
      return ok({thread,version:selected,source:versions.get(selected)?.source ?? null,bundle:versions.get(selected)?.bundle ?? null,versions:lists.get(thread.id).map(id=>{
        const {label,createdAt,threadId,detached}=versions.get(id); return {id,label,createdAt,threadId,detached};
      }),
        publication: published.has(id)?{versionId:published.get(id),publishedAt:date}:null});
    }
    if(action==="versions" && post?.action==="compile") return ok({html:await buildFrontend(post.bundle)});
    if(action==="versions" && post?.action==="publish") {
      const current=published.get(id) ?? null;
      if(post.version!==thread.headVersionId) return fail(409,"当前草稿已更改。");
      if(post.basePublishedVersionId!==current || (!post.reapply && thread.publishedBaseVersionId!==current)) return fail(409,"其他对话已经发布。","publication_conflict");
      published.set(id,post.version); thread.publishedBaseVersionId=post.version;
      return ok({url:"/p/"+id});
    }
    if(action==="versions" && ["save","restore"].includes(post?.action)) {
      const source=post.action==="restore" ? versions.get(post.version).source : post.bundle ? await buildFrontend(post.bundle) : post.html;
      const bundle=post.action==="restore" ? versions.get(post.version).bundle : post.bundle;
      if((post.base || null)!==thread.headVersionId) {
        const retainedVersionId=draft(thread,source,"冲突保留稿",true,bundle);
        return route.fulfill({status:409,json:{code:"draft_conflict",error:"当前草稿已更改。",retainedVersionId}});
      }
      const version=draft(thread,source,post.action==="restore" ? "恢复历史版本":"手动编辑",false,bundle);
      return ok({version});
    }
    if(action==="messages" && post) {
      const key=thread.id+":message:"+post.requestId;
      if (replays.has(key)) {
        assert.deepEqual(replays.get(key),post);
        return ok(detail());
      }
      const message={id:randomUUID(),role:"user",content:post.prompt,createdAt:date};
      messages.get(thread.id).push(message); Object.assign(thread,{provider:post.provider,model:post.model});
      jobs.push({id:randomUUID(),messageId:message.id,prompt:post.prompt,status:keys.has(post.provider)?"queued":"waiting_key",queuePosition:3,...models.find(m=>m.provider===post.provider)});
      replays.set(key,post);
      if(dropped.delete("messages")) return fail(503,"未收到消息确认。");
      return ok(detail());
    }
    if(action==="tasks" && post) {
      const job=jobs.find(x=>x.id===post.jobId);
      if(!job) return fail(404,"找不到任务");
      if(post.action==="cancel") job.status=job.status==="running" ? "cancelling" : "cancelled";
      if(post.action==="resume") {
        if(!keys.has(job.provider)) return fail(409,"请先配置模型密钥。");
        job.status="queued";
      }
      return ok({ok:true});
    }
    return fail(404,"未定义的测试请求 " + path);
  });
  return {context,projects,threads,versions,published,messages,tasks,lists,calls,draft,dropped,keys,runtime,holdCreateReply};
}

async function save(page, text) {
  await panel(page,"源码").click();
  await page.getByLabel("网页源码").fill(html(text));
  await button(page,"保存新版本").click();
  await page.getByText("源码已保存为新版本。").waitFor();
}
async function publish(page) {
  await openTool(page,"发布");
  await page.getByRole("button",{name:/试跑并(重新)?发布/}).click();
}
async function published(page) { await page.getByText("已发布，可以打开或复制作品链接。").waitFor(); }

test("eight project routes open concurrently and keep their selected model, preview, source and unsent input separate",async t=>{
  const {context,projects,calls}=await setup(t);
  const pages=await Promise.all(projects.map(async (p,i)=>{
    const page=await context.newPage(); await page.goto(url(p.id));
    await heading(page,p.title).waitFor();
    assert.equal(await modelPicker(page,"下一轮模型").getAttribute("value"),encoded(models[i%models.length]));
    await openTool(page,"应用预览");
    await heading(page.frameLocator('iframe[title="网页运行预览"]'),`作品 ${i+1}`).waitFor();
    await page.getByLabel("补充需求").fill(`未发出的想法 ${i+1}`);
    await panel(page,"源码").click(); assert.ok((await page.getByLabel("网页源码").inputValue()).includes(`<h1>作品 ${i+1}</h1>`));
    return page;
  }));
  const page=pages[0];
  await page.evaluate(() => { window.__lcNoReload = "kept"; });
  await page.getByRole("complementary",{name:"工作台导航"}).getByRole("link",{name:"项目 8",exact:true}).click();
  await heading(page,"项目 8").waitFor();
  assert.equal(await page.evaluate(() => window.__lcNoReload), "kept", "switching projects must not reload the browser");
  assert.equal(await page.getByLabel("补充需求").inputValue(),"");
  await page.goto(url(projects[0].id,projects[0].id));
  assert.equal(await page.getByLabel("补充需求").inputValue(),"未发出的想法 1");
  await page.goto(url(projects[0].id,projects[1].id));
  await page.getByText("没有找到这个对话。").waitFor();
  assert.equal(await page.getByLabel("网页源码").count(),0);
  assert.ok(!calls.some(call=>call.path.endsWith("/messages")));
});

test("two tabs branch from a version, keep both drafts through a publishing conflict, republish and restore at the same URL",async t=>{
  const {context,projects,threads,published:online,versions,calls}=await setup(t);
  const project=projects[0].id, original=online.get(project);
  const a=await context.newPage(), b=await context.newPage();
  await Promise.all([a.goto(url(project)),b.goto(url(project))]);
  await panel(b,"版本历史").click(); await button(b,"从此版新建对话").click();
  const dialog=b.getByRole("dialog"); assert.equal(await dialog.getByLabel("起始版本").inputValue(),original);
  await dialog.getByLabel("对话名称").fill("备选方案"); await button(dialog,"创建对话").click();
  await b.waitForURL(/\?thread=/); await b.getByText("从这个版本继续，告诉棱创AI你想改哪里。").waitFor();
  const branch=new URL(b.url()).searchParams.get("thread"); assert.notEqual(branch,project);
  assert.equal(threads.get(branch).baseVersionId,original);
  await b.getByLabel("补充需求").fill("备选未发送内容");
  await chooseModel(b,"下一轮模型",encoded(models[1]));
  await panel(b,"源码").click(); await b.getByLabel("网页源码").fill(html("乙方案"));
  const nav = p => p.getByRole("complementary", { name: "工作台导航" });
  await b.evaluate(() => { window.__lcNoReload = "kept"; });
  await nav(b).getByRole("link", { name: "默认对话", exact: true }).click(); await b.waitForURL(url(project,project));
  assert.equal(await b.evaluate(() => window.__lcNoReload), "kept", "switching threads must not reload the browser");
  assert.equal(await b.getByLabel("补充需求").inputValue(),"");
  await nav(b).getByRole("link", { name: "备选方案", exact: true }).click(); await b.waitForURL(url(project,branch));
  await b.reload(); assert.equal(await b.getByLabel("补充需求").inputValue(),"备选未发送内容");
  assert.equal(await modelPicker(b,"下一轮模型").getAttribute("value"),encoded(models[1]));
  await panel(b,"源码").click(); assert.equal(await b.getByLabel("网页源码").inputValue(),html("乙方案"));
  await button(b,"保存新版本").click(); await b.getByText("源码已保存为新版本。").waitFor();
  const download=b.waitForEvent("download"); await button(b,"下载源码").click();
  const file=await download; assert.match(file.suggestedFilename(),/备选方案/);
  assert.equal(strFromU8(unzipSync(await readFile(await file.path()))["index.html"]),html("乙方案"));
  await panel(b,"版本历史").click();
  const historical=b.locator(".ws-version").filter({hasText:"起始版本"});
  const archive=b.waitForEvent("download"); await button(historical,"下载此版源码").click();
  const historyFile=await archive, oldHtml=strFromU8(unzipSync(await readFile(await historyFile.path()))["index.html"]);
  assert.match(historyFile.suggestedFilename(),/^V1-/); assert.equal(oldHtml,html("作品 1")); assert.notEqual(oldHtml,html("乙方案"));
  await save(a,"甲方案"); await publish(a); await published(a);
  const site=await context.newPage(); const publicUrl=base+"/p/"+project; await site.goto(publicUrl);
  const app=site.frameLocator('iframe[title="已发布的网页"]'); await heading(app,"甲方案").waitFor();
  await app.getByLabel("笔记").fill("保留一条笔记");
  await site.waitForFunction(()=>Object.keys(localStorage).some(k=>k.startsWith("lc-published-app") && localStorage[k].includes("保留一条笔记")));
  await publish(b); const review=b.getByRole("region",{name:"版本对比"}); await review.waitFor();
  await heading(review.frameLocator("iframe"),"乙方案").waitFor(); await button(review,"预览线上版本").click();
  await heading(review.frameLocator("iframe"),"甲方案").waitFor(); await button(review,"保留草稿").click();
  assert.equal(versions.get(online.get(project)).source,html("甲方案"));
  assert.equal(versions.get(threads.get(branch).headVersionId).source,html("乙方案"));
  await publish(b); await review.waitFor();
  await save(a,"甲方案第二版"); await publish(a); await published(a);
  await button(review,"重新应用并发布").click(); await button(review,"预览线上版本").click();
  await heading(review.frameLocator("iframe"),"甲方案第二版").waitFor();
  await button(review,"重新应用并发布").click(); await published(b);
  await site.reload(); await heading(app,"乙方案").waitFor(); assert.equal(await app.getByLabel("笔记").inputValue(),"保留一条笔记");
  await panel(b,"版本历史").click(); await button(b,"恢复").click(); await b.getByText(/已恢复为新版本/).waitFor();
  await publish(b); await published(b); await site.reload(); await heading(app,"作品 1").waitFor();
  assert.equal(site.url(),publicUrl); assert.equal(await app.getByLabel("笔记").inputValue(),"保留一条笔记");
  assert.ok(calls.filter(c=>c.post?.reapply).length>=2);
  await panel(b,"运行状态").click(); await heading(b,"本对话调用记录").waitFor();
  assert.ok(calls.some(c=>c.path==="/api/account/usage" && c.thread===branch));
});

test("mobile queues, cancels and explicitly resumes the original job after its vendor key is saved",async t=>{
  const {context,projects,tasks,calls,draft,threads}=await setup(t,{viewport:{width:375,height:812},hasTouch:true,isMobile:true});
  const page=await context.newPage(), id=projects[0].id;
  await page.goto(url(id,id));
  await chooseModel(page,"下一轮模型",encoded(models[1]));
  await page.getByLabel("补充需求").fill("等待专用模型的修改"); await button(page,"发送").click();
  await page.getByText("等待模型密钥",{exact:true}).waitFor();
  const job=tasks.get(id)[0];
  const popup=page.waitForEvent("popup"); await page.getByRole("link",{name:"配置模型密钥",exact:true}).click();
  const profile=await popup; await profile.getByLabel(groups[1].name+" API Key").waitFor();
  assert.equal(new URL(profile.url()).searchParams.get("provider"),models[1].provider);
  await profile.getByLabel(groups[1].name+" API Key").fill("fixture-model-key"); await button(profile,"验证并保存").click();
  await profile.getByText(groups[1].name+" 个人密钥已保存。").waitFor(); await profile.close();
  await page.reload(); await page.getByText("等待模型密钥",{exact:true}).waitFor();
  assert.equal(calls.filter(c=>c.post?.action==="resume").length,0);
  await button(page,"继续此任务").click(); await page.getByText("排队中 · 第 3 位",{exact:true}).waitFor();
  assert.equal(calls.find(c=>c.post?.action==="resume").post.jobId,job.id);
  await chooseModel(page,"下一轮模型",encoded(models[0]));
  await page.getByLabel("补充需求").fill("排队中的第二项"); await button(page,"发送").click();
  const second=page.locator(".ws-task").filter({hasText:"排队中的第二项"}); await button(second,"取消任务").click();
  await page.getByText("任务已取消",{exact:true}).waitFor();
  job.status="running"; await page.reload(); await page.getByText("正在开发应用",{exact:true}).waitFor();
  await button(page,"取消任务").click(); await page.getByText("正在取消任务",{exact:true}).waitFor();
  job.status="cancelled"; await page.reload();
  await page.getByText("任务已取消",{exact:true}).waitFor();
  assert.equal(calls.filter(c=>c.path.endsWith("/messages")).length,2);
  assert.equal(calls.filter(c=>c.post?.action==="cancel")[1].post.jobId,job.id);
  const thread=threads.get(id); draft(thread,html("冲突后保留的页面"),"生成修改",true);
  await page.reload(); await button(page,"预览与工具").click(); await panel(page,"版本历史").click();
  const historical=page.locator(".ws-version").filter({hasText:"起始版本"});
  await button(historical,"从此版新建对话").click();
  const branchDialog=page.getByRole("dialog");
  assert.equal(await branchDialog.getByLabel("起始版本").inputValue(),thread.headVersionId);
  const mobileBox=await branchDialog.boundingBox();
  assert.ok(mobileBox.x>=0 && mobileBox.x+mobileBox.width<=375);
  await button(branchDialog,"取消").tap(); await branchDialog.waitFor({state:"hidden"});
  await button(page,"对比并应用").click(); await heading(page.frameLocator('.ws-review iframe'),"冲突后保留的页面").waitFor();
  await button(page,"预览当前对话版本").click(); await heading(page.frameLocator('.ws-review iframe'),"作品 1").waitFor();
  await button(page,"应用为新版本").click(); await page.getByText(/已恢复为新版本/).waitFor();
  await panel(page,"应用预览").click(); await heading(page.frameLocator('iframe[title="网页运行预览"]'),"冲突后保留的页面").waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth));
  await button(page,"返回项目对话").click(); await page.getByLabel("补充需求").waitFor();
});

test("two editors of one conversation can compare and reapply unsaved source against a newer head",async t=>{
  const {context,projects,versions,threads}=await setup(t);
  const id=projects[2].id, first=await context.newPage(), second=await context.newPage();
  await Promise.all([first.goto(url(id)), second.goto(url(id,id))]);
  await panel(second,"源码").click(); await second.getByLabel("网页源码").fill(html("未提交的代码"));
  await save(first,"先保存的修改"); await button(second,"保存新版本").click();
  const review=second.getByRole("region",{name:"版本对比"}); await review.waitFor();
  await review.getByText(/服务器已将这份草稿保存在版本历史/).waitFor();
  await first.reload(); await panel(first,"版本历史").click();
  const retained=first.locator(".ws-version").filter({hasText:"冲突保留稿"});
  await button(retained,"对比并应用").waitFor();
  const savedFile=first.waitForEvent("download"); await button(retained,"下载此版源码").click();
  assert.equal(strFromU8(unzipSync(await readFile(await (await savedFile).path()))["index.html"]),html("未提交的代码"));
  await button(review,"预览当前对话版本").click(); await heading(review.frameLocator("iframe"),"先保存的修改").waitFor();
  await button(review,"保留草稿").click(); assert.equal(await second.getByLabel("网页源码").inputValue(),html("未提交的代码"));
  await button(second,"保存新版本").click(); await button(review,"应用为新版本").click();
  await second.getByText("源码已保存为新版本。").waitFor(); assert.equal(versions.get(threads.get(id).headVersionId).source,html("未提交的代码"));
});

test("reloading after lost acknowledgements reuses each thread or message request, and new sends get new IDs",async t=>{
  const {context,projects,threads,calls,dropped,tasks,keys}=await setup(t);
  const page=await context.newPage(), project=projects[0].id;
  await page.goto(url(project)); await button(page,"新建对话").click();
  let dialog=page.getByRole("dialog"); await dialog.getByLabel("对话名称").fill("重试方案");
  await dialog.getByLabel("起始版本").selectOption("blank"); dropped.add("threads");
  const reply = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/threads"));
  await button(dialog,"创建对话").click();
  const received = await reply;
  assert.equal(received.status(),503); assert.deepEqual(await received.json(),{error:"未收到创建确认。"});
  assert.equal(await dialog.getByRole("alert").textContent(),"未收到创建确认。");
  await page.reload(); await button(page,"新建对话").click(); dialog=page.getByRole("dialog");
  assert.equal(await dialog.getByLabel("对话名称").inputValue(),"重试方案");
  assert.equal(await dialog.getByLabel("起始版本").inputValue(),"blank");
  await button(dialog,"创建对话").click(); await page.waitForURL(/\?thread=/);
  const id=new URL(page.url()).searchParams.get("thread"), thread=threads.get(id);
  const creates=calls.filter(c=>c.path.endsWith("/threads") && c.post);
  assert.equal(creates.length,2); assert.deepEqual(creates[0].post,creates[1].post);
  assert.equal([...threads.values()].filter(x=>x.projectId===project).length,2);
  const send=button(page,"发送"), field=page.getByLabel("补充需求");
  await chooseModel(page,"下一轮模型",encoded(models[1])); await field.fill("保留任务记录"); dropped.add("messages");
  await send.click(); await page.getByText("未收到消息确认。").waitFor();
  Object.assign(thread,models[3]); // A different tab changed the saved selection while this response was lost.
  await page.reload(); assert.equal(await field.inputValue(),"保留任务记录");
  assert.equal(await modelPicker(page,"下一轮模型").getAttribute("value"),encoded(models[1]));
  await send.click(); await page.waitForFunction(()=>document.querySelector('.ws-composer textarea')?.value==='');
  const posts=()=>calls.filter(c=>c.path.endsWith("/messages"));
  assert.deepEqual(posts()[0].post,posts()[1].post); assert.equal(tasks.get(id).length,1);
  await chooseModel(page,"下一轮模型",encoded(models[0])); await field.fill("第二个并行提交"); await send.click();
  const old=page.locator(".ws-task").filter({hasText:"保留任务记录"});
  const newer=page.locator(".ws-task").filter({hasText:"第二个并行提交"});
  await button(newer,"取消任务").waitFor(); keys.add(models[1].provider);
  await button(old,"继续此任务").click(); await old.getByText("排队中 · 第 3 位",{exact:true}).waitFor();
  assert.equal(calls.find(c=>c.post?.action==="resume").post.jobId,tasks.get(id)[0].id);
  await button(old,"取消任务").click(); await newer.getByText("排队中 · 第 3 位",{exact:true}).waitFor();
  assert.equal(tasks.get(id)[0].status,"cancelled"); assert.equal(tasks.get(id)[1].status,"queued");
  await chooseModel(page,"下一轮模型",encoded(models[1])); await field.fill("保留任务记录"); await send.click();
  await page.waitForFunction(()=>document.querySelector('.ws-composer textarea')?.value==='');
  assert.notEqual(posts().at(-1).post.requestId,posts()[0].post.requestId); assert.equal(tasks.get(id).length,3);
});

test("a running branch opens its own live preview, native session and sign-in return URL",async t=>{
  const {context,projects,threads,runtime,tasks,calls}=await setup(t);
  const page=await context.newPage(), project=projects[0].id; await page.goto(url(project));
  await openTool(page,"应用预览");
  const layer=page.locator('iframe[title="网页运行预览"]');
  const originalNote=page.frameLocator('iframe[title="网页运行预览"]').getByLabel("笔记");
  await originalNote.evaluate(input=>{
    input.value="尚未保存的输入";
    input.dataset.clicks="0";
    input.addEventListener("click",()=>{ input.dataset.clicks=String(Number(input.dataset.clicks)+1); });
  });
  const noteBox=await originalNote.boundingBox(), previewBox=await layer.boundingBox();
  const chat=await page.getByRole("region",{name:"项目对话"}).boundingBox();
  await button(page,"新建对话").click(); const dialog=page.getByRole("dialog");
  const card=await dialog.boundingBox();
  assert.ok(card.x>=chat.x && card.x+card.width<=previewBox.x,"the dialog fits entirely within the conversation column");
  await page.mouse.click(noteBox.x+noteBox.width/2,noteBox.y+noteBox.height/2);
  await button(dialog,"取消").press("Enter"); await dialog.waitFor({state:"hidden"});
  assert.equal(await originalNote.inputValue(),"尚未保存的输入");
  assert.equal(await originalNote.getAttribute("data-clicks"),"0","the backdrop must absorb clicks over the preview");
  await originalNote.click(); assert.equal(await originalNote.getAttribute("data-clicks"),"1");
  await originalNote.press("ControlOrMeta+a"); await page.keyboard.insertText("默认对话自己的笔记");
  assert.equal(await originalNote.inputValue(),"默认对话自己的笔记");
  await button(page,"新建对话").click();
  await dialog.getByLabel("对话名称").fill("实时预览方案");
  const submit=await button(dialog,"创建对话").boundingBox();
  await page.mouse.click(submit.x+submit.width/2,submit.y+submit.height/2);
  await page.waitForURL(/\?thread=/); const id=new URL(page.url()).searchParams.get("thread");
  assert.equal(calls.filter(call=>call.path.endsWith("/threads") && call.post).length,1);
  const source=html("正在生成的备选网页"); runtime.set(id,source); tasks.get(id).push({id:randomUUID(),status:"running",prompt:"自己的预览"});
  await page.reload();
  await openTool(page,"应用预览");
  const preview=page.frameLocator('iframe[title="网页运行预览"]');
  await heading(preview,"正在生成的备选网页").waitFor();
  await preview.getByLabel("笔记").fill("只属于备选方案");
  await page.waitForFunction(key=>localStorage.getItem(key)?.includes("只属于备选方案"),"lc-preview-app:v1:"+project+":"+id);
  runtime.set(id,html("更新后的实时页面")); await heading(preview,"更新后的实时页面").waitFor();
  assert.equal(await preview.getByLabel("笔记").inputValue(),"只属于备选方案");
  assert.equal(threads.get(id).projectId,project); assert.ok(calls.some(c=>c.path===`/api/runner/${project}/preview` && c.thread===id));
  const open=page.waitForEvent("popup"); await page.getByRole("link",{name:"在新标签页打开此对话"}).click();
  const shared=await open; await shared.waitForURL(url(project,id));
  const sharedNav = shared.getByRole("complementary", { name: "工作台导航" });
  await sharedNav.getByRole("link", { name: "实时预览方案", exact: true }).waitFor();
  assert.equal(await sharedNav.getByRole("link", { name: "实时预览方案", exact: true }).getAttribute("aria-current"), "page");
  await sharedNav.getByRole("link", { name: "默认对话", exact: true }).click(); await shared.waitForURL(url(project,project));
  await openTool(shared,"应用预览");
  const mainPreview=shared.frameLocator('iframe[title="网页运行预览"]'); await heading(mainPreview,"作品 1").waitFor();
  assert.equal(await mainPreview.getByLabel("笔记").inputValue(),"默认对话自己的笔记");
  await sharedNav.getByRole("link", { name: "实时预览方案", exact: true }).click(); await shared.waitForURL(url(project,id));
  await panel(page,"运行状态").click(); await page.getByText(/在工作台对话区发送需求、切换模型或取消任务/).waitFor();
  await button(page,"查看原生会话").click(); await page.waitForURL(base+"/runtime/fixture/"+id);
  assert.ok(calls.some(c=>c.path===`/api/runner/${project}/launch` && c.thread===id));
  const path=new URL(shared.url()).pathname+new URL(shared.url()).search;
  await shared.goto(base+"/login?next="+encodeURIComponent(path));
  assert.equal(await shared.locator('input[name="next"]').inputValue(),path);
});

test("a delayed create keeps its unnamed thread and request ID through a concurrent list refresh and a hard reload", {timeout:120000}, async t=>{
  const {context,projects,calls,holdCreateReply,threads}=await setup(t);
  const page=await context.newPage(), project=projects[0].id;
  await page.goto(url(project)); await button(page,"新建对话").click();
  const dialog=page.getByRole("dialog"), title=dialog.getByLabel("对话名称");
  const original=await title.getAttribute("placeholder");
  const interrupted=holdCreateReply();
  await button(dialog,"创建对话").click(); await interrupted.committed;
  // The server has committed. Refocusing the tab fetches the new thread while its create reply is still missing.
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await page.waitForFunction(()=>document.querySelectorAll('.ws-folder.is-active .ws-thread-item').length===2);
  interrupted.disconnect();
  assert.equal(await dialog.getByRole("alert").textContent(),"网络连接中断，请重新尝试。");
  assert.equal(await title.getAttribute("placeholder"),original);
  await button(dialog,"创建对话").click(); await page.waitForURL(/\?thread=/);
  const first=new URL(page.url()).searchParams.get("thread");
  assert.equal(threads.get(first).title,original);
  await button(page,"新建对话").click(); const abandoned=holdCreateReply();
  await title.fill("刷新时尚未返回的对话"); await button(dialog,"创建对话").click(); await abandoned.committed;
  try { await page.reload({waitUntil:"domcontentloaded"}); } finally { abandoned.disconnect(); }
  await button(page,"新建对话").click(); assert.equal(await title.inputValue(),"刷新时尚未返回的对话");
  await button(dialog,"创建对话").press("Enter"); await page.waitForURL(next=>new URL(next).searchParams.get("thread")!==first);
  const writes=calls.filter(c=>c.path.endsWith("/threads")&&c.post).map(c=>c.post);
  assert.equal(writes.length,4); assert.deepEqual(writes[0],writes[1]); assert.deepEqual(writes[2],writes[3]);
  assert.equal([...threads.values()].filter(x=>x.projectId===project).length,3);
});

function bundledWeb() {
  const source = `<!doctype html><title>团队笔记</title><h1>团队笔记</h1><output aria-label="接口结果">载入中</output>
    <script>fetch('/api/notes').then(async r=>{document.querySelector('output').textContent=(await r.json()).tag}).catch(()=>{document.querySelector('output').textContent='接口暂时不可用'})</script>`;
  return {format:"lengchuang.web.v1", runtime:"node", files:{
    "index.html":source, "lengchuang.json":JSON.stringify({format:"lengchuang.web.v1",runtime:"node",dataAccess:"shared"}),
    "server.mjs":"import {tag} from './lib/tag.mjs'; export default () => ({status:200,body:{tag}});",
    "lib/tag.mjs":"export const tag='only-in-server';",
  }};
}

test("backend previews, trials and published pages bind each opaque frame to its version", async t => {
  const {context, projects, threads, published: online, draft} = await setup(t);
  const id = projects[0].id, thread = threads.get(id), prior = online.get(id), bundle = bundledWeb();
  const active = draft(thread, bundle.files["index.html"], "全栈草稿", false, bundle);
  let broken = false;
  let pendingTrial;
  const requests = [];
  await context.route("**/backend?**", async route => {
    const url = new URL(route.request().url()), pub = url.pathname === "/api/apps/" + id + "/backend";
    assert.equal(route.request().method(), "POST");
    assert.equal(url.pathname, pub ? "/api/apps/" + id + "/backend" : "/api/projects/" + id + "/backend");
    assert.equal(url.searchParams.get("thread"), pub ? null : id);
    const version = url.searchParams.get("version"), call = route.request().postDataJSON();
    requests.push({pub,version,call});
    assert.match(call.requestId, /^[a-f0-9-]{36}$/);
    let status = 200;
    if (call.path === "/api/health") status = 404;
    if (call.path === "/api/notes" && broken) status = 503;
    if (call.path === "/api/notes" && pendingTrial) await pendingTrial.promise;
    if (call.path === "/api/created") status = 201;
    if (call.path === "/api/empty") status = 204;
    if (call.path === "/api/slow") await new Promise(resolve=>setTimeout(resolve,80));
    return route.fulfill({json:{status,body:{tag:(pub ? "公开 " : "草稿 ") + version,echo:call.body,path:call.path}}});
  });
  const page = await context.newPage();
  await page.goto(url(id));
  await openTool(page,"应用预览");
  await page.getByText("Node.js 后端 · 访客共享业务数据",{exact:true}).waitFor();
  const iframe = page.locator('iframe[title="网页运行预览"]'), inside = page.frameLocator('iframe[title="网页运行预览"]');
  await inside.getByText("草稿 " + active,{exact:true}).waitFor();
  assert.equal((await iframe.getAttribute("sandbox")).includes("allow-same-origin"),false);
  const probe = await inside.getByRole("heading").evaluate(async () => {
    const call = async (url,init) => { const r=await fetch(url,init); return [r.status,await r.json()]; };
    const a = call("/api/slow"), b=call("/api/created",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text:"一次写入"})});
    const [slow,created] = await Promise.all([a,b]);
    const empty=await fetch("/api/empty");
    const wrong=await fetch("/api/../other"), method=await fetch("/api/notes",{method:"TRACE"});
    const oversized=await fetch("/api/notes",{method:"POST",body:"大".repeat(24000)}).then(()=>false,()=>true);
    let cookiesBlocked=false; try { void document.cookie; } catch { cookiesBlocked=true; }
    return {origin:window.origin, slow, created, empty:[empty.status,await empty.text()], wrong:wrong.status, method:method.status,oversized,cookiesBlocked};
  });
  assert.equal(probe.origin,"null"); assert.equal(probe.slow[1].path,"/api/slow");
  assert.equal(probe.created[0],201); assert.deepEqual(probe.created[1].echo,{text:"一次写入"});
  assert.deepEqual(probe.empty,[204,""]); assert.equal(probe.wrong,400); assert.equal(probe.method,400);
  assert.equal(probe.oversized,true); assert.equal(probe.cookiesBlocked,true);
  assert.ok(requests.every(item=>!item.pub && item.version===active && item.call.method!=="TRACE" && item.call.path!=="/api/../other"));
  broken=true; await publish(page); await page.getByText(/试跑未通过/).waitFor();
  assert.equal(online.get(id),prior); assert.ok(requests.every(item=>!item.pub));
  broken=false;
  pendingTrial=Promise.withResolvers();
  const committed=page.waitForResponse(response=>response.url().includes("/versions") && response.request().postDataJSON()?.action==="publish");
  await publish(page); await button(page,"收起工具面板").click();
  pendingTrial.resolve(); pendingTrial=undefined;
  await committed;
  assert.equal(online.get(id),active);
  await openTool(page,"发布"); await published(page);
  const site=await context.newPage(), publicResponse=await site.goto(base+"/p/"+id);
  const wrapper=await publicResponse.text();
  assert.ok(!wrapper.includes("only-in-server") && !wrapper.includes("dataAccess") && !wrapper.includes("server.mjs"));
  await site.frameLocator("iframe").getByText("公开 "+active,{exact:true}).waitFor();
  assert.ok(requests.some(item=>item.pub && item.version===active));
  assert.ok(requests.every(item=>item.call.path!=="/api/health"),"the page already warmed the backend on load");
  const onClick=structuredClone(bundle); onClick.files["index.html"]="<h1>只在点击后读取</h1>";
  const noStartup=draft(thread,onClick.files["index.html"],"没有启动请求",false,onClick);
  await page.reload(); await openTool(page,"发布"); await button(page,"只试跑").click();
  await page.getByText("试跑完成，页面和草稿后端都已响应。").waitFor();
  assert.deepEqual(requests.filter(item=>item.version===noStartup).map(item=>item.call.path),["/api/health"]);
  assert.equal(online.get(id),active);
  assert.equal(new Set(requests.map(item=>item.call.requestId)).size,requests.length);
});

test("multi-file edits, conflict comparison, rollback and reimport preserve selected backend sources", async t => {
  const {context,projects,threads,versions,lists,draft,calls} = await setup(t);
  const id = projects[0].id, thread = threads.get(id), source = bundledWeb(), html = source.files["index.html"];
  const initial = draft(thread,html,"完整项目",false,source);
  await context.route("**/backend?**",route=>route.fulfill({json:{status:200,body:{tag:"当前草稿"}}}));
  const page = await context.newPage(); await page.goto(url(id)); await panel(page,"源码").click();
  const files = page.getByLabel("源码文件"), edit = page.getByLabel("文件源码");
  await files.selectOption("lib/tag.mjs"); await edit.fill("export const tag='编辑后的模块';");
  await files.selectOption("server.mjs"); await edit.fill(source.files["server.mjs"]+"\n// 编辑后的入口");
  await page.reload(); await panel(page,"源码").click(); await files.selectOption("server.mjs");
  assert.match(await edit.inputValue(),/编辑后的入口/);
  const competing=structuredClone(source); competing.files["lib/tag.mjs"]="export const tag='另一份修改';";
  draft(thread,html,"另一个标签页的修改",false,competing);
  await button(page,"保存新版本").click(); const review=page.getByRole("region",{name:"版本对比"});
  await review.getByText("比较源码文件").click(); await review.getByLabel("源码文件").selectOption("lib/tag.mjs");
  assert.match(await review.locator("pre").textContent(),/编辑后的模块/);
  await button(review,"预览当前对话版本").click();
  assert.match(await review.locator("pre").textContent(),/另一份修改/);
  await button(review,"应用为新版本").click(); await page.getByText("源码已保存为新版本。").waitFor();
  const saved = versions.get(thread.headVersionId).bundle;
  assert.equal(saved.files["index.html"],html); assert.match(saved.files["server.mjs"],/编辑后的入口/);
  assert.match(saved.files["lib/tag.mjs"],/编辑后的模块/);
  assert.ok(lists.get(id).some(v=>versions.get(v).detached && versions.get(v).bundle.files["server.mjs"]===saved.files["server.mjs"]));
  await panel(page,"版本历史").click(); const row=page.locator(".ws-version").filter({hasText:"完整项目"});
  const download=page.waitForEvent("download"); await button(row,"下载此版源码").click();
  const zip=unzipSync(await readFile(await (await download).path()));
  for(const [name,content] of Object.entries(source.files)) assert.equal(strFromU8(zip["app/"+name]),content);
  await button(row,"恢复").click(); await page.getByText(/已恢复为新版本/).waitFor();
  assert.deepEqual(versions.get(thread.headVersionId).bundle,versions.get(initial).bundle);

  const archive=Buffer.from(createSourceArchive(html,source));
  let imported;
  await context.route("**/api/projects/import",route=>{ imported=route.request().postDataJSON(); return route.fulfill({json:{id}}); });
  await context.route("**/api/import/github",route=>route.fulfill({body:archive,contentType:"application/zip"}));
  for(const origin of ["file","git"]) {
    await page.goto(base+"/workspace"); await button(page,"从源码创建").click();
    const dialog=page.getByRole("dialog");
    if (origin==="file") await dialog.locator("input[type=file]").setInputFiles({name:"作品.zip",mimeType:"application/zip",buffer:archive});
    else { await button(dialog,"Git 仓库").click(); await dialog.locator("input[type=url]").fill("https://github.com/example/notes"); }
    await button(dialog,"开始").click(); await page.waitForURL(url(id));
    assert.deepEqual(imported.bundle,source); assert.equal(imported.html,html);
    assert.equal(imported.title,"团队笔记"); imported=undefined;
  }
  assert.ok(calls.some(call=>call.post?.action==="save" && call.post.bundle.files["server.mjs"]===saved.files["server.mjs"]));
});

test("static component projects preview live edits, trial without backend, and download the selected version", async t => {
  const {context,projects,threads,draft,runtime,tasks,calls} = await setup(t);
  const id = projects[0].id, thread = threads.get(id), base = componentProject();
  const firstHtml = await buildFrontend(base);
  draft(thread, firstHtml, "组件首版", false, base);
  const second = structuredClone(base);
  second.files["src/text.ts"] = 'export const label: string = "新版";';
  draft(thread, await buildFrontend(second), "组件新版", false, second);
  const live = structuredClone(second);
  live.files["src/text.ts"] = 'export const label: string = "实时修改";';
  runtime.set(id, await buildFrontend(live));
  tasks.get(id).push({id:randomUUID(),status:"running",prompt:"修改组件"});
  const page = await context.newPage();
  await page.goto(url(id));
  await openTool(page,"应用预览");
  await page.frameLocator(".ws-output iframe").getByRole("heading",{name:"实时修改 0"}).waitFor();
  await page.getByText("静态多文件应用",{exact:true}).waitFor();
  await openTool(page,"发布");
  await button(page,"只试跑").click();
  await page.getByText("试跑完成，网页已在浏览器中加载。").waitFor();
  await page.frameLocator(".ws-trial-result iframe").getByRole("heading",{name:"新版 0"}).waitFor();
  assert.ok(!calls.some(call => call.path.endsWith("/backend")));
  await openTool(page,"版本历史");
  const row = page.locator(".ws-version").filter({hasText:"组件首版"});
  const downloaded = page.waitForEvent("download");
  await button(row,"下载此版源码").click();
  const archive = unzipSync(await readFile(await (await downloaded).path()));
  assert.equal(strFromU8(archive["index.html"]),firstHtml);
  assert.equal(strFromU8(archive["app/src/text.ts"]),base.files["src/text.ts"]);
});

test("sidebar right-click menu renames and deletes projects without reloading and blocks deletion while a task is running", async t => {
  const {context,projects,tasks,calls} = await setup(t);
  const page = await context.newPage();
  const nav = page.getByRole("complementary", { name: "工作台导航" });
  await page.goto(url(projects[0].id));
  await heading(page, "项目 1").waitFor();
  await page.evaluate(() => { window.__lcNoReload = "kept"; });

  // Right-click project 1 in sidebar -> inline rename -> instant update with zero reload
  await nav.getByRole("link", { name: "项目 1", exact: true }).click({ button: "right" });
  const menu = page.getByRole("menu", { name: "项目操作" });
  await menu.waitFor();
  await menu.getByRole("menuitem", { name: "重命名" }).click();
  const inlineInput = nav.getByLabel("重命名项目");
  await inlineInput.waitFor();
  await inlineInput.fill("智能财务助手");
  await inlineInput.press("Enter");
  await heading(page, "智能财务助手").waitFor();
  await nav.getByRole("link", { name: "智能财务助手", exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.__lcNoReload), "kept", "renaming must not reload the browser");
  assert.ok(calls.some(c => c.method === "PATCH" && c.path === `/api/projects/${projects[0].id}` && c.body?.title === "智能财务助手"));

  // Attempting to delete a project with a running task shows 409 alert inside confirmation dialog
  const busyProjectId = projects[1].id;
  tasks.get(busyProjectId).push({ id: randomUUID(), status: "running", prompt: "正在生成" });
  await nav.getByRole("link", { name: "项目 2", exact: true }).click({ button: "right" });
  await page.getByRole("menu", { name: "项目操作" }).getByRole("menuitem", { name: "删除项目" }).click();
  const busyDialog = page.getByRole("dialog", { name: "删除项目" });
  await busyDialog.waitFor();
  await button(busyDialog, "确认删除").click();
  await busyDialog.getByRole("alert").filter({ hasText: "该项目还有正在执行的任务" }).waitFor();
  await button(busyDialog, "取消").click();
  await busyDialog.waitFor({ state: "hidden" });
  await nav.getByRole("link", { name: "项目 2", exact: true }).waitFor();

  // Right-click active project -> delete -> navigates cleanly to next remaining project without reload
  const deletedId = projects[0].id;
  await nav.getByRole("link", { name: "智能财务助手", exact: true }).click({ button: "right" });
  await page.getByRole("menu", { name: "项目操作" }).getByRole("menuitem", { name: "删除项目" }).click();
  const deleteDialog = page.getByRole("dialog", { name: "删除项目" });
  await deleteDialog.waitFor();
  await button(deleteDialog, "确认删除").click();
  await deleteDialog.waitFor({ state: "hidden" });
  await page.waitForURL(url(busyProjectId));
  await heading(page, "项目 2").waitFor();
  assert.equal(await nav.getByRole("link", { name: "智能财务助手", exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => window.__lcNoReload), "kept", "deleting active project must not reload the browser");
  assert.ok(calls.some(c => c.method === "DELETE" && c.path === `/api/projects/${deletedId}`));

  // Rename from /workspace?view=projects card modal also works without reload
  await nav.getByRole("link", { name: "项目列表", exact: true }).click();
  await heading(page, "我的项目").waitFor();
  await page.getByRole("button", { name: "重命名 项目 3", exact: true }).click();
  const renameDialog = page.getByRole("dialog", { name: "重命名项目" });
  await renameDialog.waitFor();
  await renameDialog.getByLabel("项目名称").fill("设计作品集");
  await button(renameDialog, "保存名称").click();
  await renameDialog.waitFor({ state: "hidden" });
  await heading(page, "设计作品集").waitFor();
  assert.equal(await page.evaluate(() => window.__lcNoReload), "kept", "renaming from project cards must not reload");
});

test("stopping a sandbox turn overrides a stale round 24 frame after disconnect and reload", async t => {
  const { context, projects, messages, threads, calls } = await setup(t);
  const project = projects[0];
  const job = {id: randomUUID(), messageId: messages.get(project.id)[0].id, status: "running", ...models[0]};
  const stale = {version: 2, jobId: job.id, status: "running", phase: "第 24 轮：继续编写与验证…",
    updatedAt: 10, previewUrl: null, steps: [{id: "text", kind: "text", status: "running", startedAt: 1, text: "交付完成"}]};
  await context.route(urlPattern => urlPattern.pathname === "/api/projects/" + project.id, route => route.fulfill({
    json: {project, thread: threads.get(project.id), messages: messages.get(project.id), task: job,
      tasks: job.status === "running" ? [job] : [],
      activities: [{jobId: job.id, messageId: job.messageId, status: job.status, v2Activity: stale}]},
  }));
  await context.route("**/stream?*", route => route.fulfill({contentType: "text/event-stream",
    body: "event: snapshot\ndata: " + JSON.stringify({...stale, updatedAt: 20}) + "\n\n"}));
  await context.route("**/tasks?*", route => {
    assert.deepEqual(route.request().postDataJSON(), {jobId: job.id, action: "cancel"});
    job.status = "cancelled";
    return route.fulfill({json: {ok: true}});
  });
  const page = await context.newPage();
  await page.goto(url(project.id));
  const dock = page.locator(".ws-run-dock");
  await dock.getByText(stale.phase).waitFor();
  await dock.getByRole("button", {name: "停止生成"}).click();
  const assertStopped = async () => {
    await dock.getByText("本轮已停止").waitFor();
    await page.getByText("中断前的部分输出", {exact: true}).waitFor();
    assert.doesNotMatch(await page.locator(".ws-conversation-turn").last().innerText(), /继续编写与验证|正在生成回复/);
    assert.equal(await dock.getByRole("button", {name: "停止生成"}).count(), 0);
  };
  await assertStopped();
  await page.reload();
  await assertStopped();
  assert.ok(!calls.some(call => call.path.endsWith("/messages")));
});
