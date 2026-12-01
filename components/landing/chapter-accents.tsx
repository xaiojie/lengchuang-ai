"use client";

import { useEffect } from "react";

/**
 * Lightweight GPU-only scroll motion & reveal engine for the landing page.
 * Drives:
 * 1. Top scroll progress (--scroll-p) & Hero parallax (--hero-parallax)
 * 2. Header frosted scrolled state (data-scrolled)
 * 3. Workbench stage scroll-linked flatten (--stage-p)
 * 4. One-shot IntersectionObserver reveal on headings & staggered cards
 * 5. Pointer spotlight coordinates (--mx, --my) on cards
 */
export function ChapterAccents() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".mk-landing");
    if (!root) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const header = document.querySelector<HTMLElement>(".mk-header");
    const stageShell = document.querySelector<HTMLElement>(".wt-stage-shell");

    // 1. Scroll-driven CSS variables (single rAF loop)
    let rafId = 0;
    const syncScroll = () => {
      rafId = 0;
      const y = window.scrollY || 0;
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const progress = Math.min(1, Math.max(0, y / maxScroll));
      root.style.setProperty("--scroll-p", progress.toFixed(4));

      if (header) {
        header.dataset.scrolled = y > 36 ? "true" : "false";
      }

      if (reducedMotion.matches) {
        root.style.setProperty("--hero-parallax", "0px");
        if (stageShell) stageShell.style.setProperty("--stage-p", "1");
        return;
      }

      const parallax = Math.min(220, y * 0.42);
      root.style.setProperty("--hero-parallax", `${parallax.toFixed(1)}px`);

      if (stageShell) {
        const rect = stageShell.getBoundingClientRect();
        const vh = window.innerHeight || 900;
        // Maps stage top entering bottom of viewport (0) -> reaching ~32% from top (1)
        const raw = (vh * 0.94 - rect.top) / (vh * 0.62);
        const stageProgress = Math.min(1, Math.max(0, raw));
        stageShell.style.setProperty("--stage-p", stageProgress.toFixed(4));
      }
    };

    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(syncScroll);
    };

    syncScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });

    // 2. IntersectionObserver one-shot reveal for sections, headings & staggered cards
    const revealTargets = Array.from(
      root.querySelectorAll<HTMLElement>(
        "[data-reveal], .mk-chapter, .mk-eyebrow, .mk-split-head, .mk-center-head, .mk-step-grid article, .mk-cases__item, .mk-cap-grid article, .mk-aud-grid article, .mk-price-card, .mk-faq-list details",
      ),
    );

    const markAllVisible = () => {
      for (const el of revealTargets) {
        el.dataset.revealState = "visible";
      }
    };

    let observer: IntersectionObserver | null = null;
    if (!("IntersectionObserver" in window) || reducedMotion.matches) {
      markAllVisible();
    } else {
      // Assign subtle stagger index within each parent container
      const parentCounters = new WeakMap<Element, number>();
      for (const el of revealTargets) {
        const parent = el.parentElement;
        if (parent) {
          const idx = parentCounters.get(parent) ?? 0;
          parentCounters.set(parent, idx + 1);
          el.style.setProperty("--reveal-delay", `${Math.min(idx, 6) * 65}ms`);
        }
        el.dataset.revealState = "hidden";
      }

      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const target = entry.target as HTMLElement;
            target.dataset.revealState = "visible";
            observer?.unobserve(target);
          }
        },
        { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
      );

      for (const el of revealTargets) {
        observer.observe(el);
      }
    }

    // 3. Pointer spotlight hover on cards (desktop fine pointer only)
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    const onPointerMove = (event: PointerEvent) => {
      if (!finePointer || reducedMotion.matches) return;
      const card = (event.target as HTMLElement | null)?.closest<HTMLElement>(
        ".mk-step-grid article, .mk-cap-grid article, .mk-cases__item, .mk-price-card",
      );
      if (!card) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${(event.clientX - rect.left).toFixed(1)}px`);
      card.style.setProperty("--my", `${(event.clientY - rect.top).toFixed(1)}px`);
    };

    if (finePointer) {
      root.addEventListener("pointermove", onPointerMove, { passive: true });
    }

    const onMotionChange = () => {
      syncScroll();
      if (reducedMotion.matches) {
        observer?.disconnect();
        markAllVisible();
      }
    };
    reducedMotion.addEventListener("change", onMotionChange);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      observer?.disconnect();
      if (finePointer) root.removeEventListener("pointermove", onPointerMove);
      reducedMotion.removeEventListener("change", onMotionChange);
    };
  }, []);

  return null;
}
