"use client";

import * as React from "react";
import { ArrowRight, ArrowUpRight, Check, CheckCircle2, ExternalLink, Smartphone, Wallet } from "lucide-react";
import type { PaytrolBalancesResponse, SettlementMethod } from "@saas/contracts/paytrol";
import { Avatar } from "@/components/paytrol/Avatar";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { Toast } from "@/components/paytrol/Toast";
import { createPaytrolApi, formatMoney } from "@/lib/paytrol-api";
import { readPaytrolCache, writePaytrolCache } from "@/lib/paytrol-cache";
import { useSession } from "@/lib/session";

export default function BalancesPage() {
  const { target, token } = useSession();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const cachedBalances = React.useMemo(() => readPaytrolCache(token, "balances"), [token]);
  const [data, setData] = React.useState<PaytrolBalancesResponse | null>(() => cachedBalances);
  const [loading, setLoading] = React.useState(() => cachedBalances === null);
  const [error, setError] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);

  const [settlingKey, setSettlingKey] = React.useState<string | null>(null);
  const [settleMethod, setSettleMethod] = React.useState<SettlementMethod>("upi");
  const [submittingSettle, setSubmittingSettle] = React.useState(false);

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

  const buildUpiUrl = (payeeName: string, amountCents: number, currency: string, upiId?: string | null) => {
    const amount = (amountCents / 100).toFixed(2);
    const params = new URLSearchParams({
      pn: payeeName,
      am: amount,
      cu: currency || "INR",
      tn: "Paytrol fuel split",
    });
    if (upiId) params.set("pa", upiId);
    return `upi://pay?${params.toString()}`;
  };

  const handleConfirmSettle = async (input: {
    groupId: string;
    fromUserId: string;
    toUserId: string;
    toName: string;
    fromName: string;
    amountCents: number;
    currency: string;
  }) => {
    setSubmittingSettle(true);
    setError(null);
    try {
      await api.createSettlement({
        groupId: input.groupId === "__direct__" ? null : input.groupId,
        fromUserId: input.fromUserId,
        toUserId: input.toUserId,
        amountCents: input.amountCents,
        currency: input.currency,
        paymentMethod: settleMethod,
        note: "Settled via Paytrol",
      });
      setSettlingKey(null);
      setToast(`Settled ${formatMoney(input.amountCents / 100, input.currency)} · Synced to SplitEco`);
      await loadBalances();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record settlement.");
    } finally {
      setSubmittingSettle(false);
    }
  };

  const netPosition = React.useMemo(() => {
    if (!data) return { owedToMeCents: 0, iOweCents: 0, currency: "INR" };
    let owedToMeCents = 0;
    let iOweCents = 0;
    let currency = "INR";
    for (const grp of data.groups) {
      for (const t of grp.transfers) {
        currency = t.currency || currency;
        if (t.toUserId === data.currentSub) owedToMeCents += t.amountCents;
        if (t.fromUserId === data.currentSub) iOweCents += t.amountCents;
      }
    }
    return { owedToMeCents, iOweCents, currency };
  }, [data]);

  const netCents = netPosition.owedToMeCents - netPosition.iOweCents;

  const remind = async (name: string, amountCents: number, currency: string) => {
    const text = `Hey ${name}, ${formatMoney(amountCents / 100, currency)} for fuel is pending on Paytrol.`;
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

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <header className="flex items-center justify-between pt-2">
        <h1 className="pt-title">Balances</h1>
        {data?.splitecoWebUrl && (
          <a href={data.splitecoWebUrl} target="_blank" rel="noreferrer" aria-label="Open SplitEco" className="pt-rb">
            <ExternalLink className="h-5 w-5" strokeWidth={1.8} />
          </a>
        )}
      </header>

      {error && <p className="mt-3 rounded-2xl bg-[var(--pt-card)] px-4 py-2.5 text-sm text-[var(--pt-neg)]">{error}</p>}

      {loading ? (
        <div className="mt-5 space-y-3 animate-pulse">
          <div className="pt-glass h-40" />
          <div className="h-48 rounded-[28px] bg-[var(--pt-card)]" />
        </div>
      ) : (
        <>
          <section className="pt-glass mt-5 p-5">
            <span className="pt-aur -right-16 -bottom-24 h-[180px] w-[180px]" />
            <p className="relative text-sm text-[var(--pt-mut)]">
              {netCents > 0 ? "Overall, you get back" : netCents < 0 ? "Overall, you owe" : "Overall"}
            </p>
            <p className="pt-money relative text-[40px] leading-tight">
              {netCents === 0 ? "Settled" : formatMoney(Math.abs(netCents) / 100, netPosition.currency)}
            </p>
            <div className="relative mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-[18px] bg-[var(--pt-card)]/70 px-3.5 py-2.5">
                <p className="text-xs text-[var(--pt-mut)]">Owed to you</p>
                <p className="text-lg font-semibold tabular-nums text-[var(--pt-pos)]">
                  {formatMoney(netPosition.owedToMeCents / 100, netPosition.currency)}
                </p>
              </div>
              <div className="rounded-[18px] bg-[var(--pt-card)]/70 px-3.5 py-2.5">
                <p className="text-xs text-[var(--pt-mut)]">You owe</p>
                <p className="text-lg font-semibold tabular-nums text-[var(--pt-neg)]">
                  {formatMoney(netPosition.iOweCents / 100, netPosition.currency)}
                </p>
              </div>
            </div>
          </section>

          <section className="pt-sheet -mx-[22px] mt-5 min-h-[40vh] px-[22px] pb-6 pt-2">
            <div className="mx-auto h-1 w-[38px] rounded-full bg-[var(--pt-line)]" />
            {!data || data.groups.length === 0 ? (
              <div className="py-10 text-center">
                <Wallet className="mx-auto h-6 w-6 text-[var(--pt-mut)]" />
                <p className="mt-2 text-base font-semibold">All settled up</p>
              </div>
            ) : (
              data.groups.map((grp) => (
                <div key={grp.groupId} className="pt-4">
                  <div className="flex items-center justify-between pb-1">
                    <h2 className="text-[13px] font-semibold uppercase tracking-wide text-[var(--pt-mut)]">{grp.groupName}</h2>
                    {grp.splitecoUrl && (
                      <a href={grp.splitecoUrl} target="_blank" rel="noreferrer" aria-label={`Open ${grp.groupName} in SplitEco`} className="text-[var(--pt-mut)]">
                        <ArrowUpRight className="h-4 w-4" />
                      </a>
                    )}
                  </div>
                  {grp.transfers.length === 0 ? (
                    <p className="flex items-center gap-1.5 py-2 text-sm text-[var(--pt-mut)]">
                      <CheckCircle2 className="h-4 w-4" /> Settled
                    </p>
                  ) : (
                    grp.transfers.map((t, idx) => {
                      const key = `${grp.groupId}-${t.fromUserId}-${t.toUserId}-${idx}`;
                      const iOwe = data.currentSub === t.fromUserId;
                      const owedToMe = data.currentSub === t.toUserId;
                      const isSettling = settlingKey === key;
                      const other = iOwe ? t.toName : t.fromName;
                      const toggleSettle = () => {
                        setSettlingKey(isSettling ? null : key);
                        setSettleMethod("upi");
                      };
                      return (
                        <div key={key} className="border-b border-[var(--pt-line)] py-3 last:border-0">
                          <div className="flex items-center gap-3">
                            <Avatar
                              name={other}
                              seed={iOwe ? t.toUserId : t.fromUserId}
                              src={iOwe ? (t.toAvatarUrl ?? null) : (t.fromAvatarUrl ?? null)}
                              size="lg"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-1 truncate text-base font-semibold">
                                {iOwe ? (
                                  <>You <ArrowRight className="h-3.5 w-3.5 shrink-0" /> {t.toName}</>
                                ) : owedToMe ? (
                                  <>{t.fromName}</>
                                ) : (
                                  <>{t.fromName} <ArrowRight className="h-3.5 w-3.5 shrink-0" /> {t.toName}</>
                                )}
                              </span>
                              <span className={`block text-sm font-semibold tabular-nums ${owedToMe ? "text-[var(--pt-pos)]" : iOwe ? "text-[var(--pt-neg)]" : "text-[var(--pt-mut)]"}`}>
                                {owedToMe ? "Owes you " : iOwe ? "You owe " : ""}
                                {formatMoney(t.amountCents / 100, t.currency)}
                              </span>
                            </span>
                            <span className="flex shrink-0 gap-1.5">
                              {owedToMe && (
                                <button type="button" onClick={() => void remind(t.fromName, t.amountCents, t.currency)} className="pt-pill h-9 bg-[var(--pt-soft)] px-3 text-[13px] shadow-none">
                                  Remind
                                </button>
                              )}
                              {iOwe && (
                                <a href={buildUpiUrl(t.toName, t.amountCents, t.currency, t.toUpiId)} className="pt-pill pt-blk h-9 px-3 text-[13px]">
                                  <Smartphone className="h-3.5 w-3.5" /> Pay
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={toggleSettle}
                                aria-expanded={isSettling}
                                className={owedToMe ? "pt-pill pt-blk h-9 px-3 text-[13px]" : "pt-pill h-9 bg-[var(--pt-soft)] px-3 text-[13px] shadow-none"}
                              >
                                <Check className="h-3.5 w-3.5" /> {owedToMe ? "Got it" : "Paid"}
                              </button>
                            </span>
                          </div>

                          {isSettling && (
                            <div className="mt-3 flex items-center justify-between gap-2 rounded-[18px] bg-[var(--pt-soft)] p-2">
                              <div className="inline-flex rounded-full bg-[var(--pt-card)] p-0.5 text-xs" role="radiogroup" aria-label="Paid by">
                                {(
                                  [
                                    { id: "upi", label: "UPI" },
                                    { id: "cash", label: "Cash" },
                                    { id: "bank_transfer", label: "Bank" },
                                  ] as const
                                ).map((m) => (
                                  <button
                                    key={m.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={settleMethod === m.id}
                                    onClick={() => setSettleMethod(m.id)}
                                    className={`rounded-full px-3 py-1.5 font-semibold ${settleMethod === m.id ? "bg-[var(--pt-p)] text-[var(--pt-onp)]" : "text-[var(--pt-mut)]"}`}
                                  >
                                    {m.label}
                                  </button>
                                ))}
                              </div>
                              <button
                                type="button"
                                disabled={submittingSettle}
                                onClick={() =>
                                  void handleConfirmSettle({
                                    groupId: grp.groupId,
                                    fromUserId: t.fromUserId,
                                    toUserId: t.toUserId,
                                    fromName: t.fromName,
                                    toName: t.toName,
                                    amountCents: t.amountCents,
                                    currency: t.currency,
                                  })
                                }
                                className="pt-pill pt-blk h-9 px-3.5 text-[13px] disabled:opacity-60"
                              >
                                {submittingSettle ? "Saving…" : `Mark ${formatMoney(t.amountCents / 100, t.currency)}`}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              ))
            )}
          </section>
        </>
      )}
    </MobileShell>
  );
}
