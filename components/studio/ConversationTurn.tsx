import { MonitorPlay } from "lucide-react";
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

export function ConversationTurn({message, task, reply, versionNumber, open, toggle, act, busy, preview, usage}: {
  message?: ChatMessage; task?: TurnTask; reply?: ChatMessage; versionNumber?: number; open: boolean; toggle: () => void;
  act: (id: string, action: "cancel" | "resume") => void; busy: boolean; preview: (id: string) => void;
  usage?: TurnUsageSummary;
}) {
  const outputId = task?.id ?? message?.id;
  return <div className={"ws-conversation-turn" + (task ? " ws-task" : "")} data-state={task?.status}>
    {message && <Message message={message}/>}
    {!message && task?.prompt && <small className="ws-task-prompt">{task.prompt}</small>}
    {task && <div id={taskAnchor(task.id)} tabIndex={-1} className="ws-turn-progress">
      <TaskStatus task={task} showDetail={task.detail !== reply?.content && !(task.status === "running" && hasActivity(task))} act={act} busy={busy}/>
      <GenerationActivity task={task} open={open} toggle={toggle}/>
    </div>}
    {reply && <Message message={reply}/>}
    <TurnUsage usage={usage}/>
    {outputId && versionNumber !== undefined && <VersionChecks task={task}/>}
    {outputId && versionNumber !== undefined && <button type="button" className="ws-turn-preview"
      aria-label={"预览本轮应用 V" + versionNumber} aria-controls="ws-tool-panel" onClick={() => preview(outputId)}>
      <MonitorPlay size={16} aria-hidden="true"/>预览本轮应用 <span>V{versionNumber}</span>
    </button>}
  </div>;
}
