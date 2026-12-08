import { useEffect, useRef, useState } from "react";
import { followBeat } from "@/lib/audioPulse";
import { cn } from "@/lib/utils";

/** What the app tells a scene about the moment (the messages are listed in the daylight-themes repo's README). */
export interface SceneState {
  day: number;
  warm: number;
  reduce: boolean;
  /** The playing song's accent colour (the app's own accent while the Music option tints it), or null. */
  songColor: string | null;
  /** Whether to send the music's beat ("Pulse with the music" is on and a song plays). */
  beat: boolean;
}

/** Clicks on these are the app's own; a click anywhere else lands on the scene (e.g. on the pond's water). */
const APP_SURFACES = ".pane, [data-glass], button, a, input, textarea, select, label, [role=dialog], [role=menu], header, aside";

/**
 * A theme's scene: its own page, drawn full-window behind the glass in a sandboxed frame (scripts only:
 * no access to the app, its storage or Tauri). It never takes the pointer; the app passes it the cursor,
 * clicks on bare background, the time of day's light, whether to animate, and the playing song's colour and beat.
 */
export function SceneLayer({ src, state }: { src: string; state: SceneState }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const post = (message: Record<string, unknown>) => frameRef.current?.contentWindow?.postMessage(message, "*");

  useEffect(() => {
    post({ type: "light", day: state.day, warm: state.warm });
  }, [state.day, state.warm]);

  useEffect(() => {
    post({ type: "motion", reduce: state.reduce });
  }, [state.reduce]);

  useEffect(() => {
    post({ type: "music", color: state.songColor });
  }, [state.songColor]);

  // The beat, once a frame while it moves (a still scene doesn't get it).
  useEffect(() => {
    if (!state.beat || state.reduce) return;
    // In steps of 0.005, so a quiet stretch (or the fall back to 0) stops sending once it settles.
    let sent = -1;
    return followBeat((level) => {
      const step = Math.round(level * 200) / 200;
      if (step === sent) return;
      sent = step;
      post({ type: "beat", level: step });
    });
  }, [state.beat, state.reduce]);

  useEffect(() => {
    const sendAll = () => {
      const current = stateRef.current;
      post({ type: "light", day: current.day, warm: current.warm });
      post({ type: "motion", reduce: current.reduce });
      post({ type: "music", color: current.songColor });
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      if ((event.data as { type?: unknown } | null)?.type === "ready") sendAll();
    };
    // The cursor, once a frame at most.
    let frame = 0;
    let at: { x: number; y: number } | null = null;
    const onMove = (event: PointerEvent) => {
      at = { x: event.clientX, y: event.clientY };
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (at) post({ type: "pointer", ...at });
      });
    };
    const onLeave = () => post({ type: "leave" });
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (event.button !== 0 || target?.closest(APP_SURFACES)) return;
      post({ type: "tap", x: event.clientX, y: event.clientY });
    };
    window.addEventListener("message", onMessage);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    window.addEventListener("blur", onLeave);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
    };
  }, []);

  return (
    <iframe
      ref={frameRef}
      src={src}
      title=""
      aria-hidden="true"
      tabIndex={-1}
      sandbox="allow-scripts"
      onLoad={() => {
        const current = stateRef.current;
        post({ type: "light", day: current.day, warm: current.warm });
        post({ type: "motion", reduce: current.reduce });
        post({ type: "music", color: current.songColor });
      }}
      className="pointer-events-none absolute inset-0 size-full border-0"
    />
  );
}

/**
 * A theme's video, full-window behind the glass: muted, looping, cropped to fill. It fades in once it can
 * play (a day/night change cross-fades through the theme's colours), stops while the window is hidden,
 * and with Animations off holds its first frame.
 */
export function VideoLayer({ src, still }: { src: string; still: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => setReady(false), [src]);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const sync = () => {
      if (still || document.hidden) video.pause();
      else void video.play().catch(() => {});
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [src, still]);

  return (
    <video
      ref={ref}
      key={src}
      src={src}
      muted
      loop
      playsInline
      autoPlay={!still}
      preload="auto"
      aria-hidden="true"
      tabIndex={-1}
      onLoadedData={() => setReady(true)}
      className={cn(
        "pointer-events-none absolute inset-0 size-full object-cover transition-opacity duration-700 motion-reduce:transition-none",
        ready ? "opacity-100" : "opacity-0",
      )}
    />
  );
}
