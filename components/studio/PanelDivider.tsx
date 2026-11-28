import { useRef, useState, useSyncExternalStore } from "react";
import { usePreference } from "@/lib/local-preference";

function subscribeViewport(listener: () => void) {
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
}

const viewportWidth = () => document.documentElement.clientWidth;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(value)));

function usePanelWidth(key: string, initial: number, min: number, max: number) {
  const [saved, save] = usePreference(key, "");
  const [drag, setDrag] = useState<number | null>(null);
  const preferred = saved && Number.isFinite(Number(saved)) ? Number(saved) : initial;
  return {
    value: clamp(drag ?? preferred, min, max), min, max, setDrag,
    commit(next: number) {
      save(String(clamp(next, min, max)));
      setDrag(null);
    },
  };
}

export function useWorkspaceWidths(collapsed: boolean) {
  const viewport = useSyncExternalStore(subscribeViewport, viewportWidth, () => 1280);
  const maxNavWidth = clamp(viewport * 0.28, 184, 360);
  const left = usePanelWidth("lc-workspace-nav-width", clamp(viewport * 0.1765, 214, 265), 184, maxNavWidth);
  const navWidth = viewport <= 850 ? 0 : collapsed ? 60 : left.value;
  const available = viewport - navWidth;
  const right = usePanelWidth("lc-workspace-tools-width", available * 0.46, 306, Math.max(306, available - 330));
  return { left, right };
}

export function PanelDivider({ side, width }: { side: "left" | "right"; width: ReturnType<typeof usePanelWidth> }) {
  const origin = useRef<{ pointer: number; x: number; size: number } | null>(null);
  const direction = side === "left" ? 1 : -1;
  const label = side === "left" ? "调整项目导航宽度" : "调整工具面板宽度";
  function sizeAt(x: number) {
    const start = origin.current;
    return start ? clamp(start.size + (x - start.x) * direction, width.min, width.max) : width.value;
  }
  return <div
    className={"ws-divider ws-divider-" + side}
    role="separator" tabIndex={0} aria-orientation="vertical" aria-label={label}
    aria-controls={side === "left" ? "ws-navigation" : "ws-tool-panel"}
    aria-valuenow={width.value} aria-valuemin={width.min} aria-valuemax={width.max} aria-valuetext={width.value + " 像素"}
    title={label + "（可拖动或使用左右方向键）"}
    onKeyDown={event => {
      const step = event.shiftKey ? 64 : 16;
      const sizes: Record<string, number> = {
        Home: width.min, End: width.max,
        ArrowLeft: width.value - direction * step, ArrowRight: width.value + direction * step,
      };
      if (!Object.hasOwn(sizes, event.key)) return;
      event.preventDefault();
      width.commit(sizes[event.key]);
    }}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.focus({preventScroll: true});
      origin.current = { pointer: event.pointerId, x: event.clientX, size: width.value };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.dataset.dragging = "true";
    }}
    onPointerMove={event => {
      if (origin.current?.pointer === event.pointerId) width.setDrag(sizeAt(event.clientX));
    }}
    onPointerUp={event => {
      if (origin.current?.pointer !== event.pointerId) return;
      width.commit(sizeAt(event.clientX));
      origin.current = null;
      event.currentTarget.releasePointerCapture(event.pointerId);
    }}
    onLostPointerCapture={event => {
      origin.current = null;
      delete event.currentTarget.dataset.dragging;
      width.setDrag(null);
    }}
  />;
}
