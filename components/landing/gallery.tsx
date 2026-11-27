"use client";

import { ArrowDown, ArrowUp, ArrowUpRight, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { showcaseCases, type ShowcaseCase } from "./gallery-data";
import "./gallery.css";

const initialCount = 9;

type ShowcaseGalleryProps = {
  onChoose: (prompt: string) => void;
  disabled: boolean;
};

export function ShowcaseGallery({ onChoose, disabled }: ShowcaseGalleryProps) {
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<ShowcaseCase | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const firstExtra = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const chosenPrompt = useRef<string | null>(null);
  const visibleCases = expanded ? showcaseCases : showcaseCases.slice(0, initialCount);

  useEffect(() => {
    if (!selected || !dialog.current) return;
    dialog.current.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, [selected]);

  function toggleAll(fromHeader: boolean) {
    setExpanded(!expanded);
    requestAnimationFrame(() => {
      const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
      if (fromHeader) {
        grid.current?.scrollIntoView({ behavior, block: "start" });
      } else if (!expanded) {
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
        <div className="mk-chapter mk-cases__chapter">
          <span lang="en">02 / MADE WITH LENGCHUANG</span>
          <span>应用创作示例</span>
        </div>
        <div className="mk-cases__intro">
          <h2 className="mk-heading mk-cases__title" id="mk-cases-title">
            这些想法，<br /><span>变成了应用。</span>
          </h2>
          <div className="mk-cases__lead">
            <p>菜单、图鉴、排期表，各有各的用处。<br />点开案例，可以带着它的需求继续创作。</p>
            <button type="button" className="mk-cases__outline" aria-expanded={expanded}
              aria-controls="mk-cases-grid" onClick={() => toggleAll(true)}>
              {expanded ? "收起更多案例" : "查看全部案例"}
              <ArrowUpRight aria-hidden="true" size={15} />
            </button>
          </div>
        </div>
        <div ref={grid} className="mk-cases__grid" id="mk-cases-grid">
          {visibleCases.map((item, index) => (
            <button key={item.id} ref={index === initialCount ? firstExtra : undefined}
              type="button" className="mk-cases__item" aria-haspopup="dialog"
              aria-label={`查看${item.title}案例`}
              onClick={(event) => {
                opener.current = event.currentTarget;
                setSelected(item);
              }}>
              <span className="mk-cases__cover">
                {/* Each cover is a local, pre-sized WebP of an individually designed app. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={item.image} alt="" width={1040} height={650} loading="lazy" decoding="async" />
                <span className="mk-cases__open"><ArrowUpRight size={17} aria-hidden="true" /></span>
              </span>
              <span className="mk-cases__meta">
                <strong>{item.title}</strong>
                <small>{item.category}</small>
              </span>
              <span className="mk-cases__summary">{item.summary}</span>
            </button>
          ))}
        </div>
        <div className="mk-cases__more">
          <button ref={more} type="button" className="mk-cases__outline" aria-expanded={expanded}
            aria-controls="mk-cases-grid" onClick={() => toggleAll(false)}>
            {expanded ? "收起更多案例" : "加载更多案例"}
            {expanded ? <ArrowUp size={14} aria-hidden="true" /> : <ArrowDown size={14} aria-hidden="true" />}
          </button>
        </div>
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
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="mk-case-dialog__image" src={selected.image} alt={`${selected.title}的应用界面`}
              width={1040} height={650} />
            <div className="mk-case-dialog__footer">
              <div>
                <small>{selected.category} <span aria-hidden="true">/</span> 创作示例</small>
                <h3 id="mk-case-dialog-title">{selected.title}</h3>
                <p id="mk-case-dialog-description">{selected.summary}</p>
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
