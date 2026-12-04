import { create } from "zustand";
import { isReducedMotion } from "@/lib/motion";
import { KOI_SCENE } from "@/lib/koi";
import type { SkyPalette } from "@/lib/sky";

/**
 * The themes, all dark (owner's choices, 2026-11-27 and 2026-12-01); Bright is the default:
 * - "bright" is the live sky over Bangkok in the sky_hours palette (lib/sky.ts SKY_HOURS), behind dark
 *   glass (or white glass by day, if that is switched on).
 * - "sky" is the same live sky in its original colours (lib/sky.ts CLASSIC), kept as its own theme.
 * - "dark" is a plain black window with neutral glass and one fixed orange accent: no sky, no sun, no
 *   stars. It sets the `dark` and `plain` classes.
 * - "koi" (owner's request, 2026-12-04) is a scene theme: a koi pond drawn by its own page in a sandboxed
 *   frame behind the glass (components/ambient/SceneLayer.tsx, public/themes/koi), with green glass
 *   (`[data-theme="koi"]` in index.css) and an accent picked from the pond (lib/koi.ts).
 * The two sky themes set `dark` only, plus `data-sky-palette` for the gradient's stops. Every dark style
 * (Tailwind's `dark:`) applies to all of them; `.dark.plain` only swaps the colours.
 * There is no light theme any more (tried and dropped by the owner), so no "follow Windows" either.
 * `<html data-theme>` names the theme for the CSS.
 */
export type Theme = "bright" | "sky" | "dark" | "koi";

/** The themes every copy of Daylight has. */
export const BUILT_IN_THEMES: Theme[] = ["bright", "sky", "dark"];
/**
 * The themes offered in the Marketplace (Settings > Appearance > More from Marketplace, owner's request,
 * 2026-12-04). One joins the Settings theme cards once it is added there.
 */
export const MARKET_THEMES: Theme[] = ["koi"];

const STORAGE_KEY = "theme-v2";
const INSTALLED_KEY = "themes-added";
/** Before 2026-11-27 "dark" meant the sky and "black" the plain dark window. */
const OLD_STORAGE_KEY = "theme";
const FROM_OLD: Record<string, Theme> = { dark: "sky", black: "dark" };

function readStoredTheme(): Theme {
  const value = localStorage.getItem(STORAGE_KEY);
  if (value === "bright" || value === "dark" || value === "sky" || value === "koi") return value;
  // First start since the rename: carry the old choice over. Nothing saved (or a saved Light / System,
  // both gone): the default, Bright.
  const migrated = (value ? undefined : FROM_OLD[localStorage.getItem(OLD_STORAGE_KEY) ?? ""]) ?? "bright";
  localStorage.setItem(STORAGE_KEY, migrated);
  return migrated;
}

/** The Marketplace themes added so far, in the order they were added. */
function readInstalled(current: Theme): Theme[] {
  let saved: unknown = [];
  try {
    saved = JSON.parse(localStorage.getItem(INSTALLED_KEY) ?? "[]");
  } catch {
    saved = [];
  }
  const installed = (Array.isArray(saved) ? saved : []).filter((value): value is Theme => MARKET_THEMES.includes(value as Theme));
  // A Marketplace theme that is already on counts as added (it was chosen before the Marketplace existed).
  if (MARKET_THEMES.includes(current) && !installed.includes(current)) installed.push(current);
  return installed;
}

function saveInstalled(installed: Theme[]): void {
  localStorage.setItem(INSTALLED_KEY, JSON.stringify(installed));
}

/** True when the theme shows the live sky (Bright and Sky do). */
export function isSkyTheme(theme: Theme): boolean {
  return theme === "bright" || theme === "sky";
}

/** The page a scene theme draws behind the glass, or null for the sky and plain themes. */
export function themeScene(theme: Theme): string | null {
  return theme === "koi" ? KOI_SCENE : null;
}

/** The sky's colours in this theme: Sky keeps the original palette; Bright (and Dark's night accent) the new one. */
export function skyPalette(theme: Theme): SkyPalette {
  return theme === "sky" ? "classic" : "hours";
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.classList.add("dark");
  root.classList.toggle("plain", theme === "dark");
  root.dataset.theme = theme;
  root.dataset.skyPalette = skyPalette(theme);
}

interface ThemeState {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  /** Marketplace themes added to Settings. */
  installed: Theme[];
  /** Add a Marketplace theme to Settings and switch to it. */
  install: (theme: Theme) => void;
  /** Take a Marketplace theme off Settings; if it is on, Bright takes over. */
  uninstall: (theme: Theme) => void;
}

const initialTheme = readStoredTheme();

export const useTheme = create<ThemeState>((set, get) => ({
  theme: initialTheme,
  installed: readInstalled(initialTheme),
  install: (theme) => {
    const installed = get().installed.includes(theme) ? get().installed : [...get().installed, theme];
    saveInstalled(installed);
    set({ installed });
    get().setTheme(theme);
  },
  uninstall: (theme) => {
    const installed = get().installed.filter((value) => value !== theme);
    saveInstalled(installed);
    set({ installed });
    if (get().theme === theme) get().setTheme("bright");
  },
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
