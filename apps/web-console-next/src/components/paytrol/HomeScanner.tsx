"use client";

import * as React from "react";
import { Camera, Image as ImageIcon, Pause, PencilLine, Sparkles } from "lucide-react";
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

  const [cameraActive, setCameraActive] = React.useState(false);
  const [starting, setStarting] = React.useState(false);
  const [cameraError, setCameraError] = React.useState<string | null>(null);
  const [reading, setReading] = React.useState(false);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);

  const clearIdleTimer = React.useCallback(() => {
    if (idleTimerRef.current) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  const stopCamera = React.useCallback(() => {
    clearIdleTimer();
    startingRef.current = false;
    setStarting(false);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraState("idle");
  }, [clearIdleTimer]);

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
  }, [clearIdleTimer, stopCamera]);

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
    const video = videoRef.current;
    if (!video || !cameraActive || reading) return;
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 960;
    const scale = Math.min(1, MAX_SCAN_DIM / Math.max(vw, vh));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(vw * scale);
    canvas.height = Math.round(vh * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", SCAN_JPEG_QUALITY));
    if (!blob) return;
    const file = new File([blob], "dashboard-capture.jpg", { type: "image/jpeg" });
    await processFile(file);
  }, [cameraActive, reading, processFile]);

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
              AI detects &ldquo;From start&rdquo;, Trip A/B, ODO &amp; average km/L automatically.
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
            {/* Precision 4-corner reticle HUD */}
            <div className="pointer-events-none absolute inset-5">
              <span className="absolute top-0 left-0 h-6 w-6 rounded-tl-xl border-t-[3px] border-l-[3px] border-emerald-400/90" />
              <span className="absolute top-0 right-0 h-6 w-6 rounded-tr-xl border-t-[3px] border-r-[3px] border-emerald-400/90" />
              <span className="absolute bottom-0 left-0 h-6 w-6 rounded-bl-xl border-b-[3px] border-l-[3px] border-emerald-400/90" />
              <span className="absolute bottom-0 right-0 h-6 w-6 rounded-br-xl border-b-[3px] border-r-[3px] border-emerald-400/90" />
            </div>

            {/* Top HUD bar */}
            <div className="absolute top-3 left-3 right-3 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-black/55 px-3 py-1 text-[11px] font-medium text-white backdrop-blur-md ring-1 ring-white/10">
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                Align trip meter &amp; km/L
              </span>
              <button
                type="button"
                onClick={stopCamera}
                className="rounded-full bg-black/55 p-2 text-white/90 backdrop-blur-md ring-1 ring-white/10 transition active:scale-95 hover:bg-black/75"
                aria-label="Pause camera"
                title="Pause camera"
              >
                <Pause className="h-3.5 w-3.5" />
              </button>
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
