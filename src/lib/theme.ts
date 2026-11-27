import { create } from "zustand";
import { isReducedMotion } from "@/lib/motion";

/**
 * The themes (owner's choice, 2026-11-27), both dark; Sky is the default:
 * - "dark" is a plain black window with neutral glass and one fixed orange accent: no sky, no sun, no
 *   stars. It sets the `dark` and `plain` classes.
 * - "sky" is the live sky over Bangkok behind dark glass. It sets `dark` only.
 * Every dark style (Tailwind's `dark:`) applies to both; `.dark.plain` only swaps the colours.
 * There is no light theme any more (tried and dropped by the owner), so no "follow Windows" either.
 */
export type Theme = "dark" | "sky";

const STORAGE_KEY = "theme-v2";
/** Before 2026-11-27 "dark" meant the sky and "black" the plain dark window. */
const OLD_STORAGE_KEY = "theme";
const FROM_OLD: Record<string, Theme> = { dark: "sky", black: "dark" };

function readStoredTheme(): Theme {
  const value = localStorage.getItem(STORAGE_KEY);
  if (value === "dark" || value === "sky") return value;
  // First start since the rename: carry the old choice over. Nothing saved (or a saved Light / System,
  // both gone): the default, Sky.
  const migrated = (value ? undefined : FROM_OLD[localStorage.getItem(OLD_STORAGE_KEY) ?? ""]) ?? "sky";
  localStorage.setItem(STORAGE_KEY, migrated);
  return migrated;
}

/** True when the theme shows the live sky (only "sky" does). */
export function isSkyTheme(theme: Theme): boolean {
  return theme === "sky";
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.classList.add("dark");
  root.classList.toggle("plain", !isSkyTheme(theme));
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
