"use client";

import { Check, ChevronDown, Cpu, RotateCcw, Sparkles, Zap } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type RefObject } from "react";
import { api } from "@/lib/browser-api";
import ClaudeIcon from "@lobehub/icons/es/Claude/components/Color";
import DeepSeekIcon from "@lobehub/icons/es/DeepSeek/components/Color";
import DoubaoIcon from "@lobehub/icons/es/Doubao/components/Color";
import GeminiIcon from "@lobehub/icons/es/Gemini/components/Color";
import GrokIcon from "@lobehub/icons/es/Grok/components/Mono";
import KimiIcon from "@lobehub/icons/es/Kimi/components/Color";
import MetaIcon from "@lobehub/icons/es/Meta/components/Color";
import MinimaxIcon from "@lobehub/icons/es/Minimax/components/Color";
import MistralIcon from "@lobehub/icons/es/Mistral/components/Color";
import OpenAIIcon from "@lobehub/icons/es/OpenAI/components/Mono";
import OpenRouterIcon from "@lobehub/icons/es/OpenRouter/components/Mono";
import QwenIcon from "@lobehub/icons/es/Qwen/components/Color";
import SiliconCloudIcon from "@lobehub/icons/es/SiliconCloud/components/Color";
import ZhipuIcon from "@lobehub/icons/es/Zhipu/components/Color";
import { AUTO_MODEL_SELECTION, defaultEffort, defaultSelection, effortOptions, isAutoSelection, isValidProviderId, launchGroups, validLaunchSelection, type ModelSelection, type Provider, type ReasoningEffort } from "@/lib/models";

type CatalogModelItem = {
  id: string;
  name: string;
  icon?: string | null;
  description?: string | null;
  effortOptions?: ReasoningEffort[];
  defaultEffort?: ReasoningEffort;
  minTier?: "free" | "vip" | "pro";
};
type CatalogGroup = {
  provider: Provider;
  name: string;
  models: CatalogModelItem[];
  keySource?: "personal" | "platform" | null;
};
type Catalog = { groups: CatalogGroup[]; default: ModelSelection };
export type ModelCatalog = ReturnType<typeof useModelCatalog>;
const initialCatalog: Catalog = {
  groups: launchGroups,
  default: { ...defaultSelection, reasoningEffort: defaultEffort(defaultSelection.provider, defaultSelection.model) },
};

export function useModelCatalog() {
  const [catalog, setCatalog] = useState(initialCatalog);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    function refresh() {
      api<Catalog>("/api/models").then(result => {
        if (!result.groups?.length || cancelled) return;
        const groups = result.groups.map(group => ({
          ...group,
          models: group.models.filter(model =>
            isValidProviderId(group.provider) && typeof model.id === "string" && model.id.trim().length > 0 &&
            (Boolean(model.effortOptions?.length) || validLaunchSelection(group.provider, model.id)),
          ),
        })).filter(group => group.models.length);
        if (!groups.length) return;
        const preferred = result.default && isValidProviderId(result.default.provider)
          ? {
              provider: result.default.provider,
              model: result.default.model,
              reasoningEffort: result.default.reasoningEffort ?? defaultEffort(result.default.provider, result.default.model),
            }
          : null;
        setCatalog({ groups, default: preferred ?? initialCatalog.default });
        setFailed(false);
      }).catch(() => { if (!cancelled) setFailed(true); });
    }
    refresh();
    window.addEventListener("focus", refresh);
    return () => { cancelled = true; window.removeEventListener("focus", refresh); };
  }, []);
  return { ...catalog, failed };
}

export function readModelChoice(value: string, catalog?: { groups: CatalogGroup[] }): ModelSelection | null {
  const [provider, model, effort] = value.split(":");
  if (provider === "auto" || model === "auto") {
    return AUTO_MODEL_SELECTION;
  }
  if (!isValidProviderId(provider) || !model?.trim()) return null;
  const matched = catalog?.groups.find(g => g.provider === provider)?.models.find(m => m.id === model);
  if (catalog && !matched && !validLaunchSelection(provider, model)) return null;
  const options = matched?.effortOptions?.length ? matched.effortOptions : effortOptions(provider, model);
  const fallbackEffort = matched?.defaultEffort ?? defaultEffort(provider, model);
  const reasoningEffort = options.find(option => option === effort) ?? fallbackEffort;
  return { provider, model, reasoningEffort };
}

