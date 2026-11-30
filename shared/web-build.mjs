// Server-side compiler. Source-controlled paths are resolved only against the supplied in-memory files.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { MAX_SOURCE_BYTES, MAX_SOURCE_FILES, normalizeBundle, readBundleManifest } from "./web-bundle.mjs";

const bundledLibraries = {
  react: ["react", "react.production.js"],
  "react/jsx-runtime": ["react", "react-jsx-runtime.production.js"],
  "react-dom": ["react-dom", "react-dom.production.js"],
  "react-dom/client": ["react-dom", "react-dom-client.production.js"],
  scheduler: ["scheduler", "scheduler.production.js"],
};
const loaders = { ".js": "js", ".mjs": "js", ".jsx": "jsx", ".ts": "ts", ".tsx": "tsx", ".json": "json", ".css": "css", ".svg": "dataurl" };
const extensions = ["", ".tsx", ".ts", ".jsx", ".js", ".mjs", ".json"];
const frameworkCache = new Map();

function libraryText(name, dependencies) {
  // Both parts originate in the fixed table. Never resolve an agent-supplied package or subpath on disk.
  const [pkg, file] = bundledLibraries[name];
  const absolute = join(dirname(dependencies.resolve(pkg + "/package.json")), "cjs", file);
  if (!frameworkCache.has(absolute)) frameworkCache.set(absolute, readFileSync(absolute, "utf8"));
  return frameworkCache.get(absolute);
}

function sourcePath(files, importer, specifier) {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return;
  const target = posix.join(posix.dirname(importer), specifier);
  if (!target.startsWith("src/")) return;
  for (const path of [target, target + "/index"]) {
    for (const extension of extensions) {
      const candidate = path + extension;
      if (Object.hasOwn(files, candidate) && Object.hasOwn(loaders, posix.extname(candidate))) return candidate;
    }
  }
}

const escapeAttribute = value => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const styleText = css => css.replace(/<\/style/gi, "<\\/style");

