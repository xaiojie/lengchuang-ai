import { lstatSync, opendirSync } from "node:fs";
import { join } from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { MAX_SOURCE_BYTES, MAX_SOURCE_FILES, validateSourcePath } from "../../shared/web-bundle.mjs";
import { BROWSER_ACTIONS, BROWSER_VIEWPORTS, MAX_BROWSER_STEPS } from "../../shared/browser-check.mjs";
import { MAX_PLAN_STEPS, sanitizeActivity } from "../../shared/job-activity.mjs";
import { allowsPath, publicPlan } from "./access.mjs";
import { describeCheck, runAppCheck } from "./check-app.mjs";
import { gatewayBase } from "./lc-llm.mjs";
import { readText, replaceToolFiles } from "./source.mjs";

const string = { type: "string" }, positive = { type: "integer", minimum: 1 };
const obj = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const arr = (items, maxItems) => ({ type: "array", items, minItems: 1, maxItems });
const values = options => ({ type: "string", enum: options });
const file = obj({ path: string, content: string }, ["path","content"]);
const readRange = obj({ path: string, start_line: positive, end_line: positive }, ["path"]);
const edit = obj({ old_text: string, new_text: string }, ["old_text","new_text"]);
const apiCase = obj({ method: values(["GET","HEAD","POST","PUT","PATCH","DELETE"]), path: string, body: {}, expectStatus: { type: "integer" },
  expect: obj({ at: { type: "array", items: { type: ["string","integer"] } }, equals: { type: ["string","number","boolean","null"] } }, ["at","equals"]) },
["method","path","expectStatus"]);
const definition = (name, description, parameters) => ({ name, description, parameters });
export const toolDefinitions = [
  definition("todo_write", "Replace the public plan with 1–12 short Chinese steps. Mark actual progress.", obj({ todos: arr(obj({
    content: string, status: values(["pending","in_progress","completed"]),
  }, ["content","status"]), MAX_PLAN_STEPS) }, ["todos"])),
  definition("list_files", "List source files with their UTF-8 byte sizes and line counts. The remaining file and byte quota is always project-wide. An optional path filters the list.", obj({ path: string })),
  definition("search_files", "Find matching lines in project source. query is a literal unless regex is true. Optional path scopes the search.", obj({
    query: string, regex: { type: "boolean" }, path: string,
  }, ["query"])),
  definition("read_files", "Read 1–8 project files with absolute line numbers starting at 1. Use start_line and end_line to page through long files.",
    obj({ files: arr(readRange, 8) }, ["files"])),
  definition("write_files", "Atomically create or replace 1–12 whole source files in this project.", obj({ files: arr(file, 12) }, ["files"])),
  definition("write", "Create or replace one whole file. file_path is relative to the project.", obj({ file_path: string, content: string }, ["file_path","content"])),
  definition("edit_file", "Replace unique literal text in one file. Supply old_text and new_text, or ordered edits. All edits must succeed.",
    obj({ path: string, old_text: string, new_text: string, edits: arr(edit, 100) }, ["path"])),
  definition("delete_file", "Delete one regular source file using its relative path.", obj({ path: string }, ["path"])),
  definition("check_app", "Run an actual check on the current source. Use source for syntax, api for 1–4 actual backend cases, or browser for a journey at desktop or mobile. Browser steps take exact visible names. reload and layout take no arguments.",
    obj({ mode: values(["source","api","browser"]), cases: arr(apiCase, 4), viewport: values(BROWSER_VIEWPORTS),
      steps: arr(obj({ action: values(BROWSER_ACTIONS), target: string, value: string }, ["action"]), MAX_BROWSER_STEPS) }, ["mode"])),
];

