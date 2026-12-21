import { create } from "zustand";
import type { SpeciesNames } from "@companion/shared";

export interface PendingEntry {
  speciesId: string;
  scientificName: string;
  names: SpeciesNames;
  status: "active" | "approved" | "rejected";
}

interface RealtimeState {
  connected: boolean;
  /** Detection ids that arrived in real time (for a short highlight animation). */
  freshIds: Set<string>;
  freshSpecies: Set<string>;
  pending: PendingEntry[];
  /** When the last pending snapshot arrived (ms), to drop it if updates stop. */
  pendingAt: number;
  setConnected(c: boolean): void;
  markFresh(detectionId: string, speciesId: string): void;
  setPending(p: PendingEntry[]): void;
}

export const useRealtimeStore = create<RealtimeState>((set) => ({
  connected: false,
  freshIds: new Set(),
  freshSpecies: new Set(),
  pending: [],
  pendingAt: 0,
  setConnected: (connected) => set({ connected }),
  markFresh: (id, speciesId) => {
    set((s) => ({ freshIds: new Set(s.freshIds).add(id), freshSpecies: new Set(s.freshSpecies).add(speciesId) }));
    setTimeout(() => {
      set((s) => {
        const a = new Set(s.freshIds);
        a.delete(id);
        const b = new Set(s.freshSpecies);
        b.delete(speciesId);
        return { freshIds: a, freshSpecies: b };
      });
    }, 4000);
  },
  setPending: (pending) => set({ pending, pendingAt: Date.now() }),
}));
