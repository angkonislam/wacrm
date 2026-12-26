"use client";
// [CUSTOM — Angkon's fork]
// "/" canned-response picker: render inside a relative wrapper around
// a composer input. Shows when value is "/query"; click inserts the
// body as editable text (never auto-sends) and bumps usage count.

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Zap } from "lucide-react";
import {
  filterCanned,
  slashQuery,
  type CannedResponse,
} from "./logic";

export function CannedPicker({
  value,
  onInsert,
}: {
  value: string;
  onInsert: (text: string) => void;
}) {
  const t = useTranslations("CannedResponses");
  const query = slashQuery(value);
  const [items, setItems] = useState<CannedResponse[]>([]);

  useEffect(() => {
    if (query === null) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/canned-responses", {
          cache: "no-store",
        });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok) {
          setItems((data.canned_responses as CannedResponse[]) ?? []);
        }
      } catch {
        /* picker is best-effort */
      }
    })();
    return () => {
      cancelled = true;
    };
    // Refetch only when the picker opens, not per keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query === null]);

  if (query === null) return null;
  const matched = filterCanned(items, query).slice(0, 8);

  return (
    <div className="absolute bottom-full left-0 z-50 mb-2 max-h-64 w-80 max-w-[90vw] overflow-y-auto rounded-xl border bg-popover p-1 shadow-lg">
      <p className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
        {t("pickerTitle")}
      </p>
      {matched.length === 0 && (
        <p className="px-2 py-2 text-sm text-muted-foreground">
          {t("pickerEmpty")}
        </p>
      )}
      {matched.map((item) => (
        <button
          key={item.id}
          type="button"
          className="flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left hover:bg-muted"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onInsert(item.content_text ?? "");
            void fetch(`/api/canned-responses/${item.id}/use`, {
              method: "POST",
            }).catch(() => {});
          }}
        >
          <Zap className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">
              {item.shortcut ? `/${item.shortcut} · ` : ""}
              {item.title}
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              {item.content_text}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}
