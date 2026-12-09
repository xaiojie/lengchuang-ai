"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  Check,
  Copy,
  FileCode2,
  FolderInput,
  FolderOpen,
  KeyRound,
  LoaderCircle,
  MessageSquarePlus,
  Network,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import type { AgentMcpTokenSummary, AgentMemoryEntry } from "@/lib/platform/agent-memory";
import {
  buildAgentsSyncGuideMarkdown,
  isFileSystemAccessSupported,
  pickLocalDirectory,
  scanDirectoryHandle,
  scanFileListInput,
  serializeLocalFilesForUpload,
  type LocalScannedFile,
} from "./local-folder-sync";

type HubTab = "mcp" | "import" | "timeline";
type SnippetKind = "codex" | "workbuddy" | "agents_md";

function sourceLabel(source: string): string {
  if (source === "codex") return "Codex";
  if (source === "workbuddy") return "WorkBuddy";
  if (source === "cursor") return "Cursor";
  if (source === "claude") return "Claude";
  if (source === "lengchuang") return "棱创 AI";
  return "外部 Agent";
}

function kindLabel(kind: string): string {
  if (kind === "decision") return "决策";
  if (kind === "todo") return "待办";
  if (kind === "imported_chat") return "导入对话";
  if (kind === "file_sync") return "文件同步";
  return "工作进展";
}

