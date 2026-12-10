"use client";

import "./orbit.css";

/**
 * Quiet architectural paper grid backdrop (zero neon blur blobs).
 */
export function PrismBackdrop() {
  return (
    <div className="mk-prism-bg" aria-hidden="true">
      <div className="mk-prism-grid" />
      <div className="mk-prism-vignette" />
    </div>
  );
}

/**
 * Subtle 2px top reading progress bar powered natively by CSS Scroll-Driven Animations
 * with JS fallback only for browsers lacking animation-timeline: scroll().
 */
export function ScrollProgressBar() {
  return (
    <div className="mk-scroll-progress" aria-hidden="true">
      <div className="mk-scroll-progress__bar" />
    </div>
  );
}

export const OrbitBackdrop = PrismBackdrop;
export const ReadingRail = ScrollProgressBar;
