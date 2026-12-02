import { FileText, MonitorPlay } from "lucide-react";
import { formatAttachmentSize, parseMessageAttachments } from "@/lib/agent/attachments";
import { isTerminalRun, reconcileSnapshot, type AgentRunSnapshot } from "@/lib/agent/types";
import { AgentTimeline } from "./AgentTimeline";
import { GenerationActivity, hasActivity, taskAnchor, VersionChecks } from "./GenerationActivity";
import { MessageText } from "./MessageText";
import { TaskStatus } from "./ThreadControls";
import { TurnUsage } from "./TurnUsage";
import type { TurnUsageSummary } from "@/lib/platform/usage-cost";
import type { ChatMessage, TurnTask } from "./thread-state";

function Message({
  message,
  projectId,
  threadId,
  onOpenSandboxFile,
}: {
  message: ChatMessage;
  projectId?: string;
  threadId?: string | null;
  onOpenSandboxFile?: (path: string) => void;
}) {
  if (message.role === "assistant") {
    return (
      <article className="ws-turn assistant">
        <div className="ws-turn-meta">
          <strong>棱创AI</strong>
          <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</time>
        </div>
        <MessageText text={message.content} />
      </article>
    );
  }
  const { text, attachments } = parseMessageAttachments(message.content);
  const threadParam = threadId && threadId !== projectId ? `&thread=${encodeURIComponent(threadId)}` : "";
  return (
    <article className="ws-turn user">
      <div className="ws-turn-meta">
        <strong>你</strong>
        <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</time>
      </div>
      {text && <p className="turn-content">{text}</p>}
      {attachments.length > 0 && (
        <div className="ws-turn-attachments" aria-label="本条消息附件">
          {attachments.map((att) => {
            if (att.kind === "image" && projectId) {
              const rawUrl = `/api/sandbox/${encodeURIComponent(projectId)}/files?path=${encodeURIComponent(att.workspacePath)}&raw=1${threadParam}`;
              return (
                <a
                  key={att.workspacePath}
                  href={rawUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ws-turn-att-img"
                  title={`${att.name} (${formatAttachmentSize(att.size)}) — 点击查看原图`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={rawUrl} alt={att.name} loading="lazy" decoding="async" />
                  <span>{att.name}</span>
                </a>
              );
            }
            return (
              <button
                key={att.workspacePath}
                type="button"
                className="ws-turn-att-file"
                title={`在源码面板查看 ${att.workspacePath}`}
                onClick={() => onOpenSandboxFile?.(att.workspacePath)}
              >
                <FileText size={13} aria-hidden="true" />
                <span>{att.name}</span>
                {att.size > 0 && <small>{formatAttachmentSize(att.size)}</small>}
              </button>
            );
          })}
        </div>
      )}
    </article>
  );
}

export function ConversationTurn({
  projectId,
  threadId,
  message,
  task,
  liveSnapshot,
  reply,
  versionNumber,
  open,
  toggle,
  act,
  busy,
  preview,
  onOpenSandboxPreview,
  onOpenSandboxFile,
  usage,
}: {
  projectId?: string;
  threadId?: string | null;
  message?: ChatMessage;
  task?: TurnTask;
  liveSnapshot?: AgentRunSnapshot;
  reply?: ChatMessage;
  versionNumber?: number;
  open: boolean;
  toggle: () => void;
  act: (id: string, action: "cancel" | "resume") => void;
  busy: boolean;
  preview: (id: string) => void;
  onOpenSandboxPreview?: () => void;
  onOpenSandboxFile?: (path: string) => void;
  usage?: TurnUsageSummary;
}) {
  const outputId = task?.id ?? message?.id;
  const recorded = task?.v2Activity;
  const snapshot = liveSnapshot && (!recorded || liveSnapshot.updatedAt > recorded.updatedAt) ? liveSnapshot : recorded;
  const v2 = snapshot && task ? reconcileSnapshot(snapshot, task.status) : snapshot;

  return <div className={"ws-conversation-turn" + (task ? " ws-task" : "")} data-state={v2?.status ?? task?.status}>
    {message && <Message message={message} projectId={projectId} threadId={threadId} onOpenSandboxFile={onOpenSandboxFile} />}
    {!message && task?.prompt && <small className="ws-task-prompt">{parseMessageAttachments(task.prompt).text}</small>}
    {task && <div id={taskAnchor(task.id)} tabIndex={-1} className="ws-turn-progress">
      <TaskStatus
        task={v2 && !isTerminalRun(task.status) && task.status !== "cancelling" ? { ...task, status: v2.status } : task}
        showDetail={!v2 && task.detail !== reply?.content && !(task.status === "running" && hasActivity(task))}
        act={act}
        busy={busy}
      />
      {v2 ? (
        <AgentTimeline
          snapshot={v2}
          replyContent={reply?.content}
          onOpenPreview={onOpenSandboxPreview}
          onOpenFile={onOpenSandboxFile}
        />
      ) : (
        <GenerationActivity task={task} open={open} toggle={toggle}/>
      )}
    </div>}
    {reply && <Message message={reply}/>}
    <TurnUsage usage={usage}/>
    {outputId && versionNumber !== undefined && !v2 && <VersionChecks task={task}/>}
    {outputId && versionNumber !== undefined && (
      <button
        type="button"
        className="ws-turn-preview"
        aria-label={"预览本轮应用 V" + versionNumber}
        aria-controls="ws-tool-panel"
        onClick={() => (v2 && onOpenSandboxPreview ? onOpenSandboxPreview() : preview(outputId))}
      >
        <MonitorPlay size={16} aria-hidden="true"/>{v2 ? "打开实时沙箱预览" : "预览本轮应用"} <span>V{versionNumber}</span>
      </button>
    )}
  </div>;
}