const validText = value => typeof value === "string" && value.isWellFormed() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(value);
const plain = value => value != null && typeof value === "object" && [null,Object.prototype].includes(Object.getPrototypeOf(value));
function schema(input, keys, required = []) {
  if (!plain(input) || !Object.keys(input).every(k => keys.includes(k)) || !required.every(k => Object.hasOwn(input,k)))
    throw Error("工具参数不完整或包含不支持的字段。");
}
function batch(files, max) {
  if (!Array.isArray(files) || !files.length || files.length > max) throw Error("请提交 1 至 " + max + " 项。");
  return files;
}
function checkPath(root, value, directory = false) {
  validateSourcePath(value, directory);
  if (!lstatSync(root).isDirectory() || !allowsPath(root, value)) throw Error("只能访问项目中的普通文本源码。");
  return value;
}
function walk(root, scope, visit) {
  if (!lstatSync(root).isDirectory()) throw Error("无法打开项目目录。");
  let count = 0, dirs = 0, bytes = 0;
  function fileEntry(path, info) {
    if (!info.isFile() || info.nlink !== 1) throw Error("请移除源码中的链接和特殊文件。");
    if (++count > MAX_SOURCE_FILES) throw Error("项目最多可包含 64 个文件。");
    bytes += info.size;
    if (bytes > MAX_SOURCE_BYTES) throw Error("项目源码总量超过 512 KiB。");
    visit(path, info);
  }
  function scan(prefix) {
    const dir = opendirSync(join(root, prefix));
    try {
      let entry;
      while ((entry = dir.readSync()) !== null) {
        if (!prefix && entry.name.startsWith(".")) continue; // Workspace markers and recovery journals.
        const path = prefix ? prefix + "/" + entry.name : entry.name;
        const info = lstatSync(join(root, path));
        checkPath(root, path, info.isDirectory());
        if (info.isDirectory()) {
          if (++dirs > MAX_SOURCE_FILES * 8) throw Error("项目中的目录过多。");
          scan(path);
        } else fileEntry(path, info);
      }
    } finally { dir.closeSync(); }
  }
  if (scope !== undefined) {
    checkPath(root, scope, true);
    const info = lstatSync(join(root, scope));
    if (!info.isDirectory()) { checkPath(root, scope); fileEntry(scope, info); return; }
  }
  scan(scope ?? "");
}
function snapshot(root, scope) {
  const files = Object.create(null);
  let remaining = MAX_SOURCE_BYTES;
  walk(root, scope, path => {
    const { text, size } = readText(join(root,path), remaining, true);
    remaining -= size;
    files[path] = text;
  });
  return files;
}
// A final line terminator ends its line; it does not create a further empty line.
function sourceLines(text) {
  const lines = text.split(/\r\n|[\r\n]/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

function listFiles(root, scope) {
  if (scope !== undefined) {
    checkPath(root, scope, true);
    if (!lstatSync(join(root, scope)).isDirectory()) checkPath(root, scope);
  }
  let fileCount = 0, totalBytes = 0;
  const rows = [];
  walk(root, undefined, (path, info) => {
    ++fileCount;
    totalBytes += info.size;
    if (scope !== undefined && path !== scope && !path.startsWith(scope + "/")) return;
    const { text, size } = readText(join(root, path), MAX_SOURCE_BYTES, true);
    rows.push(path + "\t" + size + " 字节\t" + sourceLines(text).length + " 行");
  });
  rows.sort();
  if (!rows.length) rows.push("当前范围内暂无源码。");
  rows.push("项目剩余配额：" + (MAX_SOURCE_FILES - fileCount) + " 个文件，" + (MAX_SOURCE_BYTES - totalBytes) + " 字节。");
  return rows.join("\n");
}

// Compare up to three significant lines from the requested fragment using adjacent
// character pairs. This stays linear in project size with bounded per-line work.
function pairs(text) {
  const grams = new Set();
  for (let i = 1; i < text.length; i++) grams.add(text.slice(i - 1, i + 1));
  return grams;
}
function nearestLine(lines, oldText) {
  const requested = sourceLines(oldText.slice(0, 4096));
  const normalized = text => text.trim().replace(/\s+/gu, " ").slice(0, 400);
  const anchors = requested.map((text, offset) => ({ text: normalized(text), offset }))
    .filter(a => a.text).sort((a, b) => b.text.length - a.text.length).slice(0, 3);
  for (const a of anchors) a.grams = pairs(a.text);
  if (!anchors.length) return { index: 0, matched: false };
  const scores = new Float64Array(lines.length);
  let best = 0, score = 0;
  for (const [i, line] of lines.entries()) {
    const candidate = normalized(line);
    if (!candidate) continue;
    const grams = pairs(candidate);
    for (const a of anchors) {
      if (i < a.offset) continue;
      let overlap = 0;
      for (const g of grams) if (a.grams.has(g)) ++overlap;
      const exact = candidate === a.text;
      const similarity = exact ? 2 : candidate.includes(a.text) ? 1 :
        2 * overlap / Math.max(1, a.grams.size + grams.size);
      // A repeated brace or return statement cannot by itself outrank a better
      // match for the whole multiline fragment at a later location.
      const start = i - a.offset;
      scores[start] += similarity * Math.min(80, a.text.length);
      if (scores[start] > score) { best = start; score = scores[start]; }
    }
  }
  return { index: best, matched: score > 0 };
}

function editProblem(path, source, oldText, step, ambiguous, sameSource) {
  let message = "第 " + step + " 项编辑" + (ambiguous ? "匹配了多处原文" : "未匹配到原文") + "，本次编辑均未写入。";
  const lines = sourceLines(source);
  if (!lines.length) return message + " 当前文件 " + path + " 为空（0 行）。";
  let index;
  if (ambiguous && sameSource) {
    const first = source.indexOf(oldText);
    const next = source.indexOf(oldText, first + 1);
    const lineNumber = offset => {
      const beforeCRLF = source[offset - 1] === "\r" && source[offset] === "\n" ? offset - 1 : offset;
      return source.slice(0, beforeCRLF).split(/\r\n|[\r\n]/).length;
    };
    index = lineNumber(first) - 1;
    message += " 前两处位于第 " + (index + 1) + "、" + lineNumber(next) + " 行。";
  } else {
    const nearest = nearestLine(lines, oldText);
    index = nearest.index;
    message += nearest.matched ? " 当前文件最接近的位置为第 " + (index + 1) + " 行。" : " 未找到相近文本，以下为文件开头。";
  }
  const context = [];
  for (let n = Math.max(0, index - 1); n <= Math.min(lines.length - 1, index + 1); ++n)
    context.push(path + ":" + (n + 1) + ": " + lines[n].slice(0, 240) + (lines[n].length > 240 ? "…" : ""));
  return message + "\n" + context.join("\n");
}
function validateTree(files) {
  const paths = Object.keys(files);
  if (paths.length > MAX_SOURCE_FILES) throw Error("项目最多可包含 64 个文件。");
  let bytes = 0;
  const seen = new Map();
  for (const path of paths) {
    let prefix = "";
    for (const part of path.split("/")) {
      prefix = prefix ? prefix + "/" + part : part;
      const before = seen.get(prefix.toLowerCase());
      if ((before && before !== prefix) || (prefix !== path && Object.hasOwn(files,prefix)))
        throw Error("源码路径存在大小写或目录重名冲突。");
      seen.set(prefix.toLowerCase(),prefix);
    }
    if (!validText(files[path])) throw Error("源码必须为有效 UTF-8 文本。");
    bytes += Buffer.byteLength(files[path]);
    if (bytes > MAX_SOURCE_BYTES) throw Error("项目源码总量超过 512 KiB。");
  }
}
const writing = new Set();
async function mutate(name, input, ctx) {
  const { workspace, signal } = ctx;
  if (writing.has(workspace)) throw Error("另一项文件修改正在进行，请重试。");
  writing.add(workspace);
  const events = [];
  try {
    const result = snapshot(workspace);
    const touched = new Set();
    function target(path, kind) {
      checkPath(workspace,path);
      if (touched.has(path)) throw Error("一批写入中不能重复指定同一文件。");
      if (lstatSync(join(workspace,path), { throwIfNoEntry:false })?.isDirectory()) throw Error("请指定普通文件。");
      touched.add(path);
      events.push({kind,path});
    }
    if (name === "write_files" || name === "write") {
      const entries = name === "write" ? [{ path: input.file_path, content: input.content }] : batch(input.files, 12);
      for (const f of entries) {
        schema(f, ["path","content"], ["path","content"]); target(f.path, "write");
        if (!validText(f.content)) throw Error("源码必须为有效 UTF-8 文本。");
        result[f.path] = f.content;
      }
    } else {
      target(input.path, "edit");
      if (!Object.hasOwn(result,input.path)) throw Error("文件不存在。");
      if (name === "delete_file") delete result[input.path];
      else {
        const single = !Object.hasOwn(input,"edits");
        if (!single && ("old_text" in input || "new_text" in input)) throw Error("请使用一种编辑格式。");
        const edits = single ? [{ old_text: input.old_text, new_text: input.new_text }] : batch(input.edits,100);
        let text = result[input.path];
        for (const [index, e] of edits.entries()) {
          schema(e, ["old_text","new_text"], ["old_text","new_text"]);
          if (!validText(e.old_text) || !e.old_text || !validText(e.new_text)) throw Error("编辑需要有效的原文与替换文本。");
          const start = text.indexOf(e.old_text);
          const ambiguous = start >= 0 && text.indexOf(e.old_text, start + 1) !== -1;
          if (start < 0 || ambiguous)
            throw Error(editProblem(input.path, result[input.path], e.old_text, index + 1, ambiguous, text === result[input.path]));
          text = text.slice(0,start) + e.new_text + text.slice(start + e.old_text.length);
          if (Buffer.byteLength(text) > MAX_SOURCE_BYTES) throw Error("项目源码总量超过 512 KiB。");
        }
        result[input.path] = text;
      }
    }
    validateTree(result);
    await replaceToolFiles(workspace, result, signal);
    ctx.onChanged?.();
    for (const event of events) ctx.onFile?.({ ...event, status: "done" });
    return "已更新 " + [...touched].join("、");
  } catch (error) {
    if (!signal.aborted) for (const event of events) ctx.onFile?.({ ...event, status: "failed" });
    throw error;
  } finally { writing.delete(workspace); }
}

const OUTPUT_BYTES = 48 * 1024;
function readFiles(input, ctx) {
  const files = batch(input.files,8);
  const out = [];
  let total = 0;
  for (const item of files) {
    schema(item,["path","start_line","end_line"],["path"]);
    const { path, start_line: start = 1, end_line: end = Number.MAX_SAFE_INTEGER } = item;
    checkPath(ctx.workspace,path);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) throw Error("行号范围无效。");
    const { text } = readText(join(ctx.workspace,path), MAX_SOURCE_BYTES, true);
    let line = start;
    const excerpt = [];
    const lines = sourceLines(text);
    for (; line <= Math.min(end,lines.length); ++line) {
      const value = line + ": " + lines[line-1];
      const bytes = Buffer.byteLength(value)+1;
      if (total + bytes > OUTPUT_BYTES) {
        const prefix = line + ": ";
        const left = OUTPUT_BYTES - total - Buffer.byteLength(prefix);
        if (left > 0) {
          const chunk = Buffer.from(lines[line-1]).subarray(0, left);
          excerpt.push(prefix + new TextDecoder().decode(chunk, { stream: true }) + "…");
        }
        total = OUTPUT_BYTES;
        break;
      }
      excerpt.push(value); total += bytes;
    }
    out.push(path + "（共 " + lines.length + " 行，从第 " + start + " 行读取）\n" + excerpt.join("\n"));
    ctx.onFile?.({ kind:"read", path, status:"done" });
    if (total >= OUTPUT_BYTES) { out.push("输出已截断，请缩小行号范围继续读取。"); break; }
  }
  return out.join("\n\n");
}

function scanLines(files, query, regex) {
  const re = regex ? new RegExp(query,"u") : null;
  const matches = [];
  for (const [path, source] of Object.entries(files)) {
    const lines = sourceLines(source);
    for (let i = 0; i < lines.length; ++i) {
      const line = lines[i];
      const at = re ? line.search(re) : line.indexOf(query);
      if (at < 0) continue;
      const start = Math.max(0,at-80);
      matches.push(path + ":" + (i+1) + ": " + (start ? "…" : "") + line.slice(start,start+240));
      if (matches.length >= 60) return matches.join("\n") + "\n已达到 60 条结果上限。";
    }
  }
  return matches.join("\n") || "未找到匹配的源码。";
}

if (!isMainThread && workerData?.lcRegexSearch) {
  try { parentPort.postMessage({ text:scanLines(workerData.files,workerData.query,true) }); }
  catch { parentPort.postMessage({ error:"无效的正则表达式。" }); }
}
async function search(input, ctx) {
  if (typeof input.query !== "string" || !input.query.length || input.query.length > 256 ||
      (Object.hasOwn(input,"regex") && typeof input.regex !== "boolean")) throw Error("请提交不超过 256 个字符的查询。");
  const files = snapshot(ctx.workspace,input.path);
  if (!input.regex) return scanLines(files,input.query,false);
  const worker = new Worker(new URL(import.meta.url), {
    workerData:{ lcRegexSearch:true, files, query:input.query }, env:{}, execArgv:[],
    resourceLimits:{ maxOldGenerationSizeMb:48, maxYoungGenerationSizeMb:8, stackSizeMb:2 },
  });
  // V8 regex evaluation is synchronous. Terminate its dedicated worker on timeout or cancellation.
  const { signal } = ctx;
  let timer, abort;
  try {
    return await new Promise((resolve,reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort",abort,{once:true});
      timer = setTimeout(() => reject(Error("正则搜索超时，请简化表达式。")),750);
      worker.once("message", msg => msg.error ? reject(Error(msg.error)) : resolve(msg.text));
      worker.once("error", () => reject(Error("正则搜索失败。")));
      worker.once("exit", () => reject(Error("正则搜索已中断。")));
      if (signal.aborted) abort();
    });
  } finally {
    clearTimeout(timer); signal.removeEventListener("abort",abort);
    await worker.terminate();
  }
}
async function check(input, ctx) {
  if (!["source","api","browser"].includes(input.mode)) throw Error("未知的检查模式。");
  schema(input, input.mode === "browser" ? ["mode","viewport","steps"] : input.mode === "api" ? ["mode","cases"] : ["mode"]);
  // runAppCheck also serves the legacy engine, whose single-HTML capture only reads index.html.
  // Validate the whole tree here before allowing even that fast path to read the workspace.
  walk(ctx.workspace, undefined, () => {});
  let digest;
  const result = await runAppCheck(input, { workspace:ctx.workspace, token:ctx.token, messageId:ctx.messageId,
    endpoint:ctx.origin && gatewayBase(ctx.origin,ctx.projectId) + "/check", signal:ctx.signal,
    diagnostics:true, onSnapshot: d => { digest = d; } });
  ctx.signal.throwIfAborted();
  const sanitized = sanitizeActivity({ revision:1, plan:[], events:[], checks:[{ ...result, id:1, kind:input.mode }] });
  const publicCheck = sanitized.checks?.[0];
  if (publicCheck) {
    const receipt = { ...publicCheck };
    delete receipt.id;
    // An invalid scenario never reached the browser. Keep its public receipt
    // compatible, but let the delivery review request a corrected scenario.
    ctx.onCheck?.(receipt, digest, result.detail === "browserInput");
  }
  return { content:describeCheck(input.mode,result), isError:result.status !== "done" };
}

const definitions = new Map(toolDefinitions.map(d => [d.name,d.parameters]));
export async function executeTool(name, input, ctx) {
  ctx.signal.throwIfAborted();
  try {
    const def = definitions.get(name);
    if (!def) throw Error("该工具未开放。");
    schema(input,Object.keys(def.properties),def.required);
    let content;
    switch (name) {
      case "todo_write": {
        batch(input.todos,MAX_PLAN_STEPS);
        for (const t of input.todos) schema(t,["content","status"],["content","status"]);
        const plan = publicPlan(input.todos);
        if (!plan || !plan.every(step => /\p{Script=Han}/u.test(step.text))) throw Error("请提供简短的中文公开计划，移除私密信息和代码。");
        ctx.onPlan?.(plan);
        content = "计划已更新。"; break;
      }
      case "list_files": content = listFiles(ctx.workspace, input.path); break;
      case "read_files": content = readFiles(input,ctx); break;
      case "search_files": content = await search(input,ctx); break;
      case "check_app": return await check(input,ctx);
      default: content = await mutate(name,input,ctx);
    }
    return { content, isError:false };
  } catch (error) {
    ctx.signal.throwIfAborted();
    // Native filesystem messages include host paths. Only relay our fixed validation messages.
    const content = error.code === "ENOENT" ? "文件或目录不存在。" : error.code ? "项目源码无法读取或写入。" : error.message;
    return { content, isError:true };
  }
}
