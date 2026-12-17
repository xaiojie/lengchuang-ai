"use client";

import {
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileCode2,
  FilePenLine,
  FilePlus2,
  FileSearch,
  FolderOpen,
  Loader2,
  MonitorPlay,
  ScrollText,
  Terminal,
  Trash2,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import type { AgentRunSnapshot, AgentStep } from "@/lib/agent/types";
import { MessageText } from "./MessageText";
import "./sandbox-agent.css";

function fileActionLabel(action: Extract<AgentStep, { kind: "file" }>["action"]) {
  switch (action) {
    case "create": return "创建文件";
    case "update": return "写入文件";
    case "edit": return "修改文件";
    case "delete": return "删除文件";
    case "read": return "读取文件";
    case "list": return "扫描目录";
  }
}

function FileActionIcon({ action }: { action: Extract<AgentStep, { kind: "file" }>["action"] }) {
  switch (action) {
    case "create": return <FilePlus2 size={14} />;
    case "update":
    case "edit": return <FilePenLine size={14} />;
    case "delete": return <Trash2 size={14} />;
    case "read": return <FileSearch size={14} />;
    case "list": return <FolderOpen size={14} />;
  }
}

function compactCommandLabel(cmd: string): string {
  const singleLine = cmd.replace(/\s+/g, " ").trim();
  return singleLine.length > 90 ? singleLine.slice(0, 90) + "…" : singleLine;
}

function StepCard({
  step,
  onOpenFile,
}: {
  step: AgentStep;
  onOpenFile?: (path: string) => void;
}) {
  const defaultOpen = step.kind === "command" && (step.status === "running" || step.status === "error");
  const [open, setOpen] = useState(defaultOpen);

  if (step.kind === "text") {
    if (!step.text.trim()) return null;
    return (
      <div className="sbx-narration">
        {step.status !== "done" && (
          <small className="sbx-output-state">
            {step.status === "interrupted" ? "中断前的部分输出" : "正在生成回复"}
          </small>
        )}
        <MessageText text={step.text} />
      </div>
    );
  }

  if (step.kind === "thinking") {
    if (!step.text.trim()) return null;
    return (
      <div className="sbx-card" data-kind="thinking" data-status={step.status}>
        <button type="button" className="sbx-card-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          <span className="sbx-card-left">
            <Brain size={14} />
            <strong>{step.status === "running" ? "正在深度思考…" : "思考过程"}</strong>
          </span>
          <span className="sbx-card-right">
            <span>{step.text.length} 字</span>
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </span>
        </button>
        {open && (
          <div className="sbx-card-body">
            <pre className="sbx-thinking-text">{step.text}</pre>
          </div>
        )}
      </div>
    );
  }

  if (step.kind === "file") {
    const expandable = Boolean((step.diff && step.diff.length > 0) || step.error);
    return (
      <div className="sbx-card" data-kind="file" data-action={step.action} data-status={step.status}>
        <button
          type="button"
          className="sbx-card-head"
          onClick={() => expandable && setOpen((v) => !v)}
          aria-expanded={expandable ? open : undefined}
        >
          <span className="sbx-card-left">
            <FileActionIcon action={step.action} />
            <span className="sbx-card-verb">{fileActionLabel(step.action)}</span>
            <code className="sbx-card-path" title={step.path}>{step.path}</code>
          </span>
          <span className="sbx-card-right">
            {(step.addedLines !== undefined || step.removedLines !== undefined) && (
              <span className="sbx-diff-stat">
                {step.addedLines ? <span className="add">+{step.addedLines}</span> : null}
                {step.removedLines ? <span className="del">-{step.removedLines}</span> : null}
              </span>
            )}
            {step.status === "running" ? (
              <Loader2 size={13} />
            ) : step.status === "error" || step.status === "interrupted" ? (
              <XCircle size={13} color="#ef4444" />
            ) : (
              <Check size={13} color="#10b981" />
            )}
            {expandable && (open ? <ChevronDown size={14} /> : <ChevronRight size={14} />)}
          </span>
        </button>
        {open && expandable && (
          <div className="sbx-card-body">
            {step.error && <p className="ws-error">{step.error}</p>}
            {step.diff && step.diff.length > 0 && (
              <div className="sbx-diff-box" role="region" aria-label={`${step.path} 代码变更`}>
                {step.diff.map((line, i) => (
                  <div key={i} className="sbx-diff-line" data-type={line.type}>
                    <span className="sbx-diff-sign">{line.type === "add" ? "+" : line.type === "del" ? "-" : " "}</span>
                    <span>{line.text}</span>
                  </div>
                ))}
              </div>
            )}
            {onOpenFile && step.action !== "delete" && step.action !== "list" && (
              <button type="button" className="sbx-open-file-btn" onClick={() => onOpenFile(step.path)}>
                <FileCode2 size={12} />
                在右侧代码面板打开 {step.path}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  if (step.kind === "command") {
    const tone = step.status === "running" ? "run" : step.status === "done" ? "ok" : "err";
    const statusText =
      step.status === "running"
        ? "执行中…"
        : step.status === "interrupted" ? "已中断"
        : step.status === "done"
          ? `成功${step.durationMs ? ` · ${(step.durationMs / 1000).toFixed(1)}s` : ""}`
          : `失败 (${step.exitCode ?? 1})`;
    const isMultilineOrLong = step.command.includes("\n") || step.command.length > 90;
    return (
      <div className="sbx-card" data-kind="command" data-status={step.status}>
        <button type="button" className="sbx-card-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          <span className="sbx-card-left">
            <Terminal size={14} />
            <code className="sbx-card-path" title={step.command}>$ {compactCommandLabel(step.command)}</code>
          </span>
          <span className="sbx-card-right">
            <span className="sbx-badge" data-tone={tone}>{statusText}</span>
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </span>
        </button>
        {open && (
          <div className="sbx-card-body">
            {isMultilineOrLong && <pre className="sbx-cmd-full">$ {step.command}</pre>}
            <pre className="sbx-terminal-pre">{step.output || (step.status === "running" ? "等待终端输出…" : "(无输出)")}</pre>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="sbx-card" data-kind="logs" data-status={step.status}>
      <button type="button" className="sbx-card-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="sbx-card-left">
          <ScrollText size={14} />
          <span>读取沙箱运行日志</span>
        </span>
        <span className="sbx-card-right">
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </span>
      </button>
      {open && (
        <div className="sbx-card-body">
          <pre className="sbx-terminal-pre">{step.output || "(暂无日志)"}</pre>
        </div>
      )}
    </div>
  );
}

export function AgentTimeline({
  snapshot,
  replyContent,
  onOpenPreview,
  onOpenFile,
}: {
  snapshot: AgentRunSnapshot;
  replyContent?: string;
  onOpenPreview?: () => void;
  onOpenFile?: (path: string) => void;
}) {
  const isRunning = snapshot.status === "running" || snapshot.status === "queued";
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const stepsOpen = userExpanded ?? (isRunning || snapshot.steps.length <= 8);

  const visibleSteps = snapshot.steps.filter((step, idx) => {
    if (
      replyContent &&
      step.kind === "text" &&
      idx === snapshot.steps.length - 1 &&
      step.text.trim() === replyContent.trim()
    ) {
      return false;
    }
    return true;
  });

  const fileChanges = snapshot.steps.filter(
    (s) => s.kind === "file" && (s.action === "create" || s.action === "update" || s.action === "edit"),
  ).length;
  const cmdCount = snapshot.steps.filter((s) => s.kind === "command").length;

  return (
    <div className="sbx-timeline" aria-label="实时执行过程">
      <div className="sbx-timeline-head">
        <div className="sbx-timeline-phase">
          <i className="sbx-dot" data-state={snapshot.status} aria-hidden="true" />
          <span title={snapshot.phase}>{snapshot.phase}</span>
        </div>
        <div className="sbx-timeline-meta">
          {fileChanges > 0 && <span className="sbx-meta-pill">改了 {fileChanges} 个文件</span>}
          {cmdCount > 0 && <span className="sbx-meta-pill">跑了 {cmdCount} 条命令</span>}
          {snapshot.previewUrl && onOpenPreview && (
            <button type="button" className="sbx-preview-chip" onClick={onOpenPreview}>
              <MonitorPlay size={12} />
              实时预览
            </button>
          )}
          {snapshot.previewUrl && (
            <a
              href={snapshot.previewUrl}
              target="_blank"
              rel="noreferrer"
              className="sbx-preview-chip"
              title="在新标签页打开沙箱预览"
            >
              <ExternalLink size={12} />
            </a>
          )}
          {visibleSteps.length > 0 && (
            <button
              type="button"
              className="sbx-collapse-btn"
              onClick={() => setUserExpanded(!stepsOpen)}
              aria-expanded={stepsOpen}
            >
              {stepsOpen ? "收起过程" : `查看 ${visibleSteps.length} 步`}
              {stepsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          )}
        </div>
      </div>

      {stepsOpen && visibleSteps.length > 0 && (
        <div className="sbx-step-list">
          {visibleSteps.map((step) => (
            <StepCard key={step.id} step={step} onOpenFile={onOpenFile} />
          ))}
        </div>
      )}

      {snapshot.error && <p className="ws-error">{snapshot.error}</p>}
    </div>
  );
}
