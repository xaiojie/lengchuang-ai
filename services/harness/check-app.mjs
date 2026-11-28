import { Worker } from "node:worker_threads";
import { completionResult, sourceDigest } from "./source.mjs";

const modelDetails = {
  html: "缺少可读且非空的 index.html，请检查页面入口。",
  bundle: "作品源码、清单或运行入口无效，请检查 lengchuang.json 和当前运行环境的入口。",
  javascript: "JavaScript 语法错误。", python: "Python 语法错误。",
  import: "本地模块不存在，或引用了作品环境不支持的依赖。",
  entry: "server.mjs 缺少默认导出。", external: "页面的 JavaScript 需要内联，外部脚本无法随作品离线运行。",
  input: "请提交一至四个本作品 /api/ 路径的测试步骤，每步给出预期 HTTP 状态和可选的 JSON 字段断言。",
  status: "接口的 HTTP 状态与本步预期不符。", assertion: "返回的 JSON 字段与本步预期不符。",
  execution: "作品后端执行或返回结果失败。", unavailable: "本次检查服务未能运行，请稍后重试。",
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

export async function runAppCheck({ mode, cases }, { workspace, endpoint, token, messageId, signal, onSnapshot }) {
  const source = completionResult(workspace, "");
  if (source.state !== "ready") return failed("structure", "bundle");
  if (!source.html?.trim()) return failed("structure", "html", { path: "index.html" });
  if (onSnapshot) onSnapshot(sourceDigest(source.html, source.bundle));
  if (mode === "source") return parseSources(source.bundle?.files ?? { "index.html": source.html }, signal);
  if (!source.bundle) return failed("structure", "bundle");
  if (!Array.isArray(cases) || !cases.length || cases.length > 4) return failed("cases", "input");
  if (!endpoint || !token || !messageId) return failed("unavailable", "unavailable");
  try {
    // The endpoint is bound by the unit configuration. No HTTP target or header
    // from a case is ever used as a transport destination or credential.
    const response = await fetch(endpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(80_000)]),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", "x-lingchuang-turn": messageId },
      body: JSON.stringify({ bundle: source.bundle, cases }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return response.status === 400 ? failed("cases", "input") : failed("unavailable", "unavailable");
    }
    const result = await response.json();
    const { passed, total } = result;
    if (total !== cases.length || !Number.isInteger(passed) || passed < 0 || passed > total) return failed("unavailable", "unavailable");
    if (result.ok === true && result.code === "ok" && passed === total) return { status: "done", code: "ok", passed, total };
    if (result.ok !== false || passed === total || !["status", "assertion", "execution"].includes(result.code))
      return failed("unavailable", "unavailable");
    const actual = result.actualStatus;
    return failed("cases", result.code, { passed, total,
      ...(Number.isInteger(actual) && actual >= 200 && actual <= 599 && { actualStatus: actual }) });
  } catch { return failed("unavailable", "unavailable"); }
}

const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];
function describe(kind, result) {
  if (result.status === "done") return kind === "source" ? "源码结构与语法检查通过。本次未执行页面交互或业务用例。" :
    `隔离接口验收通过，共 ${result.total} 步。测试数据已丢弃。`;
  const location = result.path ? result.path + (result.line ? " 第 " + result.line + " 行。" : "。") : "";
  const step = result.total ? `第 ${result.passed + 1}/${result.total} 步。` : "";
  const actual = result.actualStatus ? `实际状态 ${result.actualStatus}。` : "";
  return step + location + (modelDetails[result.detail] ?? modelDetails.unavailable) + actual;
}

export async function registerAppChecks(ctx, inbox) {
  const [{ defineTool }, { appendPluginRecord }] = await Promise.all([import("@deepseek-ai/dsh-tools"), import("@deepseek-ai/dsh-session")]);
  const endpoint = process.env.LC_PLATFORM_ORIGIN && process.env.LC_PLATFORM_ORIGIN + "/api/inference/" + inbox.config.projectId + "/check";
  ctx.tools.register(defineTool({
    name: "check_app",
    description: "Check the actual project files after changes. source checks the current HTML, JavaScript, Python syntax and bundle structure. api runs 1–4 ordered API cases against the current Node/Python source with disposable empty state. Inspect failures, fix files, and rerun. No browser is run.",
    parameters: {
      mode: { type: "string", required: true, enum: ["source", "api"] },
      cases: { type: "array", description: "API mode only. Test user-visible behavior using a synthetic write followed by a read and concrete response assertions.",
        items: { type: "object", additionalProperties: false, properties: {
          method: { type: "string", required: true, enum: methods }, path: { type: "string", required: true, description: "Relative /api/... route" },
          body: { type: "json" }, expectStatus: { type: "integer", required: true },
          expect: { type: "object", additionalProperties: false, properties: {
            at: { type: "array", required: true, description: "JSON field names or array indexes; [] for the root" },
            equals: { type: "json", required: true, description: "Expected string, number, boolean or null" },
          } },
        } } },
    },
    timeoutMs: 85_000,
    output: { schema: { type: "object", additionalProperties: true }, render: (args, result) => [{ type: "text", text: describe(args.mode, result) }] },
    async execute(args, execution) {
      const turn = inbox.current;
      if (execution.agent?.id !== inbox.sessionId || !turn?.id || turn.closed) throw Error("请在工作台的当前生成任务中检查作品。");
      let checkedDigest;
      const result = await runAppCheck(args, { workspace: inbox.config.workspace, endpoint, token: process.env.LC_INFERENCE_TOKEN,
        messageId: turn.id, signal: execution.signal, onSnapshot: digest => { checkedDigest = digest; } });
      execution.signal.throwIfAborted();
      if (inbox.current !== turn || turn.closed) throw Error("本轮生成已结束。");
      const check = { kind: args.mode, status: result.status, code: result.code };
      for (const field of ["path", "line", "passed", "total"]) {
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
