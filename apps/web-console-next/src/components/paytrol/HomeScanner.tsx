"use client";

import * as React from "react";
import { Camera, Image as ImageIcon, Pause, Pencil, Sparkles, Zap, ZapOff } from "lucide-react";
import type { PaytrolExtractionResult } from "@saas/contracts/paytrol";
import { createPaytrolApi } from "@/lib/paytrol-api";
import { useSession } from "@/lib/session";
import {
  onCameraStartRequest,
  onCaptureRequest,
  setCameraState,
  takeCameraStartRequest,
} from "@/lib/scan-events";

const IDLE_MS = 60_000;
const MAX_SCAN_DIM = 1024;
const SCAN_JPEG_QUALITY = 0.82;

// Live auto-detect tuning (fast, battery-friendly, quota-safe)
const SAMPLE_W = 96;
const SAMPLE_H = 72;
const SAMPLE_INTERVAL_MS = 450;
const STEADY_FRAMES_REQUIRED = 2; // ~0.9s held steady
const MAX_MOTION_DIFF = 10; // mean luminance diff (0-255) for "steady"
const MIN_SHARPNESS = 11; // mean gradient in center reticle (filters blank walls / blur)
const AUTO_PROBE_COOLDOWN_MS = 4500;
const MAX_AUTO_PROBES_PER_SESSION = 6;

type AutoHint = "hold_steady" | "locked" | "probing" | "not_found" | "limit" | "manual";

/** Resize & JPEG-compress large phone gallery photos (~5–12 MB -> ~100 KB) for fast Vision AI scans. */
async function compressImageFile(file: File): Promise<File> {
  if (typeof window === "undefined" || file.size < 180_000) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SCAN_DIM / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return file;
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", SCAN_JPEG_QUALITY),
    );
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], "dashboard-upload.jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

/**
 * Computes luminance array, mean brightness, and center-reticle sharpness
 * from a tiny 96x72 RGBA buffer in <1ms.
 */
function analyzeSample(rgba: Uint8ClampedArray, w: number, h: number) {
  const luma = new Uint8Array(w * h);
  let brightnessSum = 0;
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    const y = (rgba[p]! * 77 + rgba[p + 1]! * 150 + rgba[p + 2]! * 29) >> 8;
    luma[i] = y;
    brightnessSum += y;
  }
  const meanBrightness = brightnessSum / luma.length;

  // Measure horizontal + vertical edge gradient inside center 60% reticle
  const x0 = Math.floor(w * 0.2);
  const x1 = Math.floor(w * 0.8);
  const y0 = Math.floor(h * 0.2);
  const y1 = Math.floor(h * 0.8);
  let gradSum = 0;
  let gradCount = 0;
  for (let y = y0; y < y1 - 1; y++) {
    const row = y * w;
    for (let x = x0; x < x1 - 1; x++) {
      const idx = row + x;
      const gx = Math.abs(luma[idx + 1]! - luma[idx]!);
      const gy = Math.abs(luma[idx + w]! - luma[idx]!);
      gradSum += gx + gy;
      gradCount += 1;
    }
  }
  const sharpness = gradCount > 0 ? gradSum / gradCount : 0;
  return { luma, meanBrightness, sharpness };
}

function meanFrameDiff(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length || a.length === 0) return 255;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff += Math.abs(a[i]! - b[i]!);
  }
  return diff / a.length;
}

interface HomeScannerProps {
  paused?: boolean;
  onExtracted: (result: PaytrolExtractionResult, localPreviewUrl: string | null) => void;
  onManualEntry: () => void;
  /** Small text in the camera's top-right while it's off, e.g. fuel price · mileage. */
  caption?: string | null | undefined;
}

