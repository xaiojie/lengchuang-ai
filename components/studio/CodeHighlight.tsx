"use client";

import { useMemo, type ReactNode } from "react";

type TokenKind =
  | "plain"
  | "kw"
  | "str"
  | "num"
  | "com"
  | "fn"
  | "type"
  | "tag"
  | "attr"
  | "prop"
  | "punc";

interface Token {
  kind: TokenKind;
  text: string;
}

const JS_KEYWORDS = new Set([
  "import", "export", "from", "default", "as", "const", "let", "var",
  "function", "return", "async", "await", "if", "else", "for", "while",
  "do", "switch", "case", "break", "continue", "try", "catch", "finally",
  "throw", "new", "typeof", "instanceof", "in", "of", "void", "delete",
  "class", "extends", "implements", "super", "this", "static", "public",
  "private", "protected", "readonly", "type", "interface", "enum", "keyof",
  "true", "false", "null", "undefined",
]);

const BUILTIN_TYPES = new Set([
  "string", "number", "boolean", "unknown", "any", "never", "void", "object",
  "Record", "Array", "Promise", "Partial", "Omit", "Pick", "Map", "Set",
  "Date", "Error", "ReactNode", "FormEvent", "CSSProperties", "JSX",
]);

export function detectLanguage(path: string): { id: string; label: string; tone: string } {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "tsx": return { id: "tsx", label: "TSX", tone: "tsx" };
    case "ts": return { id: "ts", label: "TS", tone: "ts" };
    case "jsx": return { id: "jsx", label: "JSX", tone: "tsx" };
    case "js":
    case "mjs":
    case "cjs": return { id: "js", label: "JS", tone: "js" };
    case "json": return { id: "json", label: "JSON", tone: "json" };
    case "css": return { id: "css", label: "CSS", tone: "css" };
    case "html":
    case "htm": return { id: "html", label: "HTML", tone: "html" };
    case "sql": return { id: "sql", label: "SQL", tone: "sql" };
    case "md": return { id: "md", label: "MD", tone: "md" };
    default: return { id: "text", label: ext ? ext.toUpperCase() : "TXT", tone: "plain" };
  }
}

function tokenizeJsonLine(line: string): Token[] {
  const tokens: Token[] = [];
  const regex = /("(?:\\.|[^"\\])*")(\s*:)?|(\b(?:true|false|null)\b)|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([{}[\],:])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(line)) !== null) {
    if (m.index > last) tokens.push({ kind: "plain", text: line.slice(last, m.index) });
    if (m[1]) {
      tokens.push({ kind: m[2] ? "prop" : "str", text: m[1] });
      if (m[2]) tokens.push({ kind: "punc", text: m[2] });
    } else if (m[3]) {
      tokens.push({ kind: "kw", text: m[3] });
    } else if (m[4]) {
      tokens.push({ kind: "num", text: m[4] });
    } else if (m[5]) {
      tokens.push({ kind: "punc", text: m[5] });
    }
    last = regex.lastIndex;
  }
  if (last < line.length) tokens.push({ kind: "plain", text: line.slice(last) });
  return tokens;
}

function tokenizeCssLine(line: string): Token[] {
  const tokens: Token[] = [];
  const regex = /(\/\*.*?\*\/)|(@[a-zA-Z-]+)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(--[a-zA-Z0-9_-]+)|([a-z-]+)(\s*:)|(#[0-9a-fA-F]{3,8}\b)|(\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|s|ms|fr|deg)?\b)|([{}();:,])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(line)) !== null) {
    if (m.index > last) tokens.push({ kind: "plain", text: line.slice(last, m.index) });
    if (m[1]) tokens.push({ kind: "com", text: m[1] });
    else if (m[2]) tokens.push({ kind: "kw", text: m[2] });
    else if (m[3]) tokens.push({ kind: "str", text: m[3] });
    else if (m[4]) tokens.push({ kind: "attr", text: m[4] });
    else if (m[5]) {
      tokens.push({ kind: "prop", text: m[5] });
      if (m[6]) tokens.push({ kind: "punc", text: m[6] });
    } else if (m[7]) tokens.push({ kind: "num", text: m[7] });
    else if (m[8]) tokens.push({ kind: "num", text: m[8] });
    else if (m[9]) tokens.push({ kind: "punc", text: m[9] });
    last = regex.lastIndex;
  }
  if (last < line.length) tokens.push({ kind: "plain", text: line.slice(last) });
  return tokens;
}

