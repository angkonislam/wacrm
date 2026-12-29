// [CUSTOM — Angkon's fork] Phone input with auto country code
// (2026-12-29): flag + dial-code selector (Malaysia +60 and
// Bangladesh +880 pinned) beside a local-number field. The
// parent always receives the E.164 value (+60123456789) — or
// the raw text while it is still too short to normalize, so
// existing validation can complain. Typing a full +880… /
// 880… number switches the selector instead of double-prefixing.

"use client";

import { useMemo, useState } from "react";
import { useLocale } from "next-intl";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  DEFAULT_CALLING_CODE,
  normalizeWithCountry,
  phoneCountryChoices,
  splitPhone,
} from "./logic";

interface PhoneInputProps {
  id?: string;
  /** Stored value (E.164, digits-only, or local). */
  value: string;
  /** Receives E.164 (+…) when valid, raw text otherwise, "" empty. */
  onChange: (value: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  defaultCallingCode?: string;
  disabled?: boolean;
}

export function PhoneInput({
  id,
  value,
  onChange,
  onBlur,
  placeholder,
  className,
  inputClassName,
  defaultCallingCode = DEFAULT_CALLING_CODE,
  disabled,
}: PhoneInputProps) {
  const locale = useLocale();
  const choices = useMemo(() => phoneCountryChoices(), []);
  const regionNames = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale], { type: "region" });
    } catch {
      return null;
    }
  }, [locale]);

  const initial = splitPhone(value, defaultCallingCode);
  const [callingCode, setCallingCode] = useState(initial.callingCode);
  const [local, setLocal] = useState(initial.local);
  const [lastEmitted, setLastEmitted] = useState<string | null>(null);

  // Re-sync when the parent loads a different stored number
  // (dialog reopened, contact fetched) — but never fight typing.
  const [prevValue, setPrevValue] = useState(value);
  if (value !== prevValue) {
    setPrevValue(value);
    if (value !== lastEmitted) {
      const next = splitPhone(value, defaultCallingCode);
      setCallingCode(next.callingCode);
      setLocal(next.local);
      setLastEmitted(value);
    }
  }

  function emit(code: string, localValue: string) {
    const trimmed = localValue.trim();
    const out = !trimmed
      ? ""
      : (normalizeWithCountry(trimmed, code) ?? trimmed);
    setLastEmitted(out);
    onChange(out);
  }

  function handleLocalChange(next: string) {
    // Pasted/typed full international number: adopt its country.
    if (next.trim().startsWith("+") || next.trim().startsWith("00")) {
      const split = splitPhone(next, callingCode);
      if (split.local && split.local !== next) {
        setCallingCode(split.callingCode);
        setLocal(split.local);
        emit(split.callingCode, split.local);
        return;
      }
    }
    setLocal(next);
    emit(callingCode, next);
  }

  return (
    <div className={cn("flex gap-2", className)}>
      <select
        aria-label="Country code"
        value={callingCode}
        disabled={disabled}
        onChange={(e) => {
          setCallingCode(e.target.value);
          emit(e.target.value, local);
        }}
        className="bg-muted border-border text-foreground h-9 w-[8.25rem] shrink-0 rounded-md border px-2 text-sm outline-none disabled:opacity-50"
      >
        {choices.map((choice) => (
          <option key={choice.callingCode} value={choice.callingCode}>
            {choice.flag} {regionNames?.of(choice.region) ?? choice.region}{" "}
            +{choice.callingCode}
          </option>
        ))}
      </select>
      <Input
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        value={local}
        disabled={disabled}
        onChange={(e) => handleLocalChange(e.target.value)}
        onBlur={onBlur}
        placeholder={placeholder ?? "012-345 6789"}
        className={cn(
          "bg-muted border-border text-foreground placeholder:text-muted-foreground min-w-0 flex-1",
          inputClassName,
        )}
      />
    </div>
  );
}
