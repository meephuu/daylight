import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { mixColor, type SkyGradient, type SunTimes } from "@/lib/sky";

/**
 * Themes from the Marketplace (owner's request, 2026-12-04): folders in the owner's public repo,
 * meephuu/daylight-themes, each described by a theme.json (see that repo's README for the format). The
 * Marketplace reads the repo's catalog.json; "Add theme" has the Rust side download the folder into the
 * app's data folder (src-tauri/src/themes.rs), which serves it back at http://theme.localhost/<id>/.
 * A theme can bring its colours (sky stops and accent by day, night and golden hour), its glass, a scene
 * (a page run in a sandboxed frame behind the glass, components/ambient/SceneLayer.tsx) and a video.
 */

const RAW = "https://raw.githubusercontent.com/meephuu/daylight-themes/";
export const THEME_REPO = `${RAW}main/`;
const LATEST = "https://api.github.com/repos/meephuu/daylight-themes/commits/main";

/**
 * In a dev build, a local server set in localStorage ("theme-source", e.g. http://localhost:8765/), or else in
 * the VITE_THEME_SOURCE environment variable at start, to try a theme before pushing it.
 */
function localSource(): string | null {
  if (!import.meta.env.DEV) return null;
  const local = localStorage.getItem("theme-source") ?? (import.meta.env.VITE_THEME_SOURCE as string | undefined) ?? null;
  return local && /^http:\/\/(localhost|127\.0\.0\.1):\d+\/$/.test(local) ? local : null;
}

/**
 * Where the Marketplace looks: the repo at its latest commit. raw.githubusercontent.com caches each path
 * for 5 minutes whatever its query, so after a push "main" can serve an old file (or a mix of old and new);
 * a commit's files never change. If GitHub's API can't be reached (it allows 60 asks an hour), main.
 */
export async function themeSource(): Promise<string> {
  const local = localSource();
  if (local) return local;
  try {
    const response = await fetch(LATEST, { headers: { Accept: "application/vnd.github.sha" }, cache: "no-store" });
    const sha = response.ok ? (await response.text()).trim() : "";
    if (/^[0-9a-f]{40}$/.test(sha)) return `${RAW}${sha}/`;
  } catch {
    // Offline or limited: fall through.
  }
  return THEME_REPO;
}

/** Where a downloaded theme's files are served. */
export function packageBase(id: string): string {
  return `http://theme.localhost/${id}/`;
}

/**
 * The address of one of a downloaded theme's files, with its version on it: after an Update the scene,
 * video and picture reload with the new files (the theme server ignores the query).
 */
export function packageFile(manifest: ThemeManifest, file: string): string {
  return `${packageBase(manifest.id)}${file}?v=${manifest.version}`;
}

export interface ThemeColors extends SkyGradient {
  accent: string;
}

export interface ThemeManifest {
  format: 1;
  id: string;
  version: number;
  name: string;
  note: string;
  /** One of PACKAGE_ICONS' names. */
  icon: string;
  /** A still of the theme (16:10), for its card. */
  preview?: string;
  files: string[];
  /** A page drawn behind the glass in a sandboxed frame. */
  scene?: string;
  /** The scene takes on the playing song's colour itself, so the Music page's album wash is left out. */
  songTint?: boolean;
  /** A video behind the glass: one file, or one for the day and one for the night. */
  video?: string | { day?: string; night?: string };
  colors: { day: ThemeColors; night?: Partial<ThemeColors>; golden?: { accent?: string } };
  /** The theme's glass and ink: CSS custom properties (without the dashes) from GLASS_KEYS. */
  glass?: Record<string, string>;
  /**
   * "dark": a light theme (white glass, dark ink, e.g. Emperor's white marble). The window drops the `dark`
   * class, so every component uses its light styles and the :root light tokens, under the theme's glass.
   */
  ink?: "dark";
  /** The theme looks the same at every hour: its scene, colours and card always get the midday light. */
  allDay?: boolean;
}

/** The custom properties a theme may set: colours of glass and ink (and of the slab wash) only. */
const GLASS_KEYS = new Set([
  "background",
  "foreground",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "border",
  "input",
  "glass-fill",
  "glass-fill-strong",
  "glass-edge",
  "glass-rim",
  "glass-shadow",
  "glass-well",
  "sidebar-foreground",
  "sidebar-primary",
  "sidebar-primary-foreground",
  "sidebar-accent",
  "sidebar-accent-foreground",
  "sidebar-border",
  // The colour washed over the slab that leads a page (Next up, sky-tint), when it should differ from the accent.
  "sky-wash",
]);