export function encodeModelChoice(selection: ModelSelection) {
  if (isAutoSelection(selection)) return "auto:auto";
  return [selection.provider, selection.model, selection.reasoningEffort ?? defaultEffort(selection.provider, selection.model)].join(":");
}

function isSafeImageIconUrl(icon: string): boolean {
  return /^(https?:\/\/|\/|data:image\/)/i.test(icon);
}

function normalizeIconPreset(raw: string): string {
  const key = raw.trim().toLowerCase();
  if (!key || key === "auto") return "";
  if (key === "moonshot" || key === "moonshotai" || key === "kimi") return "kimi";
  if (key === "deepseek") return "deepseek";
  if (key === "zhipu" || key === "glm" || key === "chatglm" || key === "bigmodel") return "zhipu";
  if (key === "openai" || key === "gpt" || key === "chatgpt") return "openai";
  if (key === "claude" || key === "anthropic") return "claude";
  if (key === "gemini" || key === "google") return "gemini";
  if (key === "qwen" || key === "alibaba" || key === "dashscope" || key === "tongyi") return "qwen";
  if (key === "doubao" || key === "volcengine" || key === "ark" || key === "bytedance") return "doubao";
  if (key === "minimax") return "minimax";
  if (key === "grok" || key === "xai") return "grok";
  if (key === "meta" || key === "llama") return "meta";
  if (key === "mistral") return "mistral";
  if (key === "openrouter") return "openrouter";
  if (key === "siliconcloud" || key === "siliconflow") return "siliconcloud";
  if (key === "cpu" || key === "default") return "cpu";
  return key;
}

function inferModelIconPreset(provider: string, modelId?: string): string {
  const m = (modelId || "").toLowerCase();
  const p = (provider || "").toLowerCase();
  if (/deepseek/.test(m)) return "deepseek";
  if (/kimi|moonshot/.test(m)) return "kimi";
  if (/glm|chatglm|zhipu/.test(m)) return "zhipu";
  if (/claude/.test(m)) return "claude";
  if (/gemini/.test(m)) return "gemini";
  if (/qwen|qwq/.test(m)) return "qwen";
  if (/doubao|seed/.test(m)) return "doubao";
  if (/minimax|abab/.test(m)) return "minimax";
  if (/grok/.test(m)) return "grok";
  if (/llama/.test(m)) return "meta";
  if (/mistral|mixtral|codestral/.test(m)) return "mistral";
  if (/(^|[/:_-])(gpt|o1|o3|o4|chatgpt)/.test(m)) return "openai";
  return normalizeIconPreset(p) || "cpu";
}

function ModelIcon({ provider, modelId, icon }: { provider: Provider; modelId?: string; icon?: string | null }) {
  if (provider === "auto" || modelId === "auto") {
    return <Sparkles className="model-icon" size={16} aria-hidden="true" style={{ color: "var(--w-accent, #6366f1)" }} />;
  }
  const cleanIcon = typeof icon === "string" ? icon.trim() : "";
  if (cleanIcon && isSafeImageIconUrl(cleanIcon)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        className="model-icon"
        src={cleanIcon}
        alt=""
        width={17}
        height={17}
        aria-hidden="true"
        style={{ width: 17, height: 17, borderRadius: 4, objectFit: "contain", flexShrink: 0 }}
      />
    );
  }
  const preset = normalizeIconPreset(cleanIcon) || inferModelIconPreset(provider, modelId);
  switch (preset) {
    case "deepseek": return <DeepSeekIcon className="model-icon" size={17} aria-hidden="true" />;
    case "kimi": return <KimiIcon className="model-icon" size={17} aria-hidden="true" />;
    case "zhipu": return <ZhipuIcon className="model-icon" size={17} aria-hidden="true" />;
    case "openai": return <OpenAIIcon className="model-icon" size={16} aria-hidden="true" />;
    case "claude": return <ClaudeIcon className="model-icon" size={17} aria-hidden="true" />;
    case "gemini": return <GeminiIcon className="model-icon" size={17} aria-hidden="true" />;
    case "qwen": return <QwenIcon className="model-icon" size={17} aria-hidden="true" />;
    case "doubao": return <DoubaoIcon className="model-icon" size={17} aria-hidden="true" />;
    case "minimax": return <MinimaxIcon className="model-icon" size={17} aria-hidden="true" />;
    case "grok": return <GrokIcon className="model-icon" size={16} aria-hidden="true" />;
    case "meta": return <MetaIcon className="model-icon" size={17} aria-hidden="true" />;
    case "mistral": return <MistralIcon className="model-icon" size={17} aria-hidden="true" />;
    case "openrouter": return <OpenRouterIcon className="model-icon" size={16} aria-hidden="true" />;
    case "siliconcloud": return <SiliconCloudIcon className="model-icon" size={17} aria-hidden="true" />;
    default: return <Cpu className="model-icon" size={16} aria-hidden="true" />;
  }
}

