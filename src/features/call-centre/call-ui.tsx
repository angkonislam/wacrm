// [CUSTOM — Angkon's fork] Call Centre Lite UI: click-to-call
// buttons (tel: / wa.me / copy), quick-log dialog (one-tap outcome
// chips), call-history timeline, inbox/contact panel, and the
// dashboard callback-queue widget. Data: migration 093 call_logs.
// NO PBX/provider connect — staff dial from their own phone.
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  Check,
  Copy,
  Loader2,
  MessageCircle,
  Phone,
  PhoneCall,
  Play,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  CALL_OUTCOMES,
  defaultCallbackDue,
  formatDuration,
  isCallbackOverdue,
  isMissingCallLogsTable,
  isOpenCallback,
  outcomeWantsCallback,
  telHref,
  validateCallLogInput,
  whatsappHref,
  type CallDirection,
  type CallLog,
  type CallOutcome,
} from "./logic";

const OUTCOME_CLASSES: Record<CallOutcome, string> = {
  confirmed: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  "no-answer": "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  busy: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  "wrong-number": "bg-red-500/10 text-red-700 dark:text-red-400",
  "callback-later": "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  "cancelled-by-customer": "bg-red-500/10 text-red-700 dark:text-red-400",
  other: "bg-muted text-muted-foreground",
};

export function OutcomeBadge({ outcome }: { outcome: CallOutcome }) {
  const t = useTranslations("Calls");
  return (
    <Badge variant="secondary" className={OUTCOME_CLASSES[outcome]}>
      {t(`outcome.${outcome}`)}
    </Badge>
  );
}

/** tel: + WhatsApp (wa.me) + copy-number buttons. Renders the
 *  "no number" note instead when the contact has no phone. */
export function CallButtons({
  phone,
  size = "sm",
}: {
  phone: string | null | undefined;
  size?: "sm" | "default";
}) {
  const t = useTranslations("Calls");
  const [copied, setCopied] = useState(false);
  const tel = telHref(phone);
  const wa = whatsappHref(phone);
  if (!tel) {
    return <p className="text-xs text-muted-foreground">{t("noNumber")}</p>;
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(phone ?? "");
      setCopied(true);
      toast.success(t("copied"));
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable (permissions) — number is on screen.
    }
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button size={size} render={<a href={tel} />}>
        <Phone className="size-4" /> {t("callNow")}
      </Button>
      {wa && (
        <Button
          size={size}
          variant="outline"
          render={<a href={wa} target="_blank" rel="noreferrer" />}
        >
          <MessageCircle className="size-4" /> {t("whatsapp")}
        </Button>
      )}
      <Button size={size} variant="outline" onClick={() => void copy()}>
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        {t("copyNumber")}
      </Button>
    </div>
  );
}

function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface QuickLogProps {
  contactId?: string | null;
  orderId?: string | null;
  phone?: string | null;
  contactName?: string | null;
  /** Current order status — enables the confirm checkbox on pending. */
  orderStatus?: string | null;
  /**
   * Called after a "confirmed" log is saved AND staff left the
   * "Move this order to Confirmed" checkbox ticked. Never called
   * automatically without that explicit dialog confirmation.
   */
  onConfirmOrder?: () => void | Promise<void>;
  onLogged?: (log: CallLog) => void;
  triggerLabel?: "logCall" | "callToConfirm";
  size?: "sm" | "default";
  className?: string;
}

