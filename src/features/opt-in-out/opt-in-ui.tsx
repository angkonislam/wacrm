// [CUSTOM — Angkon's fork] Opt-in/Opt-out (roadmap #6) UI pieces:
// badge for lists, and the contact-detail control (badge + source/
// dates + agent toggle). See README.md.
"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import type { Contact } from "@/types";
import {
  contactOptInStatus,
  isMissingOptInColumn,
  optInTransition,
  type MarketingOptInStatus,
} from "./logic";

const BADGE_CLASSES: Record<MarketingOptInStatus, string> = {
  opted_in:
    "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  opted_out: "bg-rose-500/15 text-rose-700 dark:text-rose-400",
  unknown: "bg-muted text-muted-foreground",
};

export function OptInBadge({
  status,
}: {
  status: MarketingOptInStatus;
}) {
  const t = useTranslations("OptInOut");
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium whitespace-nowrap ${BADGE_CLASSES[status]}`}
    >
      {t(`badge.${status}`)}
    </span>
  );
}

/** Update one contact's marketing consent (agent+; RLS enforces).
 *  'pending' = migration 079 not applied yet (pre-merge preview). */
export async function setContactOptIn(
  contactId: string,
  current: MarketingOptInStatus,
  action: "opt_in" | "opt_out",
  source: "manual" | "order" = "manual",
): Promise<"ok" | "pending" | "failed"> {
  const patch = optInTransition(current, action, source);
  if (!patch) return "ok";
  const { error } = await createClient()
    .from("contacts")
    .update(patch)
    .eq("id", contactId);
  if (error) {
    if (isMissingOptInColumn(error)) return "pending";
    console.error("[opt-in-out] update failed:", error.message);
    return "failed";
  }
  return "ok";
}

export function OptInControl({
  contact,
  canEdit,
  onChanged,
}: {
  contact: Contact;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations("OptInOut");
  const locale = useLocale();
  const [saving, setSaving] = useState(false);
  const status = contactOptInStatus(contact);

  async function toggle(action: "opt_in" | "opt_out") {
    setSaving(true);
    const result = await setContactOptIn(contact.id, status, action);
    setSaving(false);
    if (result === "ok") {
      toast.success(t("toastUpdated"));
      onChanged();
    } else {
      toast.error(t(result === "pending" ? "toastPending" : "toastFailed"));
    }
  }

  const fmt = (iso?: string | null) =>
    iso ? new Date(iso).toLocaleDateString(locale) : null;

  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-foreground">
          {t("detailTitle")}
        </p>
        <OptInBadge status={status} />
      </div>
      <p className="text-xs text-muted-foreground">{t("detailHint")}</p>
      <div className="space-y-0.5 text-xs text-muted-foreground">
        {contact.opt_in_source && (
          <p>
            {t("sourceLabel")}:{" "}
            {t(`source.${contact.opt_in_source}`)}
          </p>
        )}
        {fmt(contact.opt_in_at) && (
          <p>
            {t("optInAt")}: {fmt(contact.opt_in_at)}
          </p>
        )}
        {fmt(contact.opt_out_at) && (
          <p>
            {t("optOutAt")}: {fmt(contact.opt_out_at)}
            {contact.opt_out_reason
              ? ` · ${t("optOutReason")}: ${contact.opt_out_reason}`
              : ""}
          </p>
        )}
      </div>
      {canEdit && (
        <div className="flex gap-2">
          {status !== "opted_in" && (
            <Button
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => toggle("opt_in")}
            >
              {saving && <Loader2 className="size-3.5 animate-spin" />}
              {t("markOptedIn")}
            </Button>
          )}
          {status !== "opted_out" && (
            <Button
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => toggle("opt_out")}
            >
              {saving && <Loader2 className="size-3.5 animate-spin" />}
              {t("markOptedOut")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
