"use client";

import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  ExternalLink,
  FileCode2,
  Folder,
  FolderOpen,
  Globe,
  Monitor,
  Pencil,
  Play,
  RefreshCw,
  Rocket,
  Save,
  Search,
  Smartphone,
  Store,
  Terminal,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, errorText } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import type { PlazaAppItem, PlazaAppKind } from "@/lib/platform/plaza";
import type { SandboxFileEntry, SandboxInfo } from "@/lib/sandbox/types";
import { CodeHighlight, detectLanguage } from "./CodeHighlight";

export function SandboxPreviewPane({
  projectId,
  threadId,
  previewUrl,
  onUrlChange,
  refreshKey = 0,
  appKind = "web",
}: {
  projectId: string;
  threadId: string;
  previewUrl: string | null;
  onUrlChange: (url: string | null) => void;
  /** Incremented by the workspace whenever a run finishes, forcing the iframe to reload. */
  refreshKey?: number;
  appKind?: PlazaAppKind;
}) {
  const [viewport, setViewport] = useState<"desktop" | "mobile">(appKind === "miniprogram" ? "mobile" : "desktop");
  useEffect(() => {
    if (appKind === "miniprogram") setViewport("mobile");
  }, [appKind]);
  const [useProxy, setUseProxy] = useState(() => {
    if (typeof window === "undefined") return false;
    return !["localhost", "127.0.0.1"].includes(window.location.hostname);
  });
  const [nonce, setNonce] = useState(0);
  const [starting, setStarting] = useState(false);
  const [err, setErr] = useState("");

  const proxyUrl = withBasePath(`/api/sandbox/${encodeURIComponent(projectId)}/proxy?__lc_thread=${encodeURIComponent(threadId)}`);
  const activeUrl = previewUrl ? (useProxy ? proxyUrl : previewUrl) : null;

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
        <span className="sbx-preview-url" title={activeUrl || "沙箱未启动"}>
          {activeUrl || "等待全栈容器启动…"}
        </span>
        {previewUrl && (
          <button
            type="button"
            className="sbx-icon-btn"
            aria-pressed={useProxy}
            onClick={() => {
              setUseProxy((v) => !v);
              setNonce((n) => n + 1);
            }}
            title={useProxy ? "当前使用同源公网代理，点击切回直连" : "切换为同源公网代理预览"}
          >
            <Globe size={13} />
            {useProxy ? "公网代理" : "本地直连"}
          </button>
        )}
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
          onClick={() => (activeUrl ? setNonce((n) => n + 1) : void wakeSandbox())}
          disabled={starting}
          title="刷新预览"
        >
          <RefreshCw size={14} />
        </button>
        {activeUrl && (
          <a
            className="sbx-icon-btn"
            href={activeUrl}
            target="_blank"
            rel="noreferrer"
            title="新窗口打开"
          >
            <ExternalLink size={14} />
          </a>
        )}
      </div>

      {err && <p className="ws-error">{err}</p>}

      {activeUrl ? (
        <div className="sbx-iframe-stage" data-viewport={viewport}>
          <iframe
            key={`${activeUrl}-${nonce}-${refreshKey}`}
            src={activeUrl}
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
        <a
          className="sbx-icon-btn"
          href={withBasePath(`/api/sandbox/${encodeURIComponent(projectId)}/export?thread=${encodeURIComponent(threadId)}`)}
          download
          title="下载完整 React + Express + SQLite 标准源码 ZIP"
        >
          <Download size={13} /> 下载 ZIP
        </a>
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

export function SandboxPublishPane({
  projectId,
  threadId,
  projectTitle = "",
  appKind = "web",
  publication,
  onPublished,
}: {
  projectId: string;
  threadId: string;
  projectTitle?: string;
  appKind?: PlazaAppKind;
  publication: { versionId: string; publishedAt: string } | null;
  onPublished: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState("");
  const [okMsg, setOkMsg] = useState("");
  const [buildLog, setBuildLog] = useState("");

  // App Plaza publishing & pricing state
  const [plazaListing, setPlazaListing] = useState<PlazaAppItem | null>(null);
  const [plazaCategories, setPlazaCategories] = useState<string[]>([
    "效率工具",
    "商业系统",
    "品牌官网",
    "互动创意",
    "AI 应用",
    "微信小程序",
    "其他",
  ]);
  const [plazaTitle, setPlazaTitle] = useState(projectTitle);
  const [plazaSummary, setPlazaSummary] = useState("");
  const [plazaCategory, setPlazaCategory] = useState(appKind === "miniprogram" ? "微信小程序" : "效率工具");
  const [plazaPriceMode, setPlazaPriceMode] = useState<"free" | "paid">("paid");
  const [plazaPriceYuan, setPlazaPriceYuan] = useState("9.9");
  const [plazaSaving, setPlazaSaving] = useState(false);
  const [plazaMsg, setPlazaMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const publicPath = withBasePath(`/p/${encodeURIComponent(projectId)}/`);
  const plazaUrl = withBasePath("/workspace?view=plaza");
  const exportUrl = withBasePath(`/api/sandbox/${encodeURIComponent(projectId)}/export?thread=${encodeURIComponent(threadId)}`);
  const exportMpUrl = withBasePath(`/api/sandbox/${encodeURIComponent(projectId)}/export?thread=${encodeURIComponent(threadId)}&format=miniprogram`);

  useEffect(() => {
    let active = true;
    api<{ listing: PlazaAppItem | null; categories?: string[] }>(`/api/plaza/${encodeURIComponent(projectId)}`)
      .then((res) => {
        if (!active) return;
        if (Array.isArray(res.categories) && res.categories.length) setPlazaCategories(res.categories);
        setPlazaListing(res.listing);
        if (res.listing) {
          setPlazaTitle(res.listing.title);
          setPlazaSummary(res.listing.summary || "");
          setPlazaCategory(res.listing.category || (appKind === "miniprogram" ? "微信小程序" : "效率工具"));
          if (res.listing.priceFen > 0) {
            setPlazaPriceMode("paid");
            setPlazaPriceYuan((res.listing.priceFen / 100).toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1"));
          } else {
            setPlazaPriceMode("free");
          }
        } else {
          if (projectTitle) setPlazaTitle(projectTitle);
          setPlazaPriceMode("paid");
          setPlazaPriceYuan("9.9");
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [projectId, projectTitle, appKind]);

  async function handlePublish(): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setErr("");
    setOkMsg("");
    setBuildLog("");
    try {
      const res = await api<{ url: string; publishedAt: string; buildOutput?: string }>(
        `/api/sandbox/${encodeURIComponent(projectId)}/publish?thread=${encodeURIComponent(threadId)}`,
        {},
      );
      if (res.buildOutput) setBuildLog(res.buildOutput);
      await onPublished();
      setOkMsg("全栈生产构建完成，应用已发布上线！");
      return true;
    } catch (e) {
      setErr(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handlePlazaSave(listed: boolean) {
    if (plazaSaving || busy) return;
    setPlazaSaving(true);
    setPlazaMsg(null);
    setErr("");
    try {
      // One-click flow: if publishing to plaza before first deploy, build & deploy automatically first
      if (listed && !publication) {
        const deployed = await handlePublish();
        if (!deployed) {
          setPlazaMsg({ kind: "error", text: "生产构建失败，请先查看上方报错并修复后再上架。" });
          return;
        }
      }
      const priceYuan = plazaPriceMode === "paid" ? Number(plazaPriceYuan) : 0;
      if (plazaPriceMode === "paid" && (!Number.isFinite(priceYuan) || priceYuan < 0.1)) {
        setPlazaMsg({ kind: "error", text: "付费解锁最低定价为 ¥0.10，或切换为「免费开放」。" });
        return;
      }
      const res = await api<{ listing: PlazaAppItem }>(`/api/plaza/${encodeURIComponent(projectId)}`, {
        listed,
        title: plazaTitle.trim() || projectTitle || "未命名应用",
        summary: plazaSummary.trim(),
        category: plazaCategory,
        priceYuan,
        appKind,
      });
      setPlazaListing(res.listing);
      setPlazaMsg({
        kind: "success",
        text: listed
          ? `已成功上架到应用广场（${res.listing.priceFen > 0 ? `付费解锁 ¥${(res.listing.priceFen / 100).toFixed(2)}` : "免费体验"}）！`
          : "已从应用广场下架，线上链接仍可正常访问。",
      });
    } catch (e) {
      setPlazaMsg({ kind: "error", text: errorText(e) });
    } finally {
      setPlazaSaving(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(location.origin + publicPath);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setErr("请从链接地址手动复制。");
    }
  }

  const parsedPrice = plazaPriceMode === "paid" ? Math.max(0, Number(plazaPriceYuan) || 0) : 0;
  const displayPriceLabel = parsedPrice > 0 ? `¥${parsedPrice.toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1")}` : "免费";

  return (
    <div className="ws-pane">
      <h2>{appKind === "miniprogram" ? "发布上架与微信小程序导出" : "发布到应用广场赚钱"}</h2>

      {err && <p className="ws-error" role="alert">{err}</p>}
      {okMsg && <p className="ws-success" role="status">{okMsg}</p>}

      {/* Primary Hero Card: Publish to App Plaza & Monetize */}
      <div className="ws-plaza-earn-hero">
        <div className="ws-plaza-earn-head">
          <div className="ws-plaza-earn-title">
            <span className="ws-plaza-earn-badge">
              <Store size={13} aria-hidden="true" /> 创作者变现 · 满 ¥100 可提现
            </span>
            <h3>发布到应用广场赚钱</h3>
          </div>
          <a className="ws-plaza-earn-link" href={plazaUrl} target="_blank" rel="noreferrer">
            逛应用广场 <ExternalLink size={12} />
          </a>
        </div>
        <p className="ws-plaza-earn-desc">
          设定使用价格后上架到应用广场，买家付款将<strong>100% 实时记入您的资金账户</strong>；累计满 ¥100 即可在个人中心申请提现（扣除 20% 平台服务费，人工转账至个人账户）。
        </p>

        {plazaListing && (
          <div className="ws-plaza-status-line">
            <span>
              当前状态：
              <strong>
                {plazaListing.status === "listed"
                  ? "已在应用广场上架"
                  : plazaListing.status === "removed"
                    ? "管理员已下架"
                    : "已下架"}
              </strong>
              {plazaListing.status === "listed" &&
                ` · ${plazaListing.priceFen > 0 ? `定价 ¥${(plazaListing.priceFen / 100).toFixed(2)}` : "免费"} · 已售 ${plazaListing.purchaseCount} 单 · 收益 ¥${(plazaListing.totalRevenueFen / 100).toFixed(2)}`}
            </span>
          </div>
        )}

        <div className="ws-plaza-form">
          {/* Prominent Pricing Mode Selector */}
          <div className="ws-plaza-pricing-section">
            <span className="ws-plaza-section-label">选择收费模式（可随时调整）</span>
            <div className="ws-plaza-mode-grid" role="radiogroup" aria-label="收费模式">
              <button
                type="button"
                role="radio"
                aria-checked={plazaPriceMode === "paid"}
                className={"ws-plaza-mode-card is-paid" + (plazaPriceMode === "paid" ? " is-active" : "")}
                onClick={() => {
                  setPlazaPriceMode("paid");
                  if (!plazaPriceYuan || Number(plazaPriceYuan) <= 0) setPlazaPriceYuan("9.9");
                }}
              >
                <div className="ws-plaza-mode-top">
                  <strong>付费解锁赚钱</strong>
                  <span className="ws-plaza-mode-tag">推荐</span>
                </div>
                <small>缺省 ¥9.9，可自定义价格，每单全额记入资金账户</small>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={plazaPriceMode === "free"}
                className={"ws-plaza-mode-card is-free" + (plazaPriceMode === "free" ? " is-active" : "")}
                onClick={() => setPlazaPriceMode("free")}
              >
                <div className="ws-plaza-mode-top">
                  <strong>免费开放体验</strong>
                  <span className="ws-plaza-mode-tag">¥0</span>
                </div>
                <small>所有人可免费打开使用，快速获取曝光与口碑</small>
              </button>
            </div>

            {plazaPriceMode === "paid" && (
              <div className="ws-plaza-price-hero">
                <div className="ws-plaza-price-input-row">
                  <label htmlFor="ws-plaza-price-input">使用定价（元）</label>
                  <div className="ws-plaza-price-box">
                    <span className="ws-plaza-price-symbol">¥</span>
                    <input
                      id="ws-plaza-price-input"
                      type="number"
                      step="0.1"
                      min="0.1"
                      max="99999"
                      value={plazaPriceYuan}
                      onChange={(e) => setPlazaPriceYuan(e.target.value)}
                      placeholder="9.9"
                    />
                    <span className="ws-plaza-price-unit">元 / 次</span>
                  </div>
                </div>
                <div className="ws-plaza-price-presets" role="group" aria-label="快捷价格">
                  {["4.9", "9.9", "19.9", "29.9", "49.9"].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={Number(plazaPriceYuan) === Number(preset) ? "is-active" : ""}
                      onClick={() => setPlazaPriceYuan(preset)}
                    >
                      ¥{preset}
                    </button>
                  ))}
                </div>
                {parsedPrice >= 0.1 && (
                  <p className="ws-plaza-revenue-hint">
                    买家支付 <b>¥{parsedPrice.toFixed(2)}</b> → 您的资金账户入账 <b>+¥{parsedPrice.toFixed(2)}</b>（满 ¥100 提现扣除 20% 平台费，折合实到 <b>¥{(parsedPrice * 0.8).toFixed(2)}</b>/单）
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="ws-plaza-form-row">
            <label>
              <span>应用名称</span>
              <input
                type="text"
                maxLength={120}
                value={plazaTitle}
                onChange={(e) => setPlazaTitle(e.target.value)}
                placeholder="输入展示在应用广场的名称"
              />
            </label>
            <label>
              <span>应用分类</span>
              <select value={plazaCategory} onChange={(e) => setPlazaCategory(e.target.value)}>
                {plazaCategories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
          </div>
          <label>
            <span>应用简介（展示在应用广场卡片中）</span>
            <textarea
              rows={2}
              maxLength={600}
              value={plazaSummary}
              onChange={(e) => setPlazaSummary(e.target.value)}
              placeholder="一句话介绍你的应用能帮用户解决什么问题…"
            />
          </label>
          {plazaMsg && (
            <p className={plazaMsg.kind === "error" ? "ws-error" : "ws-success"} role={plazaMsg.kind === "error" ? "alert" : "status"}>
              {plazaMsg.text}
            </p>
          )}
          <div className="ws-buttons">
            <button
              type="button"
              className="ws-plaza-earn-submit"
              disabled={plazaSaving || busy}
              onClick={() => void handlePlazaSave(true)}
            >
              <Store size={15} />
              {busy
                ? "正在构建发布并上架…"
                : plazaSaving
                  ? "正在上架到应用广场…"
                  : !publication
                    ? plazaPriceMode === "paid"
                      ? `一键发布并上架赚钱（${displayPriceLabel}）`
                      : "一键发布并免费上架应用广场"
                    : plazaListing?.status === "listed"
                      ? `更新广场定价与信息（${displayPriceLabel}）`
                      : plazaPriceMode === "paid"
                        ? `立即上架应用广场赚钱（${displayPriceLabel}）`
                        : "立即免费上架应用广场"}
            </button>
            {plazaListing?.status === "listed" && (
              <button
                type="button"
                className="ws-outlined"
                disabled={plazaSaving || busy}
                onClick={() => void handlePlazaSave(false)}
              >
                从广场下架
              </button>
            )}
          </div>
        </div>
      </div>

      {appKind === "miniprogram" && (
        <>
          <h4>微信小程序源码包（微信开发者工具直导）</h4>
          <div className="ws-inset">
            <p style={{ marginBottom: 10 }}>
              下载的压缩包根目录即包含 <code>project.config.json</code>、<code>app.json</code> 与 <code>pages/</code>，解压后在微信开发者工具中点击「导入项目」选择该文件夹即可真机预览与提审。
            </p>
            <div className="ws-buttons">
              <a className="ws-primary" href={exportMpUrl} download>
                <Smartphone size={14} />
                下载微信小程序源码包 (.zip)
              </a>
            </div>
          </div>
        </>
      )}

      <h4>线上独立链接与源码导出</h4>
      <div className="ws-inset">
        <h3>{publication ? "全栈应用已上线" : "尚未独立发布"}</h3>
        {publication ? (
          <>
            <p>最近发布：{new Date(publication.publishedAt).toLocaleString("zh-CN")}</p>
            <p style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12 }}>
              {publicPath}
            </p>
            <div className="ws-buttons" style={{ marginBottom: 10 }}>
              <a className="ws-primary" href={publicPath} target="_blank" rel="noreferrer">
                <ExternalLink size={13} />
                打开线上作品
              </a>
              <button type="button" className="ws-outlined" onClick={() => void copyLink()}>
                {copied ? <Check size={13} /> : <Copy size={13} />}
                {copied ? "已复制链接" : "复制链接"}
              </button>
            </div>
          </>
        ) : (
          <p>也可以先仅构建独立访问链接，暂不上架到应用广场。</p>
        )}
        <div className="ws-buttons">
          <button type="button" className="ws-outlined" disabled={busy || plazaSaving} onClick={() => void handlePublish()}>
            <Rocket size={14} />
            {busy ? "正在构建生产容器…" : publication ? "重新构建并更新线上版" : "仅构建独立访问链接"}
          </button>
          <a className="ws-outlined" href={exportUrl} download>
            <Download size={14} />
            下载完整源码 (.zip)
          </a>
        </div>
        {buildLog && (
          <details style={{ marginTop: 10 }}>
            <summary style={{ cursor: "pointer", fontSize: 12, color: "var(--w-muted)" }}>查看本次构建日志</summary>
            <pre className="sbx-terminal-pre" style={{ marginTop: 6 }}>{buildLog}</pre>
          </details>
        )}
      </div>
    </div>
  );
}
