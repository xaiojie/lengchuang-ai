import { useId, useRef, useState, type FormEvent } from "react";
import { ChevronDown, Pencil, Target } from "lucide-react";
import { api, errorText, RequestError } from "@/lib/browser-api";
import { MAX_GOAL_CRITERIA, MAX_CRITERION_LENGTH, MAX_GOAL_LENGTH, parseThreadGoal, type ThreadGoal as Goal } from "@/shared/thread-goal.mjs";
import "./thread-goal.css";

type Draft = {revision: number; objective: string; lines: string};
const edit = (goal: Goal): Draft => ({revision: goal.revision, objective: goal.objective, lines: goal.criteria.join("\n")});

export function ThreadGoal({goal, endpoint, onSaving}: {goal: Goal; endpoint: string; onSaving: (busy: boolean) => void}) {
  const [saved, setSaved] = useState<Goal | null>(null), [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const lock = useRef(false);
  const fields = useId();
  const current = saved && saved.revision > goal.revision ? saved : goal;
  const conflict = draft && current.revision !== draft.revision;
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft || lock.current) return;
    const next = parseThreadGoal({revision: current.revision, objective: draft.objective,
      criteria: draft.lines.split(/\r?\n/).map(item => item.trim()).filter(Boolean)});
    if (!next) { setError(`请填写目标，验收条件最多 ${MAX_GOAL_CRITERIA} 条，每条不超过 ${MAX_CRITERION_LENGTH} 字。`); return; }
    lock.current = true; setSaving(true); onSaving(true); setError(""); setNotice("");
    try {
      const result = await api<{goal: Goal}>(endpoint, next);
      setSaved(result.goal); setDraft(null); setNotice("目标已保存，将用于接下来发送的需求。");
    } catch (ex) {
      setError(errorText(ex));
      if (ex instanceof RequestError && ex.status === 409) {
        const result = await api<{goal: Goal}>(endpoint).catch(() => null);
        if (result) setSaved(result.goal);
      }
    } finally { lock.current = false; setSaving(false); onSaving(false); }
  }
  function begin() { setDraft(edit(current)); setError(""); setNotice(""); }
  return <details className="ws-thread-goal">
    <summary><Target size={15} aria-hidden="true"/><strong>对话目标</strong>
      <span>{current.objective || "尚未设置"}</span><ChevronDown size={14} aria-hidden="true"/></summary>
    <div className="ws-goal-body">
      {(!draft || conflict) && <div className="ws-goal-saved">
        {conflict && <strong>当前已保存的目标</strong>}
        <p>{current.objective || "第一条需求会成为这个对话的初始目标。"}</p>
        {current.criteria.length > 0 && <><strong>验收条件</strong><ul>{current.criteria.map((item, i) => <li key={i}>{item}</li>)}</ul></>}
        {!draft && <button type="button" className="ws-link" onClick={begin}><Pencil size={13}/>编辑对话目标</button>}
      </div>}
      {draft && <form onSubmit={save} className="ws-goal-editor">
        <div className="ws-goal-field"><label htmlFor={fields + "-objective"}>目标</label>
          <textarea id={fields + "-objective"} required maxLength={MAX_GOAL_LENGTH} value={draft.objective} rows={2} disabled={saving}
            onChange={e => setDraft({...draft, objective: e.target.value})}/></div>
        <div className="ws-goal-field"><label htmlFor={fields + "-criteria"}>验收条件（每行一条）</label>
          <textarea id={fields + "-criteria"} value={draft.lines} rows={3} disabled={saving}
            onChange={e => setDraft({...draft, lines: e.target.value})}/></div>
        <small>保存后，从下一次发送需求开始使用。</small>
        {conflict && <p>其他地方已经保存了新目标。可采用上方内容，也可以保存这次编辑。</p>}
        {error && <p role="alert" className="ws-error">{error}</p>}
        <div className="ws-buttons">
          <button type="submit" className="ws-primary" disabled={saving}>{saving ? "正在保存…" : conflict ? "仍保存我的编辑" : "保存目标"}</button>
          <button type="button" className="ws-outlined" disabled={saving} onClick={() => {setDraft(null); setError("");}}>
            {conflict ? "采用已保存的目标" : "取消编辑"}</button>
        </div>
      </form>}
      {notice && <small role="status">{notice}</small>}
    </div>
  </details>;
}
