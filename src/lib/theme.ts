import { create } from "zustand";
import { isReducedMotion } from "@/lib/motion";
import type { SkyPalette } from "@/lib/sky";

/**
 * The themes, all dark (owner's choices, 2026-11-27 and 2026-12-01); Bright is the default:
 * - "bright" is the live sky over Bangkok in the sky_hours palette (lib/sky.ts SKY_HOURS), behind dark
 *   glass (or white glass by day, if that is switched on).
 * - "sky" is the same live sky in its original colours (lib/sky.ts CLASSIC), kept as its own theme.
 * - "dark" is a plain black window with neutral glass and one fixed orange accent: no sky, no sun, no
 *   stars. It sets the `dark` and `plain` classes.
 * The two sky themes set `dark` only, plus `data-sky-palette` for the gradient's stops. Every dark style
 * (Tailwind's `dark:`) applies to all three; `.dark.plain` only swaps the colours.
 * There is no light theme any more (tried and dropped by the owner), so no "follow Windows" either.
 */
export type Theme = "bright" | "sky" | "dark";

const STORAGE_KEY = "theme-v2";
/** Before 2026-11-27 "dark" meant the sky and "black" the plain dark window. */
const OLD_STORAGE_KEY = "theme";
const FROM_OLD: Record<string, Theme> = { dark: "sky", black: "dark" };

function readStoredTheme(): Theme {
  const value = localStorage.getItem(STORAGE_KEY);
  if (value === "bright" || value === "dark" || value === "sky") return value;
  // First start since the rename: carry the old choice over. Nothing saved (or a saved Light / System,
  // both gone): the default, Bright.
  const migrated = (value ? undefined : FROM_OLD[localStorage.getItem(OLD_STORAGE_KEY) ?? ""]) ?? "bright";
  localStorage.setItem(STORAGE_KEY, migrated);
  return migrated;
}

/** True when the theme shows the live sky (Bright and Sky do). */
export function isSkyTheme(theme: Theme): boolean {
  return theme === "bright" || theme === "sky";
}

/** The sky's colours in this theme: Sky keeps the original palette; Bright (and Dark's night accent) the new one. */
export function skyPalette(theme: Theme): SkyPalette {
  return theme === "sky" ? "classic" : "hours";
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.classList.add("dark");
  root.classList.toggle("plain", !isSkyTheme(theme));
  root.dataset.skyPalette = skyPalette(theme);
}

interface ThemeState {
  theme: Theme;
  setTheme: (theme: Theme) => void;
}

export const useTheme = create<ThemeState>((set) => ({
  theme: readStoredTheme(),
  setTheme: (theme) => {
    localStorage.setItem(STORAGE_KEY, theme);
    const apply = () => {
      applyTheme(theme);
      set({ theme });
    };
    // Cross-fade the whole window from the old look to the new one, instead of a hard flip.
    if (!isReducedMotion() && typeof document.startViewTransition === "function") document.startViewTransition(apply);
    else apply();
  },
}));

// Development only: lets screenshot scripts switch theme without touching the saved choice.
if (import.meta.env.DEV) {
  (window as unknown as { __daylight?: Record<string, unknown> }).__daylight = {
    ...(window as unknown as { __daylight?: Record<string, unknown> }).__daylight,
    applyTheme,
  };
}

/** Apply the saved theme. */
export function initTheme(): void {
  applyTheme(useTheme.getState().theme);
}
