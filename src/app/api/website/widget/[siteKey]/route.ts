// [CUSTOM — Angkon's fork] Phase 2 #3: Website live chat.
// PUBLIC widget API (no login — called from the shop site by
// public/chat-widget.js). Locks: site key must exist + be
// enabled, Origin must pass the per-site domain allowlist,
// per-IP+key rate limits, spam guard (honeypot/length/links).
// Cloudflare Access must bypass /api/website/widget/* and
// /chat-widget.js for this to work behind Access (README).
//
// GET  ?visitorId=…            -> config + conversation messages
// POST {action:"session", visitorId, name?, phone?, pageUrl?}
// POST {action:"message", visitorId, text, pageUrl?, hp?}

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import {
  checkSpam,
  isOriginAllowed,
  isPlausiblePhone,
  isValidSiteKey,
  isValidVisitorId,
  sanitizePageUrl,
} from "@/features/website-chat/logic";
// [CUSTOM EDIT] Ad Attribution: first-touch capture (best-effort,
// no-ops pre-migration 094).
import { parseAttributionInput } from "@/features/ad-attribution/logic";
import {
  applyFirstTouchToContact,
  applyFirstTouchToConversation,
} from "@/features/ad-attribution/capture";
// [CUSTOM EDIT] Phone country code: visitor country from
// Cloudflare (cf-ipcountry) preselects the dial code; the
// server re-normalizes so a local number can never be stored
// without its country code.
import {
  callingCodeForRegion,
  normalizeWithCountry,
} from "@/features/phone-input/logic";
// [CUSTOM EDIT] Attachments: visitor upload + signed display.
import {
  sanitizeClientAttachments,
  isAllowedMime,
  MAX_ATTACHMENT_BYTES,
  kindFromMime,
  coerceAttachments,
} from "@/features/attachments/logic";
import {
  storeAttachmentBytes,
  externalAttachmentUrl,
} from "@/features/attachments/server";
import {
  captureContact,
  ensureConversation,
  findConversation,
  loadWebsiteIntegration,
  storeVisitorMessage,
  type WebsiteIntegration,
} from "@/features/website-chat/sync";

export const maxDuration = 30;

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("origin");
  return {
    "Access-Control-Allow-Origin": origin ?? "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(
  request: Request,
  body: unknown,
  status = 200,
): NextResponse {
  return NextResponse.json(body, { status, headers: corsHeaders(request) });
}

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(request) });
}

async function gate(
  request: Request,
  siteKey: string,
): Promise<
  | { integration: WebsiteIntegration }
  | { error: NextResponse }
> {
  if (!isValidSiteKey(siteKey)) {
    return { error: json(request, { error: "unknown_site" }, 404) };
  }
  const db = supabaseAdmin();
  const integration = await loadWebsiteIntegration(db, siteKey);
  if (!integration || !integration.enabled) {
    return { error: json(request, { error: "unknown_site" }, 404) };
  }
  if (
    !isOriginAllowed(
      request.headers.get("origin"),
      integration.config.allowedDomains,
    )
  ) {
    return { error: json(request, { error: "origin_not_allowed" }, 403) };
  }
  return { integration };
}

function rateLimited(
  request: Request,
  siteKey: string,
  bucket: string,
  limit: number,
  windowMs: number,
): NextResponse | null {
  const result = checkRateLimit(
    `website:${bucket}:${siteKey}:${getClientIp(request)}`,
    { limit, windowMs },
  );
  if (result.success) return null;
  return json(request, { error: "rate_limited" }, 429);
}

