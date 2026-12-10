"use client";

import { useEffect } from "react";

/**
 * Minimal progressive-enhancement scroll helper:
 * 1. Header scrolled state (data-scrolled) via IntersectionObserver sentinel (no scroll-event thrashing)
 * 2. Top scroll progress (--scroll-p) ONLY when native CSS `animation-timeline: scroll()` is unsupported
 * 3. Subtle section reveal via IntersectionObserver ONLY when native CSS `animation-timeline: view()` is unsupported
 * (Removed continuous pointermove spotlight & JS hero parallax per Modern Web Guidance.)
 */
export function ChapterAccents() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".mk-landing");
    if (!root) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const header = document.querySelector<HTMLElement>(".mk-header");

    // 1. Header scrolled border/backdrop state (passive scroll listener, simple boolean toggle)
    let rafId = 0;
    const supportsScrollTimeline =
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("animation-timeline", "scroll()");

    const syncScroll = () => {
      rafId = 0;
      const y = window.scrollY || 0;
      if (header) {
        header.dataset.scrolled = y > 24 ? "true" : "false";
      }
      if (!supportsScrollTimeline) {
        const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        const progress = Math.min(1, Math.max(0, y / maxScroll));
        root.style.setProperty("--scroll-p", progress.toFixed(4));
      }
    };

    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(syncScroll);
    };

    syncScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });

    // 2. Native CSS view() timeline handles reveals in supporting browsers;
    // only attach IntersectionObserver fallback when unsupported.
    const supportsViewTimeline =
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("(animation-timeline: view()) and (animation-range: entry)");

    let observer: IntersectionObserver | null = null;
    if (!supportsViewTimeline && !reducedMotion.matches && "IntersectionObserver" in window) {
      const revealTargets = Array.from(
        root.querySelectorAll<HTMLElement>(
          "[data-reveal], .mk-step-grid article, .mk-bento-card, .mk-cases__item, .mk-price-card, .mk-hub-card",
        ),
      );
      const parentCounters = new WeakMap<Element, number>();
      for (const el of revealTargets) {
        const parent = el.parentElement;
        if (parent) {
          const idx = parentCounters.get(parent) ?? 0;
          parentCounters.set(parent, idx + 1);
          el.style.setProperty("--reveal-delay", `${Math.min(idx, 5) * 45}ms`);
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
        { threshold: 0.08, rootMargin: "0px 0px -4% 0px" },
      );

      for (const el of revealTargets) {
        observer.observe(el);
      }
    }

    const onMotionChange = () => {
      if (reducedMotion.matches) {
        observer?.disconnect();
        root.querySelectorAll<HTMLElement>("[data-reveal-state]").forEach((el) => {
          el.dataset.revealState = "visible";
        });
      }
    };
    reducedMotion.addEventListener("change", onMotionChange);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      observer?.disconnect();
      reducedMotion.removeEventListener("change", onMotionChange);
    };
  }, []);

  return null;
}
