"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/session";
import { BottomNav } from "./BottomNav";

export function MobileShell({ children }: { children: React.ReactNode }) {
  const { token } = useSession();
  const router = useRouter();
  const [ready, setReady] = React.useState(false);

  React.useEffect(() => {
    setReady(true);
    if (!token) {
      router.replace("/");
    }
  }, [token, router]);

  if (!ready || !token) {
    return (
      <div className="min-h-screen bg-[#f4f6f1] text-slate-900 flex flex-col justify-between">
        <main className="flex-1 max-w-md w-full mx-auto px-4 pt-5 pb-28">
          <div className="space-y-4 animate-pulse">
            <div className="h-7 w-36 rounded-lg bg-slate-200" />
            <div className="aspect-[4/3.2] w-full rounded-3xl bg-slate-900/10" />
            <div className="h-20 rounded-2xl bg-white" />
          </div>
        </main>
        <BottomNav />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f4f6f1] text-slate-900 flex flex-col justify-between">
      <main className="flex-1 max-w-md w-full mx-auto px-4 pt-4 pb-28">{children}</main>
      <BottomNav />
    </div>
  );
}