function sourceLabel(source: CatalogGroup["keySource"]) {
  if (source === "platform") return "棱创AI平台";
  if (source === null) return "平台暂不可用";
  return "棱创AI平台";
}

// The server-rendered select also serves browsers without top-layer popovers.
const subscribeToBrowser = () => () => {};
const canUseMenu = () => typeof HTMLElement.prototype.showPopover === "function";
const nativeOnServer = () => false;

function placeMenu(trigger: HTMLButtonElement, menu: HTMLDivElement, preferredWidth = 266) {
  const anchor = trigger.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const width = viewport?.width ?? document.documentElement.clientWidth;
  const height = viewport?.height ?? window.innerHeight;
  const edge = 10;
  const gap = 6;
  menu.style.width = Math.min(preferredWidth, width - edge * 2) + "px";
  const below = top + height - anchor.bottom - gap - edge;
  const above = anchor.top - gap - top - edge;
  const desiredHeight = Math.min(384, menu.scrollHeight + menu.offsetHeight - menu.clientHeight);
  const opensUp = below < desiredHeight && above > below;
  menu.style.maxHeight = Math.max(0, Math.min(384, opensUp ? above : below)) + "px";
  menu.style.left = Math.max(left + edge, Math.min(anchor.left, left + width - edge - menu.offsetWidth)) + "px";
  const menuTop = opensUp ? anchor.top - gap - menu.offsetHeight : anchor.bottom + gap;
  menu.style.top = Math.max(top + edge, Math.min(menuTop, top + height - edge - menu.offsetHeight)) + "px";
}

function useAnchoredMenu(open: boolean, trigger: RefObject<HTMLButtonElement | null>, menu: RefObject<HTMLDivElement | null>,
  dismiss: () => void, width = 266, focus?: RefObject<HTMLInputElement | null>, observeTriggerSize = true) {
  useLayoutEffect(() => {
    const button = trigger.current;
    const list = menu.current;
    if (!open || !button || !list) return;
    list.showPopover();
    const reposition = () => placeMenu(button, list, width);
    reposition();
    focus?.current?.focus({ preventScroll: true });
    const dismissOutside = (event: Event) => {
      if (event.target instanceof Node && !list.contains(event.target) && !button.contains(event.target)) {
        dismiss();
      }
    };
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        dismiss();
        button.focus({ preventScroll: true });
      }
    };
    const onScroll = (event: Event) => {
      if (event.target !== list) reposition();
    };
    const resize = observeTriggerSize ? new ResizeObserver(reposition) : null;
    resize?.observe(button);
    const visible = new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) dismiss(); });
    visible.observe(button);
    const events = new AbortController();
    const listen = { signal: events.signal };
    const capture = { ...listen, capture: true };
    window.addEventListener("resize", reposition, listen);
    window.addEventListener("blur", dismiss, listen);
    window.visualViewport?.addEventListener("resize", reposition, listen);
    window.visualViewport?.addEventListener("scroll", reposition, listen);
    document.addEventListener("scroll", onScroll, capture);
    document.addEventListener("pointerdown", dismissOutside, capture);
    document.addEventListener("focusin", dismissOutside, capture);
    document.addEventListener("keydown", onEscape, listen);
    return () => {
      resize?.disconnect();
      visible.disconnect();
      events.abort();
    };
  }, [open, trigger, menu, dismiss, width, focus, observeTriggerSize]);
}

const isClient = () => true;

function effortLabel(_provider: Provider, effort: ReasoningEffort) {
  if (effort === "none") return "关闭";
  if (effort === "xhigh") return "Extra High";
  return effort[0].toUpperCase() + effort.slice(1);
}