export function HomeScanner({ paused = false, onExtracted, onManualEntry, caption }: HomeScannerProps) {
  const { target, token } = useSession();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const idleTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const startingRef = React.useRef(false);

  // Refs for live auto-detect loop
  const sampleCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const prevLumaRef = React.useRef<Uint8Array | null>(null);
  const steadyCountRef = React.useRef(0);
  const autoProbingRef = React.useRef(false);
  const lastProbeAtRef = React.useRef(0);
  const probeCountRef = React.useRef(0);
  const readingRef = React.useRef(false);

  const [cameraActive, setCameraActive] = React.useState(false);
  const [starting, setStarting] = React.useState(false);
  const [cameraError, setCameraError] = React.useState<string | null>(null);
  const [reading, setReading] = React.useState(false);
  // Bumped on every capture so the white shutter flash replays.
  const [flashKey, setFlashKey] = React.useState(0);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);

  const [autoDetect, setAutoDetect] = React.useState(true);
  const [autoHint, setAutoHint] = React.useState<AutoHint>("hold_steady");
  const [autoProbing, setAutoProbing] = React.useState(false);

  React.useEffect(() => {
    readingRef.current = reading;
  }, [reading]);

  const clearIdleTimer = React.useCallback(() => {
    if (idleTimerRef.current) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  const resetAutoState = React.useCallback(() => {
    prevLumaRef.current = null;
    steadyCountRef.current = 0;
    autoProbingRef.current = false;
    probeCountRef.current = 0;
    setAutoProbing(false);
    setAutoHint("hold_steady");
  }, []);

  const stopCamera = React.useCallback(() => {
    clearIdleTimer();
    startingRef.current = false;
    setStarting(false);
    resetAutoState();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraState("idle");
  }, [clearIdleTimer, resetAutoState]);

  const startCamera = React.useCallback(async () => {
    if (startingRef.current || streamRef.current) return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError("No camera here. Pick a photo or type it in.");
      return;
    }
    startingRef.current = true;
    setStarting(true);
    setCameraError(null);
    setStatusMessage(null);
    resetAutoState();

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      if (!startingRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        video.muted = true;
        video.playsInline = true;
        await video.play().catch(() => {});
      }
      setCameraActive(true);
      setCameraState("live");
      clearIdleTimer();
      idleTimerRef.current = setTimeout(() => {
        stopCamera();
      }, IDLE_MS);
    } catch {
      setCameraError("Camera blocked. Allow it in your browser, or pick a photo.");
      setCameraState("idle");
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }, [clearIdleTimer, resetAutoState, stopCamera]);

  const snapshotVideoToFile = React.useCallback(async (): Promise<File | null> => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return null;
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 960;
    const scale = Math.min(1, MAX_SCAN_DIM / Math.max(vw, vh));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(vw * scale);
    canvas.height = Math.round(vh * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", SCAN_JPEG_QUALITY));
    if (!blob) return null;
    return new File([blob], "dashboard-capture.jpg", { type: "image/jpeg" });
  }, []);

  const processFile = React.useCallback(
    async (file: File) => {
      setReading(true);
      setCameraState("reading");
      setStatusMessage("Reading From start, Trip & ODO…");
      const optimized = await compressImageFile(file);
      const previewUrl = URL.createObjectURL(optimized);
      try {
        const result = await api.extractDashboard(optimized);
        stopCamera();
        onExtracted(result, previewUrl);
      } catch (err) {
        setStatusMessage(err instanceof Error ? err.message : "Could not read photo. Opening manual review.");
        stopCamera();
        onExtracted(
          {
            photoId: null,
            photoUrl: null,
            distanceKm: 0,
            avgMileageKmpl: 0,
            confidenceDistance: "low",
            confidenceMileage: "low",
            rawText: "",
            manualFallback: true,
            message: err instanceof Error ? err.message : "Enter the trip numbers manually.",
          },
          previewUrl,
        );
      } finally {
        setReading(false);
        setCameraState("idle");
      }
    },
    [api, onExtracted, stopCamera],
  );

  const captureFrame = React.useCallback(async () => {
    if (!cameraActive || readingRef.current) return;
    setFlashKey((k) => k + 1);
    const file = await snapshotVideoToFile();
    if (!file) return;
    await processFile(file);
  }, [cameraActive, snapshotVideoToFile, processFile]);

  // Silent live auto-detect probe: only opens TripSheet when a real dashboard reading is found
  const runAutoProbe = React.useCallback(async () => {
    if (autoProbingRef.current || readingRef.current || !streamRef.current) return;
    if (probeCountRef.current >= MAX_AUTO_PROBES_PER_SESSION) {
      setAutoHint("limit");
      return;
    }
    const file = await snapshotVideoToFile();
    if (!file) return;

    autoProbingRef.current = true;
    probeCountRef.current += 1;
    lastProbeAtRef.current = Date.now();
    setAutoProbing(true);
    setAutoHint("probing");

    const previewUrl = URL.createObjectURL(file);
    try {
      const result = await api.extractDashboard(file);
      // If the user closed/paused camera or triggered manual capture while probing, discard
      if (!streamRef.current || readingRef.current) {
        URL.revokeObjectURL(previewUrl);
        return;
      }
      const hasReadings =
        !result.manualFallback &&
        (result.distanceKm > 0 ||
          result.avgMileageKmpl > 0 ||
          (result.detectedTrips && result.detectedTrips.length > 0));

      if (hasReadings) {
        if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
          navigator.vibrate(40);
        }
        stopCamera();
        onExtracted(result, previewUrl);
        return;
      }

      // No dashboard found yet — keep live viewfinder running without interrupting
      URL.revokeObjectURL(previewUrl);
      steadyCountRef.current = 0;
      setAutoHint(probeCountRef.current >= MAX_AUTO_PROBES_PER_SESSION ? "limit" : "not_found");
    } catch {
      URL.revokeObjectURL(previewUrl);
      steadyCountRef.current = 0;
      setAutoHint("not_found");
    } finally {
      autoProbingRef.current = false;
      setAutoProbing(false);
    }
  }, [api, onExtracted, snapshotVideoToFile, stopCamera]);

  // Live stability & sharpness sampler loop when camera is active + autoDetect is ON
  React.useEffect(() => {
    if (!cameraActive || !autoDetect || paused) {
      if (!autoDetect) setAutoHint("manual");
      return;
    }

    if (!sampleCanvasRef.current) {
      const c = document.createElement("canvas");
      c.width = SAMPLE_W;
      c.height = SAMPLE_H;
      sampleCanvasRef.current = c;
    }

    const timer = setInterval(() => {
      const video = videoRef.current;
      const canvas = sampleCanvasRef.current;
      if (!video || !canvas || video.readyState < 2 || autoProbingRef.current || readingRef.current) {
        return;
      }
      if (probeCountRef.current >= MAX_AUTO_PROBES_PER_SESSION) {
        setAutoHint("limit");
        return;
      }

      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, SAMPLE_W, SAMPLE_H);
      const { data } = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H);
      const { luma, meanBrightness, sharpness } = analyzeSample(data, SAMPLE_W, SAMPLE_H);

      // Ignore covered lens / pitch-black or overexposed scenes
      if (meanBrightness < 14 || meanBrightness > 246 || sharpness < MIN_SHARPNESS) {
        prevLumaRef.current = luma;
        steadyCountRef.current = 0;
        setAutoHint("hold_steady");
        return;
      }

      const prev = prevLumaRef.current;
      prevLumaRef.current = luma;
      if (!prev) return;

      const diff = meanFrameDiff(luma, prev);
      if (diff <= MAX_MOTION_DIFF) {
        steadyCountRef.current += 1;
        setAutoHint("locked");
        const cooledDown = Date.now() - lastProbeAtRef.current >= AUTO_PROBE_COOLDOWN_MS;
        if (steadyCountRef.current >= STEADY_FRAMES_REQUIRED && cooledDown) {
          void runAutoProbe();
        }
      } else {
        steadyCountRef.current = 0;
        setAutoHint("hold_steady");
      }
    }, SAMPLE_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [cameraActive, autoDetect, paused, runAutoProbe]);

  // Auto-open camera by default on /home mount (and pause cleanly when TripSheet is open)
  React.useEffect(() => {
    if (paused) {
      stopCamera();
      return;
    }
    takeCameraStartRequest();
    void startCamera();

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        stopCamera();
      } else if (document.visibilityState === "visible" && !paused) {
        void startCamera();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stopCamera();
    };
  }, [paused, startCamera, stopCamera]);

  // Wire bottom-bar Scan / Capture button events
  React.useEffect(() => {
    const offStart = onCameraStartRequest(() => {
      void startCamera();
    });
    const offCapture = onCaptureRequest(() => {
      void captureFrame();
    });
    return () => {
      offStart();
      offCapture();
    };
  }, [startCamera, captureFrame]);

  const hudLabel = autoProbing
    ? "Detecting dashboard…"
    : !autoDetect
      ? "Manual · Align trip meter"
      : autoHint === "locked"
        ? "Steady · Locking onto meter…"
        : autoHint === "not_found"
          ? "Move closer to trip meter"
          : autoHint === "limit"
            ? "Tap Capture meter below"
            : "Auto-scan · Hold steady over meter";

  const reticleLocked = autoProbing || autoHint === "locked";

  const toggleAuto = () => {
    setAutoDetect((v) => {
      const next = !v;
      if (next) {
        probeCountRef.current = 0;
        steadyCountRef.current = 0;
        setAutoHint("hold_steady");
      } else {
        setAutoHint("manual");
      }
      return next;
    });
  };

  const statusLabel = !cameraActive ? (starting ? "Opening camera…" : "Point at the trip meter") : reticleLocked ? "Trip meter found" : hudLabel;

  return (
    <section>
      <div className="rounded-[24px] shadow-[0_18px_40px_-16px_rgba(15,23,42,0.35)] ptdark:shadow-none ptdark:ring-1 ptdark:ring-white/10">
        <div className="pt-meter relative h-[clamp(300px,50vh,420px)] w-full overflow-hidden rounded-[24px]">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${cameraActive ? "opacity-100" : "opacity-0"}`}
          />
          {cameraActive && <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/35 via-transparent to-black/45" />}

          {/* Status pill */}
          <div className="absolute inset-x-3 top-3 flex items-center justify-between gap-2">
            <span className="inline-flex min-w-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/10 px-3 py-1 text-[11px] font-medium text-slate-100 backdrop-blur-md">
              {autoProbing ? (
                <span className="h-2.5 w-2.5 shrink-0 animate-spin rounded-full border-2 border-white/25 border-t-emerald-300" />
              ) : (
                <span className={`h-2 w-2 shrink-0 rounded-full bg-emerald-400 ${reticleLocked ? "animate-ping" : "animate-pulse"}`} />
              )}
              <span className="truncate">{!cameraActive && cameraError && !starting ? "Camera off" : statusLabel}</span>
            </span>
            {!cameraActive && caption && (
              <span className="shrink-0 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-medium tabular-nums text-white/75 backdrop-blur-md">{caption}</span>
            )}
            {cameraActive && (
              <button
                type="button"
                onClick={stopCamera}
                aria-label="Pause camera"
                className="pt-press flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 text-slate-200 backdrop-blur-md"
              >
                <Pause className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Breathing corner brackets + scan line */}
          <div
            className={`pointer-events-none absolute inset-x-8 top-[60px] bottom-[80px] ${reticleLocked ? "" : "pt-breathe"}`}
          >
            <span className="absolute left-0 top-0 h-5 w-5 rounded-tl-md border-l-2 border-t-2 border-white/80" />
            <span className="absolute right-0 top-0 h-5 w-5 rounded-tr-md border-r-2 border-t-2 border-white/80" />
            <span className="absolute bottom-0 left-0 h-5 w-5 rounded-bl-md border-b-2 border-l-2 border-white/80" />
            <span className="absolute bottom-0 right-0 h-5 w-5 rounded-br-md border-b-2 border-r-2 border-white/80" />
            {cameraActive && !reading && (
              <div className="pt-scan-line absolute inset-x-3 top-0 h-0.5 bg-gradient-to-r from-transparent via-emerald-400 to-transparent" />
            )}
            {!cameraActive && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                {starting ? (
                  <span className="h-6 w-6 animate-spin rounded-full border-[2.5px] border-white/20 border-t-emerald-300" />
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void startCamera()}
                      className="pt-press pointer-events-auto inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white"
                    >
                      <Camera className="h-4 w-4" /> Open camera
                    </button>
                    {cameraError && <p className="mt-2.5 max-w-[240px] text-[11px] leading-snug text-white/60">{cameraError}</p>}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Shutter flash */}
          {flashKey > 0 && <div key={flashKey} className="pt-flash pointer-events-none absolute inset-0 z-20 bg-white opacity-0" />}

          {/* Bottom row: gallery · type it in / capture · auto */}
          {!reading && (
            <div className="absolute inset-x-4 bottom-4 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Choose a photo"
                className="pt-press flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10 text-slate-200 backdrop-blur-md hover:bg-white/15"
              >
                <ImageIcon className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onManualEntry}
                className="pt-press flex flex-1 items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/15 px-4 py-2.5 text-sm font-semibold text-white backdrop-blur-md hover:bg-white/20"
              >
                <Pencil className="h-4 w-4" /> Type it in
              </button>
              {cameraActive ? (
                <button
                  type="button"
                  onClick={toggleAuto}
                  aria-pressed={autoDetect}
                  aria-label={autoDetect ? "Turn off auto-detect" : "Turn on auto-detect"}
                  className={`pt-press flex h-11 w-11 shrink-0 items-center justify-center rounded-xl backdrop-blur-md ${
                    autoDetect ? "bg-emerald-500/85 text-white" : "bg-white/10 text-slate-200 hover:bg-white/15"
                  }`}
                >
                  {autoDetect ? <Zap className="h-4 w-4 fill-current" /> : <ZapOff className="h-4 w-4" />}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  aria-label="Open camera"
                  className="pt-press flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10 text-slate-200 backdrop-blur-md hover:bg-white/15"
                >
                  <Zap className="h-4 w-4" />
                </button>
              )}
            </div>
          )}

          {reading && (
            <div className="pt-fade-in absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/70 px-6 text-center text-white backdrop-blur-md">
              <div className="relative flex h-14 w-14 items-center justify-center">
                <span className="absolute inset-0 animate-spin rounded-full border-[3px] border-white/15 border-t-emerald-400" />
                <Sparkles className="h-5 w-5 text-emerald-300" />
              </div>
              <p className="pt-display mt-3.5 text-sm font-bold">{statusMessage ?? "Reading dashboard…"}</p>
              <p className="mt-1 text-[11px] text-white/65">Reading distance &amp; mileage</p>
            </div>
          )}
        </div>
      </div>


      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void processFile(file);
        }}
      />
    </section>
  );
}
