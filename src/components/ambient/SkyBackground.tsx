import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { accentFromCover, useNowPlayingStore } from "@/lib/nowPlaying";
import { RainField } from "@/components/ambient/RainField";
import { StarField } from "@/components/ambient/StarField";
import { useAmbientMinutes, useAmbientPrefs, useWeather } from "@/lib/ambient";
import { isDayGlass, skyAt, sunTimes, type SkyColors } from "@/lib/sky";

import { markSkyLive } from "@/lib/miniTimer";
import { SceneLayer, VideoLayer } from "@/components/ambient/SceneLayer";
import { isReducedMotion, useMotion } from "@/lib/motion";
import { skyPalette, useTheme } from "@/lib/theme";
import { packageFile, sceneLight, themeColors, themeVideo, useThemePackages } from "@/lib/themePackages";
import { useAudioPulse } from "@/lib/audioPulse";
import { cn } from "@/lib/utils";

/** The plain themes' one accent (owner's choice, 2026-11-27). */
export const PLAIN_ACCENT = "#ff7100";

/**
 * The Dark theme's sky: a still black window with its accent (the orange, or the Sky theme's at night):
 * no time-of-day glow and no stars. The white branch is the dropped Light theme's.
 */
function plainSky(dark: boolean, accent: string): SkyColors & { stars: number } {
  const fill = dark ? "#000000" : "#f9f9f9";
  return {
    top: fill,
    mid: fill,
    low: fill,
    bottom: fill,
    glow: fill,
    glowX: 50,
    glowY: 50,
    glowOpacity: 0,
    accent,
    stars: 0,
  };
}

/** True while the dark theme is applied (lib/theme.ts toggles the class on <html>). */
export function useIsDark(): boolean {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => setDark(root.classList.contains("dark")));
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

