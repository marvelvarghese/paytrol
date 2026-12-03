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
      <div className="pt-sky min-h-screen flex flex-col justify-between">
        <main className="flex-1 max-w-md w-full mx-auto px-[22px] pt-[max(1.25rem,env(safe-area-inset-top))] pb-28">
          <div className="space-y-4 animate-pulse">
            <div className="h-9 w-40 rounded-full bg-[var(--pt-glass)]" />
            <div className="h-[300px] w-full rounded-[30px] bg-[var(--pt-glass)]" />
            <div className="h-40 rounded-[30px] bg-[var(--pt-card)]" />
          </div>
        </main>
        <BottomNav />
      </div>
    );
  }

  return (
    <div className="pt-sky min-h-screen flex flex-col justify-between">
      <main className="flex-1 max-w-md w-full mx-auto px-[22px] pt-[max(1rem,env(safe-area-inset-top))] pb-28">{children}</main>
      <BottomNav />
    </div>
  );
}
