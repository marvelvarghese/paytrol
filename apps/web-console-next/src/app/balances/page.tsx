"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Banknote, Bell, ChevronDown, ExternalLink, Landmark, Smartphone } from "lucide-react";
import type { PaytrolBalancesResponse, SettlementMethod } from "@saas/contracts/paytrol";
import { Avatar } from "@/components/paytrol/Avatar";
import { SkeletonBlock, SkeletonRows } from "@/components/paytrol/Skeleton";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { Money, money } from "@/components/paytrol/Money";
import { PageDrawer, usePageDrawer } from "@/components/paytrol/PageDrawer";
import { Sheet } from "@/components/paytrol/Sheet";
import { Toast } from "@/components/paytrol/Toast";
import { createPaytrolApi, PaytrolApiError } from "@/lib/paytrol-api";
import { NotificationBell } from "@/components/paytrol/NotificationBell";
import { useRealtimeEvents } from "@/components/paytrol/NotificationsProvider";
import { readPaytrolCache, writePaytrolCache } from "@/lib/paytrol-cache";
import { useSession } from "@/lib/session";

type Transfer = PaytrolBalancesResponse["groups"][number]["transfers"][number];
type Row = Transfer & { key: string; groupId: string; groupName: string; iOwe: boolean; owedToMe: boolean };

const METHODS: Array<{ id: SettlementMethod; label: string; hint: string; icon: typeof Smartphone }> = [
  { id: "upi", label: "UPI", hint: "GPay / PhonePe", icon: Smartphone },
  { id: "cash", label: "Cash", hint: "Paid in cash", icon: Banknote },
  { id: "bank_transfer", label: "Bank", hint: "Bank transfer", icon: Landmark },
];

function CollapseChip({ label }: { label: string }) {
  const { setExpanded } = usePageDrawer();
  return (
    <button type="button" onClick={() => setExpanded(false)} className="pt-press flex items-center gap-2 rounded-xl bg-[var(--pt-soft)] px-3 py-2">
      <ChevronDown className="h-4 w-4 text-[var(--pt-mut)]" />
      <span className="text-xs font-bold tabular-nums text-[var(--pt-ink)]">{label}</span>
    </button>
  );
}

function buildUpiUrl(payeeName: string, amountCents: number, currency: string, upiId?: string | null) {
  const params = new URLSearchParams({
    pn: payeeName,
    am: (amountCents / 100).toFixed(2),
    cu: currency || "INR",
    tn: "Paytrol fuel split",
  });
  if (upiId) params.set("pa", upiId);
  return `upi://pay?${params.toString()}`;
}

