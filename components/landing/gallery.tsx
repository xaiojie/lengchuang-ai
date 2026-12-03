"use client";

import { ArrowDown, ArrowUp, ArrowUpRight, ExternalLink, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { withBasePath } from "@/lib/base-path";
import { showcaseCases, type ShowcaseCase } from "./gallery-data";
import "./gallery.css";

const initialCount = 9;

const caseGroups = [
  { id: "all", label: "全部", categories: null },
  { id: "commerce", label: "商业与品牌", categories: ["商业系统", "品牌官网", "电商", "品牌网站", "零售", "设计商店"] },
  { id: "tools", label: "工具与创作", categories: ["效率工作台", "数据看板", "影像创作", "内容运营", "自媒体", "数据工具"] },
  { id: "interactive", label: "互动与生活", categories: ["交互创意", "互动游戏", "教育", "旅行", "活动"] },
] as const;

type GroupId = (typeof caseGroups)[number]["id"];

type ShowcaseGalleryProps = {
  onChoose: (prompt: string) => void;
  disabled: boolean;
};

export function ShowcaseGallery({ onChoose, disabled }: ShowcaseGalleryProps) {
  const [casesList, setCasesList] = useState<ShowcaseCase[]>(showcaseCases);
  const [group, setGroup] = useState<GroupId>("all");
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<ShowcaseCase | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const firstExtra = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const chosenPrompt = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch(withBasePath("/api/cases?scope=home"), { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<{ cases?: ShowcaseCase[]; fromDb?: boolean }>) : null))
      .then((data) => {
        if (!active || !data?.fromDb || !Array.isArray(data.cases)) return;
        // Merge DB-managed live home cases first, keeping fallback template gallery items if desired
        const dbIds = new Set(data.cases.map((c) => c.id));
        const staticExtras = showcaseCases.filter((c) => !c.isLive && !dbIds.has(c.id));
        setCasesList([...data.cases, ...staticExtras]);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const activeGroup = caseGroups.find((item) => item.id === group) ?? caseGroups[0];
  const filteredCases = activeGroup.categories
    ? casesList.filter((item) => (activeGroup.categories as readonly string[]).includes(item.category))
    : casesList;
  const visibleCases = group === "all" && !expanded ? filteredCases.slice(0, initialCount) : filteredCases;

  useEffect(() => {
    if (!selected || !dialog.current) return;
    dialog.current.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, [selected]);

  function toggleAll(fromHeader: boolean) {
    const nextExpanded = group !== "all" ? true : !expanded;
    setGroup("all");
    setExpanded(nextExpanded);
    requestAnimationFrame(() => {
      const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
      if (fromHeader) {
        grid.current?.scrollIntoView({ behavior, block: "start" });
      } else if (nextExpanded) {
        firstExtra.current?.focus({ preventScroll: true });
        firstExtra.current?.scrollIntoView({ behavior, block: "nearest" });
      } else {
        more.current?.scrollIntoView({ behavior, block: "nearest" });
      }
    });
  }

  function finishPreview() {
    const prompt = chosenPrompt.current;
    chosenPrompt.current = null;
    setSelected(null);
    if (prompt) {
      onChoose(prompt);
    } else {
      opener.current?.focus({ preventScroll: true });
    }
  }

  return (
    <section id="cases" className="mk-cases" aria-labelledby="mk-cases-title">
      <div className="mk-container">
        <div className="mk-eyebrow mk-cases__eyebrow" data-reveal="">
          <Sparkles size={12} aria-hidden="true" />
          <span lang="en">SHOWCASE</span>
          <i aria-hidden="true">·</i>
          <span>真实可运行案例</span>
        </div>
        <div className="mk-cases__intro" data-reveal="">
          <h2 className="mk-heading mk-cases__title" id="mk-cases-title">
            看看大家用一句话<br /><span>做出了什么</span>
          </h2>
          <div className="mk-cases__lead">
            <p>涵盖门店官网、电商配置、数据看板与互动小游戏。<br />点开任意案例，就能看完整需求描述并直接拿去改出你的版本。</p>
            <button type="button" className="mk-cases__outline" aria-expanded={group === "all" && expanded}
              aria-controls="mk-cases-grid" onClick={() => toggleAll(true)}>
              {group === "all" && expanded ? "收起更多案例" : "查看全部案例"}
              <ArrowUpRight aria-hidden="true" size={15} />
            </button>
          </div>
        </div>
        <div className="mk-cases__filters" role="group" aria-label="案例分类筛选">
          {caseGroups.map((item) => (
            <button
              key={item.id}
              type="button"
              className="mk-cases__filter"
              aria-pressed={group === item.id}
              onClick={() => setGroup(item.id)}
            >
              {item.label}
              <span className="mk-cases__filter-count">
                {item.categories
                  ? casesList.filter((c) => (item.categories as readonly string[]).includes(c.category)).length
                  : casesList.length}
              </span>
            </button>
          ))}
        </div>
        <div ref={grid} className="mk-cases__grid" id="mk-cases-grid">
          {visibleCases.map((item, index) => (
            <button key={item.id} ref={group === "all" && index === initialCount ? firstExtra : undefined}
              type="button" className="mk-cases__item" aria-haspopup="dialog"
              aria-label={`查看${item.title}案例`}
              onClick={(event) => {
                opener.current = event.currentTarget;
                setSelected(item);
              }}>
              <span className="mk-cases__cover">
                {/* Each cover is a local, pre-sized WebP of an individually designed app. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={withBasePath(item.image)} alt="" width={1040} height={650} loading="lazy" decoding="async" />
                <span className="mk-cases__badge">{item.category}</span>
                {item.isLive && <span className="mk-cases__live">在线可体验</span>}
                <span className="mk-cases__open"><ArrowUpRight size={16} aria-hidden="true" /></span>
              </span>
              <span className="mk-cases__body">
                <span className="mk-cases__meta">
                  <strong>{item.title}</strong>
                </span>
                <span className="mk-cases__summary">{item.summary}</span>
                <span className="mk-cases__cta">
                  预览与同款创作 <ArrowUpRight size={13} aria-hidden="true" />
                </span>
              </span>
            </button>
          ))}
        </div>
        {group === "all" && (
          <div className="mk-cases__more">
            <button ref={more} type="button" className="mk-cases__outline" aria-expanded={expanded}
              aria-controls="mk-cases-grid" onClick={() => toggleAll(false)}>
              {expanded ? "收起更多案例" : "加载更多案例"}
              {expanded ? <ArrowUp size={14} aria-hidden="true" /> : <ArrowDown size={14} aria-hidden="true" />}
            </button>
          </div>
        )}
      </div>
      <dialog ref={dialog} className="mk-case-dialog" aria-labelledby="mk-case-dialog-title"
        aria-describedby="mk-case-dialog-description" onClose={finishPreview}
        onClick={(event) => {
          if (event.currentTarget !== event.target) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientX < bounds.left || event.clientX > bounds.right ||
              event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.current?.close();
        }}>
        {selected && (
          <>
            <button className="mk-case-dialog__close" type="button" aria-label="关闭案例详情"
              onClick={() => dialog.current?.close()}>
              <X size={17} aria-hidden="true" />
            </button>
            <div className="mk-case-dialog__media">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="mk-case-dialog__image" src={withBasePath(selected.image)} alt={`${selected.title}的应用界面`}
                width={1040} height={650} />
            </div>
            <div className="mk-case-dialog__footer">
              <div className="mk-case-dialog__info">
                <small>{selected.category} <span aria-hidden="true">/</span> 创作示例</small>
                <h3 id="mk-case-dialog-title">{selected.title}</h3>
                <p id="mk-case-dialog-description">{selected.summary}</p>
                <div className="mk-case-dialog__prompt">
                  <span><Sparkles size={12} aria-hidden="true" /> 一句话需求示例</span>
                  <blockquote>“{selected.prompt}”</blockquote>
                </div>
                {selected.previewUrl && (
                  <a
                    href={withBasePath(selected.previewUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mk-case-dialog__live-link"
                  >
                    <ExternalLink size={14} aria-hidden="true" />
                    打开公网在线预览
                  </a>
                )}
              </div>
              <button className="mk-case-dialog__choose" type="button" disabled={disabled}
                onClick={() => {
                  chosenPrompt.current = selected.prompt;
                  dialog.current?.close();
                }}>
                用这个想法开始 <ArrowUpRight aria-hidden="true" size={16} />
              </button>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
}
