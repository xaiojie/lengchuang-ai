"use client";

import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { api } from "@/lib/browser-api";
import DeepSeekIcon from "@lobehub/icons/es/DeepSeek/components/Color";
import OpenAIIcon from "@lobehub/icons/es/OpenAI/components/Mono";
import { defaultSelection, isLaunchProvider, launchGroups, validSelection, type ModelSelection, type Provider } from "@/lib/models";

type CatalogGroup = {
  provider: Provider;
  name: string;
  models: { id: string; name: string }[];
  keySource?: "personal" | "platform" | null;
};
type Catalog = { groups: CatalogGroup[]; default: ModelSelection };
const initialCatalog: Catalog = { groups: launchGroups, default: defaultSelection };

export function useModelCatalog() {
  const [catalog, setCatalog] = useState(initialCatalog);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    function refresh() {
      api<Catalog>("/api/models", undefined, abort.signal).then(result => {
        if (result.groups?.length && !abort.signal.aborted) { setCatalog(result); setFailed(false); }
      }).catch(() => { if (!abort.signal.aborted) setFailed(true); });
    }
    refresh();
    window.addEventListener("focus", refresh);
    return () => { abort.abort(); window.removeEventListener("focus", refresh); };
  }, []);
  return { ...catalog, failed };
}

export function readModelChoice(value: string): ModelSelection | null {
  const split = value.indexOf(":");
  if (split < 1) return null;
  const provider = value.slice(0, split);
  const model = value.slice(split + 1);
  return isLaunchProvider(provider) && validSelection(provider, model) ? { provider, model } : null;
}

function ModelIcon({ provider }: { provider: Provider }) {
  const Icon = provider === "openai" ? OpenAIIcon : DeepSeekIcon;
  return <Icon className="model-icon" size={17} aria-hidden="true" />;
}

function sourceLabel(source: CatalogGroup["keySource"]) {
  if (source === "personal") return "个人密钥";
  if (source === "platform") return "棱创AI平台";
  if (source === null) return "平台暂不可用";
  return "配置待查";
}

// The server-rendered select also serves browsers without top-layer popovers.
const subscribeToBrowser = () => () => {};
const canUseMenu = () => typeof HTMLElement.prototype.showPopover === "function";
const nativeOnServer = () => false;

function placeMenu(trigger: HTMLButtonElement, menu: HTMLDivElement) {
  const anchor = trigger.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const width = viewport?.width ?? document.documentElement.clientWidth;
  const height = viewport?.height ?? window.innerHeight;
  const edge = 10;
  const gap = 6;
  menu.style.width = Math.min(266, width - edge * 2) + "px";
  const below = top + height - anchor.bottom - gap - edge;
  const above = anchor.top - gap - top - edge;
  const desiredHeight = Math.min(384, menu.scrollHeight + menu.offsetHeight - menu.clientHeight);
  const opensUp = below < desiredHeight && above > below;
  menu.style.maxHeight = Math.max(0, Math.min(384, opensUp ? above : below)) + "px";
  menu.style.left = Math.max(left + edge, Math.min(anchor.left, left + width - edge - menu.offsetWidth)) + "px";
  const menuTop = opensUp ? anchor.top - gap - menu.offsetHeight : anchor.bottom + gap;
  menu.style.top = Math.max(top + edge, Math.min(menuTop, top + height - edge - menu.offsetHeight)) + "px";
}

export function ModelPicker({ catalog, value, onChange, label = "生成模型", native = false, disabled = false }: {
  catalog: ReturnType<typeof useModelCatalog>;
  value: ModelSelection;
  onChange: (selection: ModelSelection) => void;
  label?: string;
  native?: boolean;
  disabled?: boolean;
}) {
  const enhanced = useSyncExternalStore(subscribeToBrowser, canUseMenu, nativeOnServer);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const search = useRef({ query: "", time: 0 });
  const [active, setActive] = useState<string | null>(null);
  const open = enhanced && !disabled && active !== null;
  const choices = catalog.groups.flatMap(item => item.models.map(model => ({
    provider: item.provider, model: model.id, name: model.name, code: item.provider + ":" + model.id,
  })));
  const code = value.provider + ":" + value.model;
  const selected = choices.find(choice => choice.code === code);
  const highlighted = choices.find(choice => choice.code === active) ?? selected ?? choices[0];
  const group = catalog.groups.find(item => item.provider === value.provider);
  const source = group?.keySource;
  const status = catalog.failed && source === undefined ? "状态暂不可读" : sourceLabel(source);

  useLayoutEffect(() => {
    const button = trigger.current;
    const list = menu.current;
    if (!open || !button || !list) return;
    list.showPopover();
    const reposition = () => placeMenu(button, list);
    reposition();
    const dismissOutside = (event: Event) => {
      if (event.target instanceof Node && !list.contains(event.target) && !button.contains(event.target)) {
        setActive(null);
      }
    };
    const dismiss = () => setActive(null);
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
    const resize = new ResizeObserver(reposition);
    resize.observe(button);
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
      resize.disconnect();
      visible.disconnect();
      events.abort();
    };
  }, [open]);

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
    onChange({ provider: option.provider, model: option.model });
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
      <ModelIcon provider={value.provider} />
      <select disabled={disabled} aria-label={enhanced ? undefined : label} name={native ? "modelChoice" : undefined}
        value={code} onChange={event => {
          const chosen = readModelChoice(event.target.value);
          if (chosen) onChange(chosen);
        }}>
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
      <ModelIcon provider={value.provider} />
      <span className="model-value" id={id + "-value"}>{selected?.name ?? value.model}</span>
      <ChevronDown className="model-chevron" size={13} aria-hidden="true" />
    </button>}
    {open && <div ref={menu} id={id} className="model-menu" popover="manual" role="listbox" aria-label={label} onKeyDown={handleKeys}>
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
          <span className="model-option-label"><ModelIcon provider={choice.provider} />{choice.name}</span>
          {code === choice.code && <Check size={15} aria-hidden="true" />}
        </button>)}
      </div>)}
    </div>}
    <span id={id + "-status"} className="model-readiness">{status}</span>
    {native && <><input type="hidden" name="provider" value={value.provider} /><input type="hidden" name="model" value={value.model} /></>}
  </div>;
}