const HEX = /^#[0-9a-f]{6}$/i;
/** A colour or shadow value: no quotes, braces, semicolons, urls or escapes. */
const SAFE_VALUE = /^[#a-z0-9\s().,%/+-]{1,120}$/i;
const ID = /^[a-z0-9-]{1,40}$/;
const FILE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isFile = (value: unknown, files: string[]): value is string => typeof value === "string" && FILE.test(value) && files.includes(value);

function readColors(value: unknown, partial: boolean): Partial<ThemeColors> | null {
  if (!isRecord(value)) return null;
  const out: Partial<ThemeColors> = {};
  for (const key of ["top", "mid", "low", "bottom", "accent"] as const) {
    const colour = value[key];
    if (typeof colour === "string" && HEX.test(colour)) out[key] = colour;
    else if (!partial) return null;
  }
  return out;
}

/** A theme.json, checked: anything malformed is refused, unknown glass keys and unsafe values dropped. */
export function parseManifest(input: unknown): ThemeManifest | null {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!isRecord(raw)) return null;
  const { id, version, name, note, icon } = raw;
  if (typeof id !== "string" || !ID.test(id) || ["bright", "sky", "dark"].includes(id)) return null;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return null;
  if (typeof name !== "string" || !name.trim() || name.length > 40) return null;
  const files = Array.isArray(raw.files) ? raw.files.filter((file): file is string => typeof file === "string" && FILE.test(file)) : [];
  const colors = isRecord(raw.colors) ? raw.colors : null;
  const day = colors ? (readColors(colors.day, false) as ThemeColors | null) : null;
  if (!day) return null;
  const manifest: ThemeManifest = {
    format: 1,
    id,
    version,
    name: name.trim(),
    note: typeof note === "string" ? note.slice(0, 80) : "",
    icon: typeof icon === "string" ? icon : "palette",
    files,
    colors: { day },
  };
  const night = colors ? readColors(colors.night, true) : null;
  if (night) manifest.colors.night = night;
  if (colors && isRecord(colors.golden) && typeof colors.golden.accent === "string" && HEX.test(colors.golden.accent)) {
    manifest.colors.golden = { accent: colors.golden.accent };
  }
  if (isFile(raw.preview, files)) manifest.preview = raw.preview;
  if (isFile(raw.scene, files) && /\.html?$/i.test(raw.scene)) manifest.scene = raw.scene;
  if (manifest.scene && raw.songTint === true) manifest.songTint = true;
  if (raw.ink === "dark") manifest.ink = "dark";
  if (raw.allDay === true) manifest.allDay = true;
  if (isFile(raw.video, files)) manifest.video = raw.video;
  else if (isRecord(raw.video)) {
    const video: { day?: string; night?: string } = {};
    if (isFile(raw.video.day, files)) video.day = raw.video.day;
    if (isFile(raw.video.night, files)) video.night = raw.video.night;
    if (video.day || video.night) manifest.video = video;
  }
  if (isRecord(raw.glass)) {
    const glass: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw.glass)) {
      const name = key.replace(/^--/, "");
      if (GLASS_KEYS.has(name) && typeof value === "string" && SAFE_VALUE.test(value) && !/url|expression/i.test(value)) glass[name] = value.trim();
    }
    manifest.glass = glass;
  }
  return manifest;
}

// ------------------------------------------------------------------ light and colour

/** How much daylight falls on a theme: 0 at night to 1 by day, and the golden hour's warmth. */
export interface SceneLight {
  day: number;
  warm: number;
}

const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};
const bell = (x: number, centre: number, width: number) => Math.exp(-(((x - centre) / width) ** 2));

/**
 * The light at a time of day (minutes after midnight), from the real sun over Bangkok; always midday
 * (full day, no golden-hour warmth) for a theme that sets allDay.
 */
export function sceneLight(minutes: number, sun: SunTimes, manifest?: ThemeManifest | null): SceneLight {
  if (manifest?.allDay) return { day: 1, warm: 0 };
  const day = smooth((minutes - (sun.sunrise - 35)) / 70) * (1 - smooth((minutes - (sun.sunset - 20)) / 70));
  const warm = Math.max(bell(minutes, sun.sunset - 25, 55), 0.6 * bell(minutes, sun.sunrise + 15, 40));
  return { day, warm: Math.min(1, warm) };
}

/** The night's colour for a day colour the theme gave no night for: much darker and a little blue. */
const nightOf = (hex: string) => mixColor(hex, "#04121a", 0.62);

/** A theme's colours under some light: its sky stops (for --sky-top ... --sky-bottom) and accent. */
export function themeColors(manifest: ThemeManifest, light: SceneLight): ThemeColors {
  const { day, night = {}, golden } = manifest.colors;
  const stop = (key: keyof SkyGradient) => mixColor(night[key] ?? nightOf(day[key]), day[key], light.day);
  let accent = mixColor(night.accent ?? day.accent, day.accent, light.day);
  if (golden?.accent) accent = mixColor(accent, golden.accent, light.warm * 0.85);
  return { top: stop("top"), mid: stop("mid"), low: stop("low"), bottom: stop("bottom"), accent };
}

