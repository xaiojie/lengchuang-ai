"use client";

import "./orbit.css";

/**
 * Prism refraction hero backdrop: slanted light beams + architectural perspective grid
 * with GPU-composited scroll parallax driven by CSS variables (--scroll-y, --scroll-p).
 */
export function PrismBackdrop() {
  return (
    <div className="mk-prism-bg" aria-hidden="true">
      <div className="mk-prism-grid" />
      <div className="mk-prism-beam mk-prism-beam--primary" />
      <div className="mk-prism-beam mk-prism-beam--cyan" />
      <div className="mk-prism-beam mk-prism-beam--violet" />
      <div className="mk-prism-facet" />
      <div className="mk-prism-vignette" />
    </div>
  );
}

/**
 * Minimal 2px top scroll progress bar (replaces the old right-edge tick ruler).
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
