import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { strFromU8, unzipSync } from "fflate";
import { chromium } from "playwright-core";
import { openTool } from "../workspace-controls.mjs";

const origin = process.env.APP_BASE_URL || "http://127.0.0.1:18754";
if (new URL(origin).origin !== "http://127.0.0.1:18754") throw Error("Requires the private full-stack staging origin.");
const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || "chrome"});
const context = () => browser.newContext({baseURL:origin});
async function call(ctx,path,data,status=200) {
  const res = data === undefined ? await ctx.request.get(path) :
    await ctx.request.post(path,{data,headers:{Origin:origin}});
  assert.equal(res.status(),status,path+" "+(res.status()===status ? "" : (await res.text()).slice(0,300)));
  return res.json();
}
async function versionFor(ctx, project, previous=null) {
  const until = Date.now()+185_000;
  while(Date.now()<until) {
    const d=await call(ctx,project);
    if (d.task?.status==="failed" || d.task?.status==="waiting_key") throw Error(d.task.detail);
    if (d.thread.headVersionId && d.thread.headVersionId!==previous && d.task.status==="ready") return call(ctx,project+"/versions");
    await delay(600);
  }
  throw Error("等待生成结果超时。");
}
async function displayed(frame, value) {
  await frame.locator("output").filter({hasText:value}).waitFor({timeout:45000});
}
const plans=[];
try {
  for (const [runtime,who] of [["node","a"],["python","b"]]) {
    const owner=await context(), id=randomUUID();
    await call(owner,"/api/auth/register",{email:"fs-"+id+"@example.invalid",password:randomUUID()},201);
    await call(owner,"/api/account/model",{provider:"deepseek",key:"fixture-"+who+"-"+id});
    const marker="lc-fullstack-"+runtime+"-"+who+"-"+id;
    const created=await call(owner,"/api/projects",{prompt:"做一个多人留言簿，使用 "+runtime+" 后端。 "+marker+"-r1",requestId:randomUUID()},201);
    plans.push({owner,runtime,marker,id:created.project.id, sentinel:"server-only-"+id});
  }
  for (const [i,plan] of plans.entries()) {
    const {owner,runtime,marker,id,sentinel}=plan;
    const project="/api/projects/"+id, pub="/p/"+id, versions=project+"/versions";
    const first=await versionFor(owner,project);
    assert.equal(first.bundle.runtime,runtime);
    assert.equal(Object.keys(first.bundle.files).length,4);
    assert.equal(first.bundle.files["index.html"],first.source);
    await call(plans[1-i].owner,versions,undefined,404);
    await call(plans[1-i].owner,project+"/backend?version="+first.thread.headVersionId,{method:"GET",path:"/api/notes"},404);
    const work=await owner.newPage();
    await work.goto("/workspace/"+id);
    await openTool(work,"应用预览");
    const preview=work.frameLocator('iframe[title="网页运行预览"]');
    await displayed(preview,"revision-1");
    await preview.getByRole("textbox").fill("预览数据");
    await preview.getByRole("button",{name:"提交"}).click();
    await displayed(preview,"预览数据");
    const publish=async (version,base) => call(owner,versions,{action:"publish",version,basePublishedVersionId:base});
    const v1=first.thread.headVersionId;
    await work.getByRole("button",{name:"发布",exact:true}).last().click();
    await work.getByRole("button",{name:/试跑并(重新)?发布/}).click();
    await work.getByText("已发布，可以打开或复制作品链接。").waitFor({timeout:65_000});
    const guest=await context(), other=await context();
    const page=await guest.newPage(), secondPage=await other.newPage();
    const res=await page.goto(pub);
    assert.ok(!(await res.text()).includes(sentinel),"Public wrapper must contain only front-end source.");
    const frame=page.frameLocator("iframe"), second=secondPage.frameLocator("iframe");
    await displayed(frame,"revision-1");
    assert.ok(!(await frame.locator("output").innerText()).includes("预览数据"));
    const note=runtime+" 访客留言";
    await frame.getByRole("textbox").fill(note);
    await frame.getByRole("button",{name:"提交"}).click();
    await displayed(frame,note);
    await secondPage.goto(pub);
    await displayed(second,note);
    await call(owner,project+"/messages",{prompt:"只改后端返回的版本号。 "+marker+"-r2",requestId:randomUUID()});
    const next=await versionFor(owner,project,v1), v2=next.thread.headVersionId;
    assert.equal(first.source,next.source);
    assert.notDeepEqual(first.bundle.files,next.bundle.files);
    await publish(v2,v1);
    await secondPage.reload();
    await displayed(second,"revision-2");
    await displayed(second,note);
    const restore=await call(owner,versions,{action:"restore",base:v2,version:v1});
    await publish(restore.version,v2);
    await secondPage.reload();
    await displayed(second,"revision-1"); await displayed(second,note);
    await work.reload();
    await work.getByRole("button",{name:"版本历史",exact:true}).last().click();
    const download=work.waitForEvent("download");
    await work.getByRole("button",{name:"下载此版源码"}).first().click();
    const archive=unzipSync(await readFile(await (await download).path()));
    for (const [name,text] of Object.entries(first.bundle.files)) {
      const entry=Object.keys(archive).find(path=>path===name||path==="app/"+name||path.endsWith("/app/"+name));
      assert.ok(entry,"Archive missing "+name);assert.equal(strFromU8(archive[entry]),text);
    }
    for (const session of [guest,other]) await session.close();
    await work.close();
    console.log(runtime+" passed official Harness generation twice, backend-only revision, real preview, two-browser shared state, repeat publication, rollback and source ZIP.");
  }
} finally { await browser.close(); }
