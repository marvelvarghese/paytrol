"use client";

import * as React from "react";
import { useSession } from "@/lib/session";

const blobCache = new Map<string, string>();

interface AuthPhotoProps {
  src: string;
  alt: string;
  className?: string;
}

/**
 * Renders Paytrol dashboard photos reliably: local `blob:`/`data:` URLs render
 * directly, while protected `/v1/paytrol/photos/:id` URLs are fetched with the
 * session Bearer token and cached as object URLs in memory.
 */
export function AuthPhoto({ src, alt, className = "" }: AuthPhotoProps) {
  const { token } = useSession();
  const isDirect = src.startsWith("blob:") || src.startsWith("data:");
  const [resolved, setResolved] = React.useState<string | null>(() =>
    isDirect ? src : blobCache.get(src) ?? null,
  );
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (isDirect) {
      setResolved(src);
      setFailed(false);
      return;
    }
    const cached = blobCache.get(src);
    if (cached) {
      setResolved(cached);
      setFailed(false);
      return;
    }
    if (!token) return;
    let active = true;
    setFailed(false);
    fetch(src, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.blob();
      })
      .then((blob) => {
        const objUrl = URL.createObjectURL(blob);
        blobCache.set(src, objUrl);
        if (active) setResolved(objUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [src, token, isDirect]);

  if (failed) {
    return (
      <div className={`flex items-center justify-center bg-slate-900 text-xs text-white/60 ${className}`}>
        Photo unavailable or expired
      </div>
    );
  }

  if (!resolved) {
    return <div className={`animate-pulse bg-slate-800 ${className}`} aria-label="Loading dashboard photo" />;
  }

  // eslint-disable-next-line @next/next/no-img-element
  return <img src={resolved} alt={alt} className={className} />;
}
