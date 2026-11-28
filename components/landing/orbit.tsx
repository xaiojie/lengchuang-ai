"use client";

import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { showcaseCases } from "./gallery-data";
import "./orbit.css";

type Preview = {
  id: string;
  angle: number;
  width: number;
  phone?: { angle: number; radius: number; width: number };
  soft?: boolean;
};

type Lane = {
  radius: number;
  ticks?: number;
  arc?: { start: number; end: number; tone: "mint" | "indigo" | "lilac" };
  previews?: Preview[];
};

const lanes: Lane[] = [
  { radius: 124, previews: [
    { id: "field-cards", angle: 326, width: 70, soft: true },
    { id: "coffee", angle: 177, width: 66, soft: true },
  ] },
  { radius: 212, ticks: 22, previews: [
    { id: "storyboard", angle: 245, width: 100, phone: { angle: 248, radius: 102, width: 133 } },
    { id: "coffee", angle: 217, width: 100, soft: true },
    { id: "editorial", angle: 16, width: 90, soft: true, phone: { angle: 158, radius: 86, width: 128 } },
  ] },
  { radius: 301, ticks: 28, previews: [
    { id: "audio", angle: 120, width: 166, phone: { angle: 50, radius: 151, width: 115 } },
    { id: "weather", angle: 175, width: 101 },
  ] },
  { radius: 392, ticks: 38, arc: { start: 294, end: 379, tone: "mint" }, previews: [
    { id: "atlas", angle: 243, width: 118, phone: { angle: 275, radius: 255, width: 88 } },
    { id: "coffee", angle: 275, width: 174 },
    { id: "headphones", angle: 12, width: 153 },
    { id: "storyboard", angle: 165, width: 99 },
  ] },
  { radius: 484, ticks: 36, arc: { start: 99, end: 178, tone: "lilac" }, previews: [
    { id: "atlas", angle: 323, width: 273 },
    { id: "coffee", angle: 49, width: 182 },
    { id: "print", angle: 82, width: 213, soft: true },
  ] },
  { radius: 578, ticks: 32, arc: { start: 161, end: 231, tone: "indigo" }, previews: [
    { id: "weather", angle: 242, width: 231 },
    { id: "verdant", angle: 9, width: 93, phone: { angle: 126, radius: 220, width: 148 } },
    { id: "atlas", angle: 164, width: 142 },
  ] },
  { radius: 670, arc: { start: 24, end: 91, tone: "indigo" }, previews: [
    { id: "editorial", angle: 206, width: 155 },
    { id: "editorial", angle: 2, width: 88, soft: true },
  ] },
  { radius: 764, arc: { start: 5, end: 60, tone: "indigo" }, previews: [
    { id: "trails", angle: 43, width: 224 },
    { id: "editorial", angle: 161, width: 121 },
  ] },
  { radius: 858 },
  { radius: 952 },
];

const imageByCase = new Map(showcaseCases.map((item) => [item.id, item.image]));
const depthRatio = 0.91;

function point(radius: number, degrees: number) {
  const radians = degrees * Math.PI / 180;
  // Trigonometric results can differ in the last digit between the server and the browser.
  return [Math.cos(radians) * radius, Math.sin(radians) * radius].map(value => Number(value.toFixed(6)));
}

function tickPath(radius: number, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const angle = index * 360 / count + 4;
    const length = index % 4 === 0 ? 6.5 : 4.5;
    const a = point(radius - length, angle);
    const b = point(radius + length, angle);
    return `M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}`;
  }).join("");
}

function OrbitalLane({ lane, scope }: { lane: Lane; scope: string }) {
  const { radius, arc } = lane;
  const shear = -Math.min(82, radius * 0.28) / radius;
  const style = { "--mk-lean": shear, "--mk-counter-lean": -shear / depthRatio } as CSSProperties;
  const seconds = Math.round(168 + radius * 0.24);
  const arcStart = arc ? point(radius, arc.start) : null;
  const arcEnd = arc ? point(radius, arc.end) : null;
  const gradient = `${scope}-arc-${radius}`;

  return (
    <g className="mk-orbit-plane" style={style}>
      <circle className="mk-orbit-track" r={radius} />
      {lane.ticks && <path className="mk-orbit-ticks" d={tickPath(radius, lane.ticks)} />}
      {arc && arcStart && arcEnd && <>
        <defs>
          <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1={arcStart[0]} y1={arcStart[1]} x2={arcEnd[0]} y2={arcEnd[1]}>
            <stop stopColor={`var(--mk-arc-${arc.tone})`} stopOpacity="0" />
            <stop offset=".48" stopColor={`var(--mk-arc-${arc.tone})`} />
            <stop offset="1" stopColor={`var(--mk-arc-${arc.tone})`} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path className="mk-orbit-arc" stroke={`url(#${gradient})`} d={`M${arcStart.join(" ")}A${radius} ${radius} 0 0 1 ${arcEnd.join(" ")}`} />
      </>}
      {lane.previews?.map((preview) => {
        const image = imageByCase.get(preview.id);
        if (!image) return null;
        const phone = preview.phone;
        const width = preview.width;
        const height = width * 0.585;
        // Negative delays place each billboard on its track in the server-rendered first frame.
        const style = {
          "--mk-duration": `${seconds}s`,
          "--mk-phase": `${-(1 - preview.angle / 360) * seconds}s`,
          "--mk-phone-phase": `${-(1 - (phone?.angle ?? preview.angle) / 360) * seconds}s`,
          "--mk-launch": `${preview.angle}deg`,
          "--mk-phone-launch": `${phone?.angle ?? preview.angle}deg`,
          "--mk-radius": `${radius}px`,
          "--mk-phone-radius": `${phone?.radius ?? radius}px`,
          "--mk-phone-scale": phone ? phone.width / width : 1,
        } as CSSProperties;
        return (
          <g key={`${preview.id}-${preview.angle}`} className="mk-orbit-flight" data-phone={Boolean(phone) || radius >= 392} style={style}>
            <g className="mk-orbit-arm mk-orbit-motion">
              <g className="mk-orbit-distance">
                <g className="mk-orbit-stabilizer mk-orbit-motion">
                  <g className="mk-orbit-correction">
                    <g className="mk-orbit-size">
                      <g className="mk-orbit-lens mk-orbit-motion">
                        <g className={preview.soft ? "mk-orbit-image mk-orbit-image-soft" : "mk-orbit-image"}>
                          <image href={image} x={-width / 2} y={-height / 2} width={width} height={height}
                            preserveAspectRatio="xMidYMid slice" clipPath={`url(#${scope}-frame)`} />
                          <rect className="mk-orbit-glass" x={-width / 2} y={-height / 2} width={width} height={height} rx={width * 0.064} />
                        </g>
                      </g>
                    </g>
                  </g>
                </g>
              </g>
            </g>
          </g>
        );
      })}
    </g>
  );
}

