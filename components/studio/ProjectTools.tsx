"use client";
import { useMemo, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  Check,
  Clock3,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FolderSync,
  History,
  Monitor,
  PanelRightClose,
  PanelRightOpen,
  Rocket,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Store,
  Terminal,
} from "lucide-react";
import { api, errorText, RequestError } from "@/lib/browser-api";
import { modelGroups, type ModelSelection } from "@/lib/models";
import { keySettingsLink } from "@/lib/destination";
import { UsageRecords } from "./UsageRecords";
import { bundleDataAccess, normalizeBundle, readBundleManifest, type WebBundle } from "@/shared/web-bundle.mjs";
import { AppFrame, TrialFrame, type TrialFailure } from "./AppFrame";
import { SandboxCodePane, SandboxPreviewPane, SandboxPublishPane, SandboxTerminalPane } from "./SandboxTools";
import { SandboxLocalSyncPane } from "./SandboxLocalSyncPane";
import { threadQuery, useTabDraft, type Versions } from "./thread-state";
import { useVersionPreview } from "./useVersionPreview";

export type Tool = "preview" | "publish" | "code" | "terminal" | "sync" | "activity" | "history" | "settings";
const tools = [
  ["preview", "应用预览", Monitor],
  ["code", "源码", Code2],
  ["terminal", "终端日志", Terminal],
  ["sync", "本地与协同", FolderSync],
  ["publish", "发布赚钱", Rocket],
  ["history", "版本历史", History],
  ["activity", "运行状态", Activity],
  ["settings", "会话设置", SlidersHorizontal],
] as const;

type Review = {
  kind: "publication" | "source" | "restore";
  mine: string; mineId: string; other: string | null; otherId: string | null; retainedVersionId?: string;
  mineBundle?: WebBundle | null; otherBundle?: WebBundle | null;
};
type EditorDraft = {base: string; text: string; bundle?: WebBundle | null};

function checkedBundle(bundle: WebBundle) {
  try { return normalizeBundle({...bundle, runtime: readBundleManifest(bundle.files["lengchuang.json"]).runtime}); }
  catch (error) { throw new RequestError(error instanceof Error ? error.message : "全栈源码包格式无效。", 400); }
}

function runtimeLabel(bundle: WebBundle) {
  if (bundle.runtime === "static") return "静态多文件应用";
  return (bundle.runtime === "python" ? "Python" : "Node.js") + " 后端 · " +
    (bundleDataAccess(bundle) === "shared" ? "访客共享业务数据" : "每位访客有独立数据");
}

function SourceFiles({bundle, selected, change}: {bundle: WebBundle; selected: string; change: (name: string) => void}) {
  return <select aria-label="源码文件" className="ws-source-file" value={selected} onChange={e => change(e.target.value)}>
    {["index.html", ...Object.keys(bundle.files).filter(name => name !== "index.html").sort()].map(name => <option key={name}>{name}</option>)}
  </select>;
}

