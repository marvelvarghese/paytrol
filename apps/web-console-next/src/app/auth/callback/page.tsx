"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/session";

const ERROR_COPY: Record<string, string> = {
  access_denied: "SplitEco sign-in was cancelled.",
  email_required: "Your SplitEco account has no email address.",
  exchange_failed: "Could not complete the SplitEco handshake. Please try again.",
  id_token_invalid: "Could not verify your SplitEco identity token. Please try again.",
  missing_code: "SplitEco did not return an authorization code. Please try again.",
  provider_unavailable: "Sign in with SplitEco is not configured yet for this environment.",
  oauth_failed: "Something went wrong during SplitEco sign-in. Please try again.",
  server_error: "Something went wrong on our side. Please try again.",
};

export default function OAuthCallbackPage() {
  const router = useRouter();
  const { setToken } = useSession();
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const raw = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : window.location.hash;
    const params = new URLSearchParams(raw);
    const token = params.get("token");
    const err = params.get("error");
    window.history.replaceState(null, "", window.location.pathname);

    if (token) {
      setToken(token);
      router.replace("/home");
      return;
    }
    setError(err ?? "oauth_failed");
  }, [router, setToken]);

  if (error) {
    return (
      <div className="min-h-screen bg-[#f4f6f1] grid place-items-center px-5">
        <div className="w-full max-w-md rounded-3xl bg-white p-6 text-center shadow-sm space-y-4">
          <h1 className="text-lg font-bold text-[var(--pt-ink)]">Sign-in failed</h1>
          <p className="text-sm text-[var(--pt-mut)]">{ERROR_COPY[error] ?? ERROR_COPY.oauth_failed}</p>
          <button
            type="button"
            onClick={() => router.replace("/")}
            className="w-full rounded-full bg-[var(--pt-p)] py-3 text-sm font-semibold text-[var(--pt-onp)]"
          >
            Back to Paytrol
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f4f6f1] grid place-items-center text-sm font-medium text-[var(--pt-mut)]">
      Signing in with SplitEco…
    </div>
  );
}
