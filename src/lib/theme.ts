import { create } from "zustand";
import { isReducedMotion } from "@/lib/motion";
import type { SkyPalette } from "@/lib/sky";
import { initThemePackages, useThemePackages, type ThemeManifest } from "@/lib/themePackages";

/**
 * The themes, all dark (owner's choices, 2026-11-27 to 2026-12-04); Bright is the default:
 * - "bright" is the live sky over Bangkok in the sky_hours palette (lib/sky.ts SKY_HOURS), behind dark
 *   glass (or white glass by day, if that is switched on).
 * - "sky" is the same live sky in its original colours (lib/sky.ts CLASSIC), kept as its own theme.
 * - "dark" is a plain black window with neutral glass and one fixed orange accent: no sky, no sun, no
 *   stars. It sets the `dark` and `plain` classes.
 * - Any other id is a theme added from the Marketplace (lib/themePackages.ts): downloaded from the owner's
 *   theme repo, with its own colours and glass, and a scene or video behind the glass (e.g. "koi", the
 *   koi pond).
 * The sky themes set `dark` only, plus `data-sky-palette` for the gradient's stops. Every dark style
 * (Tailwind's `dark:`) applies to all of them; `.dark.plain` only swaps the colours.
 * There is no built-in light theme any more (tried and dropped by the owner), so no "follow Windows" either.
 * A Marketplace theme can be light (ink "dark" in its theme.json, e.g. Emperor): it leaves `dark` off, so
 * the :root light tokens and every component's light styles apply, under the theme's own glass.
 * `<html data-theme>` names the theme for the CSS (a Marketplace theme's glass is keyed on it).
 */
export type Theme = string;

/** The themes every copy of Daylight has. */
export const BUILT_IN_THEMES: Theme[] = ["bright", "sky", "dark"];

const STORAGE_KEY = "theme-v2";
const INSTALLED_KEY = "themes-added";
/** Before 2026-11-27 "dark" meant the sky and "black" the plain dark window. */
const OLD_STORAGE_KEY = "theme";
const FROM_OLD: Record<string, Theme> = { dark: "sky", black: "dark" };

/** A Marketplace theme's theme.json, if it has been downloaded. */
export function themePackage(theme: Theme): ThemeManifest | null {
  return useThemePackages.getState().packages[theme] ?? null;
}

/** A theme Daylight can show right now: a built-in one or a downloaded one. */
function usable(theme: string): boolean {
  return BUILT_IN_THEMES.includes(theme) || !!themePackage(theme);
}

function readSaved(): string {
  const value = localStorage.getItem(STORAGE_KEY);
  if (value) return value;
  // First start since the rename: carry the old choice over. Nothing saved (or a saved Light / System,
  // both gone): the default, Bright.
  const migrated = FROM_OLD[localStorage.getItem(OLD_STORAGE_KEY) ?? ""] ?? "bright";
  localStorage.setItem(STORAGE_KEY, migrated);
  return migrated;
}

/** The Marketplace themes added so far, in the order they were added (downloaded or not yet). */
function readAdded(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(INSTALLED_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((value): value is string => typeof value === "string" && !BUILT_IN_THEMES.includes(value)) : [];
  } catch {
    return [];
  }
}

function saveAdded(added: string[]): void {
  localStorage.setItem(INSTALLED_KEY, JSON.stringify(added));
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
  root.classList.toggle("dark", themePackage(theme)?.ink !== "dark");
  root.classList.toggle("plain", theme === "dark");
  root.dataset.theme = theme;
  root.dataset.skyPalette = skyPalette(theme);
}

interface ThemeState {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  /** Marketplace themes added to Settings, in the order they were added. */
  installed: Theme[];
  /** Downloads a Marketplace theme (or its newer version; from `source`, where the Marketplace read it), adds it to Settings and switches to it. */
  install: (theme: Theme, source?: string) => Promise<void>;
  /** Takes a Marketplace theme off Settings and deletes its files; if it is on, Bright takes over. */
  uninstall: (theme: Theme) => Promise<void>;
}

const savedTheme = readSaved();
const addedThemes = readAdded();
// A theme chosen before it could be downloaded (Koi pond in 2.9.0 came with the app) counts as added; it
// shows once its files arrive (see initTheme), Bright until then.
if (!BUILT_IN_THEMES.includes(savedTheme) && !addedThemes.includes(savedTheme)) addedThemes.push(savedTheme);

export const useTheme = create<ThemeState>((set, get) => ({
  theme: usable(savedTheme) ? savedTheme : "bright",
  installed: addedThemes,
  install: async (theme, source) => {
    await useThemePackages.getState().download(theme, source);
    const installed = get().installed.includes(theme) ? get().installed : [...get().installed, theme];
    saveAdded(installed);
    set({ installed });
    get().setTheme(theme);
  },
  uninstall: async (theme) => {
    if (get().theme === theme) get().setTheme("bright");
    const installed = get().installed.filter((value) => value !== theme);
    saveAdded(installed);
    set({ installed });
    await useThemePackages.getState().discard(theme);
  },
  setTheme: (theme) => {
    if (!usable(theme)) return;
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

/**
 * Apply the saved theme. Added themes whose files are missing (added in 2.9.0, when Koi pond came with
 * the app, or a download that never finished) are fetched again in the background, and the saved one
 * comes back on once it has arrived.
 */
export function initTheme(): void {
  initThemePackages();
  applyTheme(useTheme.getState().theme);
  const { packages, download } = useThemePackages.getState();
  for (const id of useTheme.getState().installed) {
    if (packages[id]) continue;
    download(id)
      .then(() => {
        if (localStorage.getItem(STORAGE_KEY) === id) useTheme.getState().setTheme(id);
      })
      .catch(() => {
        // Offline or gone from the repo: try again next start.
      });
  }
  // Keeps a chosen theme that came with 2.9.0 (never in this list) on Settings once it downloads.
  saveAdded(useTheme.getState().installed);
}
