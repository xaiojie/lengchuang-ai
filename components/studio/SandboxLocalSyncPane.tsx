"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  Copy,
  FileText,
  FolderOpen,
  FolderSync,
  LoaderCircle,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import type { AgentMemoryEntry } from "@/lib/platform/agent-memory";
import {
  buildAgentsSyncGuideMarkdown,
  chunkSerializedFiles,
  diffLocalVsCloud,
  isFileSystemAccessSupported,
  pickLocalDirectory,
  scanDirectoryHandle,
  serializeLocalFilesForUpload,
  writeBinaryOrTextToLocalDir,
  type CloudManifestFile,
  type DirectoryPickerHandle,
  type LocalScannedFile,
  type SyncDiffResult,
} from "./local-folder-sync";

function sourceBadgeLabel(source: string): string {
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
  return "进展";
}

export function SandboxLocalSyncPane({
  projectId,
  projectTitle,
  threadId,
  onFilesUpdated,
  onOpenAgentHub,
}: {
  projectId: string;
  projectTitle: string;
  threadId: string;
  onFilesUpdated?: () => void;
  onOpenAgentHub?: () => void;
}) {
  const fsSupported = isFileSystemAccessSupported();
  const [dirHandle, setDirHandle] = useState<DirectoryPickerHandle | null>(null);
  const [localFiles, setLocalFiles] = useState<LocalScannedFile[]>([]);
  const [cloudFiles, setCloudFiles] = useState<CloudManifestFile[]>([]);
  const [diff, setDiff] = useState<SyncDiffResult | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncStatus, setSyncStatus] = useState("");
  const [syncError, setSyncError] = useState("");

  // Project memory timeline
  const [entries, setEntries] = useState<AgentMemoryEntry[]>([]);
  const [loadingMem, setLoadingMem] = useState(true);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [noteKind, setNoteKind] = useState<"work_log" | "decision" | "todo">("decision");
  const [savingNote, setSavingNote] = useState(false);
  const [copiedBindPrompt, setCopiedBindPrompt] = useState(false);

  // Import chat modal/section
  const [importOpen, setImportOpen] = useState(false);
  const [importSource, setImportSource] = useState<"auto" | "codex" | "workbuddy">("auto");
  const [importText, setImportText] = useState("");
  const [importFileName, setImportFileName] = useState("");
  const [importBatchFiles, setImportBatchFiles] = useState<Array<{ name: string; text: string }>>([]);
  const [importingChat, setImportingChat] = useState(false);
  const [importMsg, setImportMsg] = useState("");
  const chatFileRef = useRef<HTMLInputElement>(null);

  const loadMemories = useCallback(async () => {
    setLoadingMem(true);
    try {
      const res = await api<{ entries: AgentMemoryEntry[] }>(
        `/api/agent-memory/entries?projectId=${encodeURIComponent(projectId)}&limit=30`,
      );
      setEntries(res.entries || []);
    } catch {
      // ignore
    } finally {
      setLoadingMem(false);
    }
  }, [projectId]);

  useEffect(() => {
    let active = true;
    api<{ entries: AgentMemoryEntry[] }>(
      `/api/agent-memory/entries?projectId=${encodeURIComponent(projectId)}&limit=30`,
    )
      .then((res) => {
        if (active) setEntries(res.entries || []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingMem(false);
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  const refreshDiff = useCallback(
    async (handle: DirectoryPickerHandle) => {
      setSyncBusy(true);
      setSyncError("");
      try {
        const [{ files: scanned }, manifestRes] = await Promise.all([
          scanDirectoryHandle(handle),
          api<{ files: CloudManifestFile[] }>(
            `/api/sandbox/${encodeURIComponent(projectId)}/sync?thread=${encodeURIComponent(threadId)}`,
          ),
        ]);
        const cloudList = manifestRes.files || [];
        setLocalFiles(scanned);
        setCloudFiles(cloudList);
        setDiff(diffLocalVsCloud(scanned, cloudList));
      } catch (err) {
        setSyncError(errorText(err));
      } finally {
        setSyncBusy(false);
      }
    },
    [projectId, threadId],
  );

  async function handleBindFolder() {
    setSyncError("");
    setSyncStatus("");
    try {
      const handle = await pickLocalDirectory();
      setDirHandle(handle);
      await refreshDiff(handle);
      setSyncStatus(`已绑定本地文件夹「${handle.name}」，可随时一键上传或写回本地。`);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setSyncError(errorText(err));
    }
  }

  async function handleUploadToCloud() {
    if (!dirHandle || !diff || syncBusy) return;
    const targets = [...diff.localOnly, ...diff.localChanged];
    if (targets.length === 0) {
      setSyncStatus("本地与云端已完全一致，无需上传。");
      return;
    }
    setSyncBusy(true);
    setSyncError("");
    setSyncStatus(`正在准备分批上传 ${targets.length} 个变更文件到云端沙箱…`);
    try {
      const serialized = await serializeLocalFilesForUpload(targets);
      const batches = chunkSerializedFiles(serialized, 16, 550_000);
      let totalWritten = 0;
      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        const isLast = i === batches.length - 1;
        setSyncStatus(
          batches.length > 1
            ? `正在分批上传第 ${i + 1}/${batches.length} 批（已上传 ${totalWritten}/${serialized.length} 个文件）…`
            : `正在上传 ${serialized.length} 个变更文件到云端沙箱…`,
        );
        const res = await api<{ writtenCount: number }>(
          `/api/sandbox/${encodeURIComponent(projectId)}/sync?thread=${encodeURIComponent(threadId)}`,
          {
            files: batch,
            sourceLabel: dirHandle.name,
            recordMemory: isLast,
          },
        );
        totalWritten += res.writtenCount;
      }
      setSyncStatus(`已成功分批上传 ${totalWritten} 个文件到云端工作区！`);
      onFilesUpdated?.();
      await Promise.all([refreshDiff(dirHandle), loadMemories()]);
    } catch (err) {
      setSyncError(errorText(err));
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleWriteBackToLocal() {
    if (!dirHandle || !diff || syncBusy) return;
    const targets = [...diff.cloudOnly, ...diff.cloudChanged];
    if (targets.length === 0) {
      setSyncStatus("云端没有比本地更新的文件，无需写回。");
      return;
    }
    setSyncBusy(true);
    setSyncError("");
    setSyncStatus(`正在将云端 ${targets.length} 个最新文件写回本地「${dirHandle.name}」…`);
    try {
      let written = 0;
      for (const cf of targets) {
        const res = await fetch(
          withBasePath(
            `/api/sandbox/${encodeURIComponent(projectId)}/files?thread=${encodeURIComponent(threadId)}&path=${encodeURIComponent(cf.path)}&raw=1`,
          ),
          { credentials: "same-origin" },
        );
        if (!res.ok) continue;
        const buf = await res.arrayBuffer();
        await writeBinaryOrTextToLocalDir(dirHandle, cf.path, buf);
        written += 1;
      }
      setSyncStatus(`已将 ${written} 个云端文件精准覆盖写回本地文件夹「${dirHandle.name}」！`);
      await refreshDiff(dirHandle);
    } catch (err) {
      setSyncError(errorText(err));
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleWriteAgentsRule() {
    if (!dirHandle || syncBusy) return;
    setSyncBusy(true);
    setSyncError("");
    try {
      const md = buildAgentsSyncGuideMarkdown(projectTitle || "棱创项目", projectId);
      await writeBinaryOrTextToLocalDir(dirHandle, "AGENTS.md", md);
      setSyncStatus("已在本地文件夹写入 AGENTS.md 协同规则，Codex / WorkBuddy 打开即自动读写本项目记忆。");
      await refreshDiff(dirHandle);
    } catch (err) {
      setSyncError(errorText(err));
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleChatFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const fileList = Array.from(e.target.files || []);
    if (fileList.length === 0) return;
    const picked: Array<{ name: string; text: string }> = [];
    const oversized: string[] = [];
    for (const file of fileList.slice(0, 30)) {
      if (file.size > 4 * 1024 * 1024) {
        oversized.push(file.name);
        continue;
      }
      const text = await file.text();
      if (text.trim()) picked.push({ name: file.name, text });
    }
    if (picked.length === 1 && importBatchFiles.length === 0) {
      setImportFileName(picked[0].name);
      setImportText(picked[0].text);
      setImportBatchFiles([]);
    } else if (picked.length > 0) {
      setImportBatchFiles((prev) => [...prev, ...picked].slice(0, 30));
      setImportFileName(`已选 ${picked.length} 个对话文件`);
    }
    setImportMsg(oversized.length ? `已跳过 ${oversized.length} 个超过 4MB 的文件` : "");
    e.target.value = "";
  }

  async function handleImportChat() {
    const itemsToImport: Array<{ name: string; text: string }> =
      importBatchFiles.length > 0
        ? importBatchFiles
        : importText.trim()
          ? [{ name: importFileName, text: importText }]
          : [];
    if (itemsToImport.length === 0 || importingChat) return;

    setImportingChat(true);
    setImportMsg("");
    try {
      let totalTurns = 0;
      let importedCount = 0;
      for (let i = 0; i < itemsToImport.length; i++) {
        const item = itemsToImport[i];
        if (itemsToImport.length > 1) {
          setImportMsg(`正在批量导入第 ${i + 1}/${itemsToImport.length} 份对话：${item.name || "对话记录"}…`);
        }
        const res = await api<{ parsed: { source: string; title: string; turnCount: number } }>(
          "/api/agent-memory/import-chat",
          {
            projectId,
            threadId,
            rawText: item.text,
            fileName: item.name,
            sourceHint: importSource === "auto" ? undefined : importSource,
          },
        );
        totalTurns += res.parsed.turnCount;
        importedCount += 1;
      }
      setImportMsg(
        `已成功导入 ${importedCount} 份外部对话（共 ${totalTurns} 条），已写入左侧对话窗与共享记忆（刷新或切回对话即可看到）。`,
      );
      setImportText("");
      setImportFileName("");
      setImportBatchFiles([]);
      onFilesUpdated?.();
      await loadMemories();
    } catch (err) {
      setImportMsg(errorText(err));
    } finally {
      setImportingChat(false);
    }
  }

  async function handleCopyBindProjectPrompt() {
    const safeTitle = projectTitle || "当前项目";
    const bindPrompt = `请帮我为当前本地项目自动生成（或更新）根目录的 \`AGENTS.md\` 协同规则文件（如果当前 AI 工具优先使用 \`CLAUDE.md\` 或自定义规则文件，也请同步写入；保留原有其他内容），把本项目绑定到棱创 AI 共享记忆：
- 项目名称：${safeTitle}
- 棱创 AI \`project_id\`：\`${projectId}\`

请在「多 Agent 协同约定」章节写明以下执行规范：
1. **开工前必做**：先调用 MCP 工具 \`memory_read_context(project_id="${projectId}")\` 读取棱创 AI / Codex / WorkBuddy 最近的工作进展、架构决策与待办；如需查看云端最新源码可调用 \`memory_read_project_files(project_id="${projectId}")\`。
2. **完工后必做**：每次完成代码修改或重要决策后，必须调用 MCP 工具 \`memory_log_work\`，传入 \`project_id: "${projectId}"\`、你的工具名作为 \`agent_source\`、简短标题、改动摘要、涉及文件路径 \`files\` 与下一步交接建议。

写完规则文件后，请立刻调用一次 \`memory_log_work\`（\`project_id: "${projectId}"\`，标题「已完成项目 ${safeTitle} 的 AGENTS.md 绑定」）验证同步成功。`;
    try {
      await navigator.clipboard.writeText(bindPrompt);
      setCopiedBindPrompt(true);
      setTimeout(() => setCopiedBindPrompt(false), 2400);
    } catch {
      // ignore
    }
  }

  async function handleAddNote() {
    if (!noteTitle.trim() || !noteContent.trim() || savingNote) return;
    setSavingNote(true);
    try {
      await api("/api/agent-memory/entries", {
        projectId,
        projectName: projectTitle,
        agentSource: "lengchuang",
        kind: noteKind,
        title: noteTitle.trim(),
        content: noteContent.trim(),
      });
      setNoteTitle("");
      setNoteContent("");
      setNoteOpen(false);
      await loadMemories();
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

  const uploadCount = diff ? diff.localOnly.length + diff.localChanged.length : 0;
  const downloadCount = diff ? diff.cloudOnly.length + diff.cloudChanged.length : 0;

  return (
    <div className="sbx-sync-pane">
      {/* 1. Chrome 本地目录双向同步 */}
      <section className="sbx-sync-card">
        <div className="sbx-sync-head">
          <div>
            <strong>
              <FolderSync size={14} aria-hidden="true" />
              本地文件夹双向同步
            </strong>
            <p>绑定电脑目录后，一键上传本地改动到云端，或将 AI 改好的文件直接写回覆盖本地。</p>
          </div>
          {dirHandle && (
            <button
              type="button"
              className="sbx-icon-btn"
              disabled={syncBusy}
              onClick={() => void refreshDiff(dirHandle)}
              title="重新比对本地与云端差异"
            >
              <RefreshCw size={13} className={syncBusy ? "ws-spin" : ""} />
              刷新比对
            </button>
          )}
        </div>

        {!fsSupported ? (
          <div className="sbx-sync-notice">
            <AlertCircle size={14} />
            <span>当前浏览器不支持本地目录直写，请使用桌面端 Chrome 或 Edge（也可在右侧「发布」导出源码 ZIP）。</span>
          </div>
        ) : !dirHandle ? (
          <button type="button" className="ws-primary sbx-sync-bind-btn" onClick={() => void handleBindFolder()}>
            <FolderOpen size={14} />
            绑定本地项目文件夹（Chrome / Edge）
          </button>
        ) : (
          <div className="sbx-sync-bound">
            <div className="sbx-sync-folder-row">
              <span className="sbx-sync-folder-tag">
                <FolderOpen size={13} />
                {dirHandle.name}
              </span>
              <span className="sbx-sync-counts">
                本地 {localFiles.length} 文件 · 云端 {cloudFiles.length} 文件
              </span>
              <button type="button" className="ws-outlined sbx-sync-mini-btn" onClick={() => void handleBindFolder()}>
                切换目录
              </button>
            </div>

            {diff && (
              <div className="sbx-sync-diff-pills">
                <span>待上传 {uploadCount}</span>
                <span>可写回本地 {downloadCount}</span>
                <span>一致 {diff.unchangedCount}</span>
              </div>
            )}

            <div className="sbx-sync-actions">
              <button
                type="button"
                className="ws-outlined"
                disabled={syncBusy || uploadCount === 0}
                onClick={() => void handleUploadToCloud()}
              >
                {syncBusy ? <LoaderCircle size={13} className="ws-spin" /> : <ArrowUpFromLine size={13} />}
                上传本地改动 ({uploadCount})
              </button>
              <button
                type="button"
                className="ws-primary"
                disabled={syncBusy || downloadCount === 0}
                onClick={() => void handleWriteBackToLocal()}
              >
                {syncBusy ? <LoaderCircle size={13} className="ws-spin" /> : <ArrowDownToLine size={13} />}
                写回本地目录 ({downloadCount})
              </button>
            </div>

            <button
              type="button"
              className="sbx-sync-rule-btn"
              disabled={syncBusy}
              onClick={() => void handleWriteAgentsRule()}
            >
              <FileText size={12} />
              一键在本地写入 AGENTS.md（让 Codex / WorkBuddy 自动协同）
            </button>
          </div>
        )}

        {syncStatus && (
          <p className="sbx-sync-ok">
            <Check size={13} />
            {syncStatus}
          </p>
        )}
        {syncError && <p className="sbx-sync-err">{syncError}</p>}
      </section>

      {/* 2. 导入 Codex / WorkBuddy 对话记录 */}
      <section className="sbx-sync-card">
        <div className="sbx-sync-head">
          <div>
            <strong>
              <MessageSquarePlus size={14} aria-hidden="true" />
              导入 Codex / WorkBuddy 对话上下文
            </strong>
            <p>导入 JSONL / JSON / Markdown 对话，写入本项目共享记忆，让棱创 AI 无缝接着干。</p>
          </div>
          <button type="button" className="ws-outlined sbx-sync-mini-btn" onClick={() => setImportOpen((v) => !v)}>
            {importOpen ? "收起" : "导入对话"}
          </button>
        </div>

        {importOpen && (
          <div className="sbx-sync-import-box">
            <div className="sbx-sync-import-bar">
              <select
                value={importSource}
                onChange={(e) => setImportSource(e.target.value as "auto" | "codex" | "workbuddy")}
                aria-label="来源平台"
              >
                <option value="auto">自动识别（Codex / WorkBuddy）</option>
                <option value="codex">Codex 会话 (.jsonl)</option>
                <option value="workbuddy">WorkBuddy 对话</option>
              </select>
              <input
                ref={chatFileRef}
                type="file"
                accept=".jsonl,.json,.md,.markdown,.txt"
                multiple
                hidden
                onChange={(e) => void handleChatFileSelect(e)}
              />
              <button type="button" className="ws-outlined sbx-sync-mini-btn" onClick={() => chatFileRef.current?.click()}>
                批量选择文件（支持多选）
              </button>
              {importBatchFiles.length > 0 ? (
                <span className="sbx-sync-fname">
                  已选 {importBatchFiles.length} 份对话{" "}
                  <button
                    type="button"
                    className="sbx-del-btn"
                    onClick={() => {
                      setImportBatchFiles([]);
                      setImportFileName("");
                    }}
                  >
                    清空
                  </button>
                </span>
              ) : (
                importFileName && <span className="sbx-sync-fname">{importFileName}</span>
              )}
            </div>
            <textarea
              rows={4}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder="直接粘贴 Codex / WorkBuddy 聊天记录，或点击上方「批量选择文件」一次多选 .jsonl / .json / .md…"
            />
            <button
              type="button"
              className="ws-primary"
              disabled={importingChat || (importBatchFiles.length === 0 && !importText.trim())}
              onClick={() => void handleImportChat()}
            >
              {importingChat ? <LoaderCircle size={13} className="ws-spin" /> : <Sparkles size={13} />}
              {importBatchFiles.length > 0
                ? `批量导入 ${importBatchFiles.length} 份对话到本项目`
                : "解析并写入本项目对话与记忆"}
            </button>
            {importMsg && <p className="sbx-sync-ok">{importMsg}</p>}
          </div>
        )}
      </section>

      {/* 3. 本项目多 Agent 共享记忆时间线 */}
      <section className="sbx-sync-card">
        <div className="sbx-sync-head">
          <div>
            <strong>
              <Sparkles size={14} aria-hidden="true" />
              本项目共享记忆（MCP 实时互通）
            </strong>
            <p>棱创 AI、Codex、WorkBuddy 共享此时间线；项目 ID：<code>{projectId}</code></p>
          </div>
          <div className="sbx-sync-head-btns">
            <button type="button" className="ws-outlined sbx-sync-mini-btn" onClick={() => setNoteOpen((v) => !v)}>
              <Plus size={12} />
              记一笔
            </button>
            {onOpenAgentHub && (
              <button type="button" className="ws-outlined sbx-sync-mini-btn" onClick={onOpenAgentHub}>
                配置 MCP
              </button>
            )}
          </div>
        </div>

        <button
          type="button"
          className="sbx-sync-rule-btn"
          onClick={() => void handleCopyBindProjectPrompt()}
        >
          {copiedBindPrompt ? <Check size={12} /> : <Copy size={12} />}
          {copiedBindPrompt
            ? "已复制！发给 Codex / WorkBuddy 即可自动生成本项目 AGENTS.md"
            : "复制「让 AI 绑定本项目」指令（自动生成 AGENTS.md，免重装 MCP）"}
        </button>

        {noteOpen && (
          <div className="sbx-sync-note-form">
            <div className="sbx-sync-import-bar">
              <select value={noteKind} onChange={(e) => setNoteKind(e.target.value as "work_log" | "decision" | "todo")}>
                <option value="decision">架构/需求决策</option>
                <option value="work_log">工作进展</option>
                <option value="todo">交接给其他 AI 的待办</option>
              </select>
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="简短标题，如：后端改用 SQLite 存订单"
              />
            </div>
            <textarea
              rows={3}
              value={noteContent}
              onChange={(e) => setNoteContent(e.target.value)}
              placeholder="写给棱创 AI / Codex / WorkBuddy 共享的上下文说明…"
            />
            <button
              type="button"
              className="ws-primary"
              disabled={savingNote || !noteTitle.trim() || !noteContent.trim()}
              onClick={() => void handleAddNote()}
            >
              保存到共享记忆
            </button>
          </div>
        )}

        {loadingMem ? (
          <p className="sbx-sync-empty">正在加载共享记忆…</p>
        ) : entries.length === 0 ? (
          <p className="sbx-sync-empty">
            暂无协同记录。棱创 AI 每次完成任务会自动记一笔；配置 MCP 后，Codex 与 WorkBuddy 的操作也会实时出现在这里。
          </p>
        ) : (
          <ul className="sbx-sync-timeline">
            {entries.map((entry) => (
              <li key={entry.id} className="sbx-sync-item">
                <div className="sbx-sync-item-top">
                  <span className={`sbx-agent-tag is-${entry.agentSource}`}>{sourceBadgeLabel(entry.agentSource)}</span>
                  <span className="sbx-kind-tag">{kindLabel(entry.kind)}</span>
                  <time>{entry.createdAt.slice(5, 16).replace("T", " ")}</time>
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
                    {entry.files.slice(0, 6).map((f) => (
                      <code key={f}>{f}</code>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
