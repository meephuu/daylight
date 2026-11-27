import { create } from "zustand";

/**
 * Idle mode: the whole app steps back to a quiet clock on the sky (components/IdleMode.tsx), opened from
 * the foot of the sidebar. Not remembered: the app always opens on its pages.
 */
interface IdleState {
  active: boolean;
  setActive: (active: boolean) => void;
}

export const useIdleMode = create<IdleState>((set) => ({
  active: false,
  setActive: (active) => set({ active }),
}));
