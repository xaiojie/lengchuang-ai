"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, Copy, Cpu, LoaderCircle, Plus, Search, Sparkles, Wand2, X } from "lucide-react";
import DeepSeekIcon from "@lobehub/icons/es/DeepSeek/components/Color";
import KimiIcon from "@lobehub/icons/es/Kimi/components/Color";
import type { ShowcaseCase } from "@/components/landing/gallery-data";

export interface WorkspaceCaseItem extends ShowcaseCase {
  models: { provider: "deepseek" | "moonshotai"; name: string }[];
  stack: string;
}

const workspaceCases: WorkspaceCaseItem[] = [
  {
    id: "jianxu-atelier",
    title: "间序 JIANXU · 室内与品牌设计工作室官网",
    category: "品牌官网",
    summary: "极简建筑美学官网，涵盖精选作品集筛选、项目详情弹窗、设计服务流程展示与在线预约咨询表单。",
    prompt: "给一家室内与品牌设计工作室做极简高级的官网，包含精选作品集筛选、项目详情弹窗、服务流程介绍与在线预约表单。",
    image: "/cases/jianxu-atelier.jpg",
    models: [
      { provider: "moonshotai", name: "Kimi K3.1 Pro" },
      { provider: "deepseek", name: "DeepSeek V4.1 Flash" },
    ],
    stack: "React + Tailwind v4 + Express + SQLite",
  },
];

const groups = [
  { id: "all", label: "全部案例", categories: null },
  { id: "brand", label: "品牌官网", categories: ["品牌官网"] },
  { id: "commerce", label: "商业系统", categories: ["商业系统", "会员点单"] },
  { id: "saas", label: "效率与看板", categories: ["效率工作台", "数据看板"] },
  { id: "creative", label: "交互创意", categories: ["交互创意"] },
] as const;

type GroupId = (typeof groups)[number]["id"];

function ModelBadgeIcon({ provider }: { provider: "deepseek" | "moonshotai" }) {
  const Icon = provider === "moonshotai" ? KimiIcon : DeepSeekIcon;
  return <Icon size={13} aria-hidden="true" />;
}

