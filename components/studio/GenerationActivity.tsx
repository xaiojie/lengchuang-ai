import { Activity, Check, ChevronDown, ChevronUp, Circle, CircleDot, ClipboardCheck, FilePenLine, FilePlus2, FileSearch, ListChecks, X } from "lucide-react";
import { BROWSER_VIEWPORTS } from "@/shared/browser-check.mjs";
import type { AppCheck } from "@/shared/job-activity.mjs";
import type { TurnTask } from "./thread-state";

const verbs = {read: "读取", write: "写入", edit: "编辑"};
const fileIcons = {read: FileSearch, write: FilePlus2, edit: FilePenLine};
const checkResults = {ok: "通过", syntax: "语法错误", structure: "结构有误", cases: "未通过", browser: "未通过", unavailable: "未能运行"};
const devices = {desktop: "桌面浏览器", mobile: "手机浏览器"};
const browserReasons = {missing: "未找到控件", ambiguous: "多个控件同名", interaction: "控件操作失败", assertion: "结果与预期不符",
  overflow: "页面横向溢出", navigation: "页面跳转失败", runtime: "应用运行出错", timeout: "操作超时"};

function checkLabel(check: AppCheck, apiLabel: string) {
  if (check.kind === "browser") return devices[check.viewport];
  return check.kind === "api" ? apiLabel : "源码检查";
}

function checkOutcome(check: AppCheck) {
  const result = checkResults[check.code];
  if (check.kind === "browser" && check.code === "unavailable" && check.reason)
    return check.reason === "timeout" ? "检查服务等待超时" : "检查服务暂不可用";
  return check.kind === "browser" && check.reason ? result + " · " + browserReasons[check.reason] : result;
}

export function hasActivity(task: TurnTask) {
  return Boolean(task.activity && (task.activity.plan.length || task.activity.events.length || task.activity.checks?.length));
}
export const taskAnchor = (id: string) => "ws-generation-" + id;

function currentStep(task: TurnTask) {
  if (task.status === "queued") return task.queuePosition ? `排在第 ${task.queuePosition} 位` : "等待开始生成";
  if (task.status === "cancelling") return "正在停止本轮生成";
  const step = task.activity?.plan.find(item => item.status === "active");
  if (step) return step.text;
  const events = task.activity?.events ?? [];
  const event = events.findLast(item => item.status === "running") ?? events.at(-1);
  const check = task.activity?.checks?.at(-1);
  if (check && (!event || (event.status !== "running" && check.id > event.id)))
    return checkLabel(check, "后端业务检查") + " · " + checkOutcome(check);
  if (event) {
    const verb = verbs[event.kind];
    return event.status === "failed" ? `${verb}失败 · ${event.path}`
      : `${event.status === "running" ? "正在" : "已"}${verb} ${event.path}`;
  }
  return task.activity?.plan.length ? "生成计划已记录" : "等待生成器返回进度";
}

export function CurrentProgress({task, reveal}: {task: TurnTask; reveal: () => void}) {
  const plan = task.activity?.plan ?? [];
  const done = plan.filter(item => item.status === "done").length;
  return <button type="button" className="ws-current-progress" aria-controls={taskAnchor(task.id)}
    title="在对话中查看本轮进度" onClick={reveal}>
    <Activity size={16} aria-hidden="true" />
    <strong>{currentStep(task)}</strong>
    {plan.length > 0 && <span className="ws-progress-total">已完成 {done}/{plan.length} 步</span>}
    <ChevronUp size={15} aria-hidden="true" />
  </button>;
}

export function GenerationActivity({task, open, toggle}: {task: TurnTask; open: boolean; toggle: () => void}) {
  if (!hasActivity(task) || !task.activity) return null;
  const {plan, events, checks = []} = task.activity;
  const done = plan.filter(item => item.status === "done").length;
  const ended = ["ready", "failed", "cancelled"].includes(task.status);
  const listId = taskAnchor(task.id) + "-details";
  return <div className="ws-generation-activity">
    <button type="button" className="ws-activity-toggle" aria-expanded={open} aria-controls={listId} onClick={toggle}>
      <ListChecks size={16} aria-hidden="true"/><strong>生成过程</strong>
      <span>{plan.length ? `${done}/${plan.length} 步` : events.length ? `${events.length} 项文件操作` : `${checks.length} 次检查`}</span>
      <ChevronDown size={15} aria-hidden="true"/>
    </button>
    {open && <div id={listId} className="ws-activity-body">
      {plan.length > 0 && <ol className="ws-plan-steps" aria-label="生成计划">{plan.map((step, i) => {
        const Icon = step.status === "done" ? Check : step.status === "active" ? CircleDot : Circle;
        const label = step.status === "done" ? "已完成" : step.status === "pending" ? "待处理" : ended ? "结束时进行中" : "进行中";
        return <li key={i} data-state={step.status}><Icon size={14} aria-hidden="true"/>
          <span className="ws-visually-hidden">{label} </span><span>{step.text}</span></li>;
      })}</ol>}
      {checks.length > 0 && <div className="ws-file-activity ws-check-results">
        <h4>实际检查</h4><ol aria-label="实际检查">{checks.map(check =>
          <li key={check.id} data-state={check.status}>
            <ClipboardCheck size={14} aria-hidden="true"/>
            <span>{checkLabel(check, "后端业务步骤")}{check.total ? ` · ${check.passed}/${check.total}` : ""}
              {check.current === false && "（修改前）"}
              {check.kind !== "browser" && check.path && <code> {check.path}{check.line ? ` 第 ${check.line} 行` : ""}</code>}</span>
            <small>{checkOutcome(check)}</small>
          </li>)}</ol>
      </div>}
      {events.length > 0 && <div className="ws-file-activity">
        <h4>文件活动</h4><ol aria-label="文件活动">{events.map(event => {
          const Icon = fileIcons[event.kind];
          const state = event.status === "done" ? "已完成" : event.status === "failed" ? "失败" : ended ? "未返回结果" : "进行中";
          return <li key={event.id} data-state={event.status}>
            <Icon size={14} aria-hidden="true"/><span>{verbs[event.kind]}</span>
            <code title={event.path}>{event.path}</code><small>{event.status === "failed" && <X size={11} aria-hidden="true"/>}{state}</small>
          </li>;
        })}</ol>
      </div>}
    </div>}
  </div>;
}

export function VersionChecks({task}: {task?: TurnTask}) {
  const history = task?.activity?.checks ?? [];
  const current = history.filter(check => check.current === true);
  const api = current.findLast(check => check.kind === "api");
  const source = current.findLast(check => check.kind === "source");
  const results: string[] = [];
  if (history.some(check => check.kind === "browser")) {
    for (const viewport of BROWSER_VIEWPORTS) {
      const last = current.findLast(check => check.kind === "browser" && check.viewport === viewport);
      results.push(devices[viewport] + (last ? checkResults[last.code] : "待检查"));
    }
  }
  if (source?.status === "failed")
    results.push(source.code === "unavailable" ? "源码检查未能运行" : "源码检查发现问题");
  if (api?.status === "done")
    results.push(results.length ? "后端检查已通过" : "最近一次后端检查通过" + (api.total ? ` · ${api.passed}/${api.total} 步` : ""));
  else if (api) results.push(api.code === "unavailable" ? "后端检查未能运行" : "有未通过的后端验收步骤");
  if (!results.length) results.push(source?.status === "done" ? "已通过源码检查，业务操作待试用" : "业务操作待试用");
  return <small className="ws-version-checks">本版{results.join("，")}</small>;
}
