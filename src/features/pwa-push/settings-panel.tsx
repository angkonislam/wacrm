// [CUSTOM — Angkon's fork]
// Settings → Mobile app: install status + one-tap install
// (beforeinstallprompt; manual steps on iOS), push subscribe /
// unsubscribe for this device, per-user event toggles, test push.
// Shows an honest setup-needed state when VAPID env vars or
// migration 091 are missing — never crashes.
"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Bell, BellOff, CheckCircle2, Loader2, Share, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  DEFAULT_PUSH_PREFS,
  isIosUserAgent,
  isStandaloneDisplay,
  isValidVapidPublicKey,
  type PushPrefs,
} from "./logic";
import {
  getDeferredInstallPrompt,
  promptInstall,
  subscribeInstallPrompt,
} from "./register-sw";

interface PushStatus {
  vapidConfigured: boolean;
  pendingMigration: boolean;
  devices: { id: string; userAgent: string | null }[];
  prefs: PushPrefs;
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export function MobileAppSettingsPanel() {
  const t = useTranslations("PwaPush");
  const installPrompt = useSyncExternalStore(
    subscribeInstallPrompt,
    getDeferredInstallPrompt,
    () => null,
  );
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [thisDeviceOn, setThisDeviceOn] = useState(false);
  const [permission, setPermission] = useState<string>("default");

  const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const pushSupported =
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/push/subscribe");
      if (res.ok) setStatus((await res.json()) as PushStatus);
    } catch {
      // Panel still renders install state; push shows setup-needed.
    } finally {
      setLoading(false);
    }
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration("/").catch(() => undefined);
      const sub = await reg?.pushManager.getSubscription().catch(() => null);
      setThisDeviceOn(Boolean(sub));
    }
    if ("Notification" in window) setPermission(Notification.permission);
  }, []);

  useEffect(() => {
    setInstalled(
      isStandaloneDisplay(
        window.matchMedia("(display-mode: standalone)").matches,
        (navigator as { standalone?: boolean }).standalone,
      ),
    );
    setIsIos(isIosUserAgent(navigator.userAgent));
    void refresh();
  }, [refresh]);

  async function enablePush() {
    if (!isValidVapidPublicKey(vapidPublicKey)) {
      toast.error(t("setupNeededVapid"));
      return;
    }
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== "granted") {
        toast.error(t("permissionDenied"));
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey as string) as BufferSource,
      });
      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: sub.toJSON() }),
      });
      if (!res.ok) throw new Error("save failed");
      toast.success(t("enabledToast"));
      await refresh();
    } catch {
      toast.error(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  async function disablePush() {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await fetch("/api/push/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        }).catch(() => null);
        await sub.unsubscribe().catch(() => false);
      }
      toast.success(t("disabledToast"));
      await refresh();
    } catch {
      toast.error(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    try {
      const res = await fetch("/api/push/test", { method: "POST" });
      const data = (await res.json().catch(() => null)) as { sent?: number } | null;
      if (res.ok && (data?.sent ?? 0) > 0) toast.success(t("testSent"));
      else toast.error(t("testNone"));
    } catch {
      toast.error(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  async function updatePref(key: keyof PushPrefs, value: boolean) {
    const prefs = { ...(status?.prefs ?? DEFAULT_PUSH_PREFS), [key]: value };
    setStatus((s) => (s ? { ...s, prefs } : s));
    const res = await fetch("/api/push/subscribe", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [key]: value }),
    }).catch(() => null);
    if (!res?.ok) {
      toast.error(t("failed"));
      void refresh();
    }
  }

  const setupNeeded =
    !isValidVapidPublicKey(vapidPublicKey) || status?.vapidConfigured === false;
  const prefs = status?.prefs ?? DEFAULT_PUSH_PREFS;
  const toggles: { key: keyof PushPrefs; label: string; desc: string }[] = [
    { key: "notify_messages", label: t("toggleMessages"), desc: t("toggleMessagesDesc") },
    { key: "notify_orders", label: t("toggleOrders"), desc: t("toggleOrdersDesc") },
    { key: "notify_assigned", label: t("toggleAssigned"), desc: t("toggleAssignedDesc") },
  ];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Smartphone className="h-5 w-5" /> {t("installTitle")}
          </CardTitle>
          <CardDescription>{t("installDesc")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {installed ? (
            <p className="flex items-center gap-2 text-sm text-foreground">
              <CheckCircle2 className="h-4 w-4 text-primary" /> {t("installed")}
            </p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">{t("notInstalled")}</p>
              {installPrompt ? (
                <Button onClick={() => void promptInstall()}>{t("installButton")}</Button>
              ) : isIos ? (
                <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                  <li>
                    {t("iosStep1")} <Share className="inline h-4 w-4" />
                  </li>
                  <li>{t("iosStep2")}</li>
                  <li>{t("iosStep3")}</li>
                </ol>
              ) : (
                <p className="text-sm text-muted-foreground">{t("installUnavailable")}</p>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bell className="h-5 w-5" /> {t("pushTitle")}
          </CardTitle>
          <CardDescription>{t("pushDesc")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {loading ? (
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          ) : setupNeeded ? (
            <p className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
              {t("setupNeededVapid")}
            </p>
          ) : status?.pendingMigration ? (
            <p className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
              {t("setupNeededMigration")}
            </p>
          ) : !pushSupported ? (
            <p className="text-sm text-muted-foreground">
              {isIos && !installed ? t("iosPushHint") : t("unsupported")}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <Badge variant={thisDeviceOn ? "default" : "secondary"}>
                  {thisDeviceOn ? t("pushOnThisDevice") : t("pushOffThisDevice")}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  {t("devices", { count: status?.devices.length ?? 0 })}
                </span>
              </div>
              {permission === "denied" ? (
                <p className="text-sm text-muted-foreground">{t("permissionDenied")}</p>
              ) : thisDeviceOn ? (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" disabled={busy} onClick={() => void disablePush()}>
                    <BellOff className="mr-2 h-4 w-4" /> {t("disablePush")}
                  </Button>
                  <Button variant="outline" disabled={busy} onClick={() => void sendTest()}>
                    {t("testButton")}
                  </Button>
                </div>
              ) : (
                <Button disabled={busy} onClick={() => void enablePush()}>
                  <Bell className="mr-2 h-4 w-4" /> {t("enablePush")}
                </Button>
              )}
              <div className="space-y-3 border-t border-border pt-4">
                <p className="text-sm font-medium text-foreground">{t("togglesTitle")}</p>
                {toggles.map(({ key, label, desc }) => (
                  <label key={key} className="flex items-start justify-between gap-4">
                    <span>
                      <span className="block text-sm text-foreground">{label}</span>
                      <span className="block text-xs text-muted-foreground">{desc}</span>
                    </span>
                    <Switch
                      checked={prefs[key]}
                      onCheckedChange={(value) => void updatePref(key, value)}
                    />
                  </label>
                ))}
              </div>
            </>
          )}
          <p className="text-xs text-muted-foreground">{t("cloudflareNote")}</p>
        </CardContent>
      </Card>
    </div>
  );
}