/** "Log call" / "Call to confirm" button + quick-log dialog. */
export function QuickLogButton({
  contactId,
  orderId,
  phone,
  contactName,
  orderStatus,
  onConfirmOrder,
  onLogged,
  triggerLabel = "logCall",
  size = "sm",
  className,
}: QuickLogProps) {
  const t = useTranslations("Calls");
  const { accountId, user, profile } = useAuth();
  const canEdit = useCan("send-messages"); // agent+; viewer read-only
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [direction, setDirection] = useState<CallDirection>("out");
  const [note, setNote] = useState("");
  const [duration, setDuration] = useState("");
  const [recordingUrl, setRecordingUrl] = useState("");
  const [callbackDue, setCallbackDue] = useState("");
  const [confirmOrder, setConfirmOrder] = useState(true);
  const [saving, setSaving] = useState(false);

  if (!canEdit) return null;

  function pickOutcome(next: CallOutcome) {
    setOutcome(next);
    // Pre-fill a sensible callback time; staff can change/clear it
    // (clearing is only blocked for callback-later, by validation).
    if (outcomeWantsCallback(next) && !callbackDue) {
      setCallbackDue(toLocalInputValue(defaultCallbackDue(new Date())));
    }
  }

  function reset() {
    setOutcome(null);
    setDirection("out");
    setNote("");
    setDuration("");
    setRecordingUrl("");
    setCallbackDue("");
    setConfirmOrder(true);
  }

  async function save() {
    if (!accountId || !outcome) return;
    const input = {
      outcome,
      direction,
      note: note.trim() || undefined,
      durationSeconds: duration.trim() === "" ? null : Number(duration),
      recordingUrl: recordingUrl.trim() || undefined,
      callbackDueAt:
        outcomeWantsCallback(outcome) && callbackDue
          ? new Date(callbackDue).toISOString()
          : null,
    };
    const invalid = validateCallLogInput(input);
    if (invalid) {
      toast.error(
        invalid === "recordingUrl"
          ? t("invalidRecording")
          : invalid === "duration"
            ? t("invalidDuration")
            : t("callbackRequired"),
      );
      return;
    }
    setSaving(true);
    const { data, error } = await createClient()
      .from("call_logs")
      .insert({
        account_id: accountId,
        contact_id: contactId ?? null,
        order_id: orderId ?? null,
        agent_id: user?.id ?? null,
        agent_name: profile?.full_name || profile?.email || null,
        direction,
        outcome,
        note: input.note ?? null,
        duration_seconds: input.durationSeconds,
        recording_url: input.recordingUrl ?? null,
        callback_due_at: input.callbackDueAt,
      })
      .select("*")
      .single();
    setSaving(false);
    if (error) {
      toast.error(isMissingCallLogsTable(error) ? t("pendingNote") : t("saveFailed"));
      return;
    }
    toast.success(t("savedToast"));
    // Order confirmation only on the staff member's explicit tick +
    // Save click in this dialog — never automatic.
    if (
      outcome === "confirmed" &&
      orderId &&
      orderStatus === "pending" &&
      confirmOrder &&
      onConfirmOrder
    ) {
      await onConfirmOrder();
    }
    onLogged?.(data as CallLog);
    setOpen(false);
    reset();
  }

  const showConfirmCheckbox =
    outcome === "confirmed" &&
    !!orderId &&
    orderStatus === "pending" &&
    !!onConfirmOrder;

  return (
    <>
      <Button
        size={size}
        variant={triggerLabel === "callToConfirm" ? "default" : "outline"}
        className={className}
        onClick={() => setOpen(true)}
      >
        <PhoneCall className="size-4" /> {t(triggerLabel)}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("quickLogTitle")}</DialogTitle>
            <DialogDescription>
              {[contactName, phone].filter(Boolean).join(" · ")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <CallButtons phone={phone} />
            <div className="space-y-2">
              <Label>{t("outcomeLabel")}</Label>
              <div className="flex flex-wrap gap-2">
                {CALL_OUTCOMES.map((o) => (
                  <Button
                    key={o}
                    type="button"
                    size="sm"
                    variant={outcome === o ? "default" : "outline"}
                    onClick={() => pickOutcome(o)}
                  >
                    {t(`outcome.${o}`)}
                  </Button>
                ))}
              </div>
            </div>
            <div className="flex gap-2">
              {(["out", "in"] as CallDirection[]).map((d) => (
                <Button
                  key={d}
                  type="button"
                  size="sm"
                  variant={direction === d ? "default" : "outline"}
                  onClick={() => setDirection(d)}
                >
                  {d === "out" ? t("directionOut") : t("directionIn")}
                </Button>
              ))}
            </div>
            {showConfirmCheckbox && (
              <label className="flex items-center gap-2 rounded-lg border p-3 text-sm font-medium">
                <Checkbox
                  checked={confirmOrder}
                  onCheckedChange={(v) => setConfirmOrder(v === true)}
                />
                {t("confirmOrderCheckbox")}
              </label>
            )}
            {outcome && outcomeWantsCallback(outcome) && (
              <div className="space-y-1.5">
                <Label htmlFor="call-callback-due">{t("callbackLabel")}</Label>
                <Input
                  id="call-callback-due"
                  type="datetime-local"
                  value={callbackDue}
                  onChange={(e) => setCallbackDue(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">{t("callbackHint")}</p>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="call-note">{t("noteLabel")}</Label>
              <Textarea
                id="call-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t("notePlaceholder")}
                rows={2}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="call-duration">{t("durationLabel")}</Label>
                <Input
                  id="call-duration"
                  type="number"
                  min={0}
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="call-recording">{t("recordingLabel")}</Label>
                <Input
                  id="call-recording"
                  type="url"
                  value={recordingUrl}
                  onChange={(e) => setRecordingUrl(e.target.value)}
                  placeholder={t("recordingPlaceholder")}
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t("cancel")}
            </Button>
            <Button disabled={!outcome || saving} onClick={() => void save()}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {saving ? t("saving") : t("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** One call-log row (shared by history, Calls page, widget). */
export function CallLogRow({
  log,
  contactName,
  phone,
  orderNumber,
  onChanged,
}: {
  log: CallLog;
  contactName?: string | null;
  phone?: string | null;
  orderNumber?: string | null;
  onChanged?: () => void;
}) {
  const t = useTranslations("Calls");
  const locale = useLocale();
  const canEdit = useCan("send-messages");
  const [marking, setMarking] = useState(false);
  const now = new Date();

  async function markDone() {
    setMarking(true);
    const { error } = await createClient()
      .from("call_logs")
      .update({ callback_done_at: new Date().toISOString() })
      .eq("id", log.id);
    setMarking(false);
    if (error) {
      toast.error(isMissingCallLogsTable(error) ? t("pendingNote") : t("saveFailed"));
      return;
    }
    toast.success(t("callbackDoneToast"));
    onChanged?.();
  }

  return (
    <div className="space-y-1.5 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <OutcomeBadge outcome={log.outcome} />
        <span className="text-xs text-muted-foreground">
          {log.direction === "out" ? t("directionOut") : t("directionIn")}
        </span>
        <span className="text-xs text-muted-foreground">
          {new Date(log.created_at).toLocaleString(locale)}
        </span>
        {log.duration_seconds != null && (
          <span className="text-xs text-muted-foreground">
            {formatDuration(log.duration_seconds)}
          </span>
        )}
      </div>
      {(contactName || orderNumber) && (
        <p className="font-medium">
          {contactName ?? t("unknownContact")}
          {phone ? <span className="text-muted-foreground"> · {phone}</span> : null}
          {orderNumber && log.order_id ? (
            <>
              {" · "}
              <Link
                href={`/orders?order=${log.order_id}`}
                className="text-primary hover:underline"
              >
                {orderNumber}
              </Link>
            </>
          ) : null}
        </p>
      )}
      {log.note && <p className="text-muted-foreground">{log.note}</p>}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {log.agent_name && <span>{t("byAgent", { name: log.agent_name })}</span>}
        {log.recording_url && (
          <a
            href={log.recording_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-primary hover:underline"
          >
            <Play className="size-3.5" /> {t("recordingOpen")}
          </a>
        )}
        {isOpenCallback(log) && log.callback_due_at && (
          <span
            className={
              isCallbackOverdue(log, now)
                ? "font-medium text-red-600 dark:text-red-400"
                : ""
            }
          >
            {t("callbackDueAt", {
              time: new Date(log.callback_due_at).toLocaleString(locale),
            })}
            {isCallbackOverdue(log, now) ? ` · ${t("overdue")}` : ""}
          </span>
        )}
        {canEdit && isOpenCallback(log) && (
          <Button
            size="sm"
            variant="outline"
            disabled={marking}
            onClick={() => void markDone()}
          >
            {marking && <Loader2 className="size-3.5 animate-spin" />}
            {t("markDone")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Call-history timeline for one contact or one order. */
export function CallHistory({
  contactId,
  orderId,
  refreshKey = 0,
  limit = 50,
}: {
  contactId?: string | null;
  orderId?: string | null;
  refreshKey?: number;
  limit?: number;
}) {
  const t = useTranslations("Calls");
  const { accountId } = useAuth();
  const [logs, setLogs] = useState<CallLog[]>([]);
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!accountId || (!contactId && !orderId)) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      let query = createClient()
        .from("call_logs")
        .select("*")
        .eq("account_id", accountId)
        .order("created_at", { ascending: false })
        .limit(limit);
      query = orderId
        ? query.eq("order_id", orderId)
        : query.eq("contact_id", contactId as string);
      const { data, error } = await query;
      if (cancelled) return;
      setLoading(false);
      if (error) {
        if (isMissingCallLogsTable(error)) setPending(true);
        setLogs([]);
        return;
      }
      setPending(false);
      setLogs((data ?? []) as CallLog[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId, contactId, orderId, limit, refreshKey, reload]);

  if (pending) {
    return (
      <p className="rounded-md bg-amber-500/10 px-2 py-1.5 text-xs text-amber-700 dark:text-amber-400">
        {t("pendingNote")}
      </p>
    );
  }
  if (loading) {
    return <Loader2 className="size-4 animate-spin text-muted-foreground" />;
  }
  if (logs.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("historyEmpty")}</p>;
  }
  return (
    <div className="space-y-2">
      {logs.map((log) => (
        <CallLogRow
          key={log.id}
          log={log}
          onChanged={() => setReload((n) => n + 1)}
        />
      ))}
    </div>
  );
}

/**
 * Full call panel for a contact: click-to-call buttons, quick-log,
 * and history. Used in the inbox contact panel and the contact
 * detail Calls tab.
 */
export function CallPanel({
  contactId,
  phone,
  contactName,
  historyLimit = 20,
}: {
  contactId: string;
  phone: string | null | undefined;
  contactName?: string | null;
  historyLimit?: number;
}) {
  const t = useTranslations("Calls");
  const canEdit = useCan("send-messages");
  const [refreshKey, setRefreshKey] = useState(0);
  return (
    <div className="space-y-3">
      <CallButtons phone={phone} />
      {canEdit ? (
        <QuickLogButton
          contactId={contactId}
          phone={phone}
          contactName={contactName}
          onLogged={() => setRefreshKey((n) => n + 1)}
        />
      ) : (
        <p className="text-xs text-muted-foreground">{t("readOnly")}</p>
      )}
      <div className="space-y-2">
        <p className="text-sm font-medium">{t("historyTitle")}</p>
        <CallHistory
          contactId={contactId}
          refreshKey={refreshKey}
          limit={historyLimit}
        />
      </div>
    </div>
  );
}

/**
 * Dashboard widget: callbacks due today/overdue. Renders nothing
 * pre-migration or when the queue is clear (no dashboard noise).
 */
export function CallbackQueueWidget() {
  const t = useTranslations("Calls");
  const { accountId } = useAuth();
  const [due, setDue] = useState<CallLog[]>([]);
  const [names, setNames] = useState<Map<string, { name: string; phone: string }>>(
    new Map(),
  );
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    (async () => {
    const endOfToday = new Date();
    endOfToday.setHours(24, 0, 0, 0);
    const { data, error } = await createClient()
      .from("call_logs")
      .select("*")
      .eq("account_id", accountId)
      .not("callback_due_at", "is", null)
      .is("callback_done_at", null)
      .lt("callback_due_at", endOfToday.toISOString())
      .order("callback_due_at", { ascending: true })
      .limit(5);
    if (cancelled) return;
    if (error || !data || data.length === 0) {
      setDue([]);
      return;
    }
    const logs = data as CallLog[];
    setDue(logs);
    const contactIds = [
      ...new Set(logs.map((l) => l.contact_id).filter(Boolean)),
    ] as string[];
    if (contactIds.length > 0) {
      const { data: contacts } = await createClient()
        .from("contacts")
        .select("id, name, phone")
        .in("id", contactIds);
      if (!cancelled) {
        setNames(
          new Map(
            (contacts ?? []).map((c) => [
              c.id as string,
              {
                name: (c.name as string) ?? "",
                phone: (c.phone as string) ?? "",
              },
            ]),
          ),
        );
      }
    }
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId, reload]);

  if (due.length === 0) return null;
  return (
    <div className="space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-medium">
          <PhoneCall className="size-4 text-primary" /> {t("widgetTitle")}
          <Badge variant="secondary">{due.length}</Badge>
        </p>
        <Link href="/calls" className="text-sm text-primary hover:underline">
          {t("widgetViewAll")}
        </Link>
      </div>
      <p className="text-sm text-muted-foreground">
        {t("widgetDue", { count: due.length })}
      </p>
      <div className="space-y-2">
        {due.map((log) => {
          const contact = log.contact_id ? names.get(log.contact_id) : undefined;
          return (
            <div key={log.id} className="space-y-2">
              <CallLogRow
                log={log}
                contactName={contact?.name || null}
                phone={contact?.phone || null}
                onChanged={() => setReload((n) => n + 1)}
              />
              <CallButtons phone={contact?.phone} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