export function OrbitBackdrop() {
  const surface = useRef<HTMLDivElement>(null);
  const scope = `mk-optic-${useId().replace(/[^a-z\d_-]/gi, "")}`;
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    let onScreen = false;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const setRunning = () => { element.dataset.running = String(onScreen && !document.hidden && !motion.matches); };
    const observer = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; setRunning(); });
    observer.observe(element);
    document.addEventListener("visibilitychange", setRunning);
    motion.addEventListener("change", setRunning);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", setRunning);
      motion.removeEventListener("change", setRunning);
    };
  }, []);

  return (
    <div ref={surface} className="mk-orbit" aria-hidden="true" data-running="false">
      <svg className="mk-orbit-map" viewBox="-720 -450 1440 900" preserveAspectRatio="xMidYMid slice" focusable="false">
        <defs><clipPath id={`${scope}-frame`} clipPathUnits="objectBoundingBox"><rect width="1" height="1" rx=".064" ry=".109" /></clipPath></defs>
        <circle className="mk-orbit-dashed" r="332" />
        {lanes.map((lane) => <OrbitalLane key={lane.radius} lane={lane} scope={scope} />)}
      </svg>
      <div className="mk-orbit-veil" />
    </div>
  );
}

const chapters = [
  { id: "top", label: "棱创AI" },
  { id: "how", label: "怎么用" },
  { id: "cases", label: "应用案例" },
  { id: "workbench", label: "工作台" },
];
const majorTicks = Array.from({ length: 21 }, (_, i) => i * 5);

export function ReadingRail() {
  const rail = useRef<HTMLDivElement>(null);
  const percentage = useRef<HTMLSpanElement>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const element = rail.current;
    if (!element) return;
    const desktop = matchMedia("(min-width: 75rem) and (min-height: 30rem)");
    let frame = 0;
    let docHeight = 0;
    let screenHeight = 0;
    let railHeight = 0;
    let offsets: number[] = [];
    const paint = () => {
      frame = 0;
      const top = Math.max(0, window.scrollY);
      const ratio = Math.min(1, top / Math.max(1, docHeight - screenHeight));
      element.style.setProperty("--mk-tape-shift", `${-(docHeight - railHeight) * ratio}px`);
      element.style.setProperty("--mk-read-percent", `${ratio * 100}%`);
      element.dataset.start = String(top < 20);
      if (percentage.current) percentage.current.textContent = `${Math.round(ratio * 100)}%`;
      const readingLine = top + screenHeight * 0.36;
      const next = offsets.findIndex((offset) => offset > readingLine);
      setActive(ratio >= 0.999 || next < 0 ? chapters.length - 1 : Math.max(0, next - 1));
    };
    const requestPaint = () => { if (desktop.matches && !frame) frame = requestAnimationFrame(paint); };
    const measure = () => {
      if (!desktop.matches) return;
      docHeight = document.documentElement.scrollHeight;
      screenHeight = window.innerHeight;
      railHeight = element.clientHeight;
      offsets = chapters.map(({ id }) => {
        const section = document.getElementById(id);
        return section ? section.getBoundingClientRect().top + window.scrollY : Infinity;
      });
      element.style.setProperty("--mk-tape-height", `${docHeight}px`);
      requestPaint();
    };
    const resize = new ResizeObserver(measure);
    resize.observe(document.body);
    resize.observe(element);
    window.addEventListener("scroll", requestPaint, { passive: true });
    window.addEventListener("resize", measure);
    desktop.addEventListener("change", measure);
    measure();
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", requestPaint);
      window.removeEventListener("resize", measure);
      desktop.removeEventListener("change", measure);
    };
  }, []);

  return (
    <div ref={rail} className="mk-reading" data-start="true">
      <div className="mk-reading-scale" aria-hidden="true">
        <div className="mk-reading-tape">{majorTicks.map((n) => <i key={n} style={{ top: `${n}%` }}>{n}</i>)}</div>
      </div>
      <div className="mk-reading-position" aria-hidden="true"><span ref={percentage}>0%</span></div>
      <nav className="mk-reading-links" aria-label="页面章节">
        {chapters.map(({ id, label }, index) => <a href={`#${id}`} key={id} aria-current={active === index ? "location" : undefined}
          data-next={index === active + 1 || undefined}>{label}</a>)}
      </nav>
    </div>
  );
}
