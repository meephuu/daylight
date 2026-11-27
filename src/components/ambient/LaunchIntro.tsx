import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useLaunchIntro } from "@/lib/launchIntro";

/** Matches the keyframes in index.css (.intro). */
const DURATION_MS = 1500;

const reducedMotion = () => document.documentElement.dataset.motion === "reduce";

/** Where the sidebar's logo is (the centre of the window if it cannot be found). */
function logoCentre(): { x: number; y: number } {
  const logo = document.querySelector<HTMLElement>("[data-launch-origin]");
  const rect = logo?.getBoundingClientRect();
  if (!rect || rect.width === 0) return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/**
 * The launch animation, "From the logo" (owner's pick, 2026-11-27): once, when the window first shows,
 * the sidebar's logo flares like a small sun and a ring of light opens a layer of night outward from it,
 * revealing the app, in the colours of the hour (--sky-glow). A mask, never a blur, so it stays smooth;
 * it never takes a click. Starting hidden in the tray, it waits for the window to be opened. Reduced
 * motion: none.
 */
export function LaunchIntro() {
  const run = useLaunchIntro((state) => state.run);
  const play = useLaunchIntro((state) => state.play);
  const done = useLaunchIntro((state) => state.done);
  const played = useRef(false);
  const [origin, setOrigin] = useState({ x: 0, y: 0 });

  // Once per run of the app: now if the window is showing, else the first time it is opened.
  useEffect(() => {
    const start = () => {
      if (played.current || document.visibilityState !== "visible") return;
      played.current = true;
      if (!reducedMotion()) play();
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => document.removeEventListener("visibilitychange", start);
  }, [play]);

  useLayoutEffect(() => {
    if (run !== null) setOrigin(logoCentre());
  }, [run]);

  useEffect(() => {
    if (run === null) return;
    const id = window.setTimeout(done, DURATION_MS + 80);
    return () => window.clearTimeout(id);
  }, [run, done]);

  if (run === null) return null;
  const style = { "--ox": `${origin.x}px`, "--oy": `${origin.y}px` } as CSSProperties;

  return createPortal(
    <div key={run} aria-hidden="true" className="intro" style={style}>
      <div className="intro-night" />
      <div className="intro-light" />
      <div className="intro-core" />
    </div>,
    document.body,
  );
}
