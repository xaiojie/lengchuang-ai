import { useEffect, useRef, useState, useSyncExternalStore } from "react";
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
  const navWidth = viewport <= 850 ? 0 : collapsed ? 64 : left.value;
  const available = viewport - navWidth;
  const right = usePanelWidth("lc-workspace-tools-width", available * 0.46, 306, Math.max(306, available - 330));
  return { left, right };
}

export function PanelDivider({ side, width }: { side: "left" | "right"; width: ReturnType<typeof usePanelWidth> }) {
  const dividerRef = useRef<HTMLDivElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const widthRef = useRef(width);

  useEffect(() => {
    widthRef.current = width;
  });

  const direction = side === "left" ? 1 : -1;
  const label = side === "left" ? "调整项目导航宽度" : "调整工具面板宽度";

  useEffect(() => () => cleanupRef.current?.(), []);

  return (
    <div
      ref={dividerRef}
      className={"ws-divider ws-divider-" + side}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={label}
      aria-controls={side === "left" ? "ws-navigation" : "ws-tool-panel"}
      aria-valuenow={width.value}
      aria-valuemin={width.min}
      aria-valuemax={width.max}
      aria-valuetext={width.value + " 像素"}
      title={label + "（可拖动或使用左右方向键）"}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 64 : 16;
        const sizes: Record<string, number> = {
          Home: width.min,
          End: width.max,
          ArrowLeft: width.value - direction * step,
          ArrowRight: width.value + direction * step,
        };
        if (!Object.hasOwn(sizes, event.key)) return;
        event.preventDefault();
        width.commit(sizes[event.key]);
      }}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        event.preventDefault();
        cleanupRef.current?.();

        const el = dividerRef.current;
        if (el) el.dataset.dragging = "true";

        const pointerId = event.pointerId;
        const startX = event.clientX;
        const startSize = widthRef.current.value;
        let latestSize = startSize;

        const compute = (clientX: number) => {
          const w = widthRef.current;
          return clamp(startSize + (clientX - startX) * direction, w.min, w.max);
        };

        const cleanup = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onCancel);
          window.removeEventListener("blur", onCancel);
          if (el) delete el.dataset.dragging;
          cleanupRef.current = null;
        };

        const finish = (commitSize: number) => {
          cleanup();
          widthRef.current.commit(commitSize);
        };

        const onMove = (e: PointerEvent) => {
          if (e.pointerId !== pointerId) return;
          latestSize = compute(e.clientX);
          widthRef.current.setDrag(latestSize);
        };

        const onUp = (e: PointerEvent) => {
          if (e.pointerId !== pointerId) return;
          finish(compute(e.clientX));
        };

        const onCancel = () => finish(latestSize);

        cleanupRef.current = cleanup;
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onCancel);
        window.addEventListener("blur", onCancel);
      }}
    />
  );
}
