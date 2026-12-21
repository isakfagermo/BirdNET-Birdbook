import { useCallback, useEffect, useState } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { isAudioActive, usePlayerStore } from "@/stores/player";

/**
 * Service-worker updates are never applied while audio plays. The visitor is
 * offered an update; if they accept during playback we stop playback first.
 * Otherwise the new version activates the next time the app is opened.
 */
export function useAppUpdate() {
  const [dismissed, setDismissed] = useState(false);
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      // Check for updates periodically while the app is open and visible.
      setInterval(() => {
        if (document.visibilityState === "visible" && navigator.onLine) void reg.update();
      }, 60 * 60_000);
    },
  });

  // Apply silently when the app is backgrounded with nothing playing.
  useEffect(() => {
    if (!needRefresh) return;
    const onHide = () => {
      if (document.visibilityState === "hidden" && !isAudioActive()) void updateServiceWorker(true);
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [needRefresh, updateServiceWorker]);

  const apply = useCallback(() => {
    if (isAudioActive()) usePlayerStore.getState().stop();
    void updateServiceWorker(true);
  }, [updateServiceWorker]);

  return { show: needRefresh && !dismissed, apply, dismiss: () => setDismissed(true) };
}
