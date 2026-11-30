// This worker only parses supplied text. It never imports or evaluates a project module.
import { createRequire, isBuiltin } from "node:module";
import { posix } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { parse as javascript } from "acorn";
import { parse as html } from "parse5";
import { parser as python } from "@lezer/python";

function lineSnippet(text, line) {
  if (!text || !line || line < 1) return "";
  const raw = text.split(/\r\n?|\n/)[line - 1] ?? "";
  const trimmed = raw.trim().replace(/[\u0000-\u001f\u007f-\u009f]+/gu, " ");
  return trimmed.length > 140 ? trimmed.slice(0, 139) + "…" : trimmed;
}

function failure(code, detail, path, line, hint) {
  const cleaned = typeof hint === "string" ? hint.replace(/[\u0000-\u001f\u007f-\u009f]+/gu, " ").trim().slice(0, 240) : "";
  return { status: "failed", code, detail, path, ...(line && { line }), ...(cleaned && { hint: cleaned }) };
}

function checkJavaScript(text, path, sourceType, offset = 0, handler = false, files) {
  let program;
  try {
    program = javascript(text, { ecmaVersion: "latest", sourceType, locations: true, allowHashBang: true,
      allowReturnOutsideFunction: handler || path.endsWith(".cjs") });
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    const localLine = error.loc?.line || 1;
    const snippet = lineSnippet(text, localLine);
    const hint = `${error.message}${snippet ? ` | 代码: ${snippet}` : ""}`;
    return failure("syntax", "javascript", path, offset + localLine, hint);
  }
  if (!files) return;
  for (const declaration of program.body) {
    const imported = declaration.source?.value;
    if (typeof imported !== "string" || isBuiltin(imported)) continue;
    const relative = imported.startsWith("./") || imported.startsWith("../");
    if (!relative || !Object.hasOwn(files, posix.join(posix.dirname(path), imported)))
      return failure("structure", "import", path, declaration.loc.start.line, `无法解析模块引用 "${imported}"`);
  }
  if (path === "server.mjs" && !program.body.some(item => item.type === "ExportDefaultDeclaration" ||
      item.specifiers?.some(specifier => specifier.exported?.name === "default" || specifier.exported?.value === "default")))
    return failure("structure", "entry", path, undefined, "server.mjs 必须包含 export default function handle(request, state)");
}

function checkHtml(text, path, entry) {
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
    const srcAttr = attributes.find(attr => attr.name === "src");
    if (entry && srcAttr?.value.replace(/^(?:\.\/|\/)/, "") === entry) continue;
    if (srcAttr) return failure("structure", "external", path, line, `发现外部脚本 <script src="${srcAttr.value}">，请将前端脚本内联至 index.html`);
    const script = (node.childNodes ?? []).map(child => child.value || "").join("");
    const problem = checkJavaScript(script, path, type.toLowerCase() === "module" ? "module" : "script", line - 1);
    if (problem) return problem;
  }
}

function checkPython(text, path) {
  const cursor = python.parse(text).cursor();
  do {
    if (cursor.type.isError) {
      const line = text.slice(0, cursor.from).split(/\r\n?|\n/).length;
      const snippet = lineSnippet(text, line);
      return failure("syntax", "python", path, line, snippet ? `语法错误附近代码: ${snippet}` : undefined);
    }
  } while (cursor.next());
}

const frontendLoaders = { ".js": "js", ".mjs": "js", ".ts": "ts", ".tsx": "tsx", ".jsx": "jsx", ".css": "css", ".json": "json" };
const dependencies = createRequire(import.meta.url);
function checkFrontendSyntax(text, path, loader) {
  // A source check also covers components not currently imported by the active entry.
  try { dependencies("esbuild").transformSync(text, { loader, logOverride: { "css-syntax-error": "error" } }); }
  catch (error) {
    const issue = error.errors?.[0];
    if (!issue) throw error;
    return failure("syntax", "frontend", path, issue.location?.line, issue.text);
  }
}

function inspect(files) {
  const manifest = files["lengchuang.json"];
  const front = manifest && JSON.parse(manifest.replace(/^\uFEFF/, "")).frontend;

  for (const [path, source] of Object.entries(files)) {
    const text = source.replace(/^\uFEFF/, "");
    let problem;
    if (/\.html?$/i.test(path)) problem = checkHtml(text, path, path === "index.html" && front?.entry);
    else if (front && path.startsWith("src/") && Object.hasOwn(frontendLoaders, posix.extname(path)))
      problem = checkFrontendSyntax(text, path, frontendLoaders[posix.extname(path)]);
    else if (/\.(?:mjs|js|cjs)$/i.test(path))
      problem = checkJavaScript(text, path, path.endsWith(".cjs") ? "script" : "module", 0, false, files);
    else if (/\.py$/i.test(path)) problem = checkPython(text, path);
    if (problem) return problem;
  }
  return { status: "done", code: "ok" };
}

parentPort.postMessage(inspect(workerData));