function ConflictReview({review, busy, keep, apply, backendFor}: {review: Review; busy: boolean; keep: () => void; apply: () => void;
  backendFor: (version: string, bundle?: WebBundle | null) => string | undefined}) {
  const [view, setView] = useState<"mine" | "other">("mine");
  const [file, setFile] = useState("index.html");
  const published = review.kind === "publication";
  const mine = review.kind === "restore" ? "所选版本" : "我的草稿";
  const other = published ? "线上版本" : "当前对话版本";
  const source = view === "mine" ? review.mine : review.other;
  const bundle = view === "mine" ? review.mineBundle : review.otherBundle;
  const version = view === "mine" ? review.retainedVersionId ?? review.mineId : review.otherId;
  const selectedFile = bundle && Object.hasOwn(bundle.files, file) ? file : "index.html";
  return <div className="ws-pane ws-review" role="region" aria-label="版本对比">
    <h2>{published ? "线上版本已更新" : "对比草稿"}</h2>
    <p>{published ? "另一次发布更新了作品链接。可以保留这份草稿，也可以比较后用它更新线上作品。"
      : review.retainedVersionId ? "服务器已将这份草稿保存在版本历史。可以随时查看、下载，或应用为新的对话版本。"
      : "这两份修改都已保留。应用所选草稿后，当前对话会多一个版本。"}</p>
    <div className="ws-tabs" aria-label="选择预览版本">
      <button aria-pressed={view === "mine"} onClick={() => setView("mine")}>预览{mine}</button>
      <button aria-pressed={view === "other"} disabled={!review.other} onClick={() => setView("other")}>预览{other}</button>
    </div>
    {source && <AppFrame key={view} title={view === "mine" ? mine : other} className="ws-compare-frame" html={source}
      backend={version ? backendFor(version, bundle) : undefined}/>}
    {bundle && <details className="ws-source-details"><summary>比较源码文件</summary>
      <SourceFiles bundle={bundle} selected={selectedFile} change={setFile}/>
      <pre tabIndex={0}>{bundle.files[selectedFile]}</pre></details>}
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
  previewVersion,
  setPreviewVersion,
  expanded,
  onSelect,
  onCollapse,
  backButton,
  divider,
  data,
  load,
  live,
  status,
  pending,
  size,
  setSize,
  model,
  signedIn,
  sandboxMode,
  appKind = "web",
  sandboxPreviewUrl,
  onSandboxPreviewUrl,
  sandboxRefreshKey,
  focusFile,
  onFilesUpdated,
  onOpenAgentHub,
}: {
  id: string;
  threadId: string;
  onBranch: (version: string) => void;
  title: string;
  tool: Tool | null;
  setTool: (v: Tool) => void;
  previewVersion: string | null;
  setPreviewVersion: (v: string | null) => void;
  expanded: boolean;
  onSelect: (v: Tool) => void;
  onCollapse: () => void;
  backButton: RefObject<HTMLButtonElement | null>;
  divider: ReactNode;
  data: Versions;
  load: () => Promise<Versions>;
  live: string | null;
  status: string;
  pending: boolean;
  size: string;
  setSize: (v: string) => void;
  model: ModelSelection;
  signedIn: boolean;
  sandboxMode?: boolean;
  appKind?: "web" | "miniprogram";
  sandboxPreviewUrl?: string | null;
  onSandboxPreviewUrl?: (url: string | null) => void;
  sandboxRefreshKey?: number;
  focusFile?: string | null;
  onFilesUpdated?: () => void;
  onOpenAgentHub?: () => void;
}) {
  const [review, setReview] = useState<Review | null>(null);
  const [file, setFile] = useState("index.html");
  const [editorText, writeEditor] = useTabDraft("lc:workspace:" + id + ":" + threadId + ":source");
  const editor = useMemo(() => {
    try { const item = JSON.parse(editorText); return typeof item?.base === "string" && typeof item.text === "string" ? item as EditorDraft : null; }
    catch { return null; }
  }, [editorText]);
  function setEditor(next: EditorDraft | null) { writeEditor(next ? JSON.stringify(next) : ""); }
  const [tested, setTested] = useState(""),
    [testing, setTesting] = useState(false),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [failed, setFailed] = useState(false);
  const [trial, setTrial] = useState<{ html: string; version: string; backend?: string; publish: boolean; publishedBase: string | null } | null>(null);
  const path = "/api/projects/" + encodeURIComponent(id) + "/versions";
  const endpoint = path + threadQuery(threadId);
  const version = data.thread.headVersionId ?? "";
  const previewScope = id === threadId ? id : id + ":" + threadId;
  const storageKey = "lc-preview-app:v1:" + previewScope;
  const backendFor = (version: string, bundle?: WebBundle | null) => version && bundle && bundle.runtime !== "static" ?
    "/api/projects/" + encodeURIComponent(id) + "/backend" + threadQuery(threadId, version) : undefined;
  const draftBackend = backendFor(version, data.bundle);
  const reviewTool: Tool | undefined = review?.kind === "publication" ? "publish" : review?.kind === "restore" ? "history" : review ? "code" : undefined;
  const comparing = tool === reviewTool && review !== null;
  const snapshot = (versionId: string) => api<Versions>(path + threadQuery(threadId, versionId));
  const preview = useVersionPreview(previewVersion ? path + threadQuery(threadId, previewVersion) : null);
  const current = data.source || live;
  // An incomplete live file has no immutable backend of its own. Keep the last runnable workspace version paired.
  const visible = previewVersion ? preview.snapshot?.source : (pending && live && !draftBackend ? live : current);
  const visibleBundle = previewVersion ? preview.snapshot?.bundle : data.bundle;
  const visibleBackend = backendFor(previewVersion ?? version, visibleBundle);
  const previewIndex = data.versions.findIndex(item => item.id === previewVersion);
  const codeHtml = editor?.text ?? current ?? "";
  const codeBundle = editor ? (editor.bundle === undefined && editor.base === version && data.bundle
    ? {...data.bundle, files: {...data.bundle.files, "index.html": editor.text}} : editor.bundle ?? null) : data.bundle;
  const selectedFile = codeBundle && Object.hasOwn(codeBundle.files, file) ? file : "index.html";
  function editFile(text: string) {
    const base = editor?.base ?? version;
    const bundle = codeBundle ? {...codeBundle, files: {...codeBundle.files, [selectedFile]: text}} : null;
    setEditor({base, text: bundle ? bundle.files["index.html"] : text, bundle});
  }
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
    if (expanded && tool === t) { onCollapse(); return; }
    if (tool !== t) setNotice("");
    onSelect(t);
  }
  function button(t: Tool, label: string, Icon: typeof Monitor) {
    return (
      <button
        key={t}
        type="button"
        title={label}
        aria-label={label}
        aria-controls="ws-tool-panel"
        aria-expanded={expanded && tool === t}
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
      setReview({kind: "publication", mine: fresh.source, mineId: selected, mineBundle: fresh.bundle,
        other: published?.source ?? null, otherId: online, otherBundle: published?.bundle});
      setTool("publish"); return;
    }
    setReview(null); await load();
    setNotice("已发布，可以打开或复制作品链接。");
  }
  async function saveSource(text: string, base: string | null, bundle?: WebBundle | null, retainedVersionId?: string) {
    try {
      await api(endpoint, retainedVersionId ? {action: "restore", version: retainedVersionId, base} :
        {action: "save", html: bundle?.files["index.html"] ?? text, base, ...(bundle && {bundle: checkedBundle(bundle)})});
    }
    catch (e) {
      if (!(e instanceof RequestError) || e.status !== 409) throw e;
      const fresh = await load();
      if ((fresh.thread.headVersionId ?? "") === (base ?? "")) throw e;
      // A retained version has both the exact editable files and its runnable HTML.
      const retained = e.retainedVersionId ? await snapshot(e.retainedVersionId) : null;
      const artifact = retained?.source ?? (bundle && readBundleManifest(bundle.files["lengchuang.json"]).frontend
        ? (await api<{html: string}>(endpoint, {action: "compile", bundle})).html : text);
      setReview({kind: "source", mine: artifact, mineId: "", mineBundle: retained?.bundle ?? bundle, other: fresh.source, otherId: fresh.thread.headVersionId,
        otherBundle: fresh.bundle, retainedVersionId: e.retainedVersionId});
      return;
    }
    setEditor(null); setPreviewVersion(null); setReview(null); await load(); setNotice("源码已保存为新版本。");
  }
  async function reviewVersion(id: string, fresh: Versions, retainedVersionId?: string) {
    const selected = await snapshot(id);
    if (!selected.source) throw new RequestError("找不到这份草稿，请刷新版本历史。", 404);
    setReview({kind: "restore", mine: selected.source, mineId: id, mineBundle: selected.bundle, other: fresh.source,
      otherId: fresh.thread.headVersionId, otherBundle: fresh.bundle, retainedVersionId});
  }
  async function restore(id: string, base: string | null) {
    try { await api(endpoint, {action: "restore", version: id, base}); }
    catch (e) {
      if (!(e instanceof RequestError) || e.status !== 409) throw e;
      const fresh = await load();
      if (fresh.thread.headVersionId === base) throw e;
      await reviewVersion(id, fresh, e.retainedVersionId); return;
    }
    setPreviewVersion(null); setReview(null); await load(); setNotice("已恢复为新版本。重新发布后，作品链接会显示这一版。");
  }
  async function applyReview() {
    if (!review) return;
    if (review.kind === "publication") await publish(review.mineId, review.otherId, true);
    else if (review.kind === "source") await saveSource(review.mine, review.otherId, review.mineBundle, review.retainedVersionId);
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
    setTested("");
    setTesting(true);
    setTrial({ html: data.source, version, backend: draftBackend, publish: withPublish, publishedBase: data.publication?.versionId ?? null });
  }
  function trialDone(passed: boolean, reason?: TrialFailure) {
    const result = trial;
    if (!result) return;
    setTrial(null);
    setTesting(false);
    if (!passed) {
      setFailed(true);
      setNotice(reason === "forms-blocked" ? "试跑未通过。浏览器阻止了表单提交，作品的保存按钮可能无法使用。" :
        result.backend ? "试跑未通过。请在预览中检查页面和后端响应，然后重试。" : "试跑时页面空白、出现脚本错误或加载超时。请在预览中检查并修改后重试。");
      return;
    }
    setTested(result.version);
    if (result.publish) void action(() => publish(result.version, result.publishedBase));
    else setNotice(result.backend ? "试跑完成，页面和草稿后端都已响应。" : "试跑完成，网页已在浏览器中加载。");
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
      {divider}
      <div id="ws-tool-panel" className={"ws-tool-body tool-" + (tool ?? "closed")} hidden={!expanded}>
        <button ref={backButton} onClick={onCollapse} className="ws-back-chat">
          返回项目对话
        </button>
        {notice && (
          <p className={failed ? "ws-error" : "ws-success"} role="status">
            {notice}
          </p>
        )}
        {comparing && <ConflictReview key={review.kind + review.mineId + review.otherId} review={review} busy={busy} backendFor={backendFor}
          keep={() => { setReview(null); setNotice("草稿已保留。"); }} apply={() => void action(applyReview)}/>}
        {tool === "preview" && (
          <>
            <div className="ws-panel-title">
              <Monitor size={17} />
              <h2>应用预览</h2>
              {sandboxMode && !previewVersion && <small className="ws-runtime">Docker 全栈沙箱 · 实时热更新</small>}
              {previewIndex >= 0 && <small className="ws-preview-version">V{data.versions.length - previewIndex}</small>}
              {!sandboxMode && visibleBundle && <small className="ws-runtime">{runtimeLabel(visibleBundle)}</small>}
              {previewVersion && (
                <button className="ws-link" onClick={() => setPreviewVersion(null)}>
                  退出历史预览
                </button>
              )}
              {!previewVersion && (
                <button
                  type="button"
                  className="ws-earn-cta ws-earn-cta-panel"
                  onClick={() => onSelect("publish")}
                  title="将当前应用发布到应用广场，自定义价格赚钱（默认 ¥9.9）"
                >
                  <Store size={13} aria-hidden="true" />
                  <span>发布到应用广场赚钱</span>
                </button>
              )}
            </div>
            {(sandboxMode || sandboxPreviewUrl) && !previewVersion ? (
              <SandboxPreviewPane
                projectId={id}
                threadId={threadId}
                previewUrl={sandboxPreviewUrl ?? null}
                onUrlChange={(url) => onSandboxPreviewUrl?.(url)}
                refreshKey={sandboxRefreshKey}
                appKind={appKind}
              />
            ) : visible ? (
              <AppFrame html={visible} storageKey={storageKey} backend={visibleBackend} />
            ) : previewVersion ? (
              <div className="ws-empty">
                {preview.error ? <><p role="alert">{preview.error}</p>
                  <button type="button" className="ws-outlined" onClick={preview.retry}>重新加载此版</button></>
                  : <p role="status">正在读取此版本…</p>}
              </div>
            ) : (
              <Empty icon={Monitor} heading="等待第一版网页" body={status} />
            )}
          </>
        )}
        {tool === "terminal" && !comparing && (
          <SandboxTerminalPane projectId={id} threadId={threadId} />
        )}
        {tool === "sync" && !comparing && (
          <>
            <div className="ws-panel-title">
              <FolderSync size={17} />
              <h2>本地与协同</h2>
              <small className="ws-runtime">双向同步 · MCP 共享记忆</small>
            </div>
            <SandboxLocalSyncPane
              projectId={id}
              projectTitle={title}
              threadId={threadId}
              onFilesUpdated={onFilesUpdated}
              onOpenAgentHub={onOpenAgentHub}
            />
          </>
        )}
        {tool === "code" && !comparing && (
          <>
            {sandboxMode || sandboxPreviewUrl ? (
              <SandboxCodePane projectId={id} threadId={threadId} focusFile={focusFile} />
            ) : current ? (
              <div className="ws-code-view">
                <div className="ws-panel-title">
                  <FileCode2 size={16} />
                  {codeBundle ? <SourceFiles bundle={codeBundle} selected={selectedFile} change={setFile}/> : <h2>index.html</h2>}
                  <button
                    className="ws-link"
                    onClick={() =>
                      void action(async () => {
                        const { downloadSource } = await import("./source-archive");
                        const bundle = codeBundle && checkedBundle(codeBundle);
                        const html = editor && bundle && readBundleManifest(bundle.files["lengchuang.json"]).frontend
                          ? (await api<{html: string}>(endpoint, {action: "compile", bundle})).html : codeHtml;
                        downloadSource(html, title + "-" + data.thread.title, bundle);
                      })
                    }
                  >
                    <Download size={14} />
                    下载源码
                  </button>
                </div>
                <textarea
                  aria-label={codeBundle ? "文件源码" : "网页源码"}
                  spellCheck={false}
                  value={codeBundle?.files[selectedFile] ?? codeHtml}
                  onChange={(e) => editFile(e.target.value)}
                />
                <div className="ws-code-actions">
                  <button className="ws-outlined" disabled={busy || !editor} onClick={() => setEditor(null)}>
                    取消编辑
                  </button>
                  <button
                    className="ws-primary"
                    disabled={!editor || busy}
                    onClick={() => void action(() => saveSource(codeHtml, editor?.base ?? null, codeBundle))}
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
          sandboxMode || sandboxPreviewUrl ? (
            <SandboxPublishPane
              projectId={id}
              threadId={threadId}
              projectTitle={title}
              appKind={appKind}
              publication={data.publication}
              onPublished={load}
            />
          ) : (
          <div className="ws-pane">
            <h2>发布</h2>
            <p>{data.bundle ? runtimeLabel(data.bundle) : "先在浏览器中试跑这一版，满意后发布到作品链接。"}</p>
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
              <p>试跑会加载网页，用空白测试表单检查浏览器能否提交{draftBackend && "，并检查草稿后端是否响应"}。如果作品可以保存数据，请在“应用预览”中用测试数据保存一次，刷新后核对结果。</p>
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
            {tested === version && version && data.source && (draftBackend ? (
              <button className="ws-outlined" disabled={busy || testing} onClick={() => { setPreviewVersion(null); switchTool("preview"); }}>打开草稿预览</button>
            ) : (
              <div className="ws-trial-result">
                <AppFrame html={data.source} storageKey={storageKey} />
              </div>
            ))}
          </div>
          )
        )}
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
                      onClick={() => { setPreviewVersion(v.id); setTool("preview"); }}
                    >
                      预览
                    </button>
                    <button className="ws-outlined" disabled={busy}
                      onClick={() => void action(async () => {
                        const saved = await snapshot(v.id);
                        if (!saved.source) throw new RequestError("找不到这个版本的源码。", 404);
                        const {downloadSource} = await import("./source-archive");
                        downloadSource(saved.source, "V" + (data.versions.length - i) + "-" + title + "-" + data.thread.title, saved.bundle);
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
        <button type="button" className="ws-rail-toggle" aria-controls="ws-tool-panel" aria-expanded={expanded}
          aria-label={expanded ? "收起工具面板" : "展开工具面板"} title={expanded ? "收起工具面板" : "展开工具面板"}
          onClick={() => expanded ? onCollapse() : onSelect(tool ?? "preview")}>
          {expanded ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}
        </button>
        {tools.map(([t,label,Icon]) => button(t,label,Icon))}
      </nav>
      {trial && createPortal(<TrialFrame html={trial.html} backend={trial.backend} onResult={trialDone} />, document.body)}
    </section>
  );
}