export default function BalancesPage() {
  const { target, token } = useSession();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const cachedBalances = React.useMemo(() => readPaytrolCache(token, "balances"), [token]);
  const [data, setData] = React.useState<PaytrolBalancesResponse | null>(() => cachedBalances);
  const [loading, setLoading] = React.useState(() => cachedBalances === null);
  const [error, setError] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);
  const [settling, setSettling] = React.useState<Row | null>(null);
  const [submittingSettle, setSubmittingSettle] = React.useState<SettlementMethod | null>(null);
  // One key per settle sheet, so a retry after a timeout never records the payment twice.
  const settleKey = React.useRef<string>("");
  React.useEffect(() => {
    if (settling) settleKey.current = `pst-${crypto.randomUUID().replace(/-/g, "")}`;
  }, [settling]);
  const [reminding, setReminding] = React.useState<string | null>(null);

  // Guests (people tracked by name only) come from the cached group list; no extra request.
  const guests = React.useMemo(() => {
    const set = new Set<string>();
    for (const g of readPaytrolCache(token, "allGroups")?.groups ?? []) {
      for (const m of g.members) if (m.isPlaceholder) set.add(m.userId);
    }
    return set;
  }, [token]);
  const first = (readPaytrolCache(token, "profile")?.displayName || "You").trim().charAt(0).toUpperCase() || "Y";

  const loadBalances = React.useCallback(async () => {
    if (!token) return;
    if (!readPaytrolCache(token, "balances")) setLoading(true);
    try {
      const res = await api.getBalances();
      setData(res);
      writePaytrolCache(token, "balances", res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Paytrol balances.");
    } finally {
      setLoading(false);
    }
  }, [api, token]);

  React.useEffect(() => {
    void loadBalances();
  }, [loadBalances]);
  useRealtimeEvents(["trip.", "payment.", "group."], () => void loadBalances());

  const handleConfirmSettle = async (row: Row, method: SettlementMethod) => {
    setSubmittingSettle(method);
    setError(null);
    try {
      await api.createSettlement({
        groupId: row.groupId === "__direct__" ? null : row.groupId,
        fromUserId: row.fromUserId,
        toUserId: row.toUserId,
        amountCents: row.amountCents,
        currency: row.currency,
        paymentMethod: method,
        note: "Settled via Paytrol",
        idempotencyKey: settleKey.current,
      });
      setSettling(null);
      setToast(`Settled ${money(row.amountCents / 100, row.currency)} · Synced to SplitEco`);
      await loadBalances();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record settlement.");
    } finally {
      setSubmittingSettle(null);
    }
  };

  const rows = React.useMemo<Row[]>(() => {
    if (!data) return [];
    const out: Row[] = [];
    for (const grp of data.groups) {
      grp.transfers.forEach((t, idx) => {
        out.push({
          ...t,
          key: `${grp.groupId}-${t.fromUserId}-${t.toUserId}-${idx}`,
          groupId: grp.groupId,
          groupName: grp.groupName,
          iOwe: data.currentSub === t.fromUserId,
          owedToMe: data.currentSub === t.toUserId,
        });
      });
    }
    // Yours first: what you owe, then what you're owed, then others' transfers.
    const rank = (r: Row) => (r.iOwe ? 0 : r.owedToMe ? 1 : 2);
    return out.sort((a, b) => rank(a) - rank(b) || b.amountCents - a.amountCents);
  }, [data]);

  const netPosition = React.useMemo(() => {
    let owedToMeCents = 0;
    let iOweCents = 0;
    let currency = "INR";
    for (const r of rows) {
      currency = r.currency || currency;
      if (r.owedToMe) owedToMeCents += r.amountCents;
      if (r.iOwe) iOweCents += r.amountCents;
    }
    return { owedToMeCents, iOweCents, currency };
  }, [rows]);
  const netCents = netPosition.owedToMeCents - netPosition.iOweCents;
  const currency = netPosition.currency;

  const share = async (text: string) => {
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        setToast("Reminder copied");
      }
    } catch {
      /* share cancelled */
    }
  };

  /** In-app reminder (notification + push); falls back to the share sheet for people not on Paytrol. */
  const sendOne = async (r: Row): Promise<"sent" | "shared" | "recent" | "failed"> => {
    try {
      const res = await api.sendReminder({
        toUserId: r.fromUserId,
        amountCents: r.amountCents,
        currency: r.currency,
        ...(r.groupId !== "__direct__" ? { groupId: r.groupId } : {}),
      });
      if (res.sent) return "sent";
      return "shared";
    } catch (err) {
      if (err instanceof PaytrolApiError && err.status === 429) return "recent";
      return "failed";
    }
  };

  const remind = async (r: Row) => {
    setReminding(r.key);
    const out = await sendOne(r);
    setReminding(null);
    if (out === "sent") setToast(`Reminded ${r.fromName}`);
    else if (out === "recent") setToast(`You reminded ${r.fromName} in the last hour`);
    else void share(`Hey ${r.fromName}, ${money(r.amountCents / 100, r.currency)} for fuel is pending on Paytrol.`);
  };

  const remindAll = async () => {
    const owed = rows.filter((r) => r.owedToMe && !guests.has(r.fromUserId));
    if (owed.length === 0) {
      setToast("Everyone is settled!");
      return;
    }
    setReminding("all");
    const results = await Promise.all(owed.map((r) => sendOne(r)));
    setReminding(null);
    const sent = results.filter((x) => x === "sent").length;
    const offApp = owed.filter((_, i) => results[i] === "shared" || results[i] === "failed");
    if (offApp.length > 0) {
      void share(
        `Fuel splits pending on Paytrol:\n${offApp.map((r) => `• ${r.fromName}: ${money(r.amountCents / 100, r.currency)}`).join("\n")}`,
      );
    }
    setToast(sent > 0 ? `Reminded ${sent} ${sent === 1 ? "person" : "people"}` : offApp.length ? "Share the reminder" : "Already reminded in the last hour");
  };

  const settleUp = () => {
    const next = rows.find((r) => r.iOwe) ?? rows.find((r) => r.owedToMe);
    if (next) setSettling(next);
    else setToast("Everyone is settled!");
  };

  const settlingName = settling ? (settling.iOwe ? settling.toName : settling.fromName) : "";

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <PageDrawer
        resting={
          <>
            <h1 className="pt-title text-[var(--pt-ink)]">Balances</h1>
            <div className="flex items-center gap-2">
              {data?.splitecoWebUrl && (
                <a href={data.splitecoWebUrl} target="_blank" rel="noreferrer" aria-label="Open SplitEco" className="pt-rb pt-press">
                  <ExternalLink className="h-4 w-4" />
                </a>
              )}
              <NotificationBell />
              <Link
                href="/profile"
                aria-label="Profile"
                className="pt-press flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--pt-chip)] text-sm font-bold text-white shadow-sm"
              >
                {first}
              </Link>
            </div>
          </>
        }
        expandedBar={
          <>
            <CollapseChip label={`Net ${netCents >= 0 ? "+" : "-"}${money(Math.abs(netCents) / 100, currency, true)}`} />
            <button type="button" onClick={() => void remindAll()} className="pt-btn pt-primary pt-press h-9 px-4 text-xs">
              <Bell className="h-3.5 w-3.5" /> Remind
            </button>
          </>
        }
        hero={
          <>
            <div className="px-5 pb-3">
              {loading ? (
                <div className="pt-iri grid grid-cols-2 gap-4 p-4" role="status" aria-label="Loading totals">
                  {[0, 1].map((i) => (
                    <div key={i} className="space-y-2.5">
                      <SkeletonBlock className="h-3 w-20" />
                      <SkeletonBlock className="h-7 w-28" />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="pt-iri grid grid-cols-2 divide-x divide-slate-200/70 p-4 ptdark:divide-white/10">
                  <div className="pr-3">
                    <span className="flex items-center gap-1 text-xs font-medium text-[var(--pt-mut)]">
                      <ArrowDownLeft className="h-3.5 w-3.5" /> Owed to you
                    </span>
                    <div className="pt-money mt-1 text-[26px] text-[var(--pt-ink)]">
                      <Money amount={netPosition.owedToMeCents / 100} currency={currency} />
                    </div>
                  </div>
                  <div className="pl-4">
                    <span className="flex items-center gap-1 text-xs font-medium text-[var(--pt-mut)]">
                      <ArrowUpRight className="h-3.5 w-3.5" /> You owe
                    </span>
                    <div className="pt-money mt-1 text-[26px] text-[var(--pt-ink)]">
                      <Money amount={netPosition.iOweCents / 100} currency={currency} />
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2.5 px-5 pb-4">
              <button type="button" onClick={settleUp} className="pt-btn pt-press h-auto py-3 text-sm">
                Settle up <ArrowUpRight className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => void remindAll()} className="pt-btn pt-press h-auto py-3 text-sm">
                Remind <Bell className="h-4 w-4" />
              </button>
            </div>
          </>
        }
        handle={<h2 className="pt-display text-center text-[15px] font-bold text-[var(--pt-ink)]">By friend</h2>}
      >
        {error && <p className="py-3 text-center text-sm text-[var(--pt-neg)]">{error}</p>}
        {loading ? (
          <SkeletonRows rows={4} label="Loading balances" />
        ) : rows.length === 0 ? (
          <div className="pt-pop py-10 text-center">
            <p className="pt-display font-bold text-[var(--pt-ink)]">All settled up!</p>
            <p className="mt-1 text-xs text-[var(--pt-mut)]">No pending fuel balances.</p>
          </div>
        ) : (
          rows.map((r, idx) => {
            const otherSub = r.iOwe ? r.toUserId : r.fromUserId;
            const other = r.iOwe ? r.toName : r.fromName;
            const mine = r.iOwe || r.owedToMe;
            const guest = r.owedToMe && guests.has(r.fromUserId);
            return (
              <div key={r.key} style={{ "--i": idx } as React.CSSProperties} className="pt-stagger flex items-center justify-between gap-2 py-3.5">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar
                    name={other}
                    seed={otherSub}
                    src={r.iOwe ? (r.toAvatarUrl ?? null) : (r.fromAvatarUrl ?? null)}
                    size="md"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="flex min-w-0 items-center gap-1 truncate text-[15px] font-semibold text-[var(--pt-ink)]">
                        {mine ? (
                          other
                        ) : (
                          <>
                            {r.fromName} <ArrowRight className="h-3.5 w-3.5 shrink-0" /> {r.toName}
                          </>
                        )}
                      </p>
                      {guest && (
                        <span className="rounded-md bg-[var(--pt-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--pt-mut)]">Guest</span>
                      )}
                    </div>
                    <p
                      className={`truncate text-xs font-medium tabular-nums ${
                        r.owedToMe ? "text-[var(--pt-pos)]" : r.iOwe ? "text-[var(--pt-neg)]" : "text-[var(--pt-mut)]"
                      }`}
                    >
                      {r.owedToMe ? "Owes you " : r.iOwe ? "You owe " : ""}
                      {money(r.amountCents / 100, r.currency)}
                      <span className="font-normal text-[var(--pt-faint)]"> · {r.groupName}</span>
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {r.owedToMe && !guest && (
                    <button
                      type="button"
                      disabled={reminding === r.key || reminding === "all"}
                      onClick={() => void remind(r)}
                      className="pt-btn pt-tint pt-press h-auto px-3.5 py-2.5 text-[13px] disabled:opacity-60"
                    >
                      {reminding === r.key ? "Sending…" : "Remind"}
                    </button>
                  )}
                  {r.owedToMe && (
                    <button type="button" onClick={() => setSettling(r)} className="pt-btn pt-tint pt-press h-auto px-3.5 py-2.5 text-[13px]">
                      Got it
                    </button>
                  )}
                  {r.iOwe && (
                    <button type="button" onClick={() => setSettling(r)} className="pt-btn pt-primary pt-press h-auto px-5 py-2.5 text-[13px]">
                      Pay
                    </button>
                  )}

                </div>
              </div>
            );
          })
        )}
      </PageDrawer>

      <Sheet
        open={Boolean(settling)}
        onClose={() => setSettling(null)}
        title={settling ? (settling.iOwe ? `Pay ${settlingName}` : settling.owedToMe ? `Got it from ${settlingName}` : `${settling.fromName} paid ${settling.toName}`) : "Settle"}
      >
        {settling && (
          <>
            <div className="pt-iri p-4 text-center">
              <span className="text-xs font-semibold text-[var(--pt-mut)]">{settling.iOwe ? "Amount due" : "Amount"}</span>
              <div className="pt-money mt-0.5 text-3xl text-[var(--pt-ink)]">
                <Money amount={settling.amountCents / 100} currency={settling.currency} />
              </div>
              <p className="mt-1 text-xs text-[var(--pt-mut)]">{settling.groupName}</p>
            </div>
            {settling.iOwe && (
              <a
                href={buildUpiUrl(settling.toName, settling.amountCents, settling.currency, settling.toUpiId)}
                className="pt-btn pt-primary pt-press h-auto w-full py-3.5 text-sm"
              >
                <Smartphone className="h-4 w-4" /> Pay in UPI app
              </a>
            )}
            <p className="text-xs font-semibold text-[var(--pt-mut)]">{settling.iOwe ? "Already paid? Mark it as" : "Mark it as paid by"}</p>
            <div className="grid grid-cols-3 gap-2.5">
              {METHODS.map((m) => {
                const Icon = m.icon;
                const busy = submittingSettle === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={submittingSettle !== null}
                    onClick={() => void handleConfirmSettle(settling, m.id)}
                    className="pt-press rounded-xl border border-slate-200 p-3.5 text-left disabled:opacity-60 ptdark:border-white/10"
                  >
                    <Icon className="h-4 w-4 text-[var(--pt-ink)]" />
                    <p className="mt-2 text-sm font-bold text-[var(--pt-ink)]">{busy ? "Saving…" : m.label}</p>
                    <p className="mt-0.5 text-[11px] text-[var(--pt-mut)]">{m.hint}</p>
                  </button>
                );
              })}
            </div>
            {error && <p className="text-center text-sm text-[var(--pt-neg)]">{error}</p>}
          </>
        )}
      </Sheet>
    </MobileShell>
  );
}
