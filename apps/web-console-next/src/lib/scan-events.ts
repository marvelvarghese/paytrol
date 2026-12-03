"use client";

import * as React from "react";

export type CameraState = "idle" | "live" | "reading";

let currentState: CameraState = "idle";
let pendingStart = false;
const stateListeners = new Set<() => void>();
const startListeners = new Set<() => void>();
const captureListeners = new Set<() => void>();

export function setCameraState(next: CameraState): void {
  if (currentState === next) return;
  currentState = next;
  stateListeners.forEach((fn) => fn());
}

export function useCameraState(): CameraState {
  return React.useSyncExternalStore(
    (cb) => {
      stateListeners.add(cb);
      return () => stateListeners.delete(cb);
    },
    () => currentState,
    () => "idle",
  );
}

export function requestCameraStart(): void {
  if (startListeners.size === 0) {
    pendingStart = true;
    return;
  }
  startListeners.forEach((fn) => fn());
}

export function takeCameraStartRequest(): boolean {
  if (!pendingStart) return false;
  pendingStart = false;
  return true;
}

export function onCameraStartRequest(cb: () => void): () => void {
  startListeners.add(cb);
  return () => startListeners.delete(cb);
}

export function requestCapture(): void {
  captureListeners.forEach((fn) => fn());
}

export function onCaptureRequest(cb: () => void): () => void {
  captureListeners.add(cb);
  return () => captureListeners.delete(cb);
}
