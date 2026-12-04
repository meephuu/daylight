import { mixColor, type SkyGradient, type SunTimes } from "@/lib/sky";

/**
 * The Koi pond theme's light and colours (owner's request, 2026-12-04). The pond itself is a scene
 * (public/themes/koi/scene.js) that runs in a sandboxed frame; this side works out how much daylight
 * falls on it and which of its colours the app's accent takes.
 */

/** The scene's page, served from public/. */
export const KOI_SCENE = "/themes/koi/index.html";
/** A still of the pond, for the theme card and while the scene loads. */
export const KOI_STILL = "/themes/koi/preview.jpg";

export interface PondLight {
  /** 0 at night, 1 in daylight. */
  day: number;
  /** 0-1: the warmth of the golden hour (and, fainter, of sunrise). */
  warm: number;
}

const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};
const bell = (x: number, centre: number, width: number) => Math.exp(-(((x - centre) / width) ** 2));

/** How much light is on the pond at a time of day (minutes after midnight). */
export function pondLight(minutes: number, sun: SunTimes): PondLight {
  const day = smooth((minutes - (sun.sunrise - 35)) / 70) * (1 - smooth((minutes - (sun.sunset - 20)) / 70));
  const warm = Math.max(bell(minutes, sun.sunset - 25, 55), 0.6 * bell(minutes, sun.sunrise + 15, 40));
  return { day, warm: Math.min(1, warm) };
}

/*
 * The accent is picked from the pond (owner's request): the lily pads' green by day, a koi's orange in
 * the golden hour, moonlit jade at night. All three read on the pond's dark glass and carry near-black ink.
 */
const LILY = "#96d46c";
const KOI_ORANGE = "#f3a35c";
const MOON_JADE = "#86cdb0";

export function pondAccent(light: PondLight): string {
  return mixColor(mixColor(MOON_JADE, LILY, light.day), KOI_ORANGE, light.warm * 0.85);
}

/** The pond's greens as the four sky stops the rest of the app reads (--sky-top ... --sky-bottom). */
export function pondColors(light: PondLight): SkyGradient {
  const night = (hex: string) => mixColor(mixColor(hex, "#04121a", 0.62), hex, light.day);
  return {
    top: night("#1a5039"),
    mid: night("#235f45"),
    low: night("#2b6b4e"),
    bottom: night("#1d553c"),
  };
}