export function WorkspaceCases({
  creating,
  onUsePrompt,
  onQuickCreate,
}: {
  creating: boolean;
  onUsePrompt: (prompt: string) => void;
  onQuickCreate: (item: ShowcaseCase) => Promise<void>;
}) {
  const [group, setGroup] = useState<GroupId>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<WorkspaceCaseItem | null>(null);
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialog.current;
    if (!selected || !el) return;
    el.showModal();
    return () => el.close();
  }, [selected]);

  const visible = useMemo(() => {
    const current = groups.find((item) => item.id === group) ?? groups[0];
    const q = query.trim().toLowerCase();
    return workspaceCases.filter((item) => {
      if (current.categories && !(current.categories as readonly string[]).includes(item.category)) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.prompt.toLowerCase().includes(q) ||
        item.models.some((m) => m.name.toLowerCase().includes(q))
      );
    });
  }, [group, query]);

  async function launch(item: WorkspaceCaseItem) {
    if (creating || launchingId) return;
    setLaunchingId(item.id);
    try {
      await onQuickCreate(item);
      setSelected(null);
    } finally {
      setLaunchingId(null);
    }
  }

  async function copyPrompt(id: string, prompt: string) {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <section className="ws-profile ws-cases-page" aria-label="案例库">
      <div className="ws-projects-head">
        <div>
          <div className="ws-projects-title-row">
            <h1>案例库</h1>
            <span className="ws-projects-count">{workspaceCases.length} 个实测精品案例</span>
          </div>
          <p className="ws-sublead">所有案例均由棱创AI 全栈沙箱真实生成，公开完整提示词与使用模型，可一键做同款或填入改写。</p>
        </div>
        <div className="ws-projects-toolbar">
          <label className="ws-project-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              aria-label="搜索案例、提示词或模型"
              placeholder="搜索案例、模型或关键词…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <Link className="ws-primary" href="/workspace" prefetch={false}>
            <Plus size={15} />
            新建空白应用
          </Link>
        </div>
      </div>

      <div className="ws-cases-filters" role="group" aria-label="按分类筛选案例">
        {groups.map((item) => {
          const count = item.categories
            ? workspaceCases.filter((c) => (item.categories as readonly string[]).includes(c.category)).length
            : workspaceCases.length;
          return (
            <button
              key={item.id}
              type="button"
              className="ws-cases-filter"
              aria-pressed={group === item.id}
              onClick={() => setGroup(item.id)}
            >
              <span>{item.label}</span>
              <small>{count}</small>
            </button>
          );
        })}
      </div>

      {!visible.length ? (
        <div className="ws-box ws-projects-empty">
          <h2>该分类下暂无上架案例</h2>
          <p>更多实测全栈案例正在陆续上架中，你可以查看全部案例或直接新建空白应用。</p>
          <button
            type="button"
            className="ws-outlined"
            onClick={() => {
              setQuery("");
              setGroup("all");
            }}
          >
            查看全部案例
          </button>
        </div>
      ) : (
        <div className="ws-cases-grid">
          {visible.map((item) => {
            const busy = launchingId === item.id;
            const copied = copiedId === item.id;
            return (
              <article key={item.id} className="ws-case-card is-real-case">
                <button
                  type="button"
                  className="ws-case-cover"
                  aria-label={`预览 ${item.title} 案例`}
                  onClick={() => setSelected(item)}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={item.image} alt={item.title} width={1040} height={650} loading="lazy" decoding="async" />
                  <span className="ws-case-badge">{item.category}</span>
                </button>
                <div className="ws-case-body">
                  <h2>{item.title}</h2>
                  <div className="ws-case-models" aria-label="使用模型">
                    <span className="ws-case-model-label">
                      <Cpu size={12} aria-hidden="true" />
                      模型
                    </span>
                    {item.models.map((m) => (
                      <span key={m.name} className="ws-case-model-chip">
                        <ModelBadgeIcon provider={m.provider} />
                        {m.name}
                      </span>
                    ))}
                  </div>
                  <p>{item.summary}</p>
                  <div className="ws-case-prompt-box">
                    <div className="ws-case-prompt-head">
                      <span>完整提示词</span>
                      <button
                        type="button"
                        className="ws-case-copy-btn"
                        onClick={() => void copyPrompt(item.id, item.prompt)}
                        title="复制提示词"
                      >
                        {copied ? <Check size={12} /> : <Copy size={12} />}
                        {copied ? "已复制" : "复制"}
                      </button>
                    </div>
                    <p className="ws-case-prompt-text">“{item.prompt}”</p>
                  </div>
                  <div className="ws-case-actions">
                    <button
                      type="button"
                      className="ws-outlined"
                      disabled={creating || Boolean(launchingId)}
                      onClick={() => onUsePrompt(item.prompt)}
                    >
                      <Wand2 size={13} aria-hidden="true" />
                      填入改写
                    </button>
                    <button
                      type="button"
                      className="ws-primary"
                      disabled={creating || Boolean(launchingId)}
                      onClick={() => void launch(item)}
                    >
                      {busy ? <LoaderCircle size={13} className="ws-spin" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
                      {busy ? "创建中…" : "一键做同款"}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {selected && (
        <dialog
          ref={dialog}
          className="ws-dialog ws-case-modal"
          aria-labelledby="ws-case-modal-title"
          onCancel={(e) => {
            e.preventDefault();
            if (!launchingId) setSelected(null);
          }}
          onClick={(e) => {
            if (e.target === dialog.current && !launchingId) setSelected(null);
          }}
        >
          <div className="ws-case-modal-inner">
            <button
              type="button"
              className="ws-dialog-x"
              aria-label="关闭案例详情"
              disabled={Boolean(launchingId)}
              onClick={() => setSelected(null)}
            >
              <X size={18} />
            </button>
            <div className="ws-case-modal-media">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={selected.image} alt={`${selected.title} 界面预览`} width={1040} height={650} />
            </div>
            <div className="ws-case-modal-content">
              <span className="ws-kicker">{selected.category} · {selected.stack}</span>
              <h2 id="ws-case-modal-title">{selected.title}</h2>
              <div className="ws-case-models">
                <span className="ws-case-model-label">
                  <Cpu size={12} aria-hidden="true" />
                  生成模型
                </span>
                {selected.models.map((m) => (
                  <span key={m.name} className="ws-case-model-chip">
                    <ModelBadgeIcon provider={m.provider} />
                    {m.name}
                  </span>
                ))}
              </div>
              <p>{selected.summary}</p>
              <div className="ws-case-modal-prompt">
                <div className="ws-case-prompt-head">
                  <strong>完整提示词</strong>
                  <button
                    type="button"
                    className="ws-case-copy-btn"
                    onClick={() => void copyPrompt(selected.id, selected.prompt)}
                  >
                    {copiedId === selected.id ? <Check size={12} /> : <Copy size={12} />}
                    {copiedId === selected.id ? "已复制" : "复制提示词"}
                  </button>
                </div>
                <blockquote>“{selected.prompt}”</blockquote>
              </div>
              <div className="ws-buttons">
                <button
                  type="button"
                  className="ws-outlined"
                  disabled={creating || Boolean(launchingId)}
                  onClick={() => {
                    const p = selected.prompt;
                    setSelected(null);
                    onUsePrompt(p);
                  }}
                >
                  <Wand2 size={14} aria-hidden="true" />
                  填入需求框微调
                </button>
                <button
                  type="button"
                  className="ws-primary"
                  disabled={creating || Boolean(launchingId)}
                  onClick={() => void launch(selected)}
                >
                  {launchingId === selected.id ? (
                    <LoaderCircle size={14} className="ws-spin" aria-hidden="true" />
                  ) : (
                    <ArrowUpRight size={15} aria-hidden="true" />
                  )}
                  {launchingId === selected.id ? "正在创建项目…" : "直接以此模板开始"}
                </button>
              </div>
            </div>
          </div>
        </dialog>
      )}
    </section>
  );
}
