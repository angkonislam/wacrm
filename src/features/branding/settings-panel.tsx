"use client";
// [CUSTOM — Angkon's fork]
// Settings → Branding: company name + logo, editable any time by
// owner/admin. Shows in the sidebar corner, login pages, browser
// tab title and favicon. Empty fields = shipped defaults.

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ImagePlus, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  LOGO_MIME_TYPES,
  MAX_BRAND_NAME_CHARS,
  MAX_LOGO_BYTES,
  resolveBranding,
} from "./logic";
import { cacheBranding } from "./use-branding";

export function BrandingSettingsPanel() {
  const t = useTranslations("Branding");
  const [pendingMigration, setPendingMigration] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [name, setName] = useState("");
  const [logo, setLogo] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/branding", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    setPendingMigration(Boolean(data.pendingMigration));
    setCanEdit(Boolean(data.canEdit));
    setName(data.branding?.name ?? "");
    setLogo(data.branding?.logo ?? "");
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const preview = resolveBranding({ name, logo });

  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (!(LOGO_MIME_TYPES as readonly string[]).includes(file.type)) {
      toast.error(t("logoTypeError"));
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      toast.error(t("logoSizeError", { kb: MAX_LOGO_BYTES / 1024 }));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setLogo(String(reader.result ?? ""));
    reader.onerror = () => toast.error(t("logoReadError"));
    reader.readAsDataURL(file);
  };

  const save = async (next: { name: string; logo: string }) => {
    setBusy(true);
    try {
      const res = await fetch("/api/branding", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(
          data.error === "pending-migration"
            ? t("pendingMigration")
            : t("saveFailed"),
        );
        return;
      }
      setName(data.branding.name);
      setLogo(data.branding.logo);
      cacheBranding(data.branding);
      toast.success(t("saved"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("desc")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {pendingMigration && (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
            {t("pendingMigration")}
          </p>
        )}
        {!canEdit && !pendingMigration && (
          <p className="text-sm text-muted-foreground">{t("adminOnly")}</p>
        )}

        {/* Live preview, exactly like the sidebar corner */}
        <div>
          <Label>{t("preview")}</Label>
          <div className="mt-2 flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={preview.logo}
              alt=""
              className="h-8 w-8 shrink-0 rounded-lg object-cover"
            />
            <span className="truncate text-sm font-semibold text-foreground">
              {preview.name}
            </span>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="brand-name">{t("companyName")}</Label>
          <Input
            id="brand-name"
            value={name}
            maxLength={MAX_BRAND_NAME_CHARS}
            disabled={!canEdit || busy}
            placeholder={t("companyNamePlaceholder")}
            onChange={(e) => setName(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {t("companyNameHint")}
          </p>
        </div>

        <div className="space-y-2">
          <Label>{t("logo")}</Label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              className="hidden"
              onChange={(e) => {
                onFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Button
              type="button"
              variant="outline"
              disabled={!canEdit || busy}
              onClick={() => fileRef.current?.click()}
            >
              <ImagePlus className="mr-2 h-4 w-4" />
              {t("uploadLogo")}
            </Button>
            {logo && (
              <Button
                type="button"
                variant="outline"
                disabled={!canEdit || busy}
                onClick={() => setLogo("")}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                {t("removeLogo")}
              </Button>
            )}
          </div>
          <Input
            value={logo.startsWith("data:") ? "" : logo}
            disabled={!canEdit || busy}
            placeholder={t("logoUrlPlaceholder")}
            onChange={(e) => setLogo(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {t("logoHint", { kb: MAX_LOGO_BYTES / 1024 })}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            disabled={!canEdit || busy}
            onClick={() => void save({ name, logo })}
          >
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t("save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!canEdit || busy}
            onClick={() => void save({ name: "", logo: "" })}
          >
            <RotateCcw className="mr-2 h-4 w-4" />
            {t("resetDefault")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