// [CUSTOM EDIT] 2026-12-29 greeting-only fix: name+phone are
// validated but NOT saved until the first real message; the
// widget keeps them locally and sends them with that message.
function pendingContact(
  request: Request,
  body: { name?: string; phone?: string; countryCode?: string },
): { name: string; phone: string } {
  const name = (body.name ?? "").trim().slice(0, 80);
  const phone =
    normalizeWithCountry(
      (body.phone ?? "").trim(),
      body.countryCode ??
        callingCodeForRegion(request.headers.get("cf-ipcountry")),
    ) ?? (body.phone ?? "").trim();
  return { name, phone };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ siteKey: string }> },
) {
  const { siteKey } = await params;
  const gated = await gate(request, siteKey);
  if ("error" in gated) return gated.error;
  const limited = rateLimited(request, siteKey, "poll", 120, 60_000);
  if (limited) return limited;

  const { integration } = gated;
  const visitorId = new URL(request.url).searchParams.get("visitorId") ?? "";
  const base = {
    title: integration.config.title,
    greeting: integration.config.greeting,
    color: integration.config.color,
    requireContact: integration.config.requireContact,
    // [CUSTOM EDIT] Phone country code auto-detect.
    countryCode:
      callingCodeForRegion(request.headers.get("cf-ipcountry")) ?? "60",
  };
  if (!isValidVisitorId(visitorId)) {
    return json(request, { ...base, messages: [], hasContact: false });
  }
  const db = supabaseAdmin();
  // Read-only: polling/page-load never creates a thread. No
  // conversation yet -> empty messages; widget shows the
  // greeting as a local bubble.
  const conversation = await findConversation(db, integration, visitorId);
  if (!conversation) {
    return json(request, { ...base, messages: [], hasContact: false });
  }
  const { data: messages } = await db
    .from("channel_messages")
    .select("id, direction, sender_type, content_text, attachments, source, created_at")
    .eq("account_id", integration.accountId)
    .eq("channel", "website")
    .eq("conversation_id", conversation.id)
    .order("created_at", { ascending: true })
    .limit(200);
  // Sign attachment URLs so the (unauthenticated) visitor can
  // view agent-sent images/files; proxy URLs need CRM auth.
  const signedMessages = await Promise.all(
    (messages ?? []).map(async (m) => ({
      ...m,
      attachments: await Promise.all(
        coerceAttachments(m.attachments).map(async (att) => ({
          ...att,
          url: await externalAttachmentUrl(att, integration.accountId),
        })),
      ),
    })),
  );
  return json(request, {
    ...base,
    messages: signedMessages,
    hasContact: Boolean(conversation.contactId),
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ siteKey: string }> },
) {
  const { siteKey } = await params;
  const gated = await gate(request, siteKey);
  if ("error" in gated) return gated.error;
  const { integration } = gated;

  // [CUSTOM EDIT] Attachments: multipart visitor upload.
  if ((request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    const limited = rateLimited(request, siteKey, "upload", 20, 60_000);
    if (limited) return limited;
    const form = await request.formData().catch(() => null);
    const visitorId = String(form?.get("visitorId") ?? "").trim();
    const file = form?.get("file");
    if (!isValidVisitorId(visitorId) || !(file instanceof File)) {
      return json(request, { error: "bad_upload" }, 400);
    }
    if (!isAllowedMime(file.type) || file.size > MAX_ATTACHMENT_BYTES) {
      return json(request, { error: "file_not_allowed" }, 422);
    }
    const db = supabaseAdmin();
    // Staging a file must not create a thread either: allow
    // when a real conversation/contact exists, or the widget
    // sends its locally-held name+phone for validation.
    const conversation = await findConversation(db, integration, visitorId);
    if (integration.config.requireContact && !conversation?.contactId) {
      const pending = pendingContact(request, {
        name: String(form?.get("name") ?? ""),
        phone: String(form?.get("phone") ?? ""),
        countryCode: String(form?.get("countryCode") ?? "") || undefined,
      });
      if (!pending.phone || !isPlausiblePhone(pending.phone)) {
        return json(request, { error: "contact_required" }, 422);
      }
    }
    const att = await storeAttachmentBytes(
      db,
      integration.accountId,
      file.name.slice(0, 200),
      file.type,
      Buffer.from(await file.arrayBuffer()),
    );
    if (!att.url) return json(request, { error: "upload_failed" }, 502);
    return json(request, { ok: true, attachment: { ...att, kind: kindFromMime(file.type) } });
  }

  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    visitorId?: string;
    name?: string;
    phone?: string;
    countryCode?: string; // [CUSTOM EDIT] selected dial code
    text?: string;
    pageUrl?: string;
    hp?: string;
    attribution?: unknown; // [CUSTOM EDIT] Ad Attribution
    attachments?: unknown; // [CUSTOM EDIT] Attachments
  };
  const visitorId = (body.visitorId ?? "").trim();
  if (!isValidVisitorId(visitorId)) {
    return json(request, { error: "bad_visitor" }, 400);
  }
  const pageUrl = sanitizePageUrl(body.pageUrl);
  // [CUSTOM EDIT] Ad Attribution: sanitized server-side.
  const attribution = parseAttributionInput(body.attribution);
  const db = supabaseAdmin();

  if (body.action === "session") {
    const limited = rateLimited(request, siteKey, "session", 20, 60_000);
    if (limited) return limited;
    if (body.hp && body.hp.trim()) {
      return json(request, { error: "spam" }, 400);
    }
    // Validate only — nothing is written. The widget keeps
    // name+phone locally and sends them with the first real
    // message; only then are contact + conversation created.
    // A returning visitor with a real thread reports contact.
    const existing = await findConversation(db, integration, visitorId);
    if (existing?.contactId) {
      return json(request, { ok: true, hasContact: true });
    }
    const pending = pendingContact(request, body);
    if (pending.phone && !isPlausiblePhone(pending.phone)) {
      return json(request, { error: "bad_phone" }, 400);
    }
    if (integration.config.requireContact && !pending.phone) {
      return json(request, { error: "bad_phone" }, 400);
    }
    return json(request, { ok: true, hasContact: Boolean(pending.phone) });
  }

  if (body.action === "message") {
    const limited = rateLimited(request, siteKey, "message", 30, 60_000);
    if (limited) return limited;
    const text = (body.text ?? "").trim();
    const attachments = sanitizeClientAttachments(body.attachments);
    if (
      !attachments ||
      attachments.some(
        (a) => !a.url?.includes(`/account-${integration.accountId}/`),
      )
    ) {
      return json(request, { error: "bad_attachments" }, 400);
    }
    const verdict = checkSpam(text || (attachments.length ? "attachment" : ""), body.hp);
    if (!verdict.ok) {
      return json(request, { error: "spam", reason: verdict.reason }, 400);
    }
    // First real message: NOW create contact + conversation.
    // Contact is upserted first so a capture failure never
    // leaves a greeting-only thread behind.
    const existing = await findConversation(db, integration, visitorId);
    const pending = pendingContact(request, body);
    let contactId = existing?.contactId ?? null;
    if (!contactId && pending.phone) {
      if (!isPlausiblePhone(pending.phone)) {
        return json(request, { error: "bad_phone" }, 400);
      }
      contactId = await captureContact(
        db,
        integration,
        existing?.id ?? null,
        pending.name,
        pending.phone,
      );
    }
    if (integration.config.requireContact && !contactId) {
      return json(request, { error: "contact_required" }, 422);
    }
    const conversation =
      existing ??
      (await ensureConversation(db, integration, visitorId, pageUrl));
    if (contactId && !existing?.contactId) {
      // Link the just-upserted contact to the new thread.
      const linked = await captureContact(
        db,
        integration,
        conversation.id,
        pending.name,
        pending.phone,
      );
      if (!linked && integration.config.requireContact) {
        return json(request, { error: "contact_save_failed" }, 422);
      }
      contactId = linked ?? contactId;
    }
    // [CUSTOM EDIT] Ad Attribution first-touch (thread + contact).
    await applyFirstTouchToConversation(
      db,
      integration.accountId,
      conversation.id,
      attribution,
    );
    if (contactId) {
      await applyFirstTouchToContact(
        db,
        integration.accountId,
        contactId,
        attribution,
      );
    }
    const { botReply } = await storeVisitorMessage(
      db,
      integration,
      conversation.id,
      text,
      pageUrl,
      attachments,
    );
    return json(request, { ok: true, botReply });
  }

  return json(request, { error: "unknown_action" }, 400);
}
