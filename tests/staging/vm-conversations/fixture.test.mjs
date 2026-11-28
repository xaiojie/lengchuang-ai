import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { vmTurn } from "./fixture.mjs";

test("a resumed prompt can share a message with an interrupted tool result", async () => {
  const run = randomUUID();
  const prompt = phase => ({type: "text", text: "VM-PROOF " + run + " a " + phase});
  const messages = [
    {role: "user", content: [prompt("restart")]},
    {role: "assistant", content: [{type: "tool_use", id: "prior", name: "read"}]},
    {role: "user", content: [
      {type: "tool_result", tool_use_id: "prior", content: "interrupted"},
      prompt("initial"), prompt("resume"), {type: "text", text: "workspace context"},
    ]},
  ];
  const result = await vmTurn({messages}, "a", run);
  assert.equal(result.id, "vm_resume_a_0");
  assert.deepEqual(result.input, {file_path: "a.txt"});
  assert.equal(await vmTurn({messages}, "b", run), null);
});
