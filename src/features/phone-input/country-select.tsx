// [CUSTOM — Angkon's fork] Google-style country selector
// (2026-12-29): flag image + country name + dial code,
// searchable. Flag emoji render as plain letters ("MY") on
// Windows, so flags are real images (flagcdn, lazy-loaded).
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { Check, ChevronDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  flagImageUrl,
  phoneCountryChoices,
  type PhoneCountryChoice,
} from "./logic";

interface CountrySelectProps {
  value: string;
  onChange: (callingCode: string) => void;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}

export function CountryFlag({ region, className }: { region: string; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={flagImageUrl(region)}
      srcSet={`${flagImageUrl(region, 80)} 2x`}
      alt=""
      width={20}
      height={15}
      loading="lazy"
      className={cn("block h-[15px] w-5 shrink-0 self-center rounded-[2px] object-cover ring-1 ring-black/10", className)}
    />
  );
}

export function CountrySelect({
  value,
  onChange,
  disabled,
  className,
  ariaLabel = "Country code",
}: CountrySelectProps) {
  const locale = useLocale();
  const choices = useMemo(() => phoneCountryChoices(), []);
  const names = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale], { type: "region" });
    } catch {
      return null;
    }
  }, [locale]);
  const nameOf = (c: PhoneCountryChoice) => names?.of(c.region) ?? c.region;
  const selected = choices.find((c) => c.callingCode === value) ?? choices[0];

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^\+/, "");
    if (!q) return choices;
    return choices.filter(
      (c) =>
        nameOf(c).toLowerCase().includes(q) ||
        c.region.toLowerCase().includes(q) ||
        c.callingCode.startsWith(q),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choices, query, names]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    searchRef.current?.focus();
    function onDoc(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={cn("relative shrink-0", className)}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className="bg-muted border-border text-foreground flex h-9 items-center gap-1.5 rounded-md border px-2 text-sm outline-none disabled:opacity-50"
      >
        <CountryFlag region={selected.region} />
        <span className="font-medium">+{selected.callingCode}</span>
        <ChevronDown className="text-muted-foreground size-3.5" />
      </button>
      {open && (
        <div className="bg-popover text-popover-foreground absolute left-0 top-full z-50 mt-1 w-64 overflow-hidden rounded-lg shadow-lg ring-1 ring-black/10">
          <div className="border-border flex items-center gap-2 border-b px-2.5">
            <Search className="text-muted-foreground size-4 shrink-0" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && filtered[0]) {
                  e.preventDefault();
                  onChange(filtered[0].callingCode);
                  setOpen(false);
                }
              }}
              placeholder="Search country"
              className="h-9 w-full bg-transparent text-sm outline-none"
            />
          </div>
          <ul role="listbox" className="max-h-60 overflow-y-auto py-1">
            {filtered.map((c) => (
              <li key={c.callingCode}>
                <button
                  type="button"
                  role="option"
                  aria-selected={c.callingCode === value}
                  onClick={() => {
                    onChange(c.callingCode);
                    setOpen(false);
                  }}
                  className={cn(
                    "hover:bg-muted flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm",
                    c.callingCode === value && "bg-muted font-medium",
                  )}
                >
                  <CountryFlag region={c.region} />
                  <span className="min-w-0 flex-1 truncate">{nameOf(c)}</span>
                  <span className="text-muted-foreground">+{c.callingCode}</span>
                  {c.callingCode === value && <Check className="size-4 shrink-0" />}
                </button>
              </li>
            ))}
            {filtered.length === 0 && (
              <li className="text-muted-foreground px-3 py-3 text-sm">No country found</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
