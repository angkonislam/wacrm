"use client";
// [CUSTOM — Angkon's fork]
// Logo + company name corner mark (sidebar + auth pages). Reads
// Settings → Branding values; defaults to the shipped brand.

import { useBranding } from "./use-branding";

export function BrandMark({
  publicOnly = false,
  className = "text-sm font-semibold text-foreground",
}: {
  publicOnly?: boolean;
  className?: string;
}) {
  const { name, logo } = useBranding(publicOnly);
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={logo}
        alt=""
        className="h-8 w-8 shrink-0 rounded-lg object-cover"
      />
      <span className={`${className} truncate`}>{name}</span>
    </>
  );
}
