// [CUSTOM — Angkon's fork] Resizable 3-panel widths: drag the
// divider between list|chat and chat|details to widen/narrow.
// Sizes remembered per browser (localStorage), shared by WhatsApp,
// every channel panel and the unified Inbox. Desktop (lg+) only —
// mobile stacking is unchanged.

"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export const PANEL_WIDTHS_KEY = "wacrm:panel-widths";
export const LEFT_DEFAULT = 320; // w-80
export const RIGHT_DEFAULT = 280; // w-70
export const LEFT_MIN = 220;
export const LEFT_MAX = 560;
export const RIGHT_MIN = 220;
export const RIGHT_MAX = 520;

export interface PanelWidths {
  left: number;
  right: number;
}

export function clampPanelWidths(w: Partial<PanelWidths> | null | undefined): PanelWidths {
  const clamp = (v: unknown, min: number, max: number, fallback: number) =>
    typeof v === "number" && Number.isFinite(v)
      ? Math.min(max, Math.max(min, Math.round(v)))
      : fallback;
  return {
    left: clamp(w?.left, LEFT_MIN, LEFT_MAX, LEFT_DEFAULT),
    right: clamp(w?.right, RIGHT_MIN, RIGHT_MAX, RIGHT_DEFAULT),
  };
}

export function usePanelWidths() {
  const [widths, setWidths] = useState<PanelWidths>({
    left: LEFT_DEFAULT,
    right: RIGHT_DEFAULT,
  });

  useEffect(() => {
    try {
      const raw = localStorage.getItem(PANEL_WIDTHS_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate from localStorage after mount
      if (raw) setWidths(clampPanelWidths(JSON.parse(raw)));
    } catch {
      /* storage unavailable — defaults stay */
    }
  }, []);

  const save = useCallback((next: PanelWidths) => {
    setWidths(next);
    try {
      localStorage.setItem(PANEL_WIDTHS_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }, []);

  const drag = useCallback(
    (side: "left" | "right") => (e: React.PointerEvent) => {
      if (window.innerWidth < 1024) return;
      e.preventDefault();
      const startX = e.clientX;
      const start = widths;
      const move = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        save(
          clampPanelWidths(
            side === "left"
              ? { ...start, left: start.left + dx }
              : { ...start, right: start.right - dx },
          ),
        );
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    },
    [widths, save],
  );

  const reset = useCallback(
    () => save({ left: LEFT_DEFAULT, right: RIGHT_DEFAULT }),
    [save],
  );

  return { widths, drag, reset };
}

/** Thin drag divider; double-click resets both panels. Desktop only. */
export function PanelDragHandle({
  side,
  onDrag,
  onReset,
}: {
  side: "left" | "right";
  onDrag: (e: React.PointerEvent) => void;
  onReset: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      role="separator"
      aria-orientation="vertical"
      aria-label={side === "left" ? "Resize conversation list" : "Resize details panel"}
      title="Drag to resize · double-click to reset"
      onPointerDown={onDrag}
      onDoubleClick={onReset}
      className={`absolute top-0 z-10 hidden h-full w-1.5 cursor-col-resize touch-none select-none lg:block ${
        side === "left" ? "-right-1" : "-left-1"
      } after:absolute after:top-0 after:h-full after:w-px after:bg-transparent hover:after:bg-primary/50 active:after:bg-primary ${
        side === "left" ? "after:right-1" : "after:left-1"
      }`}
    />
  );
}
