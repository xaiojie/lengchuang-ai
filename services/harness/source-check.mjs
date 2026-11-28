// This worker only parses supplied text. It never imports or evaluates a project module.
import { isBuiltin } from "node:module";
import { posix } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { parse as javascript } from "acorn";
import { parse as html } from "parse5";
import { parser as python } from "@lezer/python";

function failure(code, detail, path, line) {
  return { status: "failed", code, detail, path, ...(line && { line }) };
}

function checkJavaScript(text, path, sourceType, offset = 0, handler = false, files) {
  let program;
  try {
    program = javascript(text, { ecmaVersion: "latest", sourceType, locations: true, allowHashBang: true,
      allowReturnOutsideFunction: handler || path.endsWith(".cjs") });
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return failure("syntax", "javascript", path, offset + error.loc.line);
  }
  if (!files) return;
  for (const declaration of program.body) {
    const imported = declaration.source?.value;
    if (typeof imported !== "string" || isBuiltin(imported)) continue;
    const relative = imported.startsWith("./") || imported.startsWith("../");
    if (!relative || !Object.hasOwn(files, posix.join(posix.dirname(path), imported)))
      return failure("structure", "import", path, declaration.loc.start.line);
  }
  if (path === "server.mjs" && !program.body.some(item => item.type === "ExportDefaultDeclaration" ||
      item.specifiers?.some(specifier => specifier.exported?.name === "default" || specifier.exported?.value === "default")))
    return failure("structure", "entry", path);
}

function checkHtml(text, path) {
  const nodes = [html(text, { sourceCodeLocationInfo: true })];
  const runnableScript = /^(?:|module|(?:text|application)\/(?:java|ecma)script)$/i;
  while (nodes.length) {
    const node = nodes.pop();
    for (const item of node.childNodes ?? []) nodes.push(item);
    if (node.content) nodes.push(node.content);
    const attributes = node.attrs ?? [];
    for (const attr of attributes) {
      if (!/^on[a-z]+$/i.test(attr.name)) continue;
      const line = node.sourceCodeLocation?.attrs?.[attr.name]?.startLine || 1;
      const problem = checkJavaScript(attr.value, path, "script", line - 1, true);
      if (problem) return problem;
    }
    if (node.tagName !== "script") continue;
    const type = attributes.find(attr => attr.name === "type")?.value.trim().split(";")[0] || "";
    if (!runnableScript.test(type)) continue;
    const line = node.sourceCodeLocation?.startTag?.endLine || 1;
    if (attributes.some(attr => attr.name === "src")) return failure("structure", "external", path, line);
    const script = (node.childNodes ?? []).map(child => child.value || "").join("");
    const problem = checkJavaScript(script, path, type.toLowerCase() === "module" ? "module" : "script", line - 1);
    if (problem) return problem;
  }
}

function checkPython(text, path) {
  const cursor = python.parse(text).cursor();
  do {
    if (cursor.type.isError) return failure("syntax", "python", path, text.slice(0, cursor.from).split(/\r\n?|\n/).length);
  } while (cursor.next());
}

function inspect(files) {
  for (const [path, source] of Object.entries(files)) {
    const text = source.replace(/^\uFEFF/, "");
    let problem;
    if (/\.html?$/i.test(path)) problem = checkHtml(text, path);
    else if (/\.(?:mjs|js|cjs)$/i.test(path))
      problem = checkJavaScript(text, path, path.endsWith(".cjs") ? "script" : "module", 0, false, files);
    else if (/\.py$/i.test(path)) problem = checkPython(text, path);
    if (problem) return problem;
  }
  return { status: "done", code: "ok" };
}

parentPort.postMessage(inspect(workerData));
