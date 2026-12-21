import { useCallback, useEffect, useState, type RefObject } from "react";

type WebkitDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type WebkitElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

function currentFullscreenElement(): Element | null {
  const d = document as WebkitDocument;
  return d.fullscreenElement ?? d.webkitFullscreenElement ?? null;
}

/**
 * Element full screen via the Fullscreen API (with the WebKit prefix), falling
 * back to a CSS fixed overlay where the API is unavailable (e.g. iPhone Safari).
 */
export function useFullscreen(ref: RefObject<HTMLElement | null>) {
  const [native, setNative] = useState(false);
  const [overlay, setOverlay] = useState(false);

  useEffect(() => {
    const onChange = () => setNative(!!ref.current && currentFullscreenElement() === ref.current);
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
    };
  }, [ref]);

  // Overlay mode: close with Escape and prevent the page behind from scrolling.
  useEffect(() => {
    if (!overlay) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOverlay(false);
    };
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.documentElement.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [overlay]);

  const enter = useCallback(async () => {
    const el = ref.current as WebkitElement | null;
    if (!el) return;
    const d = document as WebkitDocument;
    const enabled = d.fullscreenEnabled ?? d.webkitFullscreenEnabled ?? false;
    const request = el.requestFullscreen ?? el.webkitRequestFullscreen;
    if (enabled && request) {
      try {
        await request.call(el);
        return;
      } catch {
        /* fall back to the overlay */
      }
    }
    setOverlay(true);
  }, [ref]);

  const exit = useCallback(() => {
    if (native) {
      const d = document as WebkitDocument;
      const exitFn = d.exitFullscreen ?? d.webkitExitFullscreen;
      try {
        void Promise.resolve(exitFn?.call(d)).catch(() => undefined);
      } catch {
        /* ignore */
      }
    }
    setOverlay(false);
  }, [native]);

  const isFullscreen = native || overlay;
  const toggle = useCallback(() => (isFullscreen ? exit() : void enter()), [isFullscreen, enter, exit]);

  return { isFullscreen, native, overlay, enter, exit, toggle };
}
