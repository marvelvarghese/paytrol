"use client";

import * as React from "react";
import { ArrowUpRight, ExternalLink, Smartphone, Wallet } from "lucide-react";
import type { PaytrolBalancesResponse } from "@saas/contracts/paytrol";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { createPaytrolApi, formatMoney } from "@/lib/paytrol-api";
import { useSession } from "@/lib/session";

export default function BalancesPage() {
  const { target, token } = useSession();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const [data, setData] = React.useState<PaytrolBalancesResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!token) return;
    setLoading(true);
    api
      .getBalances()
      .then((res) => setData(res))
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load SplitEco balances."))
      .finally(() => setLoading(false));
  }, [api, token]);

  const buildUpiUrl = (payeeName: string, amountCents: number, currency: string) => {
    const amount = (amountCents / 100).toFixed(2);
    return `upi://pay?pn=${encodeURIComponent(payeeName)}&am=${encodeURIComponent(amount)}&cu=${encodeURIComponent(currency || "INR")}&tn=${encodeURIComponent("Paytrol fuel split")}`;
  };

  return (
    <MobileShell>
      <div className="space-y-4">
        <header className="flex items-center justify-between pt-1">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Balances</h1>
            <p className="text-xs text-slate-500">Live net balances from SplitEco</p>
          </div>
          {data?.splitecoWebUrl && (
            <a
              href={data.splitecoWebUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-[#166534] border border-slate-200 shadow-sm"
            >
              SplitEco <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </header>

        {error && <p className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{error}</p>}

        {loading ? (
          <div className="space-y-3 animate-pulse">
            <div className="h-28 rounded-2xl bg-white" />
            <div className="h-28 rounded-2xl bg-white" />
          </div>
        ) : !data || data.groups.length === 0 ? (
          <div className="rounded-2xl bg-white p-6 text-center shadow-sm border border-slate-200/70">
            <Wallet className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-2 text-sm font-semibold text-slate-800">All settled up</p>
            <p className="mt-1 text-xs text-slate-500">Fuel splits you log in Paytrol appear here automatically.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {data.groups.map((grp) => (
              <section key={grp.groupId} className="rounded-2xl bg-white p-4 shadow-sm border border-slate-200/70 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">{grp.groupName}</h2>
                  {grp.splitecoUrl && (
                    <a
                      href={grp.splitecoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#166534]"
                    >
                      Settle in SplitEco <ArrowUpRight className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>

                {grp.transfers.length === 0 ? (
                  <p className="text-xs text-slate-500">Everyone in this group is settled up.</p>
                ) : (
                  <div className="space-y-2">
                    {grp.transfers.map((t, idx) => {
                      const iOwe = data.currentSub === t.fromUserId;
                      const owedToMe = data.currentSub === t.toUserId;
                      return (
                        <div
                          key={`${t.fromUserId}-${t.toUserId}-${idx}`}
                          className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900">
                              {iOwe
                                ? `You owe ${t.toName}`
                                : owedToMe
                                  ? `${t.fromName} owes you`
                                  : `${t.fromName} owes ${t.toName}`}
                            </p>
                            <p className={`text-sm font-extrabold ${owedToMe ? "text-[#166534]" : iOwe ? "text-amber-700" : "text-slate-700"}`}>
                              {formatMoney(t.amountCents / 100, t.currency)}
                            </p>
                          </div>
                          {iOwe && (
                            <a
                              href={buildUpiUrl(t.toName, t.amountCents, t.currency)}
                              className="inline-flex items-center gap-1 rounded-xl bg-[#166534] px-3 py-2 text-xs font-bold text-white shadow-sm active:scale-95"
                            >
                              <Smartphone className="h-3.5 w-3.5" /> Pay via UPI
                            </a>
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
