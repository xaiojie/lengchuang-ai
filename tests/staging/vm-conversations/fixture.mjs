// Loaded only by the private test site's model fixture. Every verdict uses the tool result
// from the live Harness. Gates allow the operator to restart A while B has a live turn.
import { access, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

const parts = msg => Array.isArray(msg.content) ? msg.content : [{ type: "text", text: msg.content }];
export const witness = (label, group) => "work-disk-" + label + "-" + group;
export const pageText = (label, phase, group) => "<!doctype html><html lang=zh><meta charset=utf-8><title>项目记录</title><h1>" +
  label + " / " + phase + "</h1><p>" + witness(label, group) + "</p></html>";
const write = (file_path, content) => ({name: "write", input: {file_path, content}});
const read = (file_path, expected) => ({name: "read", input: {file_path}, expected});
const edit = (file_path, old_string, new_string) => ({name: "edit", input: {file_path, old_string, new_string}});

function steps(label, group, phase) {
  const own = witness(label, group), other = label === "a" ? "b" : "a";
  const file = label + ".txt";
  if (phase === "initial") {
    const runtime = label === "a" ? "node" : "python";
    const backend = runtime === "node" ? write("server.mjs", "export default function handler(){return {status:200,body:{ok:true}}}") :
      write("server.py", "def handle(request, state):\n    return {'status': 200, 'body': {'ok': True}}\n");
    return [write(file, own), write("shared-name.txt", own), read(file, own), read("shared-name.txt", own),
      {name: "read", input: {file_path: other + ".txt"}, missing: true},
      write("lengchuang.json", JSON.stringify({format: "lengchuang.web.v1", runtime})), backend,
      write("index.html", pageText(label, phase, group))];
  }
  if (phase === "restart") return [
    read(file, own), read("shared-name.txt", own), write("index.html", pageText(label, "checkpoint", group)),
    read("index.html", pageText(label, "checkpoint", group)), edit("shared-name.txt", own, own + "-continued"),
    write("index.html", pageText(label, "continued", group))];
  return [read(file, own), read("index.html", pageText(label, "checkpoint", group)),
    edit("index.html", label + " / checkpoint", label + " / resumed"), read("index.html", pageText(label, "resumed", group)),
    read("shared-name.txt", own), edit("shared-name.txt", own, own + "-resumed"), read("shared-name.txt", own + "-resumed")];
}

export async function vmTurn(body, label, group, signal) {
  if (!/^[ab]$/.test(label) || !/^[a-f0-9-]{36}$/.test(group)) return null;
  const marker = "VM-PROOF " + group + " " + label + " ";
  const userText = m => parts(m).filter(p => p.type === "text").map(p => p.text).join("\n");
  // After a restart, Anthropic can fold the interrupted tool result and the next
  // prompt into the same user message. Only its text blocks select the new turn.
  const start = body.messages.findLastIndex(m => m.role === "user" && userText(m).includes(marker));
  if (start < 0) return null;
  // DSH may add context blocks around the prompt, including the older thread goal.
  const suffix = userText(body.messages[start]).split(marker).at(-1);
  const phase = /^(initial|restart|resume)\b/.exec(suffix)?.[1];
  if (!phase) return null;
  const after = body.messages.slice(start + 1);
  const calls = after.filter(m => m.role === "assistant").flatMap(parts).filter(p => p.type === "tool_use");
  const plan = steps(label, group, phase);
  const prefix = "/fixture/signals/" + group + "-" + label + "-" + phase;
  if (calls.length) {
    const call = calls.at(-1), step = plan[calls.length - 1];
    const result = parts(after.at(-1)).find(p => p.type === "tool_result" && p.tool_use_id === call.id);
    const returned = JSON.stringify(result?.content || "");
    const ok = step && call.name === step.name && result && (step.missing ?
      /ENOENT|not found|does not exist|no such file|文件不存在|找不到/i.test(returned) :
      !result.is_error && (!step.expected || returned.includes(step.expected)));
    if (!ok) {
      await writeFile(prefix + "-failed", JSON.stringify({step: calls.length, name: step?.name, result: returned.slice(0, 600)}));
      return {type: "text", text: "测试步骤未取得预期回执。"};
    }
  }
  if (phase === "restart" && calls.length === 4) {
    await writeFile(prefix + "-waiting", String(Date.now()));
    const until = Date.now() + 150_000;
    while (!await access(prefix + "-release").then(() => true, () => false)) {
      if (Date.now() >= until) throw Error("VM restart test gate expired");
      await sleep(200, undefined, {signal});
    }
  }
  const next = plan[calls.length];
  if (next) return {type: "tool_use", id: "vm_" + phase + "_" + label + "_" + calls.length, name: next.name, input: next.input};
  await writeFile(prefix + "-verified", String(Date.now()));
  return {type: "text", text: "本轮独立工作盘的文件操作已核对。"};
}
