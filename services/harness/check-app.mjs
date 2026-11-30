import { Worker } from "node:worker_threads";
import { BROWSER_ACTIONS, BROWSER_GATEWAY_TIMEOUT_MS, BROWSER_VIEWPORTS, MAX_PRIVATE_BROWSER_RECEIPT_BYTES,
  parseBrowserResult, parseBrowserScenario } from "../../shared/browser-check.mjs";
import { buildCompletionResult } from "./source.mjs";

const modelDetails = {
  html: "缺少可读且非空的 index.html，请检查页面入口。",
  bundle: "作品源码、清单或运行入口无效，请检查 lengchuang.json 和当前运行环境的入口。",
  javascript: "JavaScript 语法错误。", frontend: "前端源码语法错误。", python: "Python 语法错误。",
  import: "本地模块不存在，或引用了作品环境不支持的依赖。",
  entry: "server.mjs 缺少默认导出。", external: "页面的 JavaScript 需要内联，外部脚本无法随作品离线运行。",
  input: "请提交一至四个本作品 /api/ 路径的测试步骤，每步给出预期 HTTP 状态和可选的 JSON 字段断言。",
  status: "接口的 HTTP 状态与本步预期不符。", assertion: "返回的 JSON 字段与本步预期不符。",
  execution: "作品后端执行或返回结果失败。", unavailable: "本次检查服务未能运行，请稍后重试。",
  browserInput: "请选择 desktop 或 mobile，提交 1 至 20 个步骤，并至少使用一次 expectText、expectValue 或 layout 断言。",
  browser: "浏览器步骤未通过，请核对当前源码与测试预期。",
};

const browserDetails = {
  missing: "找不到指定的可见控件。请核对页面当前状态和控件名称。", ambiguous: "多个可见控件使用同一名称。请区分控件后重试。",
  interaction: "控件未能执行指定操作。请检查控件状态和交互逻辑。", assertion: "页面文本或控件值与预期不符。",
  overflow: "页面横向溢出。请调整该宽度下的布局。", navigation: "页面跳转未能完成。请检查应用内的导航。",
  runtime: "页面或后端运行出错。请核对相关源码。", timeout: "浏览器等待操作或结果超时。",
};

function failed(code, detail, extra = {}) {
  return { status: "failed", code, detail, ...extra };
}

function parseSources(files, signal) {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./source-check.mjs", import.meta.url), {
    workerData: files, execArgv: [], env: {}, resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8, stackSizeMb: 4 },
  });
  return new Promise(resolve => {
    const unavailable = () => finish(failed("unavailable", "unavailable"));
    const timer = setTimeout(unavailable, 4500);
    let settled = false;
    function finish(result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", unavailable);
      void worker.terminate().then(() => resolve(result), () => resolve(result));
    }
    signal.addEventListener("abort", unavailable, { once: true });
    worker.once("message", finish);
    worker.once("error", unavailable);
    worker.once("exit", unavailable);
  });
}

// Leave time for the gateway to receive the source and forward the measured result.
const browserRequestMs = BROWSER_GATEWAY_TIMEOUT_MS + 20_000;

async function readReceipt(response, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw Error("Invalid check receipt");
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size)));
}

