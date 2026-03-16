import { useRef, useCallback } from "react";
import html2canvas from "html2canvas";

const CAPTURE_INTERVAL_MS = 15000; // Every 15 seconds
const JPEG_QUALITY = 0.6;
const MAX_WIDTH = 1024;

export function useScreenCapture(onCapture: (base64: string) => void) {
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const captureFrame = useCallback(
    async (target: HTMLElement) => {
      try {
        const canvas = await html2canvas(target, {
          scale: Math.min(1, MAX_WIDTH / target.offsetWidth),
          useCORS: true,
          logging: false,
          backgroundColor: "#0f1117",
        });
        const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
        const base64 = dataUrl.split(",")[1];
        if (base64) onCapture(base64);
      } catch {
        // Silently skip frame on error
      }
    },
    [onCapture],
  );

  const start = useCallback(
    (target: HTMLElement) => {
      if (intervalRef.current) return;
      captureFrame(target);
      intervalRef.current = setInterval(() => captureFrame(target), CAPTURE_INTERVAL_MS);
    },
    [captureFrame],
  );

  const stop = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  return { start, stop };
}
