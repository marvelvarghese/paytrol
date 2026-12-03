"use client";

import * as React from "react";
import { Camera, Image as ImageIcon, Pause, PencilLine, Sparkles, Zap, ZapOff } from "lucide-react";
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
}

export function HomeScanner({ paused = false, onExtracted, onManualEntry }: HomeScannerProps) {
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
      setCameraError("Camera unavailable on this device. Choose a photo or enter manually.");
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
      setCameraError("Camera permission denied or unavailable. Tap Start camera or choose a photo.");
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

  return (
    <section className="space-y-3">
      <div className="relative aspect-[4/3.4] w-full overflow-hidden rounded-[28px] bg-[#0a120e] shadow-xl shadow-slate-900/15 ring-1 ring-black/10">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`h-full w-full object-cover transition-opacity duration-300 ${cameraActive ? "opacity-100" : "opacity-0"}`}
        />

        {!cameraActive && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[radial-gradient(circle_at_top,_rgba(22,101,52,0.32),_rgba(10,18,14,0.96)_72%)] px-6 text-center text-white">
            <div className="mb-3.5 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/25">
              {starting ? (
                <span className="h-6 w-6 animate-spin rounded-full border-[2.5px] border-emerald-300/35 border-t-emerald-300" />
              ) : (
                <Camera className="h-7 w-7" />
              )}
            </div>
            <p className="text-base font-bold tracking-tight">
              {starting ? "Opening viewfinder…" : "Snap your instrument cluster"}
            </p>
            <p className="mt-1 max-w-[240px] text-xs leading-relaxed text-white/65">
              Point at your dashboard — live auto-detect reads &ldquo;From start&rdquo;, Trip A/B, ODO &amp; km/L
              automatically.
            </p>
            {!starting && (
              <button
                type="button"
                onClick={() => void startCamera()}
                className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#166534] px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-950/40 ring-1 ring-white/15 transition active:scale-95 hover:bg-[#15803d]"
              >
                <Camera className="h-4 w-4" /> Open camera
              </button>
            )}
          </div>
        )}

        {cameraActive && (
          <>
            {/* Precision 4-corner reticle HUD (pulses bright emerald when locked/detecting) */}
            <div
              className={`pointer-events-none absolute inset-5 transition-transform duration-300 ${
                reticleLocked ? "scale-[0.97]" : "scale-100"
              }`}
            >
              <span
                className={`absolute top-0 left-0 h-6 w-6 rounded-tl-xl border-t-[3px] border-l-[3px] transition-colors ${
                  reticleLocked ? "border-emerald-300" : "border-emerald-400/80"
                }`}
              />
              <span
                className={`absolute top-0 right-0 h-6 w-6 rounded-tr-xl border-t-[3px] border-r-[3px] transition-colors ${
                  reticleLocked ? "border-emerald-300" : "border-emerald-400/80"
                }`}
              />
              <span
                className={`absolute bottom-0 left-0 h-6 w-6 rounded-bl-xl border-b-[3px] border-l-[3px] transition-colors ${
                  reticleLocked ? "border-emerald-300" : "border-emerald-400/80"
                }`}
              />
              <span
                className={`absolute bottom-0 right-0 h-6 w-6 rounded-br-xl border-b-[3px] border-r-[3px] transition-colors ${
                  reticleLocked ? "border-emerald-300" : "border-emerald-400/80"
                }`}
              />
            </div>

            {/* Top HUD bar: live auto-detect status + Auto toggle + Pause */}
            <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
              <span className="inline-flex max-w-[66%] items-center gap-1.5 rounded-full bg-black/60 px-3 py-1 text-[11px] font-medium text-white backdrop-blur-md ring-1 ring-white/10">
                {autoProbing ? (
                  <span className="h-2.5 w-2.5 shrink-0 animate-spin rounded-full border-[2px] border-emerald-300/35 border-t-emerald-300" />
                ) : (
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      reticleLocked ? "bg-emerald-300 animate-ping" : "bg-emerald-400 animate-pulse"
                    }`}
                  />
                )}
                <span className="truncate">{hudLabel}</span>
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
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
                  }}
                  aria-pressed={autoDetect}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold backdrop-blur-md ring-1 transition active:scale-95 ${
                    autoDetect
                      ? "bg-emerald-500/85 text-white ring-emerald-300/40"
                      : "bg-black/55 text-white/75 ring-white/15"
                  }`}
                  title={autoDetect ? "Disable live auto-detect" : "Enable live auto-detect"}
                >
                  {autoDetect ? <Zap className="h-3 w-3 fill-current" /> : <ZapOff className="h-3 w-3" />}
                  Auto
                </button>
                <button
                  type="button"
                  onClick={stopCamera}
                  className="rounded-full bg-black/55 p-1.5 text-white/90 backdrop-blur-md ring-1 ring-white/10 transition active:scale-95 hover:bg-black/75"
                  aria-label="Pause camera"
                  title="Pause camera"
                >
                  <Pause className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Direct on-viewfinder shutter button */}
            {!reading && (
              <div className="absolute bottom-3.5 inset-x-0 flex justify-center">
                <button
                  type="button"
                  onClick={() => void captureFrame()}
                  aria-label="Capture dashboard photo"
                  className="group inline-flex items-center gap-2 rounded-full bg-white/95 pl-2.5 pr-4 py-1.5 text-xs font-bold text-slate-900 shadow-lg backdrop-blur-md transition active:scale-95 hover:bg-white"
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#166534] text-white transition group-active:scale-90">
                    <Camera className="h-3.5 w-3.5" />
                  </span>
                  Capture meter
                </button>
              </div>
            )}
          </>
        )}

        {reading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/70 px-6 text-center text-white backdrop-blur-md">
            <div className="relative flex h-14 w-14 items-center justify-center">
              <span className="absolute inset-0 animate-spin rounded-full border-[3px] border-emerald-400/25 border-t-emerald-400" />
              <Sparkles className="h-5 w-5 text-emerald-300" />
            </div>
            <p className="mt-3.5 text-sm font-bold tracking-tight">{statusMessage ?? "Reading dashboard…"}</p>
            <p className="mt-1 text-[11px] text-white/65">Extracting distance &amp; mileage with SplitEco AI</p>
          </div>
        )}
      </div>

      {cameraError && (
        <p className="rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900">
          {cameraError}
        </p>
      )}

      <div className="grid grid-cols-2 gap-2.5">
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
        <button
          type="button"
          disabled={reading}
          onClick={() => fileInputRef.current?.click()}
          className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200/90 bg-white py-3 text-sm font-semibold text-slate-800 shadow-xs transition active:scale-[0.98] hover:border-slate-300 disabled:opacity-50"
        >
          <ImageIcon className="h-4 w-4 text-[#166534]" /> Choose photo
        </button>
        <button
          type="button"
          disabled={reading}
          onClick={onManualEntry}
          className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200/90 bg-white py-3 text-sm font-semibold text-slate-800 shadow-xs transition active:scale-[0.98] hover:border-slate-300 disabled:opacity-50"
        >
          <PencilLine className="h-4 w-4 text-[#166534]" /> Enter manually
        </button>
      </div>
    </section>
  );
}
