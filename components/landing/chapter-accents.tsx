"use client";

import { useEffect } from "react";

export function ChapterAccents() {
  useEffect(() => {
    if (!("IntersectionObserver" in window)) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const chapters = Array.from(document.querySelectorAll<HTMLElement>(".mk-landing .mk-chapter"));
    const animations = new Set<Animation>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting || preference.matches) continue;
        const chapter = entry.target as HTMLElement;
        observer.unobserve(chapter);
        const animation = chapter.animate(
          [{ opacity:0.74, transform:"translateY(7px)" }, { opacity:1, transform:"none" }],
          { duration:360, easing:"cubic-bezier(.2,.75,.3,1)" }
        );
        chapter.dataset.entered = "true";
        animations.add(animation);
        animation.onfinish = () => animations.delete(animation);
      }
    }, { threshold:0.25 });
    function synchronize() {
      observer.disconnect();
      for (const animation of animations) animation.cancel();
      animations.clear();
      if (!preference.matches) chapters.forEach(chapter => {
        if (!chapter.dataset.entered) observer.observe(chapter);
      });
    }
    synchronize();
    preference.addEventListener("change",synchronize);
    return () => {
      observer.disconnect();
      for (const animation of animations) animation.cancel();
      preference.removeEventListener("change",synchronize);
    };
  }, []);
  return null;
}
