"use client";
// [CUSTOM — Angkon's fork]
// Client branding state: sidebar corner, auth pages, browser tab
// title + favicon. Reads GET /api/branding (signed-in) or
// /api/branding/public (signed-out, single-company deployments),
// caches in localStorage so the login page shows the right brand
// instantly on return visits, and listens for the Settings save
// event so changes apply without a reload.

import { useEffect, useState } from "react";
import {
  DEFAULT_BRAND_LOGO,
  DEFAULT_BRAND_NAME,
  resolveBranding,
  type Branding,
} from "./logic";

const CACHE_KEY = "wacrm-branding";
export const BRANDING_CHANGED_EVENT = "wacrm-branding-changed";

export function cacheBranding(b: Branding) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(b));
  } catch {
    // storage unavailable — branding still works from the API
  }
  window.dispatchEvent(new CustomEvent(BRANDING_CHANGED_EVENT));
}

function readCache(): Branding | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Branding>;
    return {
      name: typeof parsed.name === "string" ? parsed.name : "",
      logo: typeof parsed.logo === "string" ? parsed.logo : "",
    };
  } catch {
    return null;
  }
}

function applyTabBranding(name: string, logo: string) {
  // Browser tab title: keep any page-specific prefix, swap the brand.
  if (document.title.includes(" — ")) {
    document.title = `${document.title.split(" — ")[0]} — ${name}`;
  } else if (document.title) {
    document.title = name;
  }
  // Favicon: point the icon link at the custom logo when set.
  if (logo && logo !== DEFAULT_BRAND_LOGO) {
    let link = document.querySelector<HTMLLinkElement>(
      'link[rel="icon"]',
    );
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      document.head.appendChild(link);
    }
    link.href = logo;
  }
}

export function useBranding(publicOnly = false): {
  name: string;
  logo: string;
} {
  const [branding, setBranding] = useState<Branding>(
    () => readCache() ?? { name: "", logo: "" },
  );

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const res = await fetch(
          publicOnly ? "/api/branding/public" : "/api/branding",
          { cache: "no-store" },
        );
        if (!res.ok) return;
        const data = (await res.json()) as { branding?: Branding };
        if (cancelled || !data.branding) return;
        setBranding(data.branding);
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify(data.branding));
        } catch {
          // ignore
        }
      } catch {
        // offline / pre-migration — defaults or cache stay
      }
    };
    void load();

    const onChanged = () => {
      const next = readCache();
      if (next) setBranding(next);
    };
    window.addEventListener(BRANDING_CHANGED_EVENT, onChanged);
    return () => {
      cancelled = true;
      window.removeEventListener(BRANDING_CHANGED_EVENT, onChanged);
    };
  }, [publicOnly]);

  const resolved = resolveBranding(branding);

  useEffect(() => {
    applyTabBranding(resolved.name, resolved.logo);
  }, [resolved.name, resolved.logo]);

  return resolved;
}

export { DEFAULT_BRAND_NAME, DEFAULT_BRAND_LOGO };
