// From the repository root, use a private browser VM socket mounted in the test container or forwarded locally:
// LC_STAGE_BROWSER_SOCKET=/tmp/lc-stage/browser.sock node tests/staging/browser-vm.mjs
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";

const socket = process.env.LC_STAGE_BROWSER_SOCKET;
if (!socket || !isAbsolute(socket) || !(await stat(socket).catch(() => null))?.isSocket())
  throw Error("请将 LC_STAGE_BROWSER_SOCKET 设为本轮私有浏览器验收的 Unix socket 绝对路径。");
const fixture = await readFile(new URL("../fixtures/native-form-crm.html", import.meta.url), "utf8");
const { browserCheckRoute } = await import("../fixtures/browser-check-route.mjs");
const gateway = await browserCheckRoute(socket);
const actor = gateway.job();
const failures = [];
let checked = 0;

function page(backend) {
  return fixture.replace("__USE_BACKEND__", String(backend)).replace("__RECEIVER__", "");
}

const nodeBackend = `export default function handle(request, state) {
  const rows = state.customers ?? [];
  if (request.path !== "/api/customers") return {status: 404, body: null};
  if (request.method === "GET") return {status: 200, body: rows};
  const customer = request.body;
  if (request.method !== "POST" || typeof customer?.name !== "string" || !Number.isFinite(customer.amount))
    return {status: 400, body: null};
  return {status: 201, body: {saved: true}, state: {customers: [...rows, {name: customer.name, amount: customer.amount}]}};
}`;
const pythonBackend = `def handle(request, state):
    rows = state.get("customers", [])
    if request["path"] != "/api/customers":
        return {"status": 404, "body": None}
    if request["method"] == "GET":
        return {"status": 200, "body": rows}
    row = request.get("body")
    if request["method"] != "POST" or not isinstance(row, dict) or not isinstance(row.get("name"), str) or type(row.get("amount")) not in (int, float):
        return {"status": 400, "body": None}
    return {"status": 201, "body": {"saved": True}, "state": {"customers": rows + [{"name": row["name"], "amount": row["amount"]}]}}
`;

function source(runtime) {
  if (runtime === "static") return { html: page(false) };
  const format = "lengchuang.web.v1";
  const entry = runtime === "node" ? { "server.mjs": nodeBackend } : { "server.py": pythonBackend };
  return { bundle: { format, runtime, files: {
    "index.html": page(true), "lengchuang.json": JSON.stringify({ format, runtime, dataAccess: "shared" }), ...entry,
  } } };
}
const text = target => ({ action: "expectText", target });
const click = target => ({ action: "click", target });
const fill = (target, value) => ({ action: "fill", target, value });
const layout = { action: "layout" };
function journey(name, amount) {
  const total = text("客户 1 位，预计成交额 " + amount + " 元");
  return [
    text("客户 0 位，预计成交额 0 元"), click("新增客户"), fill("客户名称", name), fill("预计成交额", String(amount)),
    { action: "expectValue", target: "预计成交额", value: String(amount) }, click("保存客户"), text(name), total,
    { action: "reload" }, text(name), total, layout,
  ];
}

async function verify(label, candidate, viewport, steps, expectedFailure) {
  const expected = { ok: !expectedFailure, code: expectedFailure ? "browser" : "ok", passed: steps.length,
    total: steps.length, viewport, ...expectedFailure };
  const start = performance.now();
  const response = await gateway.send(actor, { mode: "browser", ...candidate, viewport, steps });
  const result = await response.json();
  const seconds = Math.round((performance.now() - start) / 100) / 10;
  console.log(JSON.stringify({ label, seconds, http: response.status, result }));
  assert.equal(response.status, 200, label + " 未收到完整的浏览器检查结果");
  checked++;
  try { assert.deepEqual(result, expected); } catch (error) { failures.push(new Error(label, { cause: error })); }
}

try {
  for (const runtime of ["static", "node", "python"]) {
    const candidate = source(runtime);
    // Both runs use the same candidate and job. Only data created inside the current
    // browser check may survive its reload, including for shared-data manifests.
    await verify(runtime + " 桌面新增、统计和刷新", candidate, "desktop", journey("桌面示例客户", 2700));
    await verify(runtime + " 手机空数据开局、新增和刷新", candidate, "mobile", journey("手机示例客户", 1200));
  }
  const original = page(false);
  const incorrect = original.replace("sum + customer.amount", "sum");
  assert.notEqual(incorrect, original);
  await verify("保存成功但成交额未计入统计", { html: incorrect }, "desktop", journey("统计示例客户", 2700),
    { passed: 7, reason: "assertion" });

  const width = value => {
    const table = '<table style="table-layout:fixed;box-sizing:border-box;width:' + value + '"><caption>客户明细</caption>' +
      '<thead><tr><th>客户名称</th><th>预计成交额</th></tr></thead></table>';
    return { html: original.replace('<ul id="customers">', table + '<ul id="customers">') };
  };
  const fixedWidth = width("740px");
  const layoutSteps = [text("客户明细"), layout, text("客户 0 位，预计成交额 0 元")];
  await verify("宽表格在桌面可容纳", fixedWidth, "desktop", layoutSteps);
  await verify("手机发现横向溢出", fixedWidth, "mobile", layoutSteps, { passed: 1, reason: "overflow" });
  await verify("手机自适应宽度修复", width("min(740px, 100%)"), "mobile", layoutSteps);

  const formJob = gateway.job();
  const form = {
    mode: "browser", viewport: "mobile", html:
      '<main><h1>登记</h1><p>票价 <span>¥</span><span>129</span><span>元</span></p>' +
      '<p>' + '报名说明 '.repeat(180) + '</p><form><label>联系电话<input required></label>' +
      '<button>登记</button></form><p role="alert">请补全报名资料</p></main>',
    steps:[text("129元"),click("登记"),text("报名成功"),layout],
  };
  const privateRequest = gateway.request(formJob, form);
  privateRequest.headers.set("x-lingchuang-diagnostics", "1");
  const failure = await gateway.route(formJob, privateRequest);
  assert.equal(failure.status, 200);
  const receipt = await failure.json();
  assert.deepEqual([receipt.code,receipt.reason,receipt.passed,receipt.total], ["browser","assertion",2,4]);
  for (const marker of ["联系电话","请补全报名资料","报名成功"]) assert.ok(receipt.diagnostic?.includes(marker), marker);
  assert.ok(receipt.diagnostic.length <= 1600);
  checked++;

  assert.ok(gateway.accessed.every(sql => /^\s*SELECT\b/i.test(sql) && !/app_states|app_requests|publications|versions/i.test(sql)));
  assert.equal(gateway.db.prepare("SELECT COUNT(*) AS n FROM app_states").get().n, 2);
  assert.equal(gateway.db.prepare("SELECT COUNT(*) AS n FROM app_requests").get().n, 1);
  if (failures.length) throw new AggregateError(failures, "验收不符 " + failures.length + " 项，已执行 " + checked + " 项。");
  console.log("通过 " + checked + " 项私有浏览器验收，覆盖静态、Node.js、Python、数据隔离、统计和手机布局。");
} finally { gateway.close(); }
