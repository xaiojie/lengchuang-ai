import { MonitorPlay } from "lucide-react";
import { isTerminalRun, reconcileSnapshot, type AgentRunSnapshot } from "@/lib/agent/types";
import { AgentTimeline } from "./AgentTimeline";
import { GenerationActivity, hasActivity, taskAnchor, VersionChecks } from "./GenerationActivity";
import { MessageText } from "./MessageText";
import { TaskStatus } from "./ThreadControls";
import { TurnUsage } from "./TurnUsage";
import type { TurnUsageSummary } from "@/lib/platform/usage-cost";
import type { ChatMessage, TurnTask } from "./thread-state";

function Message({message}: {message: ChatMessage}) {
  return <article className={"ws-turn " + message.role}>
    <div className="ws-turn-meta"><strong>{message.role === "user" ? "你" : "棱创AI"}</strong>
      <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleTimeString("zh-CN", {hour: "2-digit", minute: "2-digit"})}</time>
    </div>
    {message.role === "assistant" ? <MessageText text={message.content}/> : <p className="turn-content">{message.content}</p>}
  </article>;
}

export function ConversationTurn({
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
    {message && <Message message={message}/>}
    {!message && task?.prompt && <small className="ws-task-prompt">{task.prompt}</small>}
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
