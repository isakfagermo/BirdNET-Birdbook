import { create } from "zustand";

interface ConnectionState {
  online: boolean;
  /** Server time of the most recent successful API response. */
  lastServedAt: number | null;
  /** The most recent response came from an offline cache. */
  servedFromCache: boolean;
  upstreamDown: boolean;
  setOnline(online: boolean): void;
  reportResponse(servedAt: number, stale: boolean): void;
  reportNetworkFailure(): void;
  reportUpstreamFailure(): void;
  setUpstreamDown(down: boolean): void;
}

export const useConnectionStore = create<ConnectionState>((set) => ({
  online: typeof navigator === "undefined" ? true : navigator.onLine,
  lastServedAt: null,
  servedFromCache: false,
  upstreamDown: false,
  setOnline: (online) => set({ online }),
  reportResponse: (servedAt, stale) =>
    set((s) => ({
      lastServedAt: stale ? (s.lastServedAt && s.lastServedAt > servedAt ? s.lastServedAt : servedAt) : servedAt,
      servedFromCache: stale,
    })),
  reportNetworkFailure: () => set({ online: typeof navigator === "undefined" ? false : navigator.onLine }),
  reportUpstreamFailure: () => set({ upstreamDown: true }),
  setUpstreamDown: (down) => set({ upstreamDown: down }),
}));
