"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Check,
  Clock3,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  History,
  Monitor,
  Rocket,
  RotateCcw,
  Save,
  SlidersHorizontal,
} from "lucide-react";
import { api, errorText, RequestError } from "@/lib/browser-api";
import { modelGroups, type ModelSelection } from "@/lib/models";
import { keySettingsLink } from "@/lib/destination";
import { UsageRecords } from "./UsageRecords";
import { previewDocument, readAppStorage } from "./preview";
import { threadQuery, useTabDraft, type Versions } from "./thread-state";

export type Tool = "preview" | "publish" | "code" | "activity" | "history" | "settings";
const tools = [
  ["preview", "应用预览", Monitor],
  ["publish", "发布", Rocket],
  ["code", "源码", Code2],
  ["activity", "运行状态", Activity],
  ["history", "版本历史", History],
  ["settings", "会话设置", SlidersHorizontal],
] as const;

function LiveFrame({ html, projectId }: { html: string; projectId: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const key = "lc-preview-app:v1:" + projectId;
  const source = useMemo(() => previewDocument(html, readAppStorage(key)), [html, key]);
  useEffect(() => {
    function store(e: MessageEvent) {
      if (
        e.source !== ref.current?.contentWindow ||
        e.data?.type !== "lc-app-storage" ||
        !e.data.value ||
        typeof e.data.value !== "object"
      )
        return;
      try {
        const v = JSON.stringify(e.data.value);
        if (v.length <= 1000000) localStorage.setItem(key, v);
      } catch {}
    }
    window.addEventListener("message", store);
    return () => window.removeEventListener("message", store);
  }, [key]);
  // A newer snapshot can arrive during the previous srcdoc navigation. A new frame ensures
  // Chromium displays the new document and only accepts storage messages from that frame.
  return (
    <iframe
      key={source}
      ref={ref}
      className="ws-frame"
      sandbox="allow-scripts allow-downloads"
      title="网页运行预览"
      srcDoc={source}
    />
  );
}
function TrialFrame({ html, onResult }: { html: string; onResult: (passed: boolean) => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [nonce] = useState(() => crypto.randomUUID());
  const callback = useRef(onResult);
  useEffect(() => {
    callback.current = onResult;
  }, [onResult]);
  // Listen before the HTML is assigned, including synchronous script errors during parsing.
  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let finished = false;
    function finish(value: boolean) {
      if (!finished) {
        finished = true;
        callback.current(value);
      }
    }
    function receive(e: MessageEvent) {
      if (e.source === frame?.contentWindow && e.data?.trial === nonce) finish(e.data.passed === true);
    }
    window.addEventListener("message", receive);
    const timer = window.setTimeout(() => finish(false), 8500);
    const monitor =
      '<script>(()=>{let broken=false;window.addEventListener("error",()=>{broken=true});window.addEventListener("unhandledrejection",()=>{broken=true});' +
      'window.addEventListener("load",()=>{let tries=0;const probe=()=>{const visible=[...document.body.querySelectorAll("*")].some(el=>el.getBoundingClientRect().height>0&&getComputedStyle(el).visibility!=="hidden")||Boolean(document.body.innerText.trim());' +
      "if(!visible&&!broken&&++tries<20){setTimeout(probe,150);return}parent.postMessage({trial:" +
      JSON.stringify(nonce) +
      ',passed:visible&&!broken},"*")};setTimeout(probe,120)})})();</script>';
    frame.srcdoc = previewDocument(monitor + html);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("message", receive);
    };
  }, [html, nonce]);
  return (
    <iframe
      ref={ref}
      title="正在试跑网页"
      className="ws-test-frame"
      sandbox="allow-scripts"
      aria-hidden="true"
      tabIndex={-1}
    />
  );
}
type Review = {
  kind: "publication" | "source" | "restore";
  mine: string; mineId: string; other: string | null; otherId: string | null; retainedVersionId?: string;
};
function ConflictReview({review, busy, keep, apply}: {review: Review; busy: boolean; keep: () => void; apply: () => void}) {
  const [view, setView] = useState<"mine" | "other">("mine");
  const published = review.kind === "publication";
  const mine = review.kind === "restore" ? "所选版本" : "我的草稿";
  const other = published ? "线上版本" : "当前对话版本";
  const source = view === "mine" ? review.mine : review.other;
  return <div className="ws-pane ws-review" role="region" aria-label="版本对比">
    <h2>{published ? "线上版本已更新" : "对比草稿"}</h2>
    <p>{published ? "另一次发布更新了作品链接。可以保留这份草稿，也可以比较后用它更新线上作品。"
      : review.retainedVersionId ? "服务器已将这份草稿保存在版本历史。可以随时查看、下载，或应用为新的对话版本。"
      : "这两份修改都已保留。应用所选草稿后，当前对话会多一个版本。"}</p>
    <div className="ws-tabs" aria-label="选择预览版本">
      <button aria-pressed={view === "mine"} onClick={() => setView("mine")}>预览{mine}</button>
      <button aria-pressed={view === "other"} disabled={!review.other} onClick={() => setView("other")}>预览{other}</button>
    </div>
    {source && <iframe key={view} title={view === "mine" ? mine : other} className="ws-compare-frame" sandbox="allow-scripts" srcDoc={previewDocument(source)}/>}
    <div className="ws-buttons"><button className="ws-outlined" disabled={busy} onClick={keep}>保留草稿</button>
      <button className="ws-primary" disabled={busy} onClick={apply}>{published ? "重新应用并发布" : "应用为新版本"}</button></div>
  </div>;
}
export function ProjectTools({
  id,
  threadId,
  onBranch,
  title,
  tool,
  setTool,
  data,
  load,
  live,
  status,
  pending,
  onHarness,
  harnessReady,
  size,
  setSize,
  onReturnChat,
  model,
  signedIn,
}: {
  id: string;
  threadId: string;
  onBranch: (version: string) => void;
  title: string;
  tool: Tool;
  setTool: (v: Tool) => void;
  data: Versions;
  load: () => Promise<Versions>;
  live: string | null;
  status: string;
  pending: boolean;
  onHarness: () => Promise<void>;
  harnessReady: boolean;
  size: string;
  setSize: (v: string) => void;
  onReturnChat: () => void;
  model: ModelSelection;
  signedIn: boolean;
}) {
  const [preview, setPreview] = useState<{ id: string; html: string } | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [editorText, writeEditor] = useTabDraft("lc:workspace:" + id + ":" + threadId + ":source");
  const editor = useMemo(() => {
    try { const item = JSON.parse(editorText); return typeof item?.base === "string" && typeof item.text === "string" ? item as {base: string; text: string} : null; }
    catch { return null; }
  }, [editorText]);
  function setEditor(next: {base: string; text: string} | null) { writeEditor(next ? JSON.stringify(next) : ""); }
  const [tested, setTested] = useState(""),
    [testing, setTesting] = useState(false),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [failed, setFailed] = useState(false);
  const [trial, setTrial] = useState<{ html: string; version: string; publish: boolean; publishedBase: string | null } | null>(null);
  const path = "/api/projects/" + encodeURIComponent(id) + "/versions";
  const endpoint = path + threadQuery(threadId);
  const version = data.thread.headVersionId ?? "";
  const previewScope = id === threadId ? id : id + ":" + threadId;
  const reviewTool: Tool | undefined = review?.kind === "publication" ? "publish" : review?.kind === "restore" ? "history" : review ? "code" : undefined;
  const comparing = tool === reviewTool && review !== null;
  const snapshot = (versionId: string) => api<Versions>(path + threadQuery(threadId, versionId));
  const current = data.source || live;
  const visible = preview?.html || (pending && live ? live : current);
  const code = editor?.text ?? current ?? "";
  const link = "/p/" + id;
  const group = modelGroups.find(item => item.provider === model.provider);
  const modelName = group?.models.find(item => item.id === model.model)?.name || model.model;
  async function action(fn: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    setFailed(false);
    try {
      await fn();
    } catch (ex) {
      setNotice(errorText(ex));
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  function switchTool(t: Tool) {
    setNotice("");
    setTool(t);
  }
  function button(t: Tool, label: string, Icon: typeof Monitor) {
    return (
      <button
        key={t}
        type="button"
        title={label}
        aria-label={label}
        aria-pressed={tool === t}
        onClick={() => switchTool(t)}
      >
        <Icon size={18} />
        <span>{label}</span>
      </button>
    );
  }
  async function publish(selected: string, base: string | null, reapply = false) {
    try { await api(endpoint, {action: "publish", version: selected, basePublishedVersionId: base, ...(reapply && {reapply: true})}); }
    catch (e) {
      if (!(e instanceof RequestError) || e.status !== 409) throw e;
      const fresh = await load();
      if (e.code !== "publication_conflict" || !fresh.source || fresh.thread.headVersionId !== selected) {
        setReview(null); throw e;
      }
      const online = fresh.publication?.versionId ?? null;
      const published = online ? await snapshot(online) : null;
      setReview({kind: "publication", mine: fresh.source, mineId: selected, other: published?.source ?? null, otherId: online});
      setTool("publish"); return;
    }
    setReview(null); await load();
    setNotice("已发布，可以打开或复制作品链接。");
  }
  async function saveSource(text: string, base: string | null, retainedVersionId?: string) {
    try {
      await api(endpoint, retainedVersionId ? {action: "restore", version: retainedVersionId, base} : {action: "save", html: text, base});
    }
    catch (e) {
      if (!(e instanceof RequestError) || e.status !== 409) throw e;
      const fresh = await load();
      if ((fresh.thread.headVersionId ?? "") === (base ?? "")) throw e;
      setReview({kind: "source", mine: text, mineId: "", other: fresh.source, otherId: fresh.thread.headVersionId, retainedVersionId: e.retainedVersionId});
      return;
    }
    setEditor(null); setPreview(null); setReview(null); await load(); setNotice("源码已保存为新版本。");
  }
  async function reviewVersion(id: string, fresh: Versions, retainedVersionId?: string) {
    const selected = await snapshot(id);
    if (!selected.source) throw new RequestError("找不到这份草稿，请刷新版本历史。", 404);
    setReview({kind: "restore", mine: selected.source, mineId: id, other: fresh.source, otherId: fresh.thread.headVersionId, retainedVersionId});
  }
  async function restore(id: string, base: string | null) {
    try { await api(endpoint, {action: "restore", version: id, base}); }
    catch (e) {
      if (!(e instanceof RequestError) || e.status !== 409) throw e;
      const fresh = await load();
      if (fresh.thread.headVersionId === base) throw e;
      await reviewVersion(id, fresh, e.retainedVersionId); return;
    }
    setPreview(null); setReview(null); await load(); setNotice("已恢复为新版本。重新发布后，作品链接会显示这一版。");
  }
  async function applyReview() {
    if (!review) return;
    if (review.kind === "publication") await publish(review.mineId, review.otherId, true);
    else if (review.kind === "source") await saveSource(review.mine, review.otherId, review.retainedVersionId);
    else await restore(review.retainedVersionId ?? review.mineId, review.otherId);
  }
  function runTrial(withPublish: boolean) {
    if (!version || !data.source || testing || busy) return;
    if (tested === version && withPublish) {
      void action(() => publish(version, data.publication?.versionId ?? null));
      return;
    }
    setNotice("");
    setFailed(false);
    setTesting(true);
    setTrial({ html: data.source, version, publish: withPublish, publishedBase: data.publication?.versionId ?? null });
  }
  function trialDone(passed: boolean) {
    const result = trial;
    if (!result) return;
    setTrial(null);
    setTesting(false);
    if (!passed) {
      setFailed(true);
      setNotice("试跑时页面空白、出现脚本错误或加载超时。请在预览中检查并修改后重试。");
      return;
    }
    setTested(result.version);
    if (result.publish) void action(() => publish(result.version, result.publishedBase));
    else setNotice("试跑完成，网页已在浏览器中加载。");
  }
  const Empty = ({ icon: Icon, heading, body }: { icon: typeof Monitor; heading: string; body: string }) => (
    <div className="ws-empty">
      <Icon size={32} strokeWidth={1.5} />
      <h3>{heading}</h3>
      <p>{body}</p>
    </div>
  );
  return (
    <section className="ws-output" aria-label="项目工具">
      <div className={"ws-tool-body tool-" + tool}>
        <button onClick={onReturnChat} className="ws-back-chat">
          返回项目对话
        </button>
        {notice && (
          <p className={failed ? "ws-error" : "ws-success"} role="status">
            {notice}
          </p>
        )}
        {comparing && <ConflictReview key={review.kind + review.mineId + review.otherId} review={review} busy={busy}
          keep={() => { setReview(null); setNotice("草稿已保留。"); }} apply={() => void action(applyReview)}/>}
        {tool === "preview" && (
          <>
            <div className="ws-panel-title">
              <Monitor size={17} />
              <h2>应用预览</h2>
              {preview && (
                <button className="ws-link" onClick={() => setPreview(null)}>
                  退出历史预览
                </button>
              )}
            </div>
            {visible ? (
              <LiveFrame html={visible} projectId={previewScope} />
            ) : (
              <Empty icon={Monitor} heading="等待第一版网页" body={status} />
            )}
          </>
        )}
        {tool === "code" && !comparing && (
          <>
            {current ? (
              <div className="ws-code-view">
                <div className="ws-panel-title">
                  <FileCode2 size={16} />
                  <h2>index.html</h2>
                  <button
                    className="ws-link"
                    onClick={() =>
                      void action(async () => {
                        const { downloadSource } = await import("./source-archive");
                        downloadSource(code, title + "-" + data.thread.title);
                      })
                    }
                  >
                    <Download size={14} />
                    下载源码
                  </button>
                </div>
                <textarea
                  aria-label="网页源码"
                  spellCheck={false}
                  value={code}
                  onChange={(e) => setEditor({ base: editor?.base ?? version, text: e.target.value })}
                />
                <div className="ws-code-actions">
                  <button className="ws-outlined" disabled={busy || !editor} onClick={() => setEditor(null)}>
                    取消编辑
                  </button>
                  <button
                    className="ws-primary"
                    disabled={!editor || busy}
                    onClick={() => void action(() => saveSource(code, editor?.base ?? null))}
                  >
                    <Save size={14} />
                    保存新版本
                  </button>
                </div>
              </div>
            ) : (
              <Empty
                icon={FileCode2}
                heading="这个项目还没有代码"
                body="先描述网页需求。生成后，你可以在这里查看、编辑和下载源码。"
              />
            )}
          </>
        )}
        {tool === "publish" && !comparing && (
          <div className="ws-pane">
            <h2>发布</h2>
            <p>先在浏览器中试跑这一版，满意后发布到作品链接。</p>
            <h4>已发布版本</h4>
            <div className="ws-inset">
              <h3>{data.publication ? "网页已发布" : "还没有发布过"}</h3>
              {data.publication ? (
                <>
                  <p>{new Date(data.publication.publishedAt).toLocaleString("zh-CN")}</p>
                  <div className="ws-buttons">
                    <a className="ws-outlined" href={link} target="_blank" rel="noreferrer">
                      打开作品 <ExternalLink size={13} />
                    </a>
                    <button
                      className="ws-outlined"
                      onClick={() =>
                        void action(async () => {
                          await navigator.clipboard.writeText(location.origin + link);
                          setNotice("作品链接已复制。");
                        })
                      }
                    >
                      <Copy size={13} />
                      复制链接
                    </button>
                  </div>
                </>
              ) : (
                <p>发布后，这里会出现一个固定的作品地址。</p>
              )}
            </div>
            <h4>试跑</h4>
            <div className="ws-inset">
              <h3>
                {!version ? "等待第一个版本" : tested === version ? "当前版本已试跑" : "当前版本可以试跑"}
              </h3>
              <p>试跑会打开真实网页。发布后，原作品链接会显示这一版。</p>
              <div className="ws-buttons">
                <button
                  className="ws-outlined"
                  disabled={!version || busy || testing}
                  onClick={() => runTrial(false)}
                >
                  只试跑
                </button>
                <button
                  className="ws-primary"
                  disabled={!version || busy || testing}
                  onClick={() => runTrial(true)}
                >
                  <Rocket size={14} />
                  {testing ? "试跑中…" : data.publication ? "试跑并重新发布" : "试跑并发布"}
                </button>
              </div>
            </div>
            {tested === version && version && data.source && (
              <div className="ws-trial-result">
                <LiveFrame html={data.source} projectId={previewScope} />
              </div>
            )}
          </div>
        )}
        {trial && <TrialFrame html={trial.html} onResult={trialDone} />}
        {tool === "history" && !comparing && (
          <div className="ws-pane">
            <h2>版本历史</h2>
            <p>每轮产生新源码时都会保存一份。可以先预览，再恢复为新版本。</p>
            {!data.versions.length ? (
              <Empty icon={Clock3} heading="还没有版本" body="第一版完成后会出现在这里。" />
            ) : (
              data.versions.map((v, i) => (
                <div className="ws-inset ws-version" key={v.id}>
                  <div>
                    <strong>
                      V{data.versions.length - i} · {v.label}
                    </strong>
                    <small>
                      {new Date(v.createdAt).toLocaleString("zh-CN")}
                      {v.id === version ? " · 当前草稿" : v.detached ? " · 冲突保留稿" : ""}
                      {data.publication?.versionId === v.id ? " · 已发布" : ""}
                    </small>
                  </div>
                  <div className="ws-buttons">
                    <button
                      className="ws-outlined"
                      onClick={() =>
                        void action(async () => {
                          const saved = await snapshot(v.id);
                          if (saved.source) {
                            setPreview({ id: v.id, html: saved.source });
                            setTool("preview");
                          }
                        })
                      }
                    >
                      预览
                    </button>
                    <button className="ws-outlined" disabled={busy}
                      onClick={() => void action(async () => {
                        const saved = await snapshot(v.id);
                        if (!saved.source) throw new RequestError("找不到这个版本的源码。", 404);
                        const {downloadSource} = await import("./source-archive");
                        downloadSource(saved.source, "V" + (data.versions.length - i) + "-" + title + "-" + data.thread.title);
                      })}>
                      <Download size={13}/>下载此版源码
                    </button>
                    <button className="ws-outlined" onClick={() => onBranch(v.id)}>从此版新建对话</button>
                    {v.id !== version && (
                      <button className="ws-outlined" disabled={busy}
                        onClick={() => void action(() => v.detached ? reviewVersion(v.id, data) : restore(v.id, version || null))}>
                        <RotateCcw size={13}/>{v.detached ? "对比并应用" : "恢复"}
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
        {tool === "activity" && (
          <div className="ws-pane">
            <h2>运行状态</h2>
            <div className="ws-inset">
              <h3>{status}</h3>
              <p>在工作台对话区发送需求、切换模型或取消任务。每轮调用的用量会显示在下方。</p>
              {harnessReady && (
                <><p>原生会话可查看消息和实时生成进度。</p>
                  <button className="ws-outlined" disabled={busy} onClick={() => void action(onHarness)}>
                    查看原生会话 <ExternalLink size={14} />
                  </button></>
              )}
            </div>
            <UsageRecords projectId={id} threadId={threadId} signedIn={signedIn}/>
          </div>
        )}
        {tool === "settings" && (
          <div className="ws-pane">
            <h2>会话设置</h2>
            <p>管理当前生成服务和聊天区的显示方式。</p>
            <h4>对话</h4>
            <div className="ws-inset">
              <h3>模型</h3>
              <p>{group?.name} · {modelName}</p><p>在对话输入框下方选择下一轮模型。已经发送的需求继续使用当时的选择。</p>
              <a className="ws-link" href={keySettingsLink(model.provider)} target="_blank" rel="noreferrer">
                管理自己的 API Key <ExternalLink size={13} />
              </a>
            </div>
            <h4>显示</h4>
            <div className="ws-inset">
              <h3>输入框大小</h3>
              <div className="ws-tabs">
                {["紧凑", "标准", "宽松"].map((v) => (
                  <button key={v} aria-pressed={size === v} onClick={() => setSize(v)}>
                    {size === v && <Check size={12} />} {v}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
      <nav className="ws-rail" aria-label="项目面板">
        {tools.map(([t,label,Icon]) => button(t,label,Icon))}
      </nav>
    </section>
  );
}
