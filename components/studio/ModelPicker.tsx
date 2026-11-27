"use client";

import { ChevronDown, CircuitBoard } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/browser-api";
import { keySettingsLink } from "@/lib/destination";
import { defaultSelection, isProvider, modelGroups, validSelection, type ModelSelection, type Provider } from "@/lib/models";

type CatalogGroup = {
  provider: Provider;
  name: string;
  models: { id: string; name: string }[];
  keySource?: "personal" | "platform" | null;
};
type Catalog = { groups: CatalogGroup[]; default: ModelSelection };
const initialCatalog: Catalog = { groups: modelGroups, default: defaultSelection };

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
  return isProvider(provider) && validSelection(provider, model) ? { provider, model } : null;
}

function sourceLabel(source: CatalogGroup["keySource"]) {
  if (source === "personal") return "个人密钥";
  if (source === "platform") return "平台密钥";
  if (source === null) return "需要密钥";
  return "配置待查";
}

export function ModelPicker({ catalog, value, onChange, label = "生成模型", native = false, disabled = false, separateKeys = false }: {
  catalog: ReturnType<typeof useModelCatalog>;
  value: ModelSelection;
  onChange: (selection: ModelSelection) => void;
  label?: string;
  native?: boolean;
  disabled?: boolean; separateKeys?: boolean;
}) {
  const group = catalog.groups.find(item => item.provider === value.provider);
  const source = group?.keySource;
  const status = catalog.failed && source === undefined ? "状态暂不可读" : sourceLabel(source);
  return <div className="model-picker" data-key-source={source === null ? "missing" : source ?? "unknown"}>
    <label className="model-control" title={label}>
      <CircuitBoard size={16} aria-hidden="true" />
      <select disabled={disabled} aria-label={label} name={native ? "modelChoice" : undefined}
        value={value.provider + ":" + value.model} onChange={event => {
          const chosen = readModelChoice(event.target.value);
          if (chosen) onChange(chosen);
        }}>
        {catalog.groups.map(item => <optgroup key={item.provider} label={item.keySource === undefined ? item.name : item.name + " · " + sourceLabel(item.keySource)}>
          {item.models.map(model => <option key={model.id} value={item.provider + ":" + model.id}>{model.name}</option>)}
        </optgroup>)}
      </select>
      <ChevronDown size={13} aria-hidden="true" />
    </label>
    {source === null ? <a href={keySettingsLink(value.provider)} className="model-readiness" target={separateKeys ? "_blank" : undefined} rel={separateKeys ? "noreferrer" : undefined}>配置密钥</a>
      : <span className="model-readiness">{status}</span>}
    {native && <><input type="hidden" name="provider" value={value.provider} /><input type="hidden" name="model" value={value.model} /></>}
  </div>;
}