function shellLayout(template, entry, files, parse) {
  let insertion = template.length;
  const edits = [], sheets = new Map(), images = new Map();
  let imageBytes = 0;
  const doc = parse(template, { sourceCodeLocationInfo: true });
  const nodes = [doc];
  while (nodes.length) {
    const node = nodes.pop();
    if (node.childNodes) nodes.push(...[...node.childNodes].reverse());
    if (node.content) nodes.push(node.content);
    const at = node.sourceCodeLocation;
    if (!at) continue;
    const tag = node.tagName;
    const attrs = Object.fromEntries((node.attrs ?? []).map(attr => [attr.prefix ? attr.prefix + ":" + attr.name : attr.name, attr.value]));
    const attrAt = name => at.attrs[name];
    const issue = (message, location = at) => {
      throw Object.assign(Error("index.html 第 " + location.startLine + " 行：" + message), {path:"index.html", line:location.startLine});
    };
    const edit = (area, text) => edits.push({offset:area.startOffset, end:area.endOffset, text});
    const local = value => value?.replace(/^(?:\.\/|\/)/, "");
    const localFile = (url, ext) => {
      const path = local(url);
      return path?.startsWith("src/") && path.endsWith(ext) && Object.hasOwn(files, path) ? path : null;
    };
    const image = name => {
      const value = attrs[name];
      if (/^data:image\/(?:svg\+xml|png|jpeg|gif|webp|avif|x-icon)[;,]/i.test(value)) return;
      const [url, fragment] = value.split("#", 2);
      const path = localFile(url, ".svg");
      if (!path) issue("图片和图标请使用 src/ 下的本地 SVG 或内嵌的图片数据。", attrAt(name));
      if (!images.has(path)) images.set(path, "data:image/svg+xml;base64," + Buffer.from(files[path]).toString("base64"));
      const data = images.get(path) + (fragment ? "#" + encodeURIComponent(fragment) : "");
      imageBytes += data.length;
      if (imageBytes > MAX_SOURCE_BYTES) issue("内联图片已超过 512 KiB。");
      edit(attrAt(name), name + '="' + data + '"');
    };
    const sheet = (area, content, format, source = "index.html") => {
      if (sheets.size >= MAX_SOURCE_FILES) issue("模板的独立样式段超过 64 个，请合并到 src/ 下的样式表。", area);
      const key = "sheet-" + sheets.size;
      sheets.set(key, {content, source, line:area.startLine, format});
      edits.push({offset:area.startOffset, end:area.endOffset, sheet:key});
    };
    if (tag === "body" && at.endTag) insertion = at.endTag.startOffset;
    if (tag === "script" && (attrs.src !== undefined || /^(?:|module|(?:text|application)\/(?:java|ecma)script)$/i.test(attrs.type ?? ""))) {
      if (local(attrs.src) !== entry) issue("脚本须引用 frontend.entry，请将页面逻辑移到该入口。");
      edit(at, "");
      continue;
    }
    if (tag === "link" && attrs.href !== undefined) {
      const rel = (attrs.rel ?? "").toLowerCase().split(/\s+/);
      if (rel.includes("stylesheet")) {
        const path = localFile(attrs.href, ".css");
        if (!path || rel.length !== 1 || Object.hasOwn(attrs, "disabled")) issue("样式表请引用 src/ 下的本地 CSS。");
        const media = attrs.media ? ' media="' + escapeAttribute(attrs.media) + '"' : "";
        sheet(at, files[path], css => "<style" + media + ">" + styleText(css) + "</style>", path);
      } else if (rel.some(value => ["icon", "apple-touch-icon", "mask-icon"].includes(value))) image("href");
      else if (rel.length !== 1 || !["canonical", "license"].includes(rel[0]))
        issue("该 link 资源无法随作品离线运行，请移除或改为本地样式表、图标。");
      continue;
    }
    if (tag === "style" && !at.endTag) issue("请补全 style 的闭合标签。");
    if (tag === "style" && at.startTag && at.endTag) {
      sheet({startOffset:at.startTag.endOffset, endOffset:at.endTag.startOffset, startLine:at.startTag.endLine},
        (node.childNodes ?? []).map(child => child.value ?? "").join(""), styleText);
      continue;
    }
    if (attrs.style && /(?:url|image(?:-set)?|@import|\\)/i.test(attrs.style)) {
      sheet(attrAt("style"), "*{" + attrs.style + "}", css => {
        const body = css.slice(css.indexOf("{") + 1, css.lastIndexOf("}"));
        return 'style="' + escapeAttribute(body) + '"';
      });
    }
    if (attrs.srcset !== undefined || attrs.imagesrcset !== undefined)
      issue("多文件模板暂不支持 srcset，请用 img 的 src 引用本地 SVG，或在组件中 import 图片。");
    if (attrs.src !== undefined) {
      if (tag === "img" || (tag === "input" && attrs.type?.toLowerCase() === "image")) image("src");
      else if (!["audio", "video", "source"].includes(tag) || !/^data:(?:video|audio)\//i.test(attrs.src))
        issue("该 src 资源无法随作品离线运行，请改用支持的内嵌资源。", attrAt("src"));
    }
    if (attrs.poster !== undefined) image("poster");
    if (attrs.background !== undefined) image("background");
    if (tag === "image") {
      for (const name of ["href", "xlink:href"]) if (attrs[name] !== undefined) image(name);
    } else if (node.namespaceURI === "http://www.w3.org/2000/svg" && tag !== "a") {
      for (const name of ["href", "xlink:href"]) if (attrs[name] !== undefined && !attrs[name].startsWith("#"))
        issue("内联 SVG 请使用当前页面内的片段引用。", attrAt(name));
    }
    if ((tag === "base" && attrs.href !== undefined) || (tag === "object" && attrs.data !== undefined) ||
        attrs.srcdoc !== undefined || (tag === "meta" && attrs["http-equiv"]?.toLowerCase() === "refresh"))
      issue("模板包含无法离线嵌入的文档或跳转。");
  }
  return {insertion, edits, sheets};
}

export async function buildFrontend(input, dependencies = createRequire(import.meta.url)) {
  const bundle = normalizeBundle(input);
  const { files } = bundle;
  const { frontend } = readBundleManifest(files["lengchuang.json"]);
  const template = files["index.html"];
  if (!frontend) return template;
  const { entry } = frontend;
  const { insertion, edits, sheets } = shellLayout(template, entry, files, dependencies("parse5").parse);
  const root = "lc-entry";
  const plugin = {
    name: "project-files",
    setup(api) {
      api.onResolve({ filter: /.*/ }, args => {
        if (args.kind === "entry-point") return args.path === root ? {path: root, namespace: "entry"} : {path: args.path, namespace: "sheet"};
        const name = args.path;
        if (Object.hasOwn(bundledLibraries, name) && (args.namespace === "library" || name !== "scheduler"))
          return { path: name, namespace: "library" };
        const cssAsset = args.kind === "url-token" || args.kind === "import-rule";
        const from = args.namespace === "sheet" ? sheets.get(args.importer).source : args.importer;
        const relative = cssAsset && !/^(?:[a-z][a-z+.-]*:|\/|#|\.)/i.test(name) ? "./" + name : name;
        const path = args.namespace === "entry" ? name : cssAsset && name.startsWith("/src/") ?
          sourcePath(files, "index.html", "." + name) : sourcePath(files, from, relative);
        if (path && Object.hasOwn(files, path)) return { path, namespace: "project" };
        if (args.kind === "url-token" && /^(?:data:|#)/i.test(name)) return {path: name, external: true};
        return { errors: [{ text: "无法离线解析模块或资源 " + name }] };
      });
      api.onLoad({ filter: /.*/, namespace: "entry" }, () => ({
        contents: "import " + JSON.stringify(entry), loader: "js",
      }));
      api.onLoad({ filter: /.*/, namespace: "sheet" }, args => ({contents: sheets.get(args.path).content, loader: "css"}));
      api.onLoad({ filter: /.*/, namespace: "library" }, args => ({ contents: libraryText(args.path, dependencies), loader: "js" }));
      api.onLoad({ filter: /.*/, namespace: "project" }, args => ({
        contents: files[args.path], loader: loaders[posix.extname(args.path)],
      }));
    },
  };
  let result;
  try {
    result = await dependencies("esbuild").build({
      absWorkingDir: "/", tsconfigRaw: {}, outdir: "/", write: false,
      entryPoints: [{in: root, out: "app"}, ...Array.from(sheets.keys(), key => ({in:key, out:key}))],
      platform: "browser", format: "iife", bundle: true, jsx: "automatic", target: "es2020",
      define: { "process.env.NODE_ENV": '"production"' }, plugins: [plugin], minify: true,
      charset: "utf8", legalComments: "inline", logLevel: "silent",
      logOverride: { "unsupported-dynamic-import": "error", "unsupported-require-call": "error", "empty-glob": "error", "css-syntax-error": "error" },
    });
  } catch (error) {
    const problem = error.errors?.[0];
    if (!problem) throw Error("离线编译器暂不可用。");
    const file = problem.location?.file;
    const sheet = file?.startsWith("sheet:") && sheets.get(file.slice(6));
    const path = sheet ? sheet.source : file?.replace(/^project:/, "");
    const line = (problem.location?.line ?? 1) + (sheet?.source === "index.html" ? sheet.line - 1 : 0);
    const message = problem.text.replace(/[\u0000-\u001f\u007f-\u009f]+/gu, " ").slice(0, 220);
    const issue = Error((path && Object.hasOwn(files, path) ? path + (line ? " 第 " + line + " 行" : "") + "：" : "") + message);
    if (path && Object.hasOwn(files, path)) Object.assign(issue, { path, line });
    throw issue;
  }
  const output = new Map();
  for (const file of result.outputFiles) {
    if (file.path.endsWith(".css")) {
      // esbuild resolves url() tokens, but image-set("path" 1x) can contain an unbundled URL string.
      // Its minified output normalizes CSS escapes. Skip quoted strings and comments while checking function names.
      const functions = file.text.matchAll(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|((?:-webkit-)?image(?:-set)?)\(/gi);
      if (Array.from(functions).some(match => match[1]))
        throw Error("离线样式请用 url() 引用本地资源，暂不支持 image() 和 image-set()。");
    }
    output.set(file.path, file.text);
  }
  const css = output.get("/app.css");
  const content = (css ? "<style>" + styleText(css) + "</style>" : "") +
    "<script>" + output.get("/app.js").replace(/<\/script/gi, "<\\/script") + "</script>";
  edits.push({offset:insertion, end:insertion, text:content});
  const chunks = [];
  let offset = 0, bytes = 0;
  for (const edit of edits.sort((a, b) => a.offset - b.offset)) {
    const literal = template.slice(offset, edit.offset);
    const text = edit.sheet ? sheets.get(edit.sheet).format(output.get("/" + edit.sheet + ".css")) : edit.text;
    bytes += Buffer.byteLength(literal) + Buffer.byteLength(text);
    if (bytes > MAX_SOURCE_BYTES) throw Error("离线构建后的网页超过 512 KiB，请拆减源码或资源。");
    chunks.push(literal, text);
    offset = edit.end;
  }
  const suffix = template.slice(offset);
  if (bytes + Buffer.byteLength(suffix) > MAX_SOURCE_BYTES) throw Error("离线构建后的网页超过 512 KiB，请拆减源码或资源。");
  return chunks.join("") + suffix;
}
