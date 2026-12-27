"use client";
// [CUSTOM — Angkon's fork]
// Settings → Labels: CRUD for conversation labels with colors +
// one-click seed examples. Agent+ can edit; viewer sees read-only.
// Pre-087 shows the pending-migration notice instead of crashing.

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Loader2, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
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
  LABEL_COLORS,
  validateLabelInput,
  type ConversationLabel,
} from "./logic";
import { notifyLabelsChanged } from "./use-labels";

export function LabelsSettingsPanel() {
  const t = useTranslations("Labels");
  const [pendingMigration, setPendingMigration] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [labels, setLabels] = useState<ConversationLabel[]>([]);
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(LABEL_COLORS[0]);

  const load = useCallback(async () => {
    const res = await fetch("/api/labels?channel=whatsapp", {
      cache: "no-store",
    });
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    setPendingMigration(Boolean(data.pendingMigration));
    setCanEdit(Boolean(data.canEdit));
    setLabels(data.labels ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setColor(LABEL_COLORS[0]);
  };

  const save = async () => {
    const input = validateLabelInput({ name, color });
    if (!input) {
      toast.error(t("invalidLabel"));
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/labels", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          editingId ? { id: editingId, ...input } : input,
        ),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(
          data.error === "duplicate_name" ? t("duplicateName") : t("saveFailed"),
        );
        return;
      }
      toast.success(t("saved"));
      resetForm();
      notifyLabelsChanged();
      await load();
    } finally {
      setBusy(false);
    }
  };

  const remove = async (label: ConversationLabel) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/labels?id=${label.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        toast.error(t("saveFailed"));
        return;
      }
      toast.success(t("deleted"));
      if (editingId === label.id) resetForm();
      notifyLabelsChanged();
      await load();
    } finally {
      setBusy(false);
    }
  };

  const seed = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/labels/seed", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(t("saveFailed"));
        return;
      }
      toast.success(t("seeded", { count: data.seeded ?? 0 }));
      notifyLabelsChanged();
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settingsTitle")}</CardTitle>
        <CardDescription>{t("settingsHelp")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {pendingMigration && (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            {t("pendingMigration")}
          </p>
        )}

        <div className="space-y-2">
          {labels.map((label) => (
            <div
              key={label.id}
              className="flex items-center gap-3 rounded-md border p-3"
            >
              <span
                className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium text-white"
                style={{ backgroundColor: label.color }}
              >
                {label.name}
              </span>
              <span className="text-xs text-muted-foreground">{label.color}</span>
              {canEdit && (
                <span className="ml-auto flex gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={busy}
                    aria-label={t("edit")}
                    onClick={() => {
                      setEditingId(label.id);
                      setName(label.name);
                      setColor(label.color);
                    }}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={busy}
                    aria-label={t("delete")}
                    onClick={() => void remove(label)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </span>
              )}
            </div>
          ))}
          {labels.length === 0 && !pendingMigration && (
            <p className="text-sm text-muted-foreground">{t("noLabelsYet")}</p>
          )}
        </div>

        {canEdit && !pendingMigration && (
          <div className="space-y-3 border-t pt-4">
            <div className="space-y-1.5">
              <Label htmlFor="label-name">{t("nameLabel")}</Label>
              <Input
                id="label-name"
                value={name}
                maxLength={40}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("namePlaceholder")}
              />
            </div>
            <div className="space-y-1.5">
              <Label>{t("colorLabel")}</Label>
              <div className="flex flex-wrap items-center gap-2">
                {LABEL_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={c}
                    onClick={() => setColor(c)}
                    className={cn(
                      "h-7 w-7 rounded-full border-2",
                      color === c
                        ? "border-foreground"
                        : "border-transparent",
                    )}
                    style={{ backgroundColor: c }}
                  />
                ))}
                <input
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  aria-label={t("customColor")}
                  className="h-7 w-10 cursor-pointer rounded border bg-transparent"
                />
                <span
                  className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium text-white"
                  style={{ backgroundColor: color }}
                >
                  {name.trim() || t("preview")}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || !name.trim()} onClick={() => void save()}>
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                {editingId ? t("saveChanges") : t("addLabel")}
              </Button>
              {editingId && (
                <Button variant="outline" disabled={busy} onClick={resetForm}>
                  {t("cancel")}
                </Button>
              )}
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void seed()}
              >
                <Sparkles className="h-4 w-4" /> {t("addExamples")}
              </Button>
            </div>
          </div>
        )}
        {!canEdit && !pendingMigration && (
          <p className="text-sm text-muted-foreground">{t("readOnly")}</p>
        )}
      </CardContent>
    </Card>
  );
}
