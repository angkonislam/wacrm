// [CUSTOM — Angkon's fork] Shared 3-panel shell matching the
// WhatsApp inbox exactly: w-80 search+list | doodle center |
// w-70 details, drag-resizable (resizable-panels.tsx). Used by Facebook/Instagram/TikTok/Website/Email
// and the unified Inbox so every channel looks the same.

"use client";

import { createContext, useContext, type ReactNode } from "react";
import { PanelDragHandle, usePanelWidths } from "./resizable-panels";
import { MessageSquare, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";

export const DOODLE_BG = "bg-background bg-[url('/inbox-doodle.svg')] bg-repeat";

const PanelWidthsContext = createContext<ReturnType<typeof usePanelWidths> | null>(null);

export function PanelShell({ banner, children }: { banner?: ReactNode; children: ReactNode }) {
  const panels = usePanelWidths();
  return (
    <PanelWidthsContext.Provider value={panels}>
      <div className="-m-4 flex h-[calc(100vh-3.5rem)] flex-col overflow-hidden sm:-m-6">
        {banner}
        <div className="flex flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
          {children}
        </div>
      </div>
    </PanelWidthsContext.Provider>
  );
}

function usePanels() {
  return useContext(PanelWidthsContext);
}

/** lg-only width style; mobile keeps full-width stacking. */
function lgWidth(width: number | undefined): React.CSSProperties | undefined {
  return width ? ({ "--panel-w": `${width}px` } as React.CSSProperties) : undefined;
}

export function PanelBanner({ children }: { children: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center justify-center gap-2 border-b border-amber-500/20 bg-amber-500/10 px-4 py-2">
      <p className="text-xs text-amber-500">{children}</p>
    </div>
  );
}

export function PanelLeft({
  search,
  onSearch,
  searchPlaceholder,
  headerExtra,
  children,
}: {
  search: string;
  onSearch: (value: string) => void;
  searchPlaceholder: string;
  headerExtra?: ReactNode;
  children: ReactNode;
}) {
  const panels = usePanels();
  return (
    <div
      style={lgWidth(panels?.widths.left)}
      className="relative flex max-h-[45vh] w-full shrink-0 flex-col border-b border-border bg-card lg:h-full lg:max-h-none lg:w-(--panel-w) lg:border-b-0 lg:border-r"
    >
      <div className="space-y-2 border-b border-border p-3">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder={searchPlaceholder}
            className="border-border bg-muted pl-9 text-sm text-foreground placeholder-muted-foreground focus:border-primary/50"
          />
        </div>
        {headerExtra}
      </div>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">{children}</div>
      {panels && <PanelDragHandle side="left" onDrag={panels.drag("left")} onReset={panels.reset} />}
    </div>
  );
}

export function PanelCenter({
  empty,
  emptyTitle,
  emptyHint,
  children,
}: {
  empty: boolean;
  emptyTitle: string;
  emptyHint?: string;
  children: ReactNode;
}) {
  if (empty) {
    return (
      <div className={cn("flex min-h-[40vh] min-w-0 flex-1 flex-col items-center justify-center lg:min-h-0", DOODLE_BG)}>
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-muted">
          <MessageSquare className="h-8 w-8 text-muted-foreground" />
        </div>
        <h3 className="mt-4 text-sm font-medium text-muted-foreground">{emptyTitle}</h3>
        {emptyHint && <p className="mt-1 text-xs text-muted-foreground">{emptyHint}</p>}
      </div>
    );
  }
  return (
    <div className={cn("flex min-h-[50vh] min-w-0 flex-1 flex-col lg:min-h-0", DOODLE_BG)}>
      {children}
    </div>
  );
}

export function PanelCenterHeader({ children }: { children: ReactNode }) {
  return <div className="shrink-0 space-y-1 border-b border-border bg-card px-4 py-3">{children}</div>;
}

export function PanelRight({ children }: { children: ReactNode }) {
  const panels = usePanels();
  return (
    <div
      style={lgWidth(panels?.widths.right)}
      className="relative flex w-full shrink-0 flex-col border-t border-border bg-card lg:h-full lg:w-(--panel-w) lg:border-l lg:border-t-0"
    >
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">{children}</div>
      {panels && <PanelDragHandle side="right" onDrag={panels.drag("right")} onReset={panels.reset} />}
    </div>
  );
}

export function PanelRightEmpty({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center">
      <p className="text-sm text-muted-foreground">{children}</p>
    </div>
  );
}
