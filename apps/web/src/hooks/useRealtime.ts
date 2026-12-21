import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Detection, Status, TodayDashboard } from "@companion/shared";
import { queryKeys } from "@/api/queries";
import { useConnectionStore } from "@/stores/connection";
import { useRealtimeStore, type PendingEntry } from "@/stores/realtime";
import { stationDateKey } from "@/lib/format";

/**
 * Subscribes to the gateway's real-time detection stream while the app is
 * visible. Closes the connection when the app is hidden or the screen locks,
 * and reconciles with the API when it becomes visible again. Polling in the
 * dashboard query remains as a fallback.
 */
export function useRealtime() {
  const qc = useQueryClient();

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    let es: EventSource | null = null;
    let failures = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let reconcileTimer: ReturnType<typeof setTimeout> | undefined;
    const { setConnected, markFresh, setPending } = useRealtimeStore.getState();

    const applyDetection = (d: Detection) => {
      markFresh(d.id, d.speciesId);
      // Optimistic update of today's dashboard so the change appears instantly.
      qc.setQueryData<TodayDashboard>(queryKeys.today, (old) => {
        if (!old || d.timestamp.slice(0, 10) !== old.date) return old;
        if (old.recent.some((r) => r.id === d.id)) return old;
        const species = [...old.species];
        const idx = species.findIndex((s) => s.id === d.speciesId);
        if (idx >= 0) {
          const s = species[idx]!;
          species.splice(idx, 1);
          species.unshift({
            ...s,
            count: s.count + 1,
            lastAt: d.timestamp,
            latestRecordingId: d.recordingStatus === "available" ? d.id : s.latestRecordingId,
          });
        } else {
          species.unshift({
            id: d.speciesId,
            scientificName: d.scientificName,
            names: d.names,
            category: d.category,
            imageUrl: `/api/v1/species/${d.speciesId}/image`,
            count: 1,
            firstAt: d.timestamp,
            lastAt: d.timestamp,
            isNew: false,
            latestRecordingId: d.recordingStatus === "available" ? d.id : undefined,
          });
        }
        return {
          ...old,
          species,
          totalDetections: old.totalDetections + 1,
          speciesCount: species.length,
          latest: d,
          recent: [d, ...old.recent].slice(0, 10),
        };
      });
      qc.setQueryData(queryKeys.latest, { detection: d });
      // Reconcile with the server shortly after (recording availability, exact counts).
      clearTimeout(reconcileTimer);
      reconcileTimer = setTimeout(() => {
        void qc.invalidateQueries({ queryKey: queryKeys.today });
      }, d.recordingStatus === "pending" ? 6000 : 2500);
      void qc.invalidateQueries({ queryKey: ["detections", "list"], refetchType: "none" });
      void qc.invalidateQueries({ queryKey: ["species"], refetchType: "none" });
      void qc.invalidateQueries({ queryKey: ["statistics"], refetchType: "none" });
    };

    const connect = () => {
      if (es || document.visibilityState !== "visible") return;
      es = new EventSource("/api/v1/events");
      es.onopen = () => {
        failures = 0;
        setConnected(true);
      };
      es.onerror = () => {
        setConnected(false);
        failures++;
        // The browser retries automatically; give up after repeated failures and rely on polling.
        if (failures >= 8 && es) {
          es.close();
          es = null;
          retryTimer = setTimeout(connect, 5 * 60_000);
        }
      };
      es.addEventListener("detection", (ev) => {
        try {
          applyDetection(JSON.parse((ev as MessageEvent).data) as Detection);
        } catch {
          /* ignore malformed events */
        }
      });
      es.addEventListener("status", (ev) => {
        try {
          const s = JSON.parse((ev as MessageEvent).data) as Status;
          useConnectionStore.getState().setUpstreamDown(s.upstream === "unavailable");
        } catch {
          /* ignore */
        }
      });
      es.addEventListener("pending", (ev) => {
        try {
          const p = JSON.parse((ev as MessageEvent).data) as { entries: PendingEntry[] };
          setPending(Array.isArray(p.entries) ? p.entries.slice(0, 10) : []);
        } catch {
          /* ignore */
        }
      });
    };

    const disconnect = () => {
      clearTimeout(retryTimer);
      es?.close();
      es = null;
      setConnected(false);
      setPending([]);
    };

    let lastDay = stationDateKey();
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        connect();
        const day = stationDateKey();
        if (day !== lastDay) {
          // Midnight rollover while hidden: refresh everything date-based.
          lastDay = day;
          void qc.invalidateQueries();
        } else {
          void qc.invalidateQueries({ queryKey: queryKeys.today });
        }
      } else {
        disconnect();
      }
    };

    connect();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", disconnect);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", disconnect);
      clearTimeout(reconcileTimer);
      disconnect();
    };
  }, [qc]);
}