const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];
function fields(value, keys, required) {
  return value !== null && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Object.keys(value).every(key => keys.includes(key)) && required.every(key => Object.hasOwn(value, key));
}
function validApiCase(item) {
  if (!fields(item, ["method","path","body","expectStatus","expect"], ["method","path","expectStatus"])) return false;
  const {method, path, body, expectStatus, expect} = item;
  if (!methods.includes(method) || typeof path !== "string" || path.length > 2048 || !path.startsWith("/api/") ||
      /[\\#\x00-\x1f\x7f]/.test(path) || !new URL(path, "http://app.invalid").pathname.startsWith("/api/") ||
      !Number.isInteger(expectStatus) || expectStatus < 200 || expectStatus > 599) return false;
  if (Object.hasOwn(item, "body")) {
    if ((method === "GET" || method === "HEAD") && body !== null) return false;
    try {
      const json = JSON.stringify(body);
      if (typeof json !== "string" || Buffer.byteLength(json) > 64 * 1024) return false;
    } catch { return false; }
  }
  if (!Object.hasOwn(item,"expect")) return true;
  return fields(expect, ["at","equals"], ["at","equals"]) && Array.isArray(expect.at) && expect.at.length <= 12 &&
    Array.from(expect.at).every(key => (Number.isSafeInteger(key) && key >= 0) ||
      (typeof key === "string" && key.length <= 128 && !["__proto__","constructor","prototype"].includes(key))) &&
    (expect.equals === null || ["string","boolean"].includes(typeof expect.equals) || Number.isFinite(expect.equals));
}

export async function runAppCheck(args, { workspace, endpoint, token, messageId, signal, onSnapshot, diagnostics = false }) {
  const { mode, cases } = args;
  const browser = mode === "browser";
  const device = browser && BROWSER_VIEWPORTS.includes(args.viewport) ? { viewport: args.viewport } : {};
  const unavailable = (detail = "unavailable") => failed("unavailable", detail, device);
  const source = await buildCompletionResult(workspace, "", onSnapshot);
  if (source.state !== "ready") return failed(browser ? "unavailable" : "structure", "bundle", {
    ...device, ...(source.path && {path: source.path}), ...(source.line && {line: source.line}),
    ...(diagnostics && {hint: source.text.slice(0, 240)}),
  });
  if (!source.html?.trim()) return browser ? unavailable("html") : failed("structure", "html", { path: "index.html" });
  if (mode === "source") {
    const result = await parseSources(source.bundle?.files ?? { "index.html": source.html }, signal);
    if (!diagnostics) { delete result.hint; delete result.diagnostic; }
    return result;
  }
  let body, scenario;
  if (browser) {
    scenario = parseBrowserScenario(args);
    if (!scenario) return unavailable("browserInput");
    body = { mode, ...scenario, ...(source.bundle ? { bundle: source.bundle } : { html: source.html }) };
  } else {
    if (mode !== "api") return unavailable();
    if (!source.bundle || source.bundle.runtime === "static") return failed("structure", "bundle");
    if (!Array.isArray(cases) || !cases.length || cases.length > 4 || !Array.from(cases).every(validApiCase))
      return failed("cases", "input");
    body = { bundle: source.bundle, cases };
  }
  if (!endpoint || !token || !messageId) return unavailable();
  try {
    // Only the unit configuration supplies the transport destination and credentials.
    const response = await fetch(endpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(browser ? browserRequestMs : 80_000)]),
      headers: {
        Authorization: "Bearer " + token, "Content-Type": "application/json", "x-lingchuang-turn": messageId,
        ...(diagnostics && { "x-lingchuang-diagnostics": "1" }),
      },
      body: JSON.stringify(body),
    });
    const unavailableReceipt = browser && (response.status === 503 || response.status === 504);
    if (!response.ok && !unavailableReceipt) {
      await response.body?.cancel();
      if (response.status === 400) return browser ? unavailable("browserInput") : failed("cases", "input");
      return unavailable();
    }
    const result = await readReceipt(response, browser && diagnostics ? MAX_PRIVATE_BROWSER_RECEIPT_BYTES : 4096);
    if (browser) {
      const receipt = parseBrowserResult(result, scenario, { allowDiagnostic: diagnostics });
      if (!receipt || (!response.ok && receipt.code !== "unavailable")) return unavailable();
      const { ok, code, ...evidence } = receipt;
      return ok ? { status: "done", code, ...evidence } : failed(code, code, evidence);
    }
    const { passed, total } = result;
    if (total !== cases.length || !Number.isInteger(passed) || passed < 0 || passed > total) return failed("unavailable", "unavailable");
    if (result.ok === true && result.code === "ok" && passed === total) return { status: "done", code: "ok", passed, total };
    if (result.ok !== false || passed === total || !["status", "assertion", "execution"].includes(result.code))
      return failed("unavailable", "unavailable");
    const actual = result.actualStatus;
    const diagnostic = diagnostics && typeof result.diagnostic === "string" && result.diagnostic.trim()
      ? result.diagnostic.trim().slice(0, 600) : undefined;
    return failed("cases", result.code, { passed, total,
      ...(Number.isInteger(actual) && actual >= 200 && actual <= 599 && { actualStatus: actual }),
      ...(diagnostic && { diagnostic }) });
  } catch { return unavailable(); }
}

