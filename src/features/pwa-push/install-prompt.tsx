// [CUSTOM — Angkon's fork]
// Small dismissible install banner, shown only when the browser
// offers beforeinstallprompt (Android/Chrome/Edge) and the app is
// not already installed. Dismissal is remembered for 30 days.
"use client";

import { useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Download, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isStandaloneDisplay } from "./logic";
import {
  getDeferredInstallPrompt,
  promptInstall,
  subscribeInstallPrompt,
} from "./register-sw";

const DISMISS_KEY = "wacrm-pwa-install-dismissed-at";
const DISMISS_MS = 30 * 24 * 60 * 60 * 1000;

export function InstallPromptBanner() {
  const t = useTranslations("PwaPush");
  const prompt = useSyncExternalStore(
    subscribeInstallPrompt,
    getDeferredInstallPrompt,
    () => null,
  );
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    const at = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
    const standalone = isStandaloneDisplay(
      window.matchMedia("(display-mode: standalone)").matches,
      (navigator as { standalone?: boolean }).standalone,
    );
    return standalone || Date.now() - at < DISMISS_MS;
  });

  if (!prompt || dismissed) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
    setDismissed(true);
  };

  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-4 py-3">
      <Download className="h-5 w-5 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">{t("bannerTitle")}</p>
        <p className="text-xs text-muted-foreground">{t("bannerDesc")}</p>
      </div>
      <Button
        size="sm"
        onClick={() => {
          void promptInstall().then((accepted) => {
            if (accepted) setDismissed(true);
          });
        }}
      >
        {t("bannerInstall")}
      </Button>
      <Button size="icon" variant="ghost" onClick={dismiss} aria-label={t("bannerDismiss")}>
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
}
