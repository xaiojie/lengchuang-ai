import { readFileSync } from "node:fs";

export const crmPrompt = "帮我做一个客户管理系统，能录入客户信息、记录跟进、按月统计新增客户和成交情况";
export const originalWidth = "width: 760px";
export const repairedWidth = "max-width: 760px";
export const initialHtml = readFileSync(new URL("./app.html", import.meta.url), "utf8");
const backend = readFileSync(new URL("./server.mjs", import.meta.url), "utf8");
const manifest = JSON.stringify({ format: "lengchuang.web.v1", runtime: "node", dataAccess: "shared" });
export const customerName = tag => "虚构验收客户" + tag;
export const followupNote = tag => "已电话回访" + tag;

export function browserSteps(tag) {
  const name = customerName(tag), note = followupNote(tag);
  const text = target => ({ action: "expectText", target });
  const fill = (target, value) => ({ action: "fill", target, value });
  const click = target => ({ action: "click", target });
  return [
    text("暂无客户"), fill("客户姓名", name), click("登记客户"), text(name),
    { action: "select", target: "当前客户", value: name }, fill("跟进内容", note), click("记录跟进"), text(note),
    fill("成交金额", "1200"), click("记录成交"), text("新增 1 位，成交 1200 元"), { action: "reload" },
    text(name), text(note), text("新增 1 位，成交 1200 元"),
    { action: "select", target: "统计月份", value: "2026年10月" }, text("新增 0 位，成交 0 元"), { action: "layout" },
  ];
}

function sequence(tag) {
  const source = { name: "check_app", input: { mode: "source" }, evidence: "源码结构与语法检查通过" };
  const apiName = "虚构接口客户" + tag;
  const api = { name: "check_app", input: { mode: "api", cases: [
    { method: "POST", path: "/api/customers", body: { action: "register", name: apiName, date: "2026-11-08" }, expectStatus: 201 },
    { method: "GET", path: "/api/customers", expectStatus: 200, expect: { at: ["customers", 0, "name"], equals: apiName } },
  ] }, evidence: "隔离接口验收通过" };
  const steps = browserSteps(tag);
  const browser = (viewport, evidence) => ({ name: "check_app", input: { mode: "browser", viewport, steps }, evidence });
  const write = (file_path, content) => ({ name: "write", input: { file_path, content } });
  const plan = status => ({ name: "todo_write", input: { todos: [{ content: "制作客户登记、跟进和月度统计并试用", status }] } });
  return [
    plan("in_progress"), write("index.html", initialHtml), write("lengchuang.json", manifest), write("server.mjs", backend),
    source, api, browser("mobile", "第 18/18 步。页面横向溢出"),
    { name: "read", input: { file_path: "index.html" }, evidence: originalWidth },
    { name: "edit", input: { file_path: "index.html", old_string: originalWidth, new_string: repairedWidth } },
    source, api, browser("mobile", "手机浏览器实测通过，共 18 步"), browser("desktop", "桌面浏览器实测通过，共 18 步"),
    plan("completed"),
  ];
}

const parts = message => Array.isArray(message.content) ? message.content : [{ type: "text", text: message.content }];

// Advance using the actual SDK results returned to the fixture on the next model request.
// A different failure, an unavailable executor or an incomplete receipt cannot trigger the repair or a passing conclusion.
export function crmBrowserTurn(body, account, tokenId) {
  if (account !== "a" || !/^[a-f0-9-]{36}$/.test(tokenId)) return null;
  const messages = body.messages ?? [];
  const start = messages.findLastIndex(msg => msg.role === "user" && !parts(msg).some(p => p.type === "tool_result"));
  if (start < 0 || !parts(messages[start]).some(p =>
    p.type === "text" && typeof p.text === "string" && p.text.trim().split("\n").at(-1) === crmPrompt)) return null;
  const tag = tokenId.slice(0, 8);
  const actions = sequence(tag);
  const history = messages.slice(start + 1);
  const calls = history.filter(msg => msg.role === "assistant").flatMap(parts).filter(p => p.type === "tool_use");
  if (calls.length) {
    const previous = actions[calls.length - 1];
    const call = calls.at(-1);
    const last = history.at(-1);
    const result = last?.role === "user" && parts(last).find(p => p.type === "tool_result" && p.tool_use_id === call.id);
    if (!previous || previous.name !== call.name || !result || result.is_error ||
        (previous.evidence && !JSON.stringify(result.content).includes(previous.evidence)))
      return { type: "text", text: "本次私有验收停在第 " + calls.length + " 次工具调用，工作台保留了已返回的检查结果。" };
  }
  const next = actions[calls.length];
  if (next) return { type: "tool_use", id: "crm_" + tag + "_" + (calls.length + 1), name: next.name, input: next.input };
  return { type: "text", text: "客户登记、跟进和月度成交统计已完成。已修复手机页面横向溢出，并在最终版本完成手机和桌面浏览器实测。两种宽度下均核对了刷新读回和空月份。" };
}
