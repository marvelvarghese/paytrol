"use client";

import * as React from "react";
import { Camera, Image as ImageIcon, PencilLine, RefreshCw } from "lucide-react";
import type { PaytrolExtractionResult } from "@saas/contracts/paytrol";
import { createPaytrolApi } from "@/lib/paytrol-api";
import { useSession } from "@/lib/session";
import { onCameraStartRequest, onCaptureRequest, setCameraState } from "@/lib/scan-events";

interface HomeScannerProps {
  onExtracted: (result: PaytrolExtractionResult, localPreviewUrl: string | null) => void;
  onManualEntry: () => void;
}

export function HomeScanner({ onExtracted, onManualEntry }: HomeScannerProps) {
  const { target, token } = useSession();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);

  const [cameraActive, setCameraActive] = React.useState(false);
  const [cameraError, setCameraError] = React.useState<string | null>(null);
  const [reading, setReading] = React.useState(false);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);

  const stopCamera = React.useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
    setCameraState("idle");
  }, []);

  const startCamera = React.useCallback(async () => {
    setCameraError(null);
    setStatusMessage(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera unavailable on this device. Choose a photo or enter manually.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
      setCameraState("live");
    } catch {
      setCameraError("Camera permission denied or unavailable. Pick a dashboard photo from gallery instead.");
      setCameraState("idle");
    }
  }, []);

  const processFile = React.useCallback(
    async (file: File) => {
      setReading(true);
      setCameraState("reading");
      setStatusMessage("Reading instrument cluster with Vision AI…");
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
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 960;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
    if (!blob) return;
    const file = new File([blob], "dashboard-capture.jpg", { type: "image/jpeg" });
    await processFile(file);
  }, [cameraActive, reading, processFile]);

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
      stopCamera();
    };
  }, [startCamera, captureFrame, stopCamera]);

  return (
    <section className="space-y-3">
      <div className="relative aspect-[4/3.3] w-full overflow-hidden rounded-3xl bg-[#0b110e] shadow-md">
        <video
          ref={videoRef}
          playsInline
          muted
          className={`h-full w-full object-cover transition-opacity ${cameraActive ? "opacity-100" : "opacity-0"}`}
        />

        {!cameraActive && (
          <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center text-white">
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-300">
              <Camera className="h-7 w-7" />
            </div>
            <p className="text-base font-semibold">Snap your trip meter</p>
            <p className="mt-1 text-xs text-white/70">
              Point at your dashboard&rsquo;s &ldquo;Since start&rdquo; distance &amp; average mileage.
            </p>
            <button
              type="button"
              onClick={() => void startCamera()}
              className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#166534] px-5 py-2.5 text-sm font-semibold text-white shadow active:scale-95"
            >
              <Camera className="h-4 w-4" /> Start camera
            </button>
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
