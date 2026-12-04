/**
 * The living sky behind Daylight 2.0.
 *
 * The sky is anchored to the real sun: sunrise, solar noon and sunset are computed for Bangkok for
 * today's date, and each phase of the sky (dawn, morning, noon, golden hour, dusk, night) sits at a
 * fixed offset from them. Between two phases every colour blends smoothly, so the window changes
 * colour minute by minute through the day.
 */

/** Bangkok. The app's data, weeks and money are all Bangkok-based (see lib/bangkok.ts). */
const LATITUDE = 13.7563;
const LONGITUDE = 100.5018;

const MINUTES_PER_DAY = 24 * 60;

export interface SunTimes {
  /** Local minutes after midnight. */
  sunrise: number;
  noon: number;
  sunset: number;
}

const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

/** NOAA's low-precision solar position formulas: accurate to a minute or two, plenty for a sky. */
export function sunTimes(date: Date = new Date()): SunTimes {
  const start = new Date(date.getFullYear(), 0, 0);
  const dayOfYear = Math.floor((date.getTime() - start.getTime()) / 86_400_000);
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1);
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);
  const lat = toRad(LATITUDE);
  const hourAngle = toDeg(
    Math.acos(Math.cos(toRad(90.833)) / (Math.cos(lat) * Math.cos(decl)) - Math.tan(lat) * Math.tan(decl)),
  );
  // UTC minutes, then shifted into the machine's local time.
  const offset = -date.getTimezoneOffset();
  const wrap = (m: number) => ((m % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return {
    sunrise: wrap(720 - 4 * (LONGITUDE + hourAngle) - eqTime + offset),
    noon: wrap(720 - 4 * LONGITUDE - eqTime + offset),
    sunset: wrap(720 - 4 * (LONGITUDE - hourAngle) - eqTime + offset),
  };
}

/** The sky's gradient: four stops, top of the window (0%) to the bottom (100%), at 0 / 33 / 67 / 100%. */
export interface SkyGradient {
  top: string;
  mid: string;
  low: string;
  bottom: string;
}

/** A phase's light: everything about the sky except its gradient. */
export interface SkyLight {
  /** The sun (or afterglow): a large soft light. Position in % of the window. */
  glow: string;
  glowX: number;
  glowY: number;
  glowOpacity: number;
}

export interface SkyColors extends SkyGradient, SkyLight {
  /** A saturated colour of the hour, for small lit details (active nav, the next-up slab). */
  accent: string;
}

export interface SkyState extends SkyColors {
  /** 0-1: how much of the night sky (stars) shows. */
  stars: number;
  phase: SkyPhaseName;
}

export type SkyPhaseName =
  | "Night"
  | "First light"
  | "Sunrise"
  | "Morning"
  | "Midday"
  | "Afternoon"
  | "Golden hour"
  | "Sunset"
  | "Dusk"
  | "Evening";

interface Phase {
  name: SkyPhaseName;
  /** Minutes after midnight, computed from today's sun times. */
  at: (sun: SunTimes) => number;
  stars: number;
  dark: SkyLight;
  light: SkyLight;
}

/*
 * The sky's colours: the owner's "sky_hours" palette (2026-12-01), ten skies through the day, each a
 * four-stop gradient. Each is pinned to the sun's height it was drawn for (its card's angle), so it
 * moves with the seasons; between two, every stop blends. Midnight holds through the whole night.
 * The morning and noon skies (Morning Haze, High Noon) are the owner's colours deepened
 * (about 12% darker in OKLCH, the palest stops capped at L 0.78, 1.4x the chroma; then, with Afternoon,
 * 10% darker again and 1.1x the chroma) so the white text on the glass stays readable; the hue of every
 * stop is the palette's own.
 */
interface SkyHour {
  at: (sun: SunTimes) => number;
  colors: SkyGradient;
  /**
   * The accent of this sky: one of its own colours, lifted where needed so it reads on the dark glass and
   * carries near-black ink (all at least 4.5:1 on both).
   */
  accent: string;
}

const MIDNIGHT: SkyGradient = { top: "#04060f", mid: "#0a1024", low: "#14213f", bottom: "#22355e" };
/** The night accent: the owner's old light purple #a08cff (restored 2026-12-01), with about a quarter of its colour taken out at their request. */
const MIDNIGHT_ACCENT = "#9f93e9";

const SKY_HOURS: SkyHour[] = [
  // Midnight, from the end of astronomical dusk...
  { at: (sun) => sun.sunset + 80, colors: MIDNIGHT, accent: MIDNIGHT_ACCENT },
  // ...held until shortly before astronomical dawn.
  { at: (sun) => sun.sunrise - 120, colors: MIDNIGHT, accent: MIDNIGHT_ACCENT },
  // Astronomical Dawn, sun -18°.
  { at: (sun) => sun.sunrise - 78, colors: { top: "#0b1026", mid: "#1b2350", low: "#3a3f7a", bottom: "#6e5a93" }, accent: "#a993e0" },
  // Blue Hour, sun -6°.
  { at: (sun) => sun.sunrise - 23, colors: { top: "#1e2a5a", mid: "#3e5a9a", low: "#8fa6cf", bottom: "#d7c3d3" }, accent: "#8fa6cf" },
  // First Light, sun on the horizon.
  { at: (sun) => sun.sunrise + 4, colors: { top: "#4b5e9c", mid: "#a58cb8", low: "#f2a7a0", bottom: "#ffd3a5" }, accent: "#f2a7a0" },
  // Morning Haze, sun +18°.
  { at: (sun) => sun.sunrise + 85, colors: { top: "#4787c3", mid: "#799ec1", low: "#7ca5c5", bottom: "#b59b70" }, accent: "#8fb8e0" },
  // High Noon.
  { at: (sun) => sun.noon, colors: { top: "#035aa5", mid: "#0476c9", low: "#5f99ce", bottom: "#7aa5c5" }, accent: "#5fa4e8" },
  // Afternoon, sun +31°: blue to dusty lilac to a soft peach horizon (owner's pick over the card's
  // Afternoon Gold, whose yellow they did not like).
  { at: (sun) => sun.sunset - 145, colors: { top: "#006cc2", mid: "#558ac5", low: "#9c90b7", bottom: "#cb816b" }, accent: "#e09a86" },
  // Golden Hour, sun +6°.
  { at: (sun) => sun.sunset - 30, colors: { top: "#f2c14e", mid: "#f29a4a", low: "#e8644c", bottom: "#a63d55" }, accent: "#f29a4a" },
  // Sunset Fire, sun on the horizon.
  { at: (sun) => sun.sunset - 4, colors: { top: "#2b1b4a", mid: "#8a2f5e", low: "#e8554a", bottom: "#ffb45e" }, accent: "#f06a55" },
  // Dusk Violet, sun -8°.
  { at: (sun) => sun.sunset + 40, colors: { top: "#141b3d", mid: "#3d2c6b", low: "#8c4f8e", bottom: "#e58a86" }, accent: "#c48bd6" },
];

/*
 * The Sky theme's palette: the original sky of Daylight 2.0, kept at the owner's request (2026-12-01)
 * when the sky_hours palette became the Bright theme. Three stops (top, mid at 58%, bottom; index.css
 * draws them for [data-sky-palette="classic"]) and an accent, set on the phases themselves.
 */
const CLASSIC: Record<SkyPhaseName, { top: string; mid: string; bottom: string; accent: string }> = {
  Night: { top: "#02030c", mid: "#060a1e", bottom: "#141830", accent: "#8ea2ff" },
  "First light": { top: "#0b1238", mid: "#2b2768", bottom: "#5b3170", accent: "#ff8e75" },
  Sunrise: { top: "#1d2b70", mid: "#74468f", bottom: "#ff8763", accent: "#ffab6b" },
  Morning: { top: "#173f8f", mid: "#3a6dbf", bottom: "#d79a7c", accent: "#ffc46b" },
  Midday: { top: "#0d3a8c", mid: "#1f63b8", bottom: "#4f9ad6", accent: "#5ed0ff" },
  Afternoon: { top: "#123a88", mid: "#2c69b5", bottom: "#7aa6d4", accent: "#63c8ff" },
  "Golden hour": { top: "#24357f", mid: "#8a5a9e", bottom: "#ffa060", accent: "#ffb05a" },
  Sunset: { top: "#1e2165", mid: "#9a3f7d", bottom: "#ff7448", accent: "#ff8a5c" },
  Dusk: { top: "#0f1445", mid: "#38296c", bottom: "#863a6a", accent: "#ff7a9a" },
  Evening: { top: "#03061a", mid: "#0a1030", bottom: "#1c1d45", accent: "#a08cff" },
};

/** Which colours the live sky wears: the Bright theme's sky_hours palette, or the Sky theme's original. */
export type SkyPalette = "hours" | "classic";

/*
 * The light of every phase (sun glow and stars), in two renditions. Dark is the Sky theme; light
 * belonged to the dropped Light theme.
 */
const PHASES: Phase[] = [
  {
    name: "Night",
    at: (sun) => sun.noon - 12 * 60, // solar midnight
    stars: 1,
    // A real night: near-black navy overhead, lifting toward the horizon, where the city's glow sits low and warm.
    dark: { glow: "#4a3d55", glowX: 50, glowY: 118, glowOpacity: 0.42 },
    light: { glow: "#c9d0ff", glowX: 80, glowY: 8, glowOpacity: 0.35 },
  },
  {
    name: "First light",
    at: (sun) => sun.sunrise - 50,
    stars: 0.7,
    dark: { glow: "#ff7a59", glowX: 10, glowY: 104, glowOpacity: 0.32 },
    light: { glow: "#ffb59a", glowX: 10, glowY: 104, glowOpacity: 0.5 },
  },
  {
    name: "Sunrise",
    at: (sun) => sun.sunrise + 5,
    stars: 0,
    dark: { glow: "#ffb27a", glowX: 12, glowY: 92, glowOpacity: 0.62 },
    light: { glow: "#ffd59e", glowX: 12, glowY: 92, glowOpacity: 0.75 },
  },
  {
    name: "Morning",
    at: (sun) => sun.sunrise + 100,
    stars: 0,
    dark: { glow: "#ffd49a", glowX: 18, glowY: 34, glowOpacity: 0.45 },
    light: { glow: "#fff0c9", glowX: 18, glowY: 34, glowOpacity: 0.7 },
  },
  {
    name: "Midday",
    at: (sun) => sun.noon,
    stars: 0,
    dark: { glow: "#ffffff", glowX: 55, glowY: -6, glowOpacity: 0.22 },
    light: { glow: "#ffffff", glowX: 55, glowY: -6, glowOpacity: 0.6 },
  },
  {
    name: "Afternoon",
    at: (sun) => sun.sunset - 150,
    stars: 0,
    dark: { glow: "#ffe8b8", glowX: 74, glowY: 14, glowOpacity: 0.3 },
    light: { glow: "#fff1cf", glowX: 74, glowY: 14, glowOpacity: 0.6 },
  },
  {
    name: "Golden hour",
    at: (sun) => sun.sunset - 60,
    stars: 0,
    dark: { glow: "#ffb46b", glowX: 86, glowY: 52, glowOpacity: 0.6 },
    light: { glow: "#ffcf8f", glowX: 86, glowY: 52, glowOpacity: 0.75 },
  },
  {
    name: "Sunset",
    at: (sun) => sun.sunset - 8,
    stars: 0,
    dark: { glow: "#ff8a4d", glowX: 90, glowY: 90, glowOpacity: 0.62 },
    light: { glow: "#ffad7a", glowX: 90, glowY: 90, glowOpacity: 0.7 },
  },
  {
    name: "Dusk",
    at: (sun) => sun.sunset + 45,
    stars: 0.45,
    dark: { glow: "#ff6a5a", glowX: 92, glowY: 104, glowOpacity: 0.3 },
    light: { glow: "#ffa0a0", glowX: 92, glowY: 104, glowOpacity: 0.45 },
  },
  {
    name: "Evening",
    at: (sun) => sun.sunset + 120,
    stars: 1,
    // Twilight has gone: the sky is nearly night, with a last blue-violet trace low in the west.
    dark: { glow: "#4b3f7a", glowX: 82, glowY: 112, glowOpacity: 0.3 },
    light: { glow: "#c9c0ff", glowX: 85, glowY: 100, glowOpacity: 0.35 },
  },
];

function parseHex(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function toHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, "0")).join("")}`;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Gentle start and finish so a phase change never looks like a switch. */
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Blends in linear light, which keeps sunset oranges and blues from going muddy halfway. */
export function mixColor(a: string, b: string, t: number): string {
  const lin = (c: number) => Math.pow(c / 255, 2.2);
  const gam = (c: number) => Math.pow(c, 1 / 2.2) * 255;
  const ca = parseHex(a);
  const cb = parseHex(b);
  return toHex([gam(lerp(lin(ca[0]), lin(cb[0]), t)), gam(lerp(lin(ca[1]), lin(cb[1]), t)), gam(lerp(lin(ca[2]), lin(cb[2]), t))]);
}

function mixGradient(a: SkyGradient, b: SkyGradient, t: number): SkyGradient {
  return {
    top: mixColor(a.top, b.top, t),
    mid: mixColor(a.mid, b.mid, t),
    low: mixColor(a.low, b.low, t),
    bottom: mixColor(a.bottom, b.bottom, t),
  };
}

function mixLight(a: SkyLight, b: SkyLight, t: number): SkyLight {
  return {
    glow: mixColor(a.glow, b.glow, t),
    glowX: lerp(a.glowX, b.glowX, t),
    glowY: lerp(a.glowY, b.glowY, t),
    glowOpacity: lerp(a.glowOpacity, b.glowOpacity, t),
  };
}

const wrapDay = (m: number) => ((m % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;

/**
 * The two keyframes around `time` (minutes after midnight), wrapping across midnight, and the eased
 * 0-1 position between them.
 */
function around<T>(items: T[], at: (item: T) => number, time: number): { from: T; to: T; t: number } {
  const points = items.map((item) => ({ item, at: wrapDay(at(item)) })).sort((a, b) => a.at - b.at);
  let fromIndex = points.length - 1;
  for (let i = 0; i < points.length; i += 1) {
    const point = points[i];
    if (point && point.at <= time) fromIndex = i;
  }
  const from = points[fromIndex];
  const to = points[(fromIndex + 1) % points.length];
  if (!from || !to) throw new Error("Sky has no keyframes");
  const span = wrapDay(to.at - from.at) || MINUTES_PER_DAY;
  return { from: from.item, to: to.item, t: smooth(wrapDay(time - from.at) / span) };
}

/** The sky at a time of day (minutes after midnight), for the dark or light theme, in either palette. */
export function skyAt(minutes: number, dark: boolean, sun: SunTimes = sunTimes(), palette: SkyPalette = "hours"): SkyState {
  const time = wrapDay(minutes);
  const { from, to, t } = around(PHASES, (phase) => phase.at(sun), time);
  const fromColors = dark ? from.dark : from.light;
  const toColors = dark ? to.dark : to.light;
  // The accent is a single saturated hue; halfway between two different hues it turns muddy, so it
  // holds the current sky's colour and only turns over in the last stretch before the next one.
  const hold = (x: number) => smooth(Math.min(1, Math.max(0, (x - 0.7) / 0.3)));
  const light = mixLight(fromColors, toColors, t);
  const stars = lerp(from.stars, to.stars, t);

  if (palette === "classic") {
    const a = CLASSIC[from.name];
    const b = CLASSIC[to.name];
    const mid = mixColor(a.mid, b.mid, t);
    return {
      ...light,
      top: mixColor(a.top, b.top, t),
      mid,
      // Unused: the classic sky has three stops.
      low: mid,
      bottom: mixColor(a.bottom, b.bottom, t),
      accent: mixColor(a.accent, b.accent, hold(t)),
      stars,
      phase: from.name,
    };
  }

  const hour = around(SKY_HOURS, (h) => h.at(sun), time);
  return {
    ...light,
    ...mixGradient(hour.from.colors, hour.to.colors, hour.t),
    accent: mixColor(hour.from.accent, hour.to.accent, hold(hour.t)),
    stars,
    phase: from.name,
  };
}

/**
 * Day glass (owner's idea, 2026-12-01): while the sun is well up, the Sky theme's glass slabs turn white
 * with black ink (index.css, "Day glass"). From half an hour after sunrise to Golden Hour.
 */
export function isDayGlass(minutes: number, sun: SunTimes = sunTimes()): boolean {
  const time = wrapDay(minutes);
  return time >= sun.sunrise + 30 && time < sun.sunset - 30;
}

/** "06:12" */
export function formatClock(minutes: number): string {
  const time = wrapDay(Math.round(minutes));
  return `${String(Math.floor(time / 60)).padStart(2, "0")}:${String(time % 60).padStart(2, "0")}`;
}

function formatSpan(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${rest} min`;
  if (rest === 0) return `${hours} h`;
  return `${hours} h ${rest} min`;
}

/**
 * The title bar's live readout: what the sky is doing and how long until the next sun event,
 * e.g. "Golden hour · sunset in 42 min" or "Night · sunrise in 6 h 10 min".
 */
export function skyReadout(minutes: number, sun: SunTimes = sunTimes()): string {
  const time = wrapDay(minutes);
  const phase = skyAt(time, true, sun).phase;
  if (time < sun.sunrise) return `${phase} · sunrise in ${formatSpan(sun.sunrise - time)}`;
  if (time < sun.sunset) return `${phase} · sunset in ${formatSpan(sun.sunset - time)}`;
  return `${phase} · sunrise in ${formatSpan(MINUTES_PER_DAY - time + sun.sunrise)}`;
}
