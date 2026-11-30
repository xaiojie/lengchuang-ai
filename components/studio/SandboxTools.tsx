"use client";

import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  ExternalLink,
  FileCode2,
  Folder,
  FolderOpen,
  Monitor,
  Pencil,
  Play,
  RefreshCw,
  Save,
  Search,
  Smartphone,
  Terminal,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, errorText } from "@/lib/browser-api";
import type { SandboxFileEntry, SandboxInfo } from "@/lib/sandbox/types";
import { CodeHighlight, detectLanguage } from "./CodeHighlight";

export function SandboxPreviewPane({
  projectId,
  threadId,
  previewUrl,
  onUrlChange,
}: {
  projectId: string;
  threadId: string;
  previewUrl: string | null;
  onUrlChange: (url: string | null) => void;
}) {
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [nonce, setNonce] = useState(0);
  const [starting, setStarting] = useState(false);
  const [err, setErr] = useState("");

  const wakeSandbox = useCallback(async () => {
    if (starting) return;
    setStarting(true);
    setErr("");
    try {
      const res = await api<{ sandbox: SandboxInfo }>(
        `/api/sandbox/${encodeURIComponent(projectId)}/status?thread=${encodeURIComponent(threadId)}`,
        {},
      );
      onUrlChange(res.sandbox.previewUrl);
      setNonce((n) => n + 1);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setStarting(false);
    }
  }, [projectId, threadId, starting, onUrlChange]);

  return (
    <div className="sbx-preview-wrap">
      <div className="sbx-preview-bar">
        <span className="sbx-preview-url" title={previewUrl || "沙箱未启动"}>
          {previewUrl || "等待全栈容器启动…"}
        </span>
        <button
          type="button"
          className="sbx-icon-btn"
          aria-pressed={viewport === "desktop"}
          onClick={() => setViewport("desktop")}
          title="桌面视图"
        >
          <Monitor size={14} />
        </button>
        <button
          type="button"
          className="sbx-icon-btn"
          aria-pressed={viewport === "mobile"}
          onClick={() => setViewport("mobile")}
          title="手机视图 (390px)"
        >
          <Smartphone size={14} />
        </button>
        <button
          type="button"
          className="sbx-icon-btn"
          onClick={() => (previewUrl ? setNonce((n) => n + 1) : void wakeSandbox())}
          disabled={starting}
          title="刷新预览"
        >
          <RefreshCw size={14} />
        </button>
        {previewUrl && (
          <a
            className="sbx-icon-btn"
            href={previewUrl}
            target="_blank"
            rel="noreferrer"
            title="新窗口打开"
          >
            <ExternalLink size={14} />
          </a>
        )}
      </div>

      {err && <p className="ws-error">{err}</p>}

      {previewUrl ? (
        <div className="sbx-iframe-stage" data-viewport={viewport}>
          <iframe
            key={`${previewUrl}-${nonce}`}
            src={previewUrl}
            title="全栈应用实时预览"
            allow="clipboard-read; clipboard-write"
          />
        </div>
      ) : (
        <div className="ws-empty">
          <Monitor size={32} strokeWidth={1.5} />
          <h3>全栈沙箱尚未启动</h3>
          <p>发送需求后会自动启动 Docker 全栈容器，也可以手动立即唤醒。</p>
          <button type="button" className="ws-primary" disabled={starting} onClick={() => void wakeSandbox()}>
            <Play size={14} />
            {starting ? "正在启动容器…" : "启动实时预览沙箱"}
          </button>
        </div>
      )}
    </div>
  );
}

type TreeNode =
  | { kind: "dir"; name: string; path: string; children: TreeNode[] }
  | { kind: "file"; name: string; path: string; lines: number };

function buildFileTree(entries: SandboxFileEntry[]): TreeNode[] {
  const root: { children: TreeNode[] } = { children: [] };

  for (const entry of entries) {
    const parts = entry.path.split("/").filter(Boolean);
    let current = root.children;
    let prefix = "";
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      prefix = prefix ? `${prefix}/${part}` : part;
      const isFile = i === parts.length - 1;
      if (isFile) {
        current.push({ kind: "file", name: part, path: entry.path, lines: entry.lines });
      } else {
        let dir = current.find((n): n is Extract<TreeNode, { kind: "dir" }> => n.kind === "dir" && n.name === part);
        if (!dir) {
          dir = { kind: "dir", name: part, path: prefix, children: [] };
          current.push(dir);
        }
        current = dir.children;
      }
    }
  }

  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const node of nodes) {
      if (node.kind === "dir") sortNodes(node.children);
    }
  };
  sortNodes(root.children);
  return root.children;
}

