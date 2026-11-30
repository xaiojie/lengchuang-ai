import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { publishedDocument } from "../../components/studio/preview.ts";
import { runBrowserCheck } from "../../services/browser-runtime/driver.mjs";
import { runAppCheck } from "../../services/harness/check-app.mjs";
import { buildCompletionResult, previewHtml, restoreSourceWorkspace } from "../../services/harness/source.mjs";
import { buildFrontend } from "../../shared/web-build.mjs";
import { componentProject } from "../fixtures/component-project.mjs";

test("component sources produce the same offline page for preview, completion, browser checks and a restored workspace", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "lc-component-"));
  t.after(() => rm(workspace, {recursive: true, force: true}));
  const original = componentProject();
  restoreSourceWorkspace(workspace, original.files);
  const result = await buildCompletionResult(workspace, "就绪");
  assert.equal(result.state, "ready", result.text);
  assert.deepEqual(result.bundle, original);
  assert.equal(await previewHtml(workspace), result.html);
  assert.equal(result.html, await buildFrontend(original));
  assert.doesNotMatch(result.html, /<script[^>]* src=|<link[^>]*stylesheet/);
  assert.match(result.html, /max-width:24rem/);
  assert.deepEqual(await runAppCheck({mode: "source"}, {workspace, signal: AbortSignal.timeout(10_000)}), {status: "done", code: "ok"});
  const channel = process.env.PLAYWRIGHT_CHANNEL || (process.platform === "darwin" && existsSync("/Applications/Google Chrome.app") ? "chrome" : undefined);
  for (const viewport of ["mobile", "desktop"]) {
    const steps = [{action: "expectText", target: "已记录 0"}, {action: "click", target: "增加"},
      {action: "expectText", target: "已记录 1"}, {action: "layout"}];
    const receipt = await runBrowserCheck({document: publishedDocument("component-check", result.html), backend: false, steps, viewport},
      null, {channel, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH});
    assert.deepEqual(receipt, {ok:true, code:"ok", passed:4, total:4, viewport});
  }
  original.files["src/text.ts"] = 'export const label: string = "新版记录";';
  restoreSourceWorkspace(workspace, original.files);
  const revised = await buildCompletionResult(workspace, "完成修订");
  assert.match(revised.html, /新版记录/);
  restoreSourceWorkspace(workspace, result.bundle.files);
  assert.deepEqual(await buildCompletionResult(workspace, "就绪"), result);
});

test("component compiler uses only project source and the curated frontend libraries", async () => {
  for (const specifier of ["node:fs", "/etc/hosts", "../../package.json", "../server.mjs", "mysql2", "react-dom/server", "https://invalid.test/main.js"]) {
    const b = componentProject("node");
    b.files["src/main.tsx"] = "import " + JSON.stringify(specifier);
    await assert.rejects(buildFrontend(b), /无法离线解析/);
  }
  const b = componentProject();
  b.files["src/text.ts"] = 'export const label: string = ;';
  await assert.rejects(buildFrontend(b), error => error.path === "src/text.ts" && error.line === 1);
  b.files["index.html"] = '<script src="https://invalid.test/app.js"></script>';
  await assert.rejects(buildFrontend(b), /frontend.entry/);
});

test("offline HTML embeds local images, icons and CSS and preserves fragment navigation", async t => {
  const bundle = componentProject();
  bundle.files["src/logo.svg"] = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="16"><rect width="24" height="16" fill="red"/></svg>';
  bundle.files["src/main.tsx"] = 'import logo from "./logo.svg"; document.querySelector("#jsx").src = logo;';
  bundle.files["src/layout.css"] = '#css{background-image:url(logo.svg)}';
  bundle.files["index.html"] = `<!doctype html><html><head><link rel="icon" href="src/logo.svg">
    <link rel="stylesheet" href="./src/layout.css"><style>#inline{background-image:url(src/logo.svg)}</style></head>
    <body><img id="logo" src="./src/logo.svg"><img id="jsx"><a href="#section">进入</a>
    <div id="css"></div><div id="inline"></div><div id="attribute" style="background-image:url('/src/logo.svg')"></div>
    <section id="section">正文</section></body></html>`;
  const html = await buildFrontend(bundle);
  const dir = await mkdtemp(join(tmpdir(), "lc-component-assets-"));
  t.after(() => rm(dir, {force:true, recursive:true}));
  const path = join(dir, "index.html");
  await writeFile(path, html);
  const channel = process.env.PLAYWRIGHT_CHANNEL || (process.platform === "darwin" && existsSync("/Applications/Google Chrome.app") ? "chrome" : undefined);
  const browser = await chromium.launch({channel, executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH});
  t.after(() => browser.close());
  const context = await browser.newContext({offline:true});
  const page = await context.newPage(), external = [];
  page.on("request", request => {
    if (!request.url().startsWith("data:") && request.url() !== pathToFileURL(path).href) external.push(request.url());
  });
  await page.goto(pathToFileURL(path).href);
  assert.deepEqual(await page.locator("img").evaluateAll(async images => {
    await Promise.all(images.map(image => image.decode()));
    return images.map(image => [image.naturalWidth, image.naturalHeight]);
  }), [[24,16],[24,16]]);
  assert.match(await page.locator("link[rel=icon]").getAttribute("href"), /^data:image\/svg\+xml/);
  for (const id of ["css","inline","attribute"]) {
    const style = await page.locator("#" + id).evaluate(el => getComputedStyle(el).backgroundImage);
    assert.match(style, /^url\("data:image\/svg\+xml/);
  }
  await page.getByRole("link", {name:"进入"}).click();
  assert.equal(new URL(page.url()).hash,"#section");
  assert.deepEqual(external, []);
});

test("missing, remote and unsupported template assets fail the component build", async () => {
  for (const tag of [
    '<img src="./src/missing.svg">', '<img src="https://invalid.test/a.svg">', '<input type="image" src="//invalid.test/a.png">',
    '<link rel="icon" href="src/missing.ico">', '<link rel="preload" href="https://invalid.test/font.woff">',
    '<picture><source srcset="src/a.webp 1x"><img></picture>', '<iframe src="https://invalid.test/frame"></iframe>',
    '<style>b{background:url(https://invalid.test/a.png)}</style>', '<style>b{background:image-set("https://invalid.test/a.png" 1x)}</style>',
    '<template><img src="/src/missing.svg"></template>',
  ]) {
    const bundle = componentProject();
    bundle.files["index.html"] = tag + '<div id="root"></div>';
    await assert.rejects(buildFrontend(bundle), /离线|本地|srcset/);
  }
  const legacy = componentProject("node");
  legacy.files["lengchuang.json"] = JSON.stringify({format:legacy.format, runtime:"node"});
  legacy.files["index.html"] = '<a href="#chapter">原始单页</a>';
  assert.equal(await buildFrontend(legacy), legacy.files["index.html"]);
});