/** Today's sun times, recomputed when the date changes. */
function useSunTimes() {
  const [day, setDay] = useState(() => new Date().toDateString());
  useEffect(() => {
    const id = window.setInterval(() => setDay(new Date().toDateString()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  // `day` is the dependency on purpose: the sun times only change when the date does.
  return useMemo(() => sunTimes(new Date(day)), [day]);
}

/**
 * The window's sky: a full-bleed gradient and a soft sun that follow the real time of day, with the
 * night stars on top after dark. It also publishes the hour's colours as CSS custom properties
 * (--sky-top, --sky-mid, --sky-low, --sky-bottom, --sky-glow, --sky-accent) so the glass and small lit details
 * across the app pick up the same light.
 */
export function SkyBackground() {
  const minutes = useAmbientMinutes();
  const dark = useIsDark();
  const sun = useSunTimes();
  // Dark is a plain window; only the sky themes show the hour's sky; a Marketplace theme brings its own
  // colours, and maybe a scene (the koi pond) or a video.
  const theme = useTheme((state) => state.theme);
  const plain = theme === "dark";
  const manifest = useThemePackages((state) => state.packages[theme]);
  const sceneSky = !!manifest;
  const palette = useTheme((state) => skyPalette(state.theme));
  const hourSky = skyAt(minutes, true, sun, palette);
  // At night (the Sky theme's Evening and Night phases) Dark wears the Sky theme's accent, the same
  // colour moving the same way (owner's request), and the orange again from First light.
  const night = hourSky.phase === "Evening" || hourSky.phase === "Night";
  // A Marketplace theme's light follows the same sun; its colours stand in for the sky's stops and accent.
  const light = sceneLight(minutes, sun);
  const sky = plain
    ? plainSky(dark, night ? hourSky.accent : PLAIN_ACCENT)
    : manifest
      ? { ...themeColors(manifest, light), glow: "#000000", glowX: 50, glowY: 50, glowOpacity: 0, stars: 0 }
      : hourSky;
  const scene = manifest?.scene ? packageFile(manifest, manifest.scene) : null;
  const videoFile = manifest ? themeVideo(manifest, light) : null;
  const video = manifest && videoFile ? packageFile(manifest, videoFile) : null;
  // Animations off: the scene draws one still frame.
  useMotion((state) => state.preference); // re-render when the setting changes
  const reduceMotion = isReducedMotion();
  const nightStars = useAmbientPrefs((state) => state.nightStars);
  const rain = useWeather((state) => state.rain);
  // Music page option: while a song plays, its cover's colour becomes the sky's accent and sun.
  const cover = useNowPlayingStore((state) => (state.skyTint && state.track?.playing ? state.coverColor : null));
  const accent = cover ? accentFromCover(cover, dark) : sky.accent;
  // The light theme keeps the hour's own sun / moon glow: the cover's colour there did not look good.
  const glow = cover && dark ? accentFromCover(cover, dark) : sky.glow;
  // On the Music page the colour is poured strongly over the left half of the window, behind the
  // turntable, and dissolves into the hour's sky (see .album-wash).
  const onMusic = useLocation().pathname.startsWith("/music");
  // The plain themes pour it from the top of the window instead, on every page.
  const fromTop = plain;
  const wash = cover ? accentFromCover(cover, dark, { lightness: dark ? 32 : 60, minSaturation: 72 }) : null;
  const washShown = !!wash && (fromTop || onMusic);
  // "Pulse with the music": a brighter copy of the wash that swells with each beat (see lib/audioPulse.ts).
  const pulseOn = useNowPlayingStore((state) => state.pulse);
  const pulseRef = useRef<HTMLDivElement>(null);
  useAudioPulse(pulseRef, washShown && pulseOn);
  // --wash is registered with inherits: false (so it can animate), so every layer sets it on itself.
  const washColor = (wash ? { "--wash": wash } : {}) as React.CSSProperties;
  // A bright daytime sky drowns the colour, so by day it spreads further across the window and a little
  // stronger: 0 at night, 1 from 45 min after sunrise to 45 min before sunset, easing in between.
  const daylight = Math.max(0, Math.min(1, Math.min(minutes - sun.sunrise, sun.sunset - minutes) / 45));

  useEffect(() => {
    const style = document.documentElement.style;
    style.setProperty("--sky-top", sky.top);
    style.setProperty("--sky-mid", sky.mid);
    style.setProperty("--sky-low", sky.low);
    style.setProperty("--sky-bottom", sky.bottom);
    style.setProperty("--sky-glow", glow);
    style.setProperty("--sky-accent", accent);
    // Text on an accent fill: near-black on the dark themes' light accents and on the plain orange; white
    // on a light theme's album colours, which are mid-tones (accentFromCover, 42% lightness).
    style.setProperty("--sky-accent-ink", dark ? "#0b1033" : cover ? "#ffffff" : "#000000");
    markSkyLive();
  }, [sky.top, sky.mid, sky.low, sky.bottom, glow, accent, dark, cover]);

  // Day glass (Settings > Sky): the Sky theme's slabs turn to white glass with black ink while the sun is well up.
  const dayGlassOn = useAmbientPrefs((state) => state.dayGlass);
  const dayGlass = dayGlassOn && !plain && !sceneSky && isDayGlass(minutes, sun);
  useEffect(() => {
    document.documentElement.toggleAttribute("data-day-glass", dayGlass);
  }, [dayGlass]);


  return (
    <div aria-hidden="true" className="sky sky-root pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {/* A Marketplace theme's own world (a video, or a live scene like the koi pond), in place of the sky's sun and stars. */}
      {video && <VideoLayer src={video} still={reduceMotion} />}
      {/* The scene also gets the playing song's accent and, with "Pulse with the music", its beat (the Jelly theme glows in them). */}
      {scene && (
        <SceneLayer
          src={scene}
          state={{ day: light.day, warm: light.warm, reduce: reduceMotion, songColor: cover ? accent : null, beat: !!cover && pulseOn }}
        />
      )}
      {/* The plain themes stay plain: no sun or time-of-day glow behind the glass. */}
      {!plain && !sceneSky && (
        <div
          className="sky-sun absolute rounded-full"
          style={{
            left: `${sky.glowX}%`,
            top: `${sky.glowY}%`,
            // Behind rain clouds the sun is only a faint brightening.
            opacity: rain ? sky.glowOpacity * 0.3 : sky.glowOpacity,
          }}
        />
      )}
      {/* Clouds hide the stars; they come back when the rain clears. */}
      {/* No stars on the plain themes. */}
      <StarField visibility={nightStars && !rain && !plain && !sceneSky ? sky.stars : 0} />
      {/* The overcast: a grey veil over whatever hour it is, so the time of day still shows through. */}
      <div className="rain-veil absolute inset-0" style={{ opacity: rain ? 1 : 0 }} />
      <RainField active={rain} />
      {/*
        The album's colour, in front of the rain so the colour stays clean: over the left half on the Music
        page, or (Dark) from the top of the window on every page.
      */}
      <div
        className={cn("album-wash absolute", fromTop ? "album-wash-top inset-x-0 top-0" : "inset-y-0 left-0")}
        style={
          {
            opacity: washShown ? 0.85 + 0.07 * daylight : 0,
            "--wash-width": `${60 + 30 * daylight}vw`,
            ...(wash ? { "--wash": wash } : {}),
          } as React.CSSProperties
        }
      />
      {/*
        "Pulse with the music". The beat value (--pulse) is written on this wrapper and inherited by every
        layer in it. Sky also pours the colour in from the right, so it beats on both sides.
      */}
      <div
        ref={pulseRef}
        className="contents"
        style={{ "--wash-width": `${60 + 30 * daylight}vw` } as React.CSSProperties}
      >
        <div
          className={cn("album-wash album-pulse absolute", fromTop ? "album-wash-top inset-x-0 top-0" : "inset-y-0 left-0")}
          style={{ visibility: washShown && pulseOn ? "visible" : "hidden", ...washColor }}
        />
        {!fromTop && (
          <>
            <div
              className="album-wash album-wash-right absolute inset-y-0 right-0"
              style={{ opacity: washShown && pulseOn ? 0.85 + 0.07 * daylight : 0, ...washColor }}
            />
            <div
              className="album-wash album-wash-right album-pulse absolute inset-y-0 right-0"
              style={{ visibility: washShown && pulseOn ? "visible" : "hidden", ...washColor }}
            />
          </>
        )}
      </div>
    </div>
  );
}