function tokenizeHtmlLine(line: string): Token[] {
  const tokens: Token[] = [];
  const regex = /(<!--[\s\S]*?-->)|(<\/?)([a-zA-Z][a-zA-Z0-9-]*)|(\s+[a-zA-Z_:][\w:.-]*)(=)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\/?>)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(line)) !== null) {
    if (m.index > last) tokens.push({ kind: "plain", text: line.slice(last, m.index) });
    if (m[1]) tokens.push({ kind: "com", text: m[1] });
    else if (m[2] && m[3]) {
      tokens.push({ kind: "punc", text: m[2] });
      tokens.push({ kind: "tag", text: m[3] });
    } else if (m[4] && m[5]) {
      tokens.push({ kind: "attr", text: m[4] });
      tokens.push({ kind: "punc", text: m[5] });
    } else if (m[6]) tokens.push({ kind: "str", text: m[6] });
    else if (m[7]) tokens.push({ kind: "punc", text: m[7] });
    last = regex.lastIndex;
  }
  if (last < line.length) tokens.push({ kind: "plain", text: line.slice(last) });
  return tokens;
}

function tokenizeJsLine(line: string, inBlockComment: boolean): { tokens: Token[]; inBlockComment: boolean } {
  const tokens: Token[] = [];
  let i = 0;
  let block = inBlockComment;

  if (block) {
    const end = line.indexOf("*/");
    if (end === -1) {
      return { tokens: [{ kind: "com", text: line }], inBlockComment: true };
    }
    tokens.push({ kind: "com", text: line.slice(0, end + 2) });
    i = end + 2;
    block = false;
  }

  const rest = line.slice(i);
  const regex = /(\/\/.*$)|(\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(<\/?)([A-Z][A-Za-z0-9_]*|[a-z][a-z0-9-]*)(?=[\s/>])|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_$][\w$]*\b)(\s*\()?|([{}()[\].,;:?<>+\-*/=!&|]+)/g;
  let last = 0;
  let m: RegExpExecArray | null;

  while ((m = regex.exec(rest)) !== null) {
    if (m.index > last) tokens.push({ kind: "plain", text: rest.slice(last, m.index) });
    if (m[1]) {
      tokens.push({ kind: "com", text: m[1] });
    } else if (m[2]) {
      tokens.push({ kind: "com", text: m[2] });
      if (!m[2].endsWith("*/")) block = true;
    } else if (m[3]) {
      tokens.push({ kind: "str", text: m[3] });
    } else if (m[4] && m[5]) {
      tokens.push({ kind: "punc", text: m[4] });
      tokens.push({ kind: /^[A-Z]/.test(m[5]) ? "type" : "tag", text: m[5] });
    } else if (m[6]) {
      tokens.push({ kind: "num", text: m[6] });
    } else if (m[7]) {
      const word = m[7];
      const hasParen = Boolean(m[8]);
      if (JS_KEYWORDS.has(word)) {
        tokens.push({ kind: "kw", text: word });
      } else if (BUILTIN_TYPES.has(word) || (/^[A-Z][A-Za-z0-9_]*$/.test(word) && !/^[A-Z0-9_]+$/.test(word))) {
        tokens.push({ kind: "type", text: word });
      } else if (hasParen) {
        tokens.push({ kind: "fn", text: word });
      } else {
        tokens.push({ kind: "plain", text: word });
      }
      if (m[8]) tokens.push({ kind: "punc", text: m[8] });
    } else if (m[9]) {
      tokens.push({ kind: "punc", text: m[9] });
    }
    last = regex.lastIndex;
  }

  if (last < rest.length) tokens.push({ kind: "plain", text: rest.slice(last) });
  return { tokens, inBlockComment: block };
}

function renderTokens(tokens: Token[]): ReactNode {
  if (tokens.length === 0) return "\u00A0";
  return tokens.map((tok, idx) =>
    tok.kind === "plain" ? (
      tok.text
    ) : (
      <span key={idx} className={`tok-${tok.kind}`}>
        {tok.text}
      </span>
    ),
  );
}

function tokenizeCode(code: string, lang: string): Token[][] {
  const raw = code.replace(/\r\n/g, "\n").split("\n");
  const result: Token[][] = [];
  let inBlock = false;
  for (const line of raw) {
    if (lang === "json") {
      result.push(tokenizeJsonLine(line));
    } else if (lang === "css") {
      result.push(tokenizeCssLine(line));
    } else if (lang === "html") {
      result.push(tokenizeHtmlLine(line));
    } else if (lang === "tsx" || lang === "ts" || lang === "jsx" || lang === "js") {
      const res = tokenizeJsLine(line, inBlock);
      inBlock = res.inBlockComment;
      result.push(res.tokens);
    } else {
      result.push([{ kind: "plain", text: line }]);
    }
  }
  return result;
}

export function CodeHighlight({ code, path }: { code: string; path: string }) {
  const lang = detectLanguage(path).id;
  const lines = useMemo(() => tokenizeCode(code, lang), [code, lang]);

  return (
    <div className="sbx-code-block" role="region" aria-label={`${path} 源码预览`}>
      <pre className="sbx-code-pre">
        <code>
          {lines.map((tokens, i) => (
            <div key={i} className="sbx-code-line">
              <span className="sbx-line-no" aria-hidden="true">
                {i + 1}
              </span>
              <span className="sbx-line-code">{renderTokens(tokens)}</span>
            </div>
          ))}
        </code>
      </pre>
    </div>
  );
}
