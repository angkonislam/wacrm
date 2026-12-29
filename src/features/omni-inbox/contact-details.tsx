// [CUSTOM — Angkon's fork] Customer details line for channel
// conversation headers: phone (tap to call), email, page the
// visitor chatted from. Shown only when the data exists.

"use client";

import { Globe, Mail, Phone } from "lucide-react";

export interface ContactDetails {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
}
export type ContactJoin = ContactDetails | ContactDetails[] | null | undefined;

export const contactOf = (c: ContactJoin): ContactDetails | null =>
  Array.isArray(c) ? (c[0] ?? null) : (c ?? null);

export function ConversationDetails({
  contact,
  email,
  pageUrl,
  fromPageLabel,
}: {
  contact?: ContactJoin;
  email?: string | null;
  pageUrl?: string | null;
  fromPageLabel?: string;
}) {
  const c = contactOf(contact);
  const phone = c?.phone?.trim() ? c.phone.trim() : null;
  const mail = (email ?? c?.email)?.trim() || null;
  if (!phone && !mail && !pageUrl) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
      {phone && (
        <a
          href={`tel:${phone}`}
          className="inline-flex items-center gap-1.5 font-medium text-foreground hover:underline"
        >
          <Phone className="h-3.5 w-3.5" /> {phone}
        </a>
      )}
      {mail && (
        <a href={`mailto:${mail}`} className="inline-flex items-center gap-1.5 hover:underline">
          <Mail className="h-3.5 w-3.5" /> {mail}
        </a>
      )}
      {pageUrl && (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Globe className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            {fromPageLabel ? `${fromPageLabel}: ` : ""}
            {pageUrl}
          </span>
        </span>
      )}
    </div>
  );
}
