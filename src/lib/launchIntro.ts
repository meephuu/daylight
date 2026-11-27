import { create } from "zustand";

/**
 * The launch animation, "From the logo" (owner's pick, 2026-11-27; components/ambient/LaunchIntro.tsx):
 * plays once when Daylight's window first shows. The Sky preview panel can replay it.
 */
interface LaunchIntroState {
  /** A new number plays it (again); null when it is not playing. */
  run: number | null;
  play: () => void;
  done: () => void;
}

export const useLaunchIntro = create<LaunchIntroState>((set, get) => ({
  run: null,
  play: () => set({ run: (get().run ?? 0) + 1 }),
  done: () => set({ run: null }),
}));