function effortHint(effort: ReasoningEffort) {
  switch (effort) {
    case "none": return "直接生成 · 最快响应";
    case "low": return "轻度思考 · 迅速出稿";
    case "medium": return "均衡思考 · 日常推荐";
    case "high": return "深度思考 · 复杂架构";
    case "xhigh": return "超高深度 · 严谨推演";
    case "max": return "极致推理 · 攻坚难题";
  }
}

function EffortPicker({ value, modelName, allowedEfforts, fallbackEffort, onChange, enhanced, disabled }: {
  value: ModelSelection;
  modelName: string;
  allowedEfforts?: readonly ReasoningEffort[];
  fallbackEffort?: ReasoningEffort;
  onChange: (selection: ModelSelection) => void;
  enhanced: boolean;
  disabled: boolean;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const staticLevels = effortOptions(value.provider, value.model);
  const levels = allowedEfforts?.length ? allowedEfforts : staticLevels.length ? staticLevels : (["none", "low", "high", "max"] as const);
  const standard = fallbackEffort ?? defaultEffort(value.provider, value.model);
  const effort = levels.find(item => item === value.reasoningEffort) ?? standard;
  const levelIndex = Math.max(0, levels.indexOf(effort));
  const effortPct = levels.length > 1 ? Math.round((levelIndex / (levels.length - 1)) * 100) : 100;

  const close = useCallback(() => setOpen(false), []);
  useAnchoredMenu(open && enhanced && !disabled, trigger, panel, close, 268, slider, false);

  const update = (reasoningEffort: ReasoningEffort) => onChange({ ...value, reasoningEffort });
  if (levels.length < 2) return null;
  if (!enhanced) return <select className="effort-native" aria-label="推理强度"
    value={effort} disabled={disabled} onChange={event => {
      const choice = levels.find(level => level === event.target.value);
      if (choice) update(choice);
    }}>
    {levels.map(level => <option key={level} value={level}>{effortLabel(value.provider, level)}</option>)}
  </select>;
  const effortStyle = { "--effort-pct": `${effortPct}%` } as CSSProperties;
  return <>
    <button type="button" className="effort-trigger" data-effort={effort} ref={trigger} disabled={disabled}
      onClick={() => setOpen(!open)} aria-controls={open ? id : undefined}
      aria-haspopup="dialog" aria-expanded={open} aria-label={"推理强度 · " + effortLabel(value.provider, effort)} title="选择推理强度">
      <Zap size={13} aria-hidden="true" /><span>{effortLabel(value.provider, effort)}</span>
    </button>
    {open && !disabled && <div id={id} ref={panel} popover="manual" className="model-menu effort-panel" data-effort={effort} style={effortStyle} role="dialog" aria-label="选择推理强度">
      <div className="effort-heading">
        <span className="effort-badge-icon" aria-hidden="true"><Zap size={14} /></span>
        <div className="effort-heading-copy">
          <strong>{effortLabel(value.provider, effort)}</strong>
          <small>{effortHint(effort)} · {modelName}</small>
        </div>
        <button type="button" aria-label="恢复默认推理强度" title={"恢复默认 · " + effortLabel(value.provider, standard)} onClick={() => update(standard)}>
          <RotateCcw size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="effort-slider-wrap">
        <input ref={slider} className="effort-slider" type="range" aria-label="推理强度" aria-valuetext={effortLabel(value.provider, effort)}
          min={0} max={levels.length - 1} step={1} value={levelIndex}
          onChange={event => update(levels[event.currentTarget.valueAsNumber])} />
      </div>
      <div className="effort-ticks" aria-hidden="true">
        {levels.map((level, idx) => (
          <button
            key={level}
            type="button"
            tabIndex={-1}
            className={"effort-tick" + (idx === levelIndex ? " is-active" : idx < levelIndex ? " is-passed" : "")}
            onClick={() => update(level)}
          >
            <i />
            <span>{effortLabel(value.provider, level)}</span>
          </button>
        ))}
      </div>
    </div>}
  </>;
}

export function ModelPicker({ catalog, value, onChange, label = "生成模型", native = false, disabled = false }: {
  catalog: ReturnType<typeof useModelCatalog>;
  value: ModelSelection;
  onChange: (selection: ModelSelection) => void;
  label?: string;
  native?: boolean;
  disabled?: boolean;
}) {
  const hydrated = useSyncExternalStore(subscribeToBrowser, isClient, nativeOnServer);
  const enhanced = useSyncExternalStore(subscribeToBrowser, canUseMenu, nativeOnServer);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const search = useRef({ query: "", time: 0 });
  const [active, setActive] = useState<string | null>(null);
  const open = enhanced && !disabled && active !== null;
  const autoOption = {
    provider: "auto" as Provider,
    model: "auto",
    name: "Auto 智能选模型",
    icon: null as string | null,
    code: "auto:auto",
    effortOptions: undefined as ReasoningEffort[] | undefined,
    defaultEffort: "high" as ReasoningEffort,
  };
  const choices = [
    autoOption,
    ...catalog.groups.flatMap(item => item.models.map(model => ({
      provider: item.provider,
      model: model.id,
      name: model.name,
      icon: model.icon ?? null,
      code: item.provider + ":" + model.id,
      effortOptions: model.effortOptions,
      defaultEffort: model.defaultEffort,
    }))),
  ];
  const isAuto = isAutoSelection(value);
  const code = isAuto ? "auto:auto" : value.provider + ":" + value.model;
  const selected = choices.find(choice => choice.code === code) ?? (isAuto ? autoOption : undefined);
  const highlighted = choices.find(choice => choice.code === active) ?? selected ?? choices[0];
  const group = catalog.groups.find(item => item.provider === value.provider);
  const source = isAuto ? "platform" : group?.keySource;
  const status = isAuto ? "智能自动路由" : catalog.failed && source === undefined ? "状态暂不可读" : sourceLabel(source);

  const closeMenu = useCallback(() => setActive(null), []);
  useAnchoredMenu(open, trigger, menu, closeMenu);

  const activeId = open && highlighted ? id + "-" + highlighted.code : undefined;
  useLayoutEffect(() => {
    const list = menu.current;
    const row = activeId && document.getElementById(activeId);
    if (!list || !row) return;
    const bounds = list.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    if (item.top < bounds.top + 6) list.scrollTop += item.top - bounds.top - 6;
    if (item.bottom > bounds.bottom - 6) list.scrollTop += item.bottom - bounds.bottom + 6;
  }, [activeId]);

  function choose(option: (typeof choices)[number]) {
    if (option.code !== code) {
      if (option.code === "auto:auto") {
        onChange(AUTO_MODEL_SELECTION);
      } else {
        onChange({ provider: option.provider, model: option.model, reasoningEffort: option.defaultEffort ?? defaultEffort(option.provider, option.model) });
      }
    }
    setActive(null);
    trigger.current?.focus({ preventScroll: true });
  }

  function handleKeys(event: KeyboardEvent<HTMLElement>) {
    if (!highlighted || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
    const index = choices.indexOf(highlighted);
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        const step = event.key === "ArrowDown" ? 1 : -1;
        const next = open ? Math.max(0, Math.min(choices.length - 1, index + step)) : index;
        setActive(choices[next].code);
        break;
      }
      case "Home":
      case "End":
        setActive(choices[event.key === "Home" ? 0 : choices.length - 1].code);
        break;
      case "Enter":
      case " ":
        if (open) choose(highlighted);
        else setActive(highlighted.code);
        break;
      case "Tab":
        if (open) choose(highlighted);
        return;
      default: {
        if (event.altKey || event.key.length !== 1) return;
        const key = event.key.toLowerCase();
        const query = event.timeStamp - search.current.time < 600 ? search.current.query + key : key;
        search.current = { query, time: event.timeStamp };
        // Repeated letters move through models with the same initial.
        const prefix = [...query].every(letter => letter === key) ? key : query;
        const ordered = [...choices.slice(index + 1), ...choices.slice(0, index + 1)];
        const match = ordered.find(choice => choice.name.toLowerCase().startsWith(prefix));
        if (match) setActive(match.code);
      }
    }
    event.preventDefault();
  }

  return <div className="model-picker" data-key-source={source === null ? "missing" : source ?? "unknown"}>
    <span className="model-native" hidden={enhanced}>
      <ModelIcon provider={value.provider} modelId={value.model} icon={selected?.icon} />
      <select disabled={disabled} aria-label={enhanced ? undefined : label} name={native ? "modelChoice" : undefined}
        value={code} onChange={event => {
          const chosen = readModelChoice(event.target.value);
          if (chosen) onChange(chosen);
        }}>
        <option value="auto:auto">Auto 智能选模型</option>
        {catalog.groups.map(item => <optgroup key={item.provider} label={item.keySource === undefined ? item.name : item.name + " · " + sourceLabel(item.keySource)}>
          {item.models.map(model => <option key={model.id} value={item.provider + ":" + model.id}>{model.name}</option>)}
        </optgroup>)}
      </select>
      <ChevronDown className="model-chevron" size={13} aria-hidden="true" />
    </span>
    {enhanced && <button ref={trigger} type="button" role="combobox" className="model-trigger"
      disabled={disabled} value={code} aria-label={label} aria-describedby={id + "-value " + id + "-status"}
      aria-expanded={open} aria-haspopup="listbox" aria-controls={open ? id : undefined}
      aria-activedescendant={activeId} onKeyDown={handleKeys} onClick={() => {
        trigger.current?.focus({ preventScroll: true });
        setActive(open ? null : selected?.code ?? choices[0]?.code ?? null);
      }}>
      <ModelIcon provider={value.provider} modelId={value.model} icon={selected?.icon} />
      <span className="model-value" id={id + "-value"}>{selected?.name ?? value.model}</span>
      <ChevronDown className="model-chevron" size={13} aria-hidden="true" />
    </button>}
    {open && <div ref={menu} id={id} className="model-menu" popover="manual" role="listbox" aria-label={label} onKeyDown={handleKeys}>
      <div className="model-group" role="group" aria-labelledby={id + "-auto"}>
        <div className="model-group-title" id={id + "-auto"}>
          <strong>智能路由</strong>
          <span>推荐默认</span>
        </div>
        <button
          key={autoOption.code}
          id={id + "-" + autoOption.code}
          className="model-option"
          type="button"
          role="option"
          tabIndex={-1}
          aria-selected={code === autoOption.code}
          data-value={autoOption.code}
          data-active={autoOption === highlighted}
          onPointerMove={event => {
            if (event.pointerType === "mouse") setActive(autoOption.code);
          }}
          onMouseDown={event => event.preventDefault()}
          onClick={() => choose(autoOption)}
        >
          <span className="model-option-label">
            <ModelIcon provider="auto" modelId="auto" />
            <span>
              Auto 智能选模型
              <small style={{ display: "block", fontSize: 10.5, opacity: 0.7, fontWeight: 400 }}>
                根据任务自动匹配最佳模型
              </small>
            </span>
          </span>
          {code === autoOption.code && <Check size={15} aria-hidden="true" />}
        </button>
      </div>
      {catalog.groups.map(item => <div className="model-group" role="group" aria-labelledby={id + "-" + item.provider} key={item.provider}>
        <div className="model-group-title" id={id + "-" + item.provider}>
          <strong>{item.name}</strong>
          {item.keySource !== undefined && <span>{sourceLabel(item.keySource)}</span>}
        </div>
        {choices.filter(choice => choice.provider === item.provider).map(choice => <button
          key={choice.code} id={id + "-" + choice.code} className="model-option" type="button" role="option"
          tabIndex={-1} aria-selected={code === choice.code} data-value={choice.code}
          data-active={choice === highlighted} onPointerMove={event => {
            if (event.pointerType === "mouse") setActive(choice.code);
          }} onMouseDown={event => event.preventDefault()} onClick={() => choose(choice)}>
          <span className="model-option-label"><ModelIcon provider={choice.provider} modelId={choice.model} icon={choice.icon} />{choice.name}</span>
          {code === choice.code && <Check size={15} aria-hidden="true" />}
        </button>)}
      </div>)}
    </div>}
    {hydrated && !isAuto && <EffortPicker key={code} value={value} modelName={selected?.name ?? value.model}
      allowedEfforts={selected?.effortOptions} fallbackEffort={selected?.defaultEffort} onChange={onChange}
      enhanced={enhanced} disabled={disabled} />}
    <span id={id + "-status"} className="model-readiness">{status}</span>
    {native && <><input type="hidden" name="provider" value={value.provider} /><input type="hidden" name="model" value={value.model} />
      <input type="hidden" name="reasoningEffort" value={hydrated ? value.reasoningEffort ?? defaultEffort(value.provider, value.model) : ""} /></>}
  </div>;
}
