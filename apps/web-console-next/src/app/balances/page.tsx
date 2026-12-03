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

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <div className="space-y-4">
        <header className="flex items-center justify-between pt-1">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Balances</h1>
            <p className="text-xs text-slate-500">Fuel balances tracked in Paytrol</p>
          </div>
          {data?.splitecoWebUrl && (
            <a
              href={data.splitecoWebUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-slate-200/90 bg-white px-3 py-1.5 text-xs font-semibold text-[#166534] shadow-xs transition active:scale-95"
            >
              SplitEco <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </header>

        {error && (
          <p className="rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">{error}</p>
        )}

        {!loading && data && data.groups.length > 0 && (
          <section
            className={`rounded-3xl p-4 text-white shadow-md ${
              netCents > 0
                ? "bg-gradient-to-br from-[#14532d] via-[#166534] to-[#15803d] shadow-emerald-950/15"
                : netCents < 0
                  ? "bg-gradient-to-br from-amber-700 via-amber-600 to-orange-600 shadow-amber-950/15"
                  : "bg-gradient-to-br from-slate-800 to-slate-700"
            }`}
          >
            <p className="text-[11px] font-semibold uppercase tracking-wider text-white/75">Net Paytrol fuel balance</p>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <p className="text-2xl font-extrabold tracking-tight tabular-nums">
                {netCents === 0
                  ? "All settled up"
                  : `${netCents > 0 ? "+" : "-"}${formatMoney(Math.abs(netCents) / 100, netPosition.currency)}`}
              </p>
              <span className="text-xs font-semibold text-white/85">
                {netCents > 0 ? "Owed to you" : netCents < 0 ? "You owe" : "₹0 pending"}
              </span>
            </div>
            {(netPosition.owedToMeCents > 0 || netPosition.iOweCents > 0) && (
              <div className="mt-3 flex gap-4 border-t border-white/15 pt-2.5 text-[11px] text-white/85 tabular-nums">
                <span>To receive: {formatMoney(netPosition.owedToMeCents / 100, netPosition.currency)}</span>
                <span>To pay: {formatMoney(netPosition.iOweCents / 100, netPosition.currency)}</span>
              </div>
            )}
          </section>
        )}

        {loading ? (
          <div className="space-y-3 animate-pulse">
            <div className="h-24 rounded-3xl bg-white" />
            <div className="h-28 rounded-2xl bg-white" />
            <div className="h-28 rounded-2xl bg-white" />
          </div>
        ) : !data || data.groups.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 bg-white p-6 text-center shadow-xs">
            <div className="mx-auto mb-2 flex h-11 w-11 items-center justify-center rounded-full bg-emerald-50 text-[#166534]">
              <Wallet className="h-5 w-5" />
            </div>
            <p className="text-sm font-bold text-slate-800">All settled up</p>
            <p className="mt-1 text-xs text-slate-500">Fuel splits you log in Paytrol appear here automatically.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {data.groups.map((grp) => (
              <section
                key={grp.groupId}
                className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-slate-900">{grp.groupName}</h2>
                  {grp.splitecoUrl && (
                    <a
                      href={grp.splitecoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#166534]"
                    >
                      SplitEco <ArrowUpRight className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>

                {grp.transfers.length === 0 ? (
                  <p className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#166534]" /> Everyone in this group is settled up.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {grp.transfers.map((t, idx) => {
                      const key = `${grp.groupId}-${t.fromUserId}-${t.toUserId}-${idx}`;
                      const iOwe = data.currentSub === t.fromUserId;
                      const owedToMe = data.currentSub === t.toUserId;
                      const isSettling = settlingKey === key;
                      return (
                        <div
                          key={key}
                          className="rounded-xl border border-slate-100 bg-slate-50/80 p-3 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2.5">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <Avatar
                                name={iOwe ? t.toName : t.fromName}
                                seed={iOwe ? t.toUserId : t.fromUserId}
                                src={iOwe ? (t.toAvatarUrl ?? null) : (t.fromAvatarUrl ?? null)}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <p className="flex items-center gap-1 truncate text-xs font-semibold text-slate-800">
                                  {iOwe ? (
                                    <>
                                      <span>You</span>
                                      <ArrowRight className="h-3 w-3 shrink-0 text-amber-600" />
                                      <span className="truncate">{t.toName}</span>
                                    </>
                                  ) : owedToMe ? (
                                    <>
                                      <span className="truncate">{t.fromName}</span>
                                      <ArrowRight className="h-3 w-3 shrink-0 text-[#166534]" />
                                      <span>You</span>
                                    </>
                                  ) : (
                                    <>
                                      <span className="truncate">{t.fromName}</span>
                                      <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                                      <span className="truncate">{t.toName}</span>
                                    </>
                                  )}
                                </p>
                                <div className="flex items-center gap-2">
                                  <p
                                    className={`text-sm font-extrabold tabular-nums ${
                                      owedToMe ? "text-[#166534]" : iOwe ? "text-amber-700" : "text-slate-700"
                                    }`}
                                  >
                                    {formatMoney(t.amountCents / 100, t.currency)}
                                  </p>
                                  {t.toUpiId && (
                                    <span className="truncate rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-slate-500 border border-slate-200/80">
                                      {t.toUpiId}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              {iOwe && (
                                <a
                                  href={buildUpiUrl(t.toName, t.amountCents, t.currency, t.toUpiId)}
                                  className="inline-flex items-center gap-1 rounded-xl bg-[#166534] px-2.5 py-2 text-xs font-bold text-white shadow-xs transition active:scale-95 hover:bg-[#15803d]"
                                >
                                  <Smartphone className="h-3.5 w-3.5" /> UPI
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setSettlingKey(isSettling ? null : key);
                                  setSettleMethod("upi");
                                }}
                                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-bold text-slate-700 shadow-xs transition active:scale-95 hover:border-[#166534] hover:text-[#166534]"
                              >
                                <Check className="h-3.5 w-3.5" /> Settle
                              </button>
                            </div>
                          </div>

                          {isSettling && (
                            <div className="space-y-2 border-t border-slate-200/80 pt-2.5">
                              <p className="text-[11px] font-semibold text-slate-600">
                                Mark {formatMoney(t.amountCents / 100, t.currency)} as paid &amp; sync to SplitEco:
                              </p>
                              <div className="flex items-center justify-between gap-2">
                                <div className="inline-flex rounded-xl bg-white p-0.5 text-[11px] border border-slate-200">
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
                                      onClick={() => setSettleMethod(m.id)}
                                      className={`rounded-lg px-2.5 py-1 font-bold transition ${
                                        settleMethod === m.id ? "bg-[#166534] text-white" : "text-slate-600"
                                      }`}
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
                                  className="rounded-xl bg-[#166534] px-3.5 py-1.5 text-xs font-bold text-white shadow-xs transition active:scale-95 disabled:opacity-60"
                                >
                                  {submittingSettle ? "Settling…" : "Confirm settle"}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            ))}
          </div>
        )}
      </div>
    </MobileShell>
  );
}
