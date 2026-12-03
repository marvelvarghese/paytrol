"use client";

import * as React from "react";
import { Camera, Image as ImageIcon, PencilLine, RefreshCw } from "lucide-react";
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
        // Fallback for devices without an explicit rear/environment camera
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      // If unmounted or paused while waiting for camera permission, release immediately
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
      setStatusMessage("Reading instrument cluster with SplitEco AI…");
      const previewUrl = URL.createObjectURL(file);
      try {
        const result = await api.extractDashboard(file);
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
    const scale = Math.min(1, 1280 / Math.max(vw, vh));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(vw * scale);
    canvas.height = Math.round(vh * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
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
      <div className="relative aspect-[4/3.3] w-full overflow-hidden rounded-3xl bg-[#0b110e] shadow-md">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`h-full w-full object-cover transition-opacity ${cameraActive ? "opacity-100" : "opacity-0"}`}
        />

        {!cameraActive && (
          <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center text-white">
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-300">
              {starting ? (
                <span className="h-6 w-6 animate-spin rounded-full border-[2.5px] border-emerald-300/35 border-t-emerald-300" />
              ) : (
                <Camera className="h-7 w-7" />
              )}
            </div>
            <p className="text-base font-semibold">{starting ? "Opening camera…" : "Snap your trip meter"}</p>
            <p className="mt-1 text-xs text-white/70">
              Point at your dashboard&rsquo;s &ldquo;Since start&rdquo; distance &amp; average mileage.
            </p>
            {!starting && (
              <button
                type="button"
                onClick={() => void startCamera()}
                className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#166534] px-5 py-2.5 text-sm font-semibold text-white shadow active:scale-95"
              >
                <Camera className="h-4 w-4" /> Start camera
              </button>
            )}
          </div>
        )}

        {cameraActive && (
          <>
            <div className="pointer-events-none absolute inset-4 rounded-2xl border-2 border-dashed border-emerald-400/60" />
            <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between">
              <span className="rounded-full bg-black/60 px-3 py-1 text-[11px] font-medium text-white backdrop-blur">
                {reading ? "Extracting readings…" : "Tap Capture below"}
              </span>
              <button
                type="button"
                onClick={stopCamera}
                className="rounded-full bg-black/60 p-2 text-white backdrop-blur active:scale-95"
                aria-label="Stop camera"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>
          </>
        )}

        {reading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/65 text-white backdrop-blur-sm">
            <span className="h-8 w-8 animate-spin rounded-full border-[3px] border-white/30 border-t-emerald-400" />
            <p className="mt-3 text-sm font-medium">{statusMessage ?? "Reading dashboard…"}</p>
          </div>
        )}
      </div>

      {cameraError && (
        <p className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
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
          className="flex items-center justify-center gap-2 rounded-2xl bg-white border border-slate-200 py-3 text-sm font-semibold text-slate-800 shadow-sm active:scale-[0.98]"
        >
          <ImageIcon className="h-4 w-4 text-[#166534]" /> Choose photo
        </button>
        <button
          type="button"
          disabled={reading}
          onClick={onManualEntry}
          className="flex items-center justify-center gap-2 rounded-2xl bg-white border border-slate-200 py-3 text-sm font-semibold text-slate-800 shadow-sm active:scale-[0.98]"
        >
          <PencilLine className="h-4 w-4 text-[#166534]" /> Enter manually
        </button>
      </div>
    </section>
  );
}
