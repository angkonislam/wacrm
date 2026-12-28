"use client";
// [CUSTOM — Angkon's fork]
// Settings → Team members → Roles & permissions card: 4 simple
// roles + sensitive switches (no separate Settings section).
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  DEFAULT_PERMISSIONS,
  PERMISSION_KEYS,
  type PermissionKey,
  type RolePermissions,
} from "./logic";
import { ViewAsPicker } from "./view-as";

export function RolePermissionsPanel() {
  const t = useTranslations("RolePermissions");
  const [perms, setPerms] = useState<RolePermissions>(DEFAULT_PERMISSIONS);
  const [canEdit, setCanEdit] = useState(false);
  const [pendingMigration, setPendingMigration] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/role-permissions", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    if (data.permissions) setPerms(data.permissions);
    setCanEdit(Boolean(data.canEdit));
    setPendingMigration(Boolean(data.pendingMigration));
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const save = async () => {
    setBusy(true);
    const res = await fetch("/api/role-permissions", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ permissions: perms }),
    });
    setBusy(false);
    if (res.ok) toast.success(t("saved"));
    else toast.error(t("saveError"));
  };

  const toggle = (key: PermissionKey, value: boolean) =>
    setPerms((p) => ({ ...p, [key]: value }));

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="space-y-1 text-sm text-muted-foreground">
          {(["owner", "admin", "agent", "viewer"] as const).map((r) => (
            <li key={r}>
              <strong className="text-foreground">{t(`roles.${r}`)}</strong> —{" "}
              {t(`roleDesc.${r}`)}
            </li>
          ))}
        </ul>
        {pendingMigration && (
          <p className="text-sm text-amber-600">{t("pendingMigration")}</p>
        )}
        <div className="space-y-3">
          {PERMISSION_KEYS.map((key) => (
            <label key={key} className="flex items-start justify-between gap-4">
              <span className="min-w-0">
                <span className="block text-sm font-medium">{t(`switches.${key}.label`)}</span>
                <span className="block text-xs text-muted-foreground">
                  {t(`switches.${key}.help`)}
                </span>
              </span>
              <Switch
                checked={perms[key]}
                disabled={!canEdit || pendingMigration}
                onCheckedChange={(v) => toggle(key, Boolean(v))}
                aria-label={t(`switches.${key}.label`)}
              />
            </label>
          ))}
        </div>
        {!canEdit && <p className="text-xs text-muted-foreground">{t("readOnly")}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={save} disabled={!canEdit || busy || pendingMigration}>
            {busy && <Loader2 className="size-4 animate-spin" />} {t("save")}
          </Button>
          <ViewAsPicker />
        </div>
      </CardContent>
    </Card>
  );
}
