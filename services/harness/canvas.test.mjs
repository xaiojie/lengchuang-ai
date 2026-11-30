import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { componentProject } from "../../tests/fixtures/component-project.mjs";
import { runAppCheck } from "./check-app.mjs";
import { buildCompletionResult, completionResult, restoreSourceWorkspace, sourceDigest } from "./source.mjs";

test("component source checks report the exact file and line without disclosing private build details by default", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "lc-canvas-source-"));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const original = componentProject();
  let checkedDigest;
  const check = diagnostics => runAppCheck({ mode: "source" }, {
    workspace, diagnostics, signal: AbortSignal.timeout(10000), onSnapshot: digest => { checkedDigest = digest; },
  });
  for (const [path, text, line] of [
    ["src/Counter.tsx", "export function Counter() {\nreturn <main>{;</main>;\n}", 2],
    ["src/text.ts", "import './missing.ts';\nexport const label = 'item'", 1],
    ["src/theme.css", "h1 { color: red; }\nmain { color: red;", 2],
  ]) {
    restoreSourceWorkspace(workspace, { ...original.files, [path]: text });
    const result = await check(false);
    assert.equal(result.status, "failed", path);
    assert.equal(result.path, path);
    assert.equal(result.line, line);
    assert.equal(Object.hasOwn(result, "hint"), false);
    const { hint, ...publicFields } = await check(true);
    assert.deepEqual(publicFields, result);
    const snapshot = completionResult(workspace, "");
    assert.equal(checkedDigest, sourceDigest(snapshot.html, snapshot.bundle), "the failed check must identify its source");
    assert.match(hint, new RegExp(path.replaceAll(".", "\\.")));
  }
  restoreSourceWorkspace(workspace, original.files);
  assert.deepEqual(await check(false), { status: "done", code: "ok" });
  const repaired = await buildCompletionResult(workspace, "");
  assert.equal(repaired.state, "ready");
  assert.deepEqual(repaired.bundle, original);
  assert.notEqual(repaired.html, original.files["index.html"]);
});
