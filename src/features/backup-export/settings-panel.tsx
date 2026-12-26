// [CUSTOM — Angkon's fork] Backup / Export settings panel
// (roadmap #9). Owner/admin only: one-click full JSON backup,
// CSV downloads, import with dry-run preview + confirm, and the
// weekly-backup reminder. Supabase free plan has no automatic
// backups — this panel is the safety net.

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { AlertTriangle, DatabaseBackup, Download, Loader2, Upload } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { parseImportFile, type BackupFile } from "./logic";

interface Status {
  pendingMigration: boolean;
  lastExportAt: string | null;
  due: boolean;
}
interface Summary {
  contacts: { insert: number; skipped: number; invalid: number };
  products: { insert: number; skipped: number; invalid: number };
  orders: { insert: number; skipped: number; invalid: number };
}

export function BackupSettingsPanel() {
  const t = useTranslations("Backup");
  const locale = useLocale();
  const { canManageMembers } = useAuth();
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<{
    filename: string;
    data: BackupFile["data"];
    summary: Summary;
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/backup");
      if (!res.ok) throw new Error(String(res.status));
      setStatus((await res.json()) as Status);
    } catch {
      toast.error(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (canManageMembers) void load();
    else setLoading(false);
  }, [canManageMembers, load]);

  const download = useCallback(
    async (kind: string) => {
      setBusy(kind);
      try {
        const res = await fetch("/api/backup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind }),
        });
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        const disposition = res.headers.get("Content-Disposition") ?? "";
        const filename =
          disposition.match(/filename="([^"]+)"/)?.[1] ??
          `miyardokan-crm-backup-${kind}`;
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
        toast.success(t("downloaded"));
        void load();
      } catch {
        toast.error(t("downloadFailed"));
      } finally {
        setBusy(null);
      }
    },
    [load, t],
  );

  const onFile = useCallback(
    async (file: File) => {
      setBusy("import");
      try {
        const parsed = parseImportFile(file.name, await file.text());
        const res = await fetch("/api/backup/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ data: parsed.data, dryRun: true }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          summary?: Summary;
          error?: string;
        };
        if (!res.ok || !json.summary) throw new Error(json.error ?? "dry_run");
        setPendingImport({
          filename: file.name,
          data: parsed.data,
          summary: json.summary,
        });
      } catch {
        toast.error(t("importInvalid"));
      } finally {
        setBusy(null);
        if (fileRef.current) fileRef.current.value = "";
      }
    },
    [t],
  );

  const confirmImport = useCallback(async () => {
    if (!pendingImport) return;
    setBusy("import");
    try {
      const res = await fetch("/api/backup/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: pendingImport.data, dryRun: false }),
      });
      if (!res.ok) throw new Error(String(res.status));
      toast.success(t("importDone"));
      setPendingImport(null);
    } catch {
      toast.error(t("importFailed"));
    } finally {
      setBusy(null);
    }
  }, [pendingImport, t]);

  if (!canManageMembers) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <DatabaseBackup className="size-5 text-primary" /> {t("title")}
          </CardTitle>
          <CardDescription>{t("adminOnly")}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const summaryLine = (s: Summary) =>
    t("importSummary", {
      contacts: s.contacts.insert,
      products: s.products.insert,
      orders: s.orders.insert,
      skipped:
        s.contacts.skipped + s.products.skipped + s.orders.skipped,
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <DatabaseBackup className="size-5 text-primary" /> {t("title")}
        </CardTitle>
        <CardDescription>{t("desc")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {loading ? (
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">{t("lastExport")}:</span>
              <span className="font-medium">
                {status?.lastExportAt
                  ? new Intl.DateTimeFormat(locale, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(status.lastExportAt))
                  : t("never")}
              </span>
              {status?.due && (
                <Badge variant="destructive" className="gap-1">
                  <AlertTriangle className="size-3" /> {t("dueBadge")}
                </Badge>
              )}
            </div>
            {status?.due && (
              <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
                {t("dueWarning")}
              </p>
            )}
            {status?.pendingMigration && (
              <p className="text-sm text-muted-foreground">{t("pendingNote")}</p>
            )}

            <div className="space-y-2">
              <p className="text-sm font-medium">{t("fullTitle")}</p>
              <p className="text-sm text-muted-foreground">{t("fullDesc")}</p>
              <Button onClick={() => void download("full")} disabled={!!busy}>
                {busy === "full" ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Download className="size-4" />
                )}
                {t("downloadFull")}
              </Button>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">{t("csvTitle")}</p>
              <div className="flex flex-wrap gap-2">
                {(["contacts", "orders", "products", "payments"] as const).map(
                  (kind) => (
                    <Button
                      key={kind}
                      variant="outline"
                      onClick={() => void download(kind)}
                      disabled={!!busy}
                    >
                      {busy === kind ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Download className="size-4" />
                      )}
                      {t(`csv_${kind}`)}
                    </Button>
                  ),
                )}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">{t("importTitle")}</p>
              <p className="text-sm text-muted-foreground">{t("importDesc")}</p>
              <input
                ref={fileRef}
                type="file"
                accept=".json,.csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void onFile(f);
                }}
              />
              <Button
                variant="outline"
                onClick={() => fileRef.current?.click()}
                disabled={!!busy}
              >
                {busy === "import" ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Upload className="size-4" />
                )}
                {t("importButton")}
              </Button>
            </div>

            <p className="text-sm text-muted-foreground">{t("routine")}</p>
          </>
        )}
      </CardContent>

      <Dialog
        open={!!pendingImport}
        onOpenChange={(open) => !open && setPendingImport(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("importConfirmTitle")}</DialogTitle>
            <DialogDescription>
              {pendingImport
                ? `${pendingImport.filename} — ${summaryLine(pendingImport.summary)} ${t("importConfirmDesc")}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingImport(null)}>
              {t("cancel")}
            </Button>
            <Button onClick={() => void confirmImport()} disabled={!!busy}>
              {busy === "import" && <Loader2 className="size-4 animate-spin" />}
              {t("importConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