export function describeCheck(kind, result) {
  const note = result.diagnostic || result.hint;
  const suffix = note ? `\n诊断详情：${note}` : "";
  if (kind === "browser") {
    const label = result.viewport === "mobile" ? "手机浏览器" : result.viewport === "desktop" ? "桌面浏览器" : "浏览器";
    if (result.status === "done") return `${label}实测通过，共 ${result.total} 步。`;
    if (result.code === "unavailable" && result.reason) {
      const completed = result.total ? `已完成 ${result.passed}/${result.total} 步。` : "";
      const cause = result.reason === "timeout" ? "检查服务等待超时" : "检查服务暂不可用";
      return label + " · " + completed + cause + "，稍后用同一份源码重新检查。";
    }
    const progress = result.code === "browser" && result.total ? `第 ${result.passed + 1}/${result.total} 步。` : "";
    return label + " · " + progress + (browserDetails[result.reason] ?? modelDetails[result.detail] ?? modelDetails.unavailable) + suffix;
  }
  if (result.status === "done") return kind === "source" ? "源码结构与语法检查通过。本次未执行页面交互或业务用例。" :
    `隔离接口验收通过，共 ${result.total} 步。测试数据已丢弃。`;
  const location = result.path ? result.path + (result.line ? " 第 " + result.line + " 行。" : "。") : "";
  const step = result.total ? `第 ${result.passed + 1}/${result.total} 步。` : "";
  const actual = result.actualStatus ? `实际状态 ${result.actualStatus}。` : "";
  return step + location + (modelDetails[result.detail] ?? modelDetails.unavailable) + actual + suffix;
}

export async function registerAppChecks(ctx, inbox) {
  const [{ defineTool }, { appendPluginRecord }] = await Promise.all([import("@deepseek-ai/dsh-tools"), import("@deepseek-ai/dsh-session")]);
  const endpoint = process.env.LC_PLATFORM_ORIGIN && process.env.LC_PLATFORM_ORIGIN + "/api/inference/" + inbox.config.projectId + "/check";
  ctx.tools.register(defineTool({
    name: "check_app",
    description: "Test the current project files. source checks structure and syntax. api runs 1–4 backend cases with disposable state. browser runs an ordered user journey in an isolated browser with fresh data at one viewport. Use visible controls and assert the result at each viewport. Fix failed checks and rerun on the final source.",
    parameters: {
      mode: { type: "string", required: true, enum: ["source", "api", "browser"] },
      cases: { type: "array", description: "API mode only. Assert concrete responses for this project’s goal, such as a calculation or a query. For persistent changes, write synthetic data and read it back in the same scenario.",
        items: { type: "object", additionalProperties: false, properties: {
          method: { type: "string", required: true, enum: methods }, path: { type: "string", required: true, description: "Relative /api/... route" },
          body: { type: "json" }, expectStatus: { type: "integer", required: true },
          expect: { type: "object", additionalProperties: false, properties: {
            at: { type: "array", required: true, description: "JSON field names or array indexes; [] for the root" },
            equals: { type: "json", required: true, description: "Expected string, number, boolean or null" },
          } },
        } } },
      viewport: { type: "string", enum: BROWSER_VIEWPORTS, description: "Required for browser mode. Each run tests one viewport." },
      steps: { type: "array", description: "Browser mode only. Provide 1–20 ordered steps using synthetic data. Include expectText, expectValue or layout. reload and layout take no arguments. layout checks horizontal overflow.",
        items: { type: "object", additionalProperties: false, properties: {
          action: { type: "string", required: true, enum: BROWSER_ACTIONS },
          target: { type: "string", description: "For click, use the name of a visible interactive control. For fill/select/expectValue use its label. expectText prefers exact visible text, then a substring of normalized visible text. Maximum 120 characters." },
          value: { type: "string", description: "Only fill, select and expectValue take a value. Use the visible option label for select and the actual field value for expectValue. Maximum 240 characters." },
        } } },
    },
    timeoutMs: browserRequestMs + 5000,
    output: { schema: { type: "object", additionalProperties: true }, render: (args, result) => [{ type: "text", text: describeCheck(args.mode, result) }] },
    async execute(args, execution) {
      const turn = inbox.current;
      if (execution.agent?.id !== inbox.sessionId || !turn?.id || turn.closed) throw Error("请在工作台的当前生成任务中检查作品。");
      let checkedDigest;
      const result = await runAppCheck(args, { workspace: inbox.config.workspace, endpoint, token: process.env.LC_INFERENCE_TOKEN,
        messageId: turn.id, signal: execution.signal, onSnapshot: digest => { checkedDigest = digest; } });
      execution.signal.throwIfAborted();
      if (inbox.current !== turn || turn.closed) throw Error("本轮生成已结束。");
      const check = { kind: args.mode, status: result.status, code: result.code };
      const fields = args.mode === "browser" ? ["viewport", "reason", "passed", "total"] : ["path", "line", "passed", "total"];
      for (const field of fields) {
        if (Object.hasOwn(result, field)) check[field] = result[field];
      }
      // Keep the digest out of the SDK journal, model context and public API.
      turn.checkDigest = checkedDigest;
      try { appendPluginRecord(execution.agent.session, "plugin:lingchuang/check", { turn: turn.turn, messageId: turn.id, check }); }
      finally { delete turn.checkDigest; }
      return result;
    },
  }), { when: ({ agent }) => agent.id === inbox.sessionId });
}