function FileTreeRows({
  nodes,
  depth,
  selected,
  collapsed,
  onToggleDir,
  onSelectFile,
}: {
  nodes: TreeNode[];
  depth: number;
  selected: string;
  collapsed: Set<string>;
  onToggleDir: (path: string) => void;
  onSelectFile: (path: string) => void;
}) {
  return (
    <>
      {nodes.map((node) => {
        if (node.kind === "dir") {
          const isOpen = !collapsed.has(node.path);
          return (
            <div key={node.path} className="sbx-tree-group">
              <button
                type="button"
                className="sbx-tree-dir"
                style={{ paddingLeft: `${depth * 14 + 8}px` }}
                onClick={() => onToggleDir(node.path)}
                aria-expanded={isOpen}
                title={node.path}
              >
                <span className="sbx-tree-chevron" aria-hidden="true">
                  {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </span>
                <span className="sbx-tree-folder-icon" aria-hidden="true">
                  {isOpen ? <FolderOpen size={14} /> : <Folder size={14} />}
                </span>
                <span className="sbx-tree-name">{node.name}</span>
              </button>
              {isOpen && (
                <div className="sbx-tree-children">
                  <FileTreeRows
                    nodes={node.children}
                    depth={depth + 1}
                    selected={selected}
                    collapsed={collapsed}
                    onToggleDir={onToggleDir}
                    onSelectFile={onSelectFile}
                  />
                </div>
              )}
            </div>
          );
        }

        const lang = detectLanguage(node.path);
        return (
          <button
            key={node.path}
            type="button"
            className="sbx-tree-file"
            style={{ paddingLeft: `${depth * 14 + 22}px` }}
            data-active={selected === node.path}
            onClick={() => onSelectFile(node.path)}
            title={`${node.path} (${node.lines} 行)`}
          >
            <span className="sbx-ext-tag" data-tone={lang.tone}>
              {lang.label}
            </span>
            <span className="sbx-tree-name">{node.name}</span>
          </button>
        );
      })}
    </>
  );
}

export function SandboxCodePane({
  projectId,
  threadId,
  focusFile,
}: {
  projectId: string;
  threadId: string;
  focusFile?: string | null;
}) {
  const [files, setFiles] = useState<SandboxFileEntry[]>([]);
  const [selectedState, setSelectedState] = useState<{ focus?: string | null; path: string }>({ path: "" });
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const [content, setContent] = useState<string>("");
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);

  const selected =
    focusFile && selectedState.focus !== focusFile
      ? focusFile
      : selectedState.path;

  const base = `/api/sandbox/${encodeURIComponent(projectId)}/files?thread=${encodeURIComponent(threadId)}`;

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, query]);

  const tree = useMemo(() => buildFileTree(filteredFiles), [filteredFiles]);

  useEffect(() => {
    let cancelled = false;
    api<{ files: SandboxFileEntry[] }>(base)
      .then((res) => {
        if (cancelled) return;
        setFiles(res.files);
        setErr("");
        setLoading(false);
        setSelectedState((prev) => {
          if (focusFile && res.files.some((f) => f.path === focusFile)) return { focus: focusFile, path: focusFile };
          if (prev.path && res.files.some((f) => f.path === prev.path)) return prev;
          const fallback = res.files.find((f) => f.path === "src/App.tsx")?.path ?? res.files[0]?.path ?? "";
          return { focus: focusFile, path: fallback };
        });
      })
      .catch((e) => {
        if (cancelled) return;
        setErr(errorText(e));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [base, focusFile, refreshTick]);

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    api<{ content: string }>(`${base}&path=${encodeURIComponent(selected)}`)
      .then((res) => {
        if (!cancelled) {
          setContent(res.content);
          setDirty(false);
          setMsg("");
          setEditing(false);
        }
      })
      .catch((e) => {
        if (!cancelled) setErr(errorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [base, selected]);

  const refreshFiles = () => {
    setLoading(true);
    setRefreshTick((t) => t + 1);
  };

  const toggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  async function copyCode() {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  async function saveFile() {
    if (!selected || saving) return;
    setSaving(true);
    setErr("");
    setMsg("");
    try {
      await api(base, { path: selected, content }, undefined, "PUT");
      setDirty(false);
      setEditing(false);
      setMsg("已保存到沙箱，Vite / 后端会自动热更新。");
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  const lang = selected ? detectLanguage(selected) : null;
  const lineCount = content ? content.split("\n").length : 0;

  return (
    <div className="sbx-code-shell">
      <div className="ws-panel-title">
        <FileCode2 size={16} />
        <h2>沙箱源码（{files.length} 个文件）</h2>
        <button type="button" className="sbx-icon-btn" onClick={refreshFiles} disabled={loading}>
          <RefreshCw size={13} /> 刷新
        </button>
      </div>
      {err && <p className="ws-error">{err}</p>}
      {msg && <p className="ws-success">{msg}</p>}
      {files.length === 0 ? (
        <div className="ws-empty">
          <FileCode2 size={28} strokeWidth={1.5} />
          <h3>沙箱暂无文件</h3>
          <p>发送一条需求让 AI 开始编写代码，文件会实时出现在这里。</p>
        </div>
      ) : (
        <div className="sbx-code-layout">
          <aside className="sbx-file-tree" aria-label="项目目录树">
            <div className="sbx-tree-search">
              <Search size={12} aria-hidden="true" />
              <input
                type="search"
                placeholder="筛选文件…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="筛选源码文件"
              />
            </div>
            <div className="sbx-tree-scroll" role="tree">
              {tree.length > 0 ? (
                <FileTreeRows
                  nodes={tree}
                  depth={0}
                  selected={selected}
                  collapsed={collapsedDirs}
                  onToggleDir={toggleDir}
                  onSelectFile={(path) => setSelectedState({ focus: focusFile, path })}
                />
              ) : (
                <p className="sbx-tree-empty">没有匹配的文件</p>
              )}
            </div>
          </aside>

          <div className="sbx-code-stage">
            <div className="sbx-code-topbar">
              <div className="sbx-code-breadcrumb" title={selected}>
                {lang && (
                  <span className="sbx-ext-tag" data-tone={lang.tone}>
                    {lang.label}
                  </span>
                )}
                <span className="sbx-breadcrumb-text">
                  {selected ? selected.split("/").join(" / ") : "未选择文件"}
                </span>
                <span className="sbx-code-lines">{lineCount} 行</span>
              </div>
              <div className="sbx-code-toolbar">
                <button type="button" className="sbx-code-btn" onClick={() => void copyCode()} disabled={!content}>
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                  {copied ? "已复制" : "复制"}
                </button>
                <button
                  type="button"
                  className="sbx-code-btn"
                  data-active={editing}
                  onClick={() => setEditing((v) => !v)}
                  disabled={!selected}
                >
                  {editing ? <Eye size={12} /> : <Pencil size={12} />}
                  {editing ? "高亮视图" : "编辑"}
                </button>
                {editing && (
                  <button
                    type="button"
                    className="sbx-code-btn is-save"
                    disabled={!dirty || saving}
                    onClick={() => void saveFile()}
                  >
                    <Save size={12} />
                    {saving ? "保存中…" : "保存热更新"}
                  </button>
                )}
              </div>
            </div>

            {editing ? (
              <textarea
                className="sbx-editor-textarea"
                aria-label={`编辑 ${selected}`}
                spellCheck={false}
                value={content}
                onChange={(e) => {
                  setContent(e.target.value);
                  setDirty(true);
                  setMsg("");
                }}
              />
            ) : (
              <CodeHighlight code={content} path={selected || "index.tsx"} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function SandboxTerminalPane({
  projectId,
  threadId,
}: {
  projectId: string;
  threadId: string;
}) {
  const [logs, setLogs] = useState("");
  const [command, setCommand] = useState("");
  const [cmdOutput, setCmdOutput] = useState("");
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState("");

  const endpoint = `/api/sandbox/${encodeURIComponent(projectId)}/exec?thread=${encodeURIComponent(threadId)}`;

  const fetchLogs = useCallback(async () => {
    try {
      const res = await api<{ logs: string }>(endpoint, { action: "logs" });
      setLogs(res.logs || "(开发服务器暂无日志输出)");
    } catch (e) {
      setErr(errorText(e));
    }
  }, [endpoint]);

  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      api<{ logs: string }>(endpoint, { action: "logs" })
        .then((res) => {
          if (!cancelled) setLogs(res.logs || "(开发服务器暂无日志输出)");
        })
        .catch((e) => {
          if (!cancelled) setErr(errorText(e));
        });
    };
    poll();
    const timer = setInterval(poll, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [endpoint]);

  async function runCmd(e: FormEvent) {
    e.preventDefault();
    const cmd = command.trim();
    if (!cmd || running) return;
    setRunning(true);
    setErr("");
    setCmdOutput(`$ ${cmd}\n执行中…`);
    try {
      const res = await api<{ result: { exitCode: number; output: string; durationMs: number } }>(endpoint, { command: cmd });
      setCmdOutput(`$ ${cmd}\n[退出码 ${res.result.exitCode} · ${(res.result.durationMs / 1000).toFixed(1)}s]\n${res.result.output}`);
      setCommand("");
      void fetchLogs();
    } catch (ex) {
      setErr(errorText(ex));
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="sbx-term-panel">
      <div className="ws-panel-title">
        <Terminal size={16} />
        <h2>沙箱终端与运行日志</h2>
        <button type="button" className="sbx-icon-btn" onClick={() => void fetchLogs()}>
          <RefreshCw size={13} /> 刷新日志
        </button>
      </div>
      {err && <p className="ws-error">{err}</p>}
      <pre className="sbx-term-log">{cmdOutput ? `${cmdOutput}\n\n--- Vite / Express 实时服务日志 ---\n${logs}` : logs}</pre>
      <form className="sbx-term-form" onSubmit={runCmd}>
        <input
          type="text"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder="在沙箱容器内执行命令，例如 npm run build 或 ls -la"
          disabled={running}
        />
        <button type="submit" className="ws-primary" disabled={!command.trim() || running}>
          {running ? "执行中…" : "执行"}
        </button>
      </form>
    </div>
  );
}
