"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, LoaderCircle, Plus, Search, Sparkles, Wand2, X } from "lucide-react";
import { showcaseCases, type ShowcaseCase } from "@/components/landing/gallery-data";

const groups = [
  { id: "all", label: "全部模板", categories: null },
  { id: "commerce", label: "商业与品牌", categories: ["电商", "品牌网站", "零售", "设计商店"] },
  { id: "tools", label: "效率与数据", categories: ["影像创作", "内容运营", "自媒体", "数据工具"] },
  { id: "interactive", label: "互动与生活", categories: ["互动游戏", "教育", "旅行", "活动"] },
] as const;

type GroupId = (typeof groups)[number]["id"];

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
  const [selected, setSelected] = useState<ShowcaseCase | null>(null);
  const [launchingId, setLaunchingId] = useState<string | null>(null);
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
    return showcaseCases.filter((item) => {
      if (current.categories && !(current.categories as readonly string[]).includes(item.category)) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q)
      );
    });
  }, [group, query]);

  async function launch(item: ShowcaseCase) {
    if (creating || launchingId) return;
    setLaunchingId(item.id);
    try {
      await onQuickCreate(item);
      setSelected(null);
    } finally {
      setLaunchingId(null);
    }
  }

  return (
    <section className="ws-profile ws-cases-page" aria-label="案例库">
      <div className="ws-projects-head">
        <div>
          <div className="ws-projects-title-row">
            <h1>案例库</h1>
            <span className="ws-projects-count">{showcaseCases.length} 个精选模板</span>
          </div>
          <p className="ws-sublead">挑选一个接近你想法的案例，直接一键生成同款项目，或填入需求框改成你的版本。</p>
        </div>
        <div className="ws-projects-toolbar">
          <label className="ws-project-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              aria-label="搜索案例模板"
              placeholder="搜索案例或行业…"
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

      <div className="ws-cases-filters" role="group" aria-label="按分类筛选模板">
        {groups.map((item) => {
          const count = item.categories
            ? showcaseCases.filter((c) => (item.categories as readonly string[]).includes(c.category)).length
            : showcaseCases.length;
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
          <h2>没有找到匹配的案例</h2>
          <p>换一个关键词试试，或者直接新建空白应用描述你的专属想法。</p>
          <button
            type="button"
            className="ws-outlined"
            onClick={() => {
              setQuery("");
              setGroup("all");
            }}
          >
            查看全部模板
          </button>
        </div>
      ) : (
        <div className="ws-cases-grid">
          {visible.map((item) => {
            const busy = launchingId === item.id;
            return (
              <article key={item.id} className="ws-case-card">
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
                  <p>{item.summary}</p>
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
              <span className="ws-kicker">{selected.category} · 模板示例</span>
              <h2 id="ws-case-modal-title">{selected.title}</h2>
              <p>{selected.summary}</p>
              <div className="ws-case-modal-prompt">
                <strong>示例提示词</strong>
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
