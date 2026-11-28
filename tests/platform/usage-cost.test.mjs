import assert from "node:assert/strict";
import test from "node:test";
import {DatabaseSync} from "node:sqlite";
import {getTurnUsage, priceUsage, readRateCard} from "../../lib/platform/usage-cost.ts";

// All rates are arbitrary fixtures, never production prices.
const tariff = {input: "2.5", output: "8", cacheRead: "0.5", cacheWrite: "4"};
const supplied = JSON.stringify({"openai/demo": tariff, "deepseek/demo": tariff});
const messages = readRateCard("deepseek", "demo", supplied), chat = readRateCard("openai", "demo", supplied);
const data = {inputTokens: 100, outputTokens: 10, cacheReadTokens: 30, cacheWriteTokens: 20};

test("exclusive Messages and inclusive Chat prompt counts produce exact yuan without double-counting", () => {
  assert.deepEqual(priceUsage(messages, data, true), {state: "priced", costCny: "0.000425"});
  assert.deepEqual(priceUsage(chat, data, true), {state: "priced", costCny: "0.0003"});
  const flat = readRateCard("openai", "demo", JSON.stringify({"openai/demo": {input: "0.000001", output: "1"}}));
  assert.deepEqual(priceUsage(flat, {...data, inputTokens: 1, outputTokens: 0, cacheReadTokens: null, cacheWriteTokens: null}, true),
    {state: "priced", costCny: "0.000000000001"});
  assert.equal(priceUsage(chat, {...data, inputTokens: 25}, true).state, "incomplete");
  assert.equal(priceUsage(chat, {...data, cacheReadTokens: null}, true).state, "incomplete");
  assert.equal(priceUsage(messages, {...data, cacheReadTokens: null}, true).state, "incomplete");
  assert.equal(priceUsage(chat, {...data, outputTokens: null}, true).costCny, null);
  assert.equal(priceUsage(chat, data, false).state, "incomplete");
  assert.deepEqual(priceUsage(chat, {inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0}, true),
    {state: "priced", costCny: "0"});
});

test("missing, invalid, unrelated and historic tariffs never acquire an invented price", () => {
  for (const config of ["", "{}", "broken", '{"openai/demo":{"input":-1,"output":2}}', '{"openai/demo":{"input":2,"output":1,"cacheRead":null}}']) {
    assert.equal(readRateCard("openai", "demo", config), null);
  }
  assert.equal(readRateCard("openai", "unconfigured", supplied), null);
  assert.deepEqual(priceUsage(null, data, true), {state: "unpriced", costCny: null});
});

test("turn summaries keep key sources, partial totals, old rows and sibling jobs separate", async () => {
  const sql = new DatabaseSync(":memory:");
  try {
    sql.exec("CREATE TABLE jobs(id TEXT, project_id TEXT, thread_id TEXT, message_id TEXT, status TEXT); CREATE TABLE model_usage(id TEXT PRIMARY KEY, project_id TEXT, thread_id TEXT, job_id TEXT, provider TEXT, key_source TEXT, status TEXT, input_tokens INT, output_tokens INT, cache_read_tokens INT, cache_write_tokens INT, pricing_state TEXT, cost_cny TEXT);");
    const job = sql.prepare("INSERT INTO jobs VALUES(?,?,?,?,?)");
    job.run("j", "p", null, "old-user-message", "failed"); job.run("other", "p", "sibling", "other-message", "ready"); job.run("foreign", "q", "q", null, "ready");
    const add = sql.prepare("INSERT INTO model_usage VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)");
    add.run("1","p",null,"j","deepseek","personal","success",10,3,4,2,"priced","0.000425");
    add.run("2","p","p","j","openai","platform","success",20,4,3,null,"priced","0.0003");
    add.run("3","p","p","j","openai","platform","failure",3,null,null,null,"incomplete",null);
    add.run("4","p","p","j","openai","platform","success",10,2,0,null,null,null);
    add.run("5","p","p","j","openai","platform","pending",null,null,null,null,"pending",null);
    add.run("legacy-pending","p",null,"j","openai","platform","pending",null,null,null,null,null,null);
    for (const [id, project, thread, job] of [["6","p","sibling","other"],["7","q","q","foreign"],["8","p","p",null],["9","p","p","other"]])
      add.run(id,project,thread,job,"openai","platform","success",9999,1,0,0,"priced","9");
    const db = {prepare: query => ({bind: (...args) => ({all: async () => ({results: sql.prepare(query).all(...args)})})})};
    const result = await getTurnUsage(db,"p","p");
    assert.deepEqual(Object.keys(result), ["j"]);
    const summary = result.j;
    assert.equal(summary.messageId, "old-user-message"); assert.equal(summary.jobStatus, "failed");
    assert.equal(summary.calls, 6); assert.equal(summary.inputTokens, "49"); assert.equal(summary.outputTokens, "9");
    assert.equal(summary.cacheReadTokens, "7"); assert.equal(summary.cacheWriteTokens, "2");
    assert.equal(summary.cacheReadReports, 3); assert.equal(summary.cacheWriteReports, 1);
    assert.equal(summary.personal.costCny, "0.000425"); assert.equal(summary.platform.costCny, "0.0003");
    assert.equal(summary.platform.priced, 1); assert.equal(summary.platform.incomplete, 1);
    assert.equal(summary.platform.pending, 2); assert.equal(summary.platform.unpriced, 1);
    assert.equal(summary.failed, 1);
  } finally { sql.close(); }
});
