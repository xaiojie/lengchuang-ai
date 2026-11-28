// Preload in the private staging web process. Production builds never import this file.
import { fullstackTurn } from "./fullstack-fixture.mjs";
import { access } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

if (
  !/^[\w]+_test$/.test(new URL(process.env.DATABASE_URL).pathname.slice(1)) ||
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.LC_SITE_ORIGIN || "")
)
  throw Error("The fixture requires a private origin and an independent test database.");

const network = globalThis.fetch.bind(globalThis);
const providers = new Set(["api.deepseek.com", "api.openai.com", "api.moonshot.cn", "open.bigmodel.cn"]);
const tokenPattern = /^Bearer fixture-(a|b)-([a-f0-9-]+)$/;
const webExamples = process.env.LC_STAGE_WEB_EXAMPLES === "1" ? await import("./web-examples/fixture.mjs") : null;
const crmFixture = process.env.LC_STAGE_BROWSER_CRM === "1" ? await import("./crm-browser/fixture.mjs") : null;

const vmFixture = process.env.LC_STAGE_VM_CONVERSATIONS === "1" ? await import("./vm-conversations/fixture.mjs") : null;

function notePage(marker) {
  return (
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>' +
    marker +
    "</title><h1>" +
    marker +
    '</h1><label>便签<input id="note"></label><button id="save">保存</button><output></output>' +
    '<script>const key="fixture-note";const out=document.querySelector("output");out.textContent=localStorage.getItem(key)||"";' +
    'document.querySelector("#save").onclick=()=>{const value=document.querySelector("#note").value;localStorage.setItem(key,value);out.textContent=value};</script></html>'
  );
}

function streamBlock(block, cacheUsage = {}) {
  const events = [
    { type: "message_start", message: { role: "assistant", usage: { input_tokens: 12, ...cacheUsage } } },
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: block.type === "text" ? "end_turn" : "tool_use" },
      usage: { output_tokens: 4 },
    },
    { type: "message_stop" },
  ];
  return new Response(
    events.map((event) => "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n").join(""),
    {
      headers: { "Content-Type": "text/event-stream" },
    },
  );
}

globalThis.fetch = async function stagedFetch(input, init) {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!providers.has(url.hostname)) return network(input, init);
  const request = new Request(input, init);
  const identity = tokenPattern.exec(request.headers.get("Authorization") || "");
  if (vmFixture && process.env.LC_STAGE_VM_REAL === "1" && !identity &&
      url.hostname === "api.deepseek.com" && ["/models", "/anthropic/v1/messages"].includes(url.pathname)) return network(request);
  if (url.hostname !== "api.deepseek.com" || !identity) return new Response(null, { status: 403 });
  if (url.pathname === "/models") return Response.json({ data: [{ id: "deepseek-flash" }] });
  if (url.pathname !== "/anthropic/v1/messages") return new Response(null, { status: 404 });
  const body = await request.json();
  if (vmFixture) {
    const result = await vmFixture.vmTurn(body, identity[1], identity[2], request.signal);
    if (result) return streamBlock(result);
    if (JSON.stringify(body.messages).includes("VM-PROOF")) {
      console.warn("Unmatched VM fixture prompt", identity[1], body.messages.length);
      return new Response(null, {status: 422});
    }
  }
  const example = webExamples?.exampleTurn(body, identity[1], identity[2]);
  if (example) return streamBlock(example, { cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
  const crm = crmFixture?.crmBrowserTurn(body, identity[1], identity[2]);
  if (crm) return streamBlock(crm, { cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
  const generated = fullstackTurn(body, identity[1]);
  if (generated) return streamBlock(generated);
  const markers = JSON.stringify(body.messages).match(/lc-fixture-[ab]-[0-9a-f-]{36}/g) || [];
  const marker = markers.at(-1);
  if (!marker?.startsWith("lc-fixture-" + identity[1] + "-")) return new Response(null, { status: 422 });
  const last = body.messages.at(-1);
  const toolDone = Array.isArray(last?.content) && last.content.some((part) => part.type === "tool_result");
  if (!toolDone) {
    console.info("fixture.awaiting", marker);
    const gate = "/fixture/signals/release";
    const until = Date.now() + 100_000;
    while (
      !(await access(gate).then(
        () => true,
        () => false,
      ))
    ) {
      if (Date.now() > until) throw Error("Staging fixture gate expired");
      await delay(150, undefined, { signal: request.signal });
    }
  }
  return streamBlock(
    toolDone
      ? { type: "text", text: "该条对话的测试页面已保存。" }
      : {
          type: "tool_use",
          id: "write_" + marker,
          name: "write",
          input: { file_path: "index.html", content: notePage(marker) },
        },
  );
};