/** The video for this light, if the theme has one. */
export function themeVideo(manifest: ThemeManifest, light: SceneLight): string | null {
  const { video } = manifest;
  if (!video) return null;
  if (typeof video === "string") return video;
  return (light.day >= 0.5 ? (video.day ?? video.night) : (video.night ?? video.day)) ?? null;
}

// ------------------------------------------------------------------ downloaded themes

const PACKAGES_KEY = "theme-packages";

function readPackages(): Record<string, ThemeManifest> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PACKAGES_KEY) ?? "{}");
    const out: Record<string, ThemeManifest> = {};
    if (isRecord(saved)) {
      for (const value of Object.values(saved)) {
        const manifest = parseManifest(value);
        if (manifest) out[manifest.id] = manifest;
      }
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Each downloaded theme's glass, as one stylesheet: `.dark[data-theme="<id>"] { --glass-fill: ... }`, or
 * `:root[data-theme="<id>"]` for a light theme (ink "dark"), which has no `dark` class.
 */
function writeGlass(packages: Record<string, ThemeManifest>): void {
  let style = document.getElementById("theme-package-glass");
  if (!style) {
    style = document.createElement("style");
    style.id = "theme-package-glass";
    document.head.appendChild(style);
  }
  style.textContent = Object.values(packages)
    .map((manifest) => {
      const rules = Object.entries(manifest.glass ?? {})
        .map(([key, value]) => `--${key}: ${value};`)
        .join(" ");
      const root = manifest.ink === "dark" ? ":root" : ".dark";
      return rules ? `${root}[data-theme="${manifest.id}"] { ${rules} }` : "";
    })
    .join("\n");
}

interface PackagesState {
  /** Downloaded themes by id (their theme.json, kept so the theme applies at once on start). */
  packages: Record<string, ThemeManifest>;
  /** Downloads a theme (or a newer version of it) from the repo (or from `source`, as the Marketplace listed it). */
  download: (id: string, source?: string) => Promise<ThemeManifest>;
  /** Deletes a downloaded theme. */
  discard: (id: string) => Promise<void>;
}

export const useThemePackages = create<PackagesState>((set, get) => ({
  packages: readPackages(),
  download: async (id, from) => {
    const source = from ?? (await themeSource());
    const text = await invoke<string>("themes_install", { id, base: source === THEME_REPO ? null : source });
    const manifest = parseManifest(text);
    if (!manifest) throw new Error("The theme's theme.json isn't one Daylight can use.");
    const packages = { ...get().packages, [id]: manifest };
    localStorage.setItem(PACKAGES_KEY, JSON.stringify(packages));
    writeGlass(packages);
    set({ packages });
    return manifest;
  },
  discard: async (id) => {
    await invoke("themes_remove", { id });
    const packages = { ...get().packages };
    delete packages[id];
    localStorage.setItem(PACKAGES_KEY, JSON.stringify(packages));
    writeGlass(packages);
    set({ packages });
  },
}));

/** Puts the downloaded themes' glass in place (before the first paint). */
export function initThemePackages(): void {
  writeGlass(useThemePackages.getState().packages);
}

// ------------------------------------------------------------------ the Marketplace's list

export interface CatalogEntry {
  manifest: ThemeManifest;
  /** Where the repo was read from (the commit), for its download. */
  source: string;
  /** Where its files are in the repo (for the preview picture). */
  base: string;
}

/** The themes on offer: catalog.json lists their ids, each folder's theme.json describes it. */
export async function fetchCatalog(): Promise<CatalogEntry[]> {
  const source = await themeSource();
  const response = await fetch(`${source}catalog.json`, { cache: "no-store" });
  if (!response.ok) throw new Error(`The theme repo answered ${response.status}.`);
  const catalog: unknown = await response.json();
  const ids = isRecord(catalog) && Array.isArray(catalog.themes) ? catalog.themes.filter((id): id is string => typeof id === "string" && ID.test(id)) : [];
  const entries = await Promise.all(
    ids.map(async (id) => {
      try {
        const res = await fetch(`${source}${id}/theme.json`, { cache: "no-store" });
        if (!res.ok) return null;
        const manifest = parseManifest(await res.text());
        return manifest && manifest.id === id ? { manifest, source, base: `${source}${id}/` } : null;
      } catch {
        return null;
      }
    }),
  );
  return entries.filter((entry): entry is CatalogEntry => entry !== null);
}