export function WorkspaceAgentHub({
  onOpenProject,
  onRequireSignIn,
}: {
  onOpenProject: (projectId: string) => void;
  onRequireSignIn?: () => void;
}) {
  const [tab, setTab] = useState<HubTab>("mcp");

  // MCP Token state
  const [signedIn, setSignedIn] = useState(true);
  const [mcpEndpoint, setMcpEndpoint] = useState("https://prism-ai.cn/ai/api/mcp/memory");
  const [tokens, setTokens] = useState<AgentMcpTokenSummary[]>([]);
  const [loadingTokens, setLoadingTokens] = useState(true);
  const [tokenLabel, setTokenLabel] = useState("Codex & WorkBuddy 协同");
  const [creatingToken, setCreatingToken] = useState(false);
  const [freshToken, setFreshToken] = useState("");
  const [snippetKind, setSnippetKind] = useState<SnippetKind>("codex");
  const [copiedKey, setCopiedKey] = useState("");
  const [tokenError, setTokenError] = useState("");

  // Import Project + Chat state
  const [importTitle, setImportTitle] = useState("");
  const [importSource, setImportSource] = useState<"codex" | "workbuddy" | "custom">("codex");
  const [scannedFiles, setScannedFiles] = useState<LocalScannedFile[]>([]);
  const [scannedFolderName, setScannedFolderName] = useState("");
  const [skippedFiles, setSkippedFiles] = useState<string[]>([]);
  const [chatRawText, setChatRawText] = useState("");
  const [chatFileName, setChatFileName] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const folderInputRef = useRef<HTMLInputElement>(null);
  const chatInputRef = useRef<HTMLInputElement>(null);

  // Global Memory Timeline state
  const [entries, setEntries] = useState<AgentMemoryEntry[]>([]);
  const [loadingEntries, setLoadingEntries] = useState(true);
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [noteKind, setNoteKind] = useState<"work_log" | "decision" | "todo">("decision");
  const [savingNote, setSavingNote] = useState(false);

  const loadEntries = useCallback(async () => {
    setLoadingEntries(true);
    try {
      const qs = new URLSearchParams({ limit: "60" });
      if (sourceFilter !== "all" && sourceFilter !== "imported_chat") qs.set("source", sourceFilter);
      if (sourceFilter === "imported_chat") qs.set("kind", "imported_chat");
      if (searchQuery.trim()) qs.set("q", searchQuery.trim());
      const res = await api<{ entries: AgentMemoryEntry[] }>(`/api/agent-memory/entries?${qs.toString()}`);
      setEntries(res.entries || []);
    } catch {
      // ignore
    } finally {
      setLoadingEntries(false);
    }
  }, [sourceFilter, searchQuery]);

  useEffect(() => {
    let active = true;
    api<{ signedIn: boolean; mcpEndpoint: string; tokens: AgentMcpTokenSummary[] }>("/api/agent-memory/tokens")
      .then((res) => {
        if (!active) return;
        setSignedIn(Boolean(res.signedIn));
        if (res.mcpEndpoint) setMcpEndpoint(res.mcpEndpoint);
        setTokens(res.tokens || []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingTokens(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const qs = new URLSearchParams({ limit: "60" });
    if (sourceFilter !== "all" && sourceFilter !== "imported_chat") qs.set("source", sourceFilter);
    if (sourceFilter === "imported_chat") qs.set("kind", "imported_chat");
    if (searchQuery.trim()) qs.set("q", searchQuery.trim());
    api<{ entries: AgentMemoryEntry[] }>(`/api/agent-memory/entries?${qs.toString()}`)
      .then((res) => {
        if (active) setEntries(res.entries || []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingEntries(false);
      });
    return () => {
      active = false;
    };
  }, [sourceFilter, searchQuery]);

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? "" : prev)), 1800);
    } catch {
      // ignore
    }
  }

  async function handleCreateToken() {
    if (creatingToken) return;
    setCreatingToken(true);
    setTokenError("");
    try {
      const res = await api<{ token: string; record: AgentMcpTokenSummary; mcpEndpoint: string }>(
        "/api/agent-memory/tokens",
        { label: tokenLabel.trim() || "Codex & WorkBuddy 协同" },
      );
      setFreshToken(res.token);
      if (res.mcpEndpoint) setMcpEndpoint(res.mcpEndpoint);
      setTokens((prev) => [res.record, ...prev]);
    } catch (err) {
      setTokenError(errorText(err));
    } finally {
      setCreatingToken(false);
    }
  }

  async function handleRevokeToken(id: string) {
    try {
      await fetch(withBasePath("/api/agent-memory/tokens"), {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      setTokens((prev) => prev.filter((t) => t.id !== id));
    } catch {
      // ignore
    }
  }

  async function handlePickFolderForImport() {
    setImportError("");
    if (isFileSystemAccessSupported()) {
      try {
        const handle = await pickLocalDirectory();
        const { files, skipped } = await scanDirectoryHandle(handle);
        setScannedFiles(files);
        setScannedFolderName(handle.name);
        setSkippedFiles(skipped);
        if (!importTitle.trim()) setImportTitle(handle.name);
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        // fallback to input
      }
    }
    folderInputRef.current?.click();
  }

  async function handleFallbackFolderInput(e: ChangeEvent<HTMLInputElement>) {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setImportError("");
    const { rootName, files, skipped } = await scanFileListInput(fileList);
    setScannedFiles(files);
    setScannedFolderName(rootName);
    setSkippedFiles(skipped);
    if (!importTitle.trim()) setImportTitle(rootName);
    e.target.value = "";
  }

  async function handleChatFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setImportError("对话记录文件请控制在 4MB 以内。");
      return;
    }
    const text = await file.text();
    setChatFileName(file.name);
    setChatRawText(text);
    if (!importTitle.trim()) setImportTitle(file.name.replace(/\.[^.]+$/, ""));
    e.target.value = "";
  }

  async function handleSubmitWorkspaceImport() {
    if (importing) return;
    const title = importTitle.trim() || scannedFolderName || "外部导入项目";
    if (scannedFiles.length === 0 && !chatRawText.trim()) {
      setImportError("请先选择一个本地项目文件夹，或导入一段 Codex / WorkBuddy 对话记录。");
      return;
    }
    setImporting(true);
    setImportError("");
    try {
      const serializedFiles = await serializeLocalFilesForUpload(scannedFiles);
      const res = await api<{ projectId: string }>("/api/projects/import-workspace", {
        title,
        sourceHint: importSource,
        files: serializedFiles,
        chatRawText: chatRawText.trim() || undefined,
        chatFileName: chatFileName || undefined,
      });
      onOpenProject(res.projectId);
    } catch (err) {
      setImportError(errorText(err));
    } finally {
      setImporting(false);
    }
  }

  async function handleAddGlobalNote() {
    if (!noteTitle.trim() || !noteContent.trim() || savingNote) return;
    setSavingNote(true);
    try {
      await api("/api/agent-memory/entries", {
        agentSource: "lengchuang",
        kind: noteKind,
        title: noteTitle.trim(),
        content: noteContent.trim(),
      });
      setNoteTitle("");
      setNoteContent("");
      setNoteOpen(false);
      await loadEntries();
    } catch {
      // ignore
    } finally {
      setSavingNote(false);
    }
  }

  async function handleDeleteEntry(id: string) {
    try {
      await fetch(withBasePath("/api/agent-memory/entries"), {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      setEntries((prev) => prev.filter((e) => e.id !== id));
    } catch {
      // ignore
    }
  }

  const displayToken = freshToken || "YOUR_LCMCP_TOKEN";
  const codexSnippet = `# 粘贴到 ~/.codex/config.toml 中（只需配置一次）
[mcp_servers.lengchuang_memory]
url = "${mcpEndpoint}"
http_headers = { Authorization = "Bearer ${displayToken}" }`;

  const workbuddySnippet = `{
  "mcpServers": {
    "lengchuang-memory": {
      "type": "streamable-http",
      "url": "${mcpEndpoint}",
      "headers": {
        "Authorization": "Bearer ${displayToken}"
      }
    }
  }
}`;

  const agentsMdSnippet = buildAgentsSyncGuideMarkdown("你的项目名称", "<project_id，可由 memory_list_projects 自动获取>");
  const activeSnippet =
    snippetKind === "codex" ? codexSnippet : snippetKind === "workbuddy" ? workbuddySnippet : agentsMdSnippet;

  return (
    <section className="ws-profile ws-hub-page" aria-label="多 Agent 协同中枢">
      <header className="ws-vid-hero">
        <div className="ws-vid-hero-left">
          <div className="ws-vid-title-row">
            <h1>多 Agent 协同</h1>
            <span className="ws-vid-engine-badge">
              <Network size={12} aria-hidden="true" />
              棱创 AI · Codex · WorkBuddy 实时互通
            </span>
          </div>
          <p className="ws-vid-lead">
            通过标准 MCP 共享记忆协议让多个 AI 实时共享项目进展，同时支持本地文件夹双向覆盖写回与外部对话一键导入。
          </p>
        </div>

        <div className="ws-hub-tabs" role="tablist" aria-label="协同功能切换">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "mcp"}
            className={tab === "mcp" ? "is-active" : ""}
            onClick={() => setTab("mcp")}
          >
            <KeyRound size={14} />
            MCP 共享记忆接入
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "import"}
            className={tab === "import" ? "is-active" : ""}
            onClick={() => setTab("import")}
          >
            <FolderInput size={14} />
            导入 Codex / WorkBuddy
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "timeline"}
            className={tab === "timeline" ? "is-active" : ""}
            onClick={() => setTab("timeline")}
          >
            <Sparkles size={14} />
            协同动态 ({entries.length})
          </button>
        </div>
      </header>

      {tab === "mcp" && (
        <div className="ws-hub-grid">
          <div className="ws-box ws-hub-card">
            <div className="ws-hub-card-head">
              <div>
                <h2>1. 生成个人 MCP 共享记忆令牌</h2>
                <p>令牌仅在创建时完整显示一次，所有挂载同一令牌的 AI 工具均可实时共享你的项目记忆。</p>
              </div>
            </div>

            {!signedIn ? (
              <div className="ws-hub-login-box">
                <p>请先登录棱创 AI 账号后再创建专属 MCP 共享记忆令牌。</p>
                {onRequireSignIn && (
                  <button type="button" className="ws-primary" onClick={onRequireSignIn}>
                    立即登录
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="ws-hub-token-form">
                  <input
                    type="text"
                    value={tokenLabel}
                    onChange={(e) => setTokenLabel(e.target.value)}
                    placeholder="令牌备注，如：办公电脑 Codex + WorkBuddy"
                    maxLength={60}
                  />
                  <button
                    type="button"
                    className="ws-primary"
                    disabled={creatingToken}
                    onClick={() => void handleCreateToken()}
                  >
                    {creatingToken ? <LoaderCircle size={14} className="ws-spin" /> : <Plus size={14} />}
                    生成新令牌
                  </button>
                </div>

                {tokenError && <p className="sbx-sync-err">{tokenError}</p>}

                {freshToken && (
                  <div className="ws-hub-fresh-token">
                    <div>
                      <strong>新令牌已生成（请立即复制，刷新后将隐藏）</strong>
                      <code>{freshToken}</code>
                    </div>
                    <button
                      type="button"
                      className="ws-outlined"
                      onClick={() => void copyText("fresh-token", freshToken)}
                    >
                      {copiedKey === "fresh-token" ? <Check size={13} /> : <Copy size={13} />}
                      {copiedKey === "fresh-token" ? "已复制" : "复制令牌"}
                    </button>
                  </div>
                )}

                <div className="ws-hub-token-list">
                  {loadingTokens ? (
                    <p className="sbx-sync-empty">正在加载令牌…</p>
                  ) : tokens.length === 0 ? (
                    <p className="sbx-sync-empty">尚未生成 MCP 令牌，点击上方「生成新令牌」即可开始。</p>
                  ) : (
                    tokens.map((t) => (
                      <div key={t.id} className="ws-hub-token-row">
                        <div>
                          <strong>{t.label}</strong>
                          <small>
                            <code>{t.tokenPrefix}</code> · 创建于 {t.createdAt.slice(0, 10)}
                            {t.lastUsedAt ? ` · 最近调用 ${t.lastUsedAt.slice(5, 16).replace("T", " ")}` : " · 尚未使用"}
                          </small>
                        </div>
                        <button
                          type="button"
                          className="ws-outlined"
                          onClick={() => void handleRevokeToken(t.id)}
                        >
                          <Trash2 size={13} />
                          吊销
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}

            <div className="ws-hub-tools-list">
              <h3>已向外部 Agent 暴露的 5 个标准 MCP 工具</h3>
              <ul>
                <li><code>memory_list_projects</code>：列出你在棱创 AI 上的全部项目及 ID</li>
                <li><code>memory_read_context</code>：读取项目最新跨 Agent 工作日志、架构决策与导入对话</li>
                <li><code>memory_log_work</code>：写入进展 / 决策 / 待办，棱创 AI 与其他工具秒级可见</li>
                <li><code>memory_search</code>：按关键词检索历史踩坑与决策记忆</li>
                <li><code>memory_read_project_files</code>：查看棱创 AI 云端沙箱文件列表或读取最新源码</li>
              </ul>
            </div>
          </div>

          <div className="ws-box ws-hub-card">
            <div className="ws-hub-card-head">
              <div>
                <h2>2. 一键接入 Codex / WorkBuddy / Cursor</h2>
                <p>
                  MCP 服务地址：<code>{mcpEndpoint}</code>
                </p>
              </div>
              <button
                type="button"
                className="ws-outlined"
                onClick={() => void copyText("snippet", activeSnippet)}
              >
                {copiedKey === "snippet" ? <Check size={13} /> : <Copy size={13} />}
                {copiedKey === "snippet" ? "已复制" : "复制配置"}
              </button>
            </div>

            <div className="ws-hub-snippet-tabs">
              <button
                type="button"
                className={snippetKind === "codex" ? "is-active" : ""}
                onClick={() => setSnippetKind("codex")}
              >
                Codex (config.toml)
              </button>
              <button
                type="button"
                className={snippetKind === "workbuddy" ? "is-active" : ""}
                onClick={() => setSnippetKind("workbuddy")}
              >
                WorkBuddy / Cursor / Claude (JSON)
              </button>
              <button
                type="button"
                className={snippetKind === "agents_md" ? "is-active" : ""}
                onClick={() => setSnippetKind("agents_md")}
              >
                项目 AGENTS.md 协同规则
              </button>
            </div>

            <pre className="ws-hub-code-block">{activeSnippet}</pre>

            <div className="ws-hub-steps-tip">
              <strong>使用方式（30 秒配好，以后自动互通）：</strong>
              <ol>
                <li>先在左侧点「生成新令牌」，上方配置会自动填好你的真实 Bearer 令牌；</li>
                <li>把对应配置粘贴进 Codex 或 WorkBuddy 的 MCP 设置里并保存；</li>
                <li>在项目根目录放一份 <code>AGENTS.md</code>（或在具体项目的「本地与协同」一键写入），三个 AI 每次开工就会自动读记忆、完工自动记进度！</li>
              </ol>
            </div>
          </div>
        </div>
      )}

      {tab === "import" && (
        <div className="ws-hub-grid">
          <div className="ws-box ws-hub-card">
            <div className="ws-hub-card-head">
              <div>
                <h2>导入本地项目文件夹 + Codex / WorkBuddy 对话</h2>
                <p>将外部项目源码和聊天上下文一次性导入成一个新的棱创 AI 云端工作区，后续可随时在项目右侧把修改写回本地文件夹。</p>
              </div>
            </div>

            <div className="ws-hub-import-form">
              <div className="ws-vid-section">
                <label className="ws-vid-sec-label">项目名称</label>
                <input
                  type="text"
                  className="ws-hub-input"
                  value={importTitle}
                  onChange={(e) => setImportTitle(e.target.value)}
                  placeholder="例如：商城后台（来自 Codex）"
                  maxLength={96}
                />
              </div>

              <div className="ws-vid-section">
                <label className="ws-vid-sec-label">来源工具</label>
                <div className="ws-vid-pills">
                  {(
                    [
                      ["codex", "Codex"],
                      ["workbuddy", "WorkBuddy"],
                      ["custom", "本地项目 / 其他 AI"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`ws-vid-pill${importSource === val ? " is-active" : ""}`}
                      onClick={() => setImportSource(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ws-vid-section">
                <label className="ws-vid-sec-label">1. 选择本地项目文件夹（可选，自动忽略 node_modules / .git）</label>
                <input
                  ref={folderInputRef}
                  type="file"
                  // @ts-expect-error webkitdirectory is standard in Chromium/WebKit/Gecko
                  webkitdirectory=""
                  multiple
                  hidden
                  onChange={(e) => void handleFallbackFolderInput(e)}
                />
                <button
                  type="button"
                  className="ws-vid-upload-drop"
                  onClick={() => void handlePickFolderForImport()}
                >
                  <FolderOpen size={18} />
                  <span>
                    {scannedFiles.length > 0
                      ? `已扫描「${scannedFolderName}」：${scannedFiles.length} 个文件（点击重新选择）`
                      : "点击选择本地项目文件夹"}
                  </span>
                </button>
                {skippedFiles.length > 0 && (
                  <p className="ws-vid-model-desc">已自动跳过 {skippedFiles.length} 个超大或忽略文件。</p>
                )}
              </div>

              <div className="ws-vid-section">
                <div className="ws-vid-sec-head">
                  <label className="ws-vid-sec-label">2. 导入 Codex / WorkBuddy 对话记录（可选）</label>
                  <input
                    ref={chatInputRef}
                    type="file"
                    accept=".jsonl,.json,.md,.txt"
                    hidden
                    onChange={(e) => void handleChatFileUpload(e)}
                  />
                  <button
                    type="button"
                    className="ws-outlined sbx-sync-mini-btn"
                    onClick={() => chatInputRef.current?.click()}
                  >
                    <Upload size={12} />
                    上传 .jsonl / .json / .md
                  </button>
                </div>
                <textarea
                  className="ws-hub-textarea"
                  rows={5}
                  value={chatRawText}
                  onChange={(e) => setChatRawText(e.target.value)}
                  placeholder="可直接上传 Codex 的 ~/.codex/sessions/*.jsonl、WorkBuddy 导出的 JSON/Markdown，或直接复制粘贴聊天内容…"
                />
                {chatFileName && <p className="ws-vid-model-desc">已载入对话文件：{chatFileName}</p>}
              </div>

              {importError && <p className="sbx-sync-err">{importError}</p>}

              <button
                type="button"
                className="ws-vid-submit-btn"
                disabled={importing || (scannedFiles.length === 0 && !chatRawText.trim())}
                onClick={() => void handleSubmitWorkspaceImport()}
              >
                {importing ? (
                  <>
                    <LoaderCircle size={16} className="ws-spin" />
                    正在上传源码与解析对话并创建工作区…
                  </>
                ) : (
                  <>
                    <FolderInput size={16} />
                    一键导入并打开云端工作台
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="ws-box ws-hub-card">
            <div className="ws-hub-card-head">
              <div>
                <h2>导入后如何与本地文件夹持续同步？</h2>
                <p>不用安装桌面 App，在 Chrome / Edge 浏览器即可完成本地文件读写闭环。</p>
              </div>
            </div>
            <div className="ws-hub-guide-cards">
              <div className="ws-hub-guide-item">
                <FileCode2 size={18} />
                <div>
                  <strong>第一步：云端处理</strong>
                  <p>导入的源码文件会直接落盘到新项目的 Docker 云端工作区，对话记录写入「共享记忆」，棱创 AI 自动接手上下文。</p>
                </div>
              </div>
              <div className="ws-hub-guide-item">
                <FolderOpen size={18} />
                <div>
                  <strong>第二步：右侧「本地与协同」一键写回</strong>
                  <p>在项目右侧打开「本地与协同」标签，绑定你的本地文件夹后，可按 SHA-256 精确比对差异，一键把云端改好的文件覆盖写回本地！</p>
                </div>
              </div>
              <div className="ws-hub-guide-item">
                <MessageSquarePlus size={18} />
                <div>
                  <strong>第三步：三端 AI 实时互通</strong>
                  <p>同时配置好 MCP 共享记忆后，Codex / WorkBuddy 在本地改代码写日志，棱创 AI 在云端改代码也会自动记日志，互不冲突。</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === "timeline" && (
        <div className="ws-box ws-hub-card">
          <div className="ws-hub-timeline-bar">
            <div className="ws-vid-filters">
              {[
                ["all", "全部"],
                ["lengchuang", "棱创 AI"],
                ["codex", "Codex"],
                ["workbuddy", "WorkBuddy"],
                ["imported_chat", "导入对话"],
              ].map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className={sourceFilter === val ? "is-active" : ""}
                  onClick={() => setSourceFilter(val)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="ws-hub-search-row">
              <div className="ws-hub-search-input">
                <Search size={13} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索记忆标题、内容或项目…"
                />
              </div>
              <button type="button" className="ws-outlined" onClick={() => setNoteOpen((v) => !v)}>
                <Plus size={13} />
                手动记一笔
              </button>
              <button type="button" className="ws-outlined" onClick={() => void loadEntries()}>
                <RefreshCw size={13} className={loadingEntries ? "ws-spin" : ""} />
              </button>
            </div>
          </div>

          {noteOpen && (
            <div className="sbx-sync-note-form" style={{ marginTop: 12 }}>
              <div className="sbx-sync-import-bar">
                <select value={noteKind} onChange={(e) => setNoteKind(e.target.value as "work_log" | "decision" | "todo")}>
                  <option value="decision">架构/需求决策</option>
                  <option value="work_log">工作进展</option>
                  <option value="todo">交接待办</option>
                </select>
                <input
                  type="text"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="标题，如：统一使用 TypeScript 严格模式"
                />
              </div>
              <textarea
                rows={3}
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="输入希望棱创 AI / Codex / WorkBuddy 共享记住的信息…"
              />
              <button
                type="button"
                className="ws-primary"
                disabled={savingNote || !noteTitle.trim() || !noteContent.trim()}
                onClick={() => void handleAddGlobalNote()}
              >
                保存到共享记忆
              </button>
            </div>
          )}

          {loadingEntries ? (
            <p className="sbx-sync-empty">正在加载跨 Agent 协同动态…</p>
          ) : entries.length === 0 ? (
            <p className="sbx-sync-empty">
              暂无跨 Agent 记忆记录。在任意项目里让棱创 AI 完成一次修改，或通过 MCP 从 Codex / WorkBuddy 写入后，动态会实时出现在这里。
            </p>
          ) : (
            <ul className="ws-hub-feed">
              {entries.map((entry) => (
                <li key={entry.id} className="ws-hub-feed-item">
                  <div className="sbx-sync-item-top">
                    <span className={`sbx-agent-tag is-${entry.agentSource}`}>{sourceLabel(entry.agentSource)}</span>
                    <span className="sbx-kind-tag">{kindLabel(entry.kind)}</span>
                    {entry.projectId && (
                      <button
                        type="button"
                        className="ws-hub-proj-link"
                        onClick={() => onOpenProject(entry.projectId!)}
                      >
                        {entry.projectName || "打开项目"}
                      </button>
                    )}
                    <time>{entry.createdAt.slice(0, 16).replace("T", " ")}</time>
                    <button
                      type="button"
                      className="sbx-del-btn"
                      title="删除记录"
                      onClick={() => void handleDeleteEntry(entry.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <strong>{entry.title}</strong>
                  <p>{entry.content}</p>
                  {entry.files.length > 0 && (
                    <div className="sbx-sync-files">
                      {entry.files.slice(0, 8).map((f) => (
                        <code key={f}>{f}</code>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
