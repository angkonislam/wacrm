// [CUSTOM — Angkon's fork] Calls page (Call Centre Lite).
// Callback queue (due today/overdue + upcoming), recent calls with
// outcome/agent filters, and per-agent counts + confirmation rate
// (today / 7 days). Data: migration 093 call_logs; until it applies
// (merge to main) the page shows a friendly pending state — PR
// previews share the live DB, so the table genuinely isn't there yet.
"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, PhoneCall } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { CallButtons, CallLogRow, QuickLogButton } from "./call-ui";
import {
  CALL_OUTCOMES,
  agentStats,
  callbacksDue,
  callbacksUpcoming,
  confirmationRate,
  filterLogs,
  isMissingCallLogsTable,
  logsLastDays,
  logsToday,
  type CallLog,
  type CallOutcome,
} from "./logic";

interface ContactInfo {
  name: string;
  phone: string;
}

function rateText(rate: number | null): string {
  return rate == null ? "—" : `${Math.round(rate * 100)}%`;
}

export function CallsPage() {
  const t = useTranslations("Calls");
  const { accountId } = useAuth();
  const [logs, setLogs] = useState<CallLog[]>([]);
  const [contacts, setContacts] = useState<Map<string, ContactInfo>>(new Map());
  const [orderNumbers, setOrderNumbers] = useState<Map<string, string>>(new Map());
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [outcomeFilter, setOutcomeFilter] = useState<CallOutcome | "all">("all");
  const [agentFilter, setAgentFilter] = useState<string>("all");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    (async () => {
    const supabase = createClient();
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 6);
    weekAgo.setHours(0, 0, 0, 0);
    // Recent calls (7 days, for stats + list) plus every open
    // callback (due queue can hold older rows), merged + deduped.
    const [recentRes, callbackRes] = await Promise.all([
      supabase
        .from("call_logs")
        .select("*")
        .eq("account_id", accountId)
        .gte("created_at", weekAgo.toISOString())
        .order("created_at", { ascending: false })
        .limit(1000),
      supabase
        .from("call_logs")
        .select("*")
        .eq("account_id", accountId)
        .not("callback_due_at", "is", null)
        .is("callback_done_at", null)
        .order("callback_due_at", { ascending: true })
        .limit(200),
    ]);
    const error = recentRes.error ?? callbackRes.error;
    if (cancelled) return;
    if (error) {
      setLoading(false);
      if (isMissingCallLogsTable(error)) setPending(true);
      else setFailed(true);
      return;
    }
    const byId = new Map<string, CallLog>();
    for (const row of [...(recentRes.data ?? []), ...(callbackRes.data ?? [])]) {
      byId.set(row.id as string, row as CallLog);
    }
    const merged = [...byId.values()].sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    );
    setLogs(merged);
    setPending(false);
    setFailed(false);

    const contactIds = [
      ...new Set(merged.map((l) => l.contact_id).filter(Boolean)),
    ] as string[];
    const orderIds = [
      ...new Set(merged.map((l) => l.order_id).filter(Boolean)),
    ] as string[];
    const [contactsRes, ordersRes] = await Promise.all([
      contactIds.length
        ? supabase.from("contacts").select("id, name, phone").in("id", contactIds)
        : Promise.resolve({ data: [] }),
      orderIds.length
        ? supabase.from("orders").select("id, order_number").in("id", orderIds)
        : Promise.resolve({ data: [] }),
    ]);
    setContacts(
      new Map(
        (contactsRes.data ?? []).map((c) => [
          c.id as string,
          { name: (c.name as string) ?? "", phone: (c.phone as string) ?? "" },
        ]),
      ),
    );
    setOrderNumbers(
      new Map(
        (ordersRes.data ?? []).map((o) => [
          o.id as string,
          o.order_number as string,
        ]),
      ),
    );
    if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId, reload]);

  // Stats/queue windows as of the last load (reload refreshes).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => new Date(), [reload]);
  const today = useMemo(() => logsToday(logs, now), [logs, now]);
  const week = useMemo(() => logsLastDays(logs, now, 7), [logs, now]);
  const due = useMemo(() => callbacksDue(logs, now), [logs, now]);
  const upcoming = useMemo(() => callbacksUpcoming(logs, now), [logs, now]);
  const stats = useMemo(() => agentStats(logs, now), [logs, now]);
  const recent = useMemo(
    () =>
      filterLogs(week, { outcome: outcomeFilter, agentId: agentFilter }),
    [week, outcomeFilter, agentFilter],
  );
  const agentOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const l of week) {
      if (l.agent_id) map.set(l.agent_id, l.agent_name || t("unknownAgent"));
    }
    return [...map.entries()];
  }, [week, t]);

  const rowFor = (log: CallLog, withActions: boolean) => {
    const contact = log.contact_id ? contacts.get(log.contact_id) : undefined;
    return (
      <div key={log.id} className="space-y-2">
        <CallLogRow
          log={log}
          contactName={contact?.name || null}
          phone={contact?.phone || null}
          orderNumber={
            log.order_id ? (orderNumbers.get(log.order_id) ?? null) : null
          }
          onChanged={() => setReload((n) => n + 1)}
        />
        {withActions && (
          <div className="flex flex-wrap items-center gap-2">
            <CallButtons phone={contact?.phone} />
            <QuickLogButton
              contactId={log.contact_id}
              orderId={log.order_id}
              phone={contact?.phone}
              contactName={contact?.name}
              onLogged={() => setReload((n) => n + 1)}
            />
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold">
          <PhoneCall className="size-5 text-primary" /> {t("title")}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      {pending && (
        <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
          {t("pendingNote")}
        </p>
      )}
      {failed && <p className="text-sm text-red-600">{t("loadFailed")}</p>}
      {loading && !pending && (
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      )}

      {!pending && !loading && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: t("statsToday"), value: String(today.length) },
              {
                label: t("statsConfirmedToday"),
                value: String(
                  today.filter((l) => l.outcome === "confirmed").length,
                ),
              },
              {
                label: t("statsRateToday"),
                value: rateText(confirmationRate(today)),
              },
              {
                label: t("statsRateWeek"),
                value: rateText(confirmationRate(week)),
              },
            ].map((card) => (
              <div key={card.label} className="rounded-xl border p-4">
                <p className="text-xs text-muted-foreground">{card.label}</p>
                <p className="mt-1 text-2xl font-semibold">{card.value}</p>
              </div>
            ))}
          </div>

          <section className="space-y-3">
            <h2 className="flex items-center gap-2 text-base font-medium">
              {t("callbacksDueTitle")}
              <Badge variant="secondary">{due.length}</Badge>
            </h2>
            {due.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noCallbacks")}</p>
            ) : (
              <div className="space-y-3">{due.map((l) => rowFor(l, true))}</div>
            )}
          </section>

          {upcoming.length > 0 && (
            <section className="space-y-3">
              <h2 className="flex items-center gap-2 text-base font-medium">
                {t("callbacksUpcomingTitle")}
                <Badge variant="secondary">{upcoming.length}</Badge>
              </h2>
              <div className="space-y-3">
                {upcoming.map((l) => rowFor(l, true))}
              </div>
            </section>
          )}

          <section className="space-y-3">
            <h2 className="text-base font-medium">{t("perAgentTitle")}</h2>
            <div className="overflow-x-auto rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("agentCol")}</TableHead>
                    <TableHead>{t("todayCol")}</TableHead>
                    <TableHead>
                      {t("rateCol")} ({t("todayCol")})
                    </TableHead>
                    <TableHead>{t("weekCol")}</TableHead>
                    <TableHead>
                      {t("rateCol")} ({t("weekCol")})
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {stats.map((row) => (
                    <TableRow key={row.agentId ?? row.agentName}>
                      <TableCell className="font-medium">
                        {row.agentName || t("unknownAgent")}
                      </TableCell>
                      <TableCell>
                        {row.todayTotal} ({row.todayConfirmed} ✓)
                      </TableCell>
                      <TableCell>{rateText(row.todayRate)}</TableCell>
                      <TableCell>
                        {row.weekTotal} ({row.weekConfirmed} ✓)
                      </TableCell>
                      <TableCell>{rateText(row.weekRate)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-medium">{t("recentTitle")}</h2>
              <div className="flex flex-wrap gap-2">
                <Select
                  value={outcomeFilter}
                  onValueChange={(v) =>
                    v && setOutcomeFilter(v as CallOutcome | "all")
                  }
                >
                  <SelectTrigger className="w-44">
                    <SelectValue placeholder={t("filterOutcome")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      {t("filterOutcome")}: {t("filterAll")}
                    </SelectItem>
                    {CALL_OUTCOMES.map((o) => (
                      <SelectItem key={o} value={o}>
                        {t(`outcome.${o}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={agentFilter}
                  onValueChange={(v) => v && setAgentFilter(v)}
                >
                  <SelectTrigger className="w-44">
                    <SelectValue placeholder={t("filterAgent")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      {t("filterAgent")}: {t("filterAll")}
                    </SelectItem>
                    {agentOptions.map(([id, name]) => (
                      <SelectItem key={id} value={id}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {recent.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("recentEmpty")}</p>
            ) : (
              <div className="space-y-3">
                {recent.map((l) => rowFor(l, false))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
