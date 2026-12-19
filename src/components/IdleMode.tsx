import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Maximize, Minimize, Music2, Timer, X } from "lucide-react";
import { SunArc } from "@/components/home/SunDial";
import { useNow } from "@/components/focus/FocusStage";
import { useDayEntries } from "@/hooks/useDay";
import { useAmbientTime } from "@/lib/ambient";
import { timeToMinutes } from "@/lib/calendarItems";
import { todayString } from "@/lib/dates";
import { formatClock as formatTimer, PHASE_LABELS, remainingAt, useFocusTimer } from "@/lib/focus";
import { useIdleMode } from "@/lib/idle";
import { useNowPlayingStore } from "@/lib/nowPlaying";
import { useTheme } from "@/lib/theme";
import { useThemePackages } from "@/lib/themePackages";
import { formatClock, skyReadout, sunTimes } from "@/lib/sky";
import { cn } from "@/lib/utils";

/** How long the corner controls stay up after the mouse moves. */
const CONTROLS_MS = 2600;

const reducedMotion = () => document.documentElement.dataset.motion === "reduce";

/**
 * Minutes since midnight, ticking exactly on the minute (the sky's own clock only looks every 30s, too
 * late for a clock this big). The time-of-day tester's value wins, like everywhere else.
 */
function useMinuteClock(): number {
  const override = useAmbientTime((state) => state.override);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: number;
    const schedule = () => {
      const current = new Date();
      setNow(current);
      timer = window.setTimeout(schedule, 60_000 - (current.getSeconds() * 1000 + current.getMilliseconds()) + 20);
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, []);
  return override ?? now.getHours() * 60 + now.getMinutes();
}

/** The big clock: each digit that changes rolls down into place (as in focus mode). */
function BigClock({ minutes }: { minutes: number }) {
  const text = formatClock(minutes);
  return (
    <p className="display-num text-[clamp(112px,17vw,248px)] leading-[0.9] tabular-nums" aria-hidden="true">
      {text.split("").map((char, index) => (
        <span key={`${index}-${char}`} className={char === ":" ? "inline-block opacity-80" : "digit-in"}>
          {char}
        </span>
      ))}
    </p>
  );
}

/** One quiet line along the bottom: a small icon or dot, a label and what it is. */
function Glance({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 text-[15px]">
      {icon}
      <span className="shrink-0 text-foreground/60">{label}</span>
      <span className="min-w-0 truncate font-medium text-foreground/90">{children}</span>
    </div>
  );
}

/** What is next today (or on now), the song playing and the focus run, each only when there is one. */
function Glances({ minutes }: { minutes: number }) {
  const { entries } = useDayEntries(todayString());
  const next = useMemo(() => {
    for (const entry of entries) {
      if (entry.done || entry.kind === "holiday") continue;
      const start = timeToMinutes(entry.startTime);
      const end = timeToMinutes(entry.endTime);
      if (start === null) continue;
      if (start <= minutes && end !== null && end > minutes) return { entry, now: true };
      if (start >= minutes) return { entry, now: false };
    }
    return null;
  }, [entries, minutes]);

  const track = useNowPlayingStore((state) => (state.track?.playing ? state.track : null));
  const timer = useFocusTimer();
  const running = timer.status === "running";
  const nowMs = useNow(running);

  const items: React.ReactNode[] = [];
  if (next) {
    items.push(
      <Glance
        key="next"
        icon={<span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: next.entry.color }} aria-hidden="true" />}
        label={next.now ? `Now, until ${next.entry.endTime}` : `Next, ${next.entry.startTime}`}
      >
        {next.entry.title}
      </Glance>,
    );
  }
  if (track) {
    items.push(
      <Glance key="music" icon={<Music2 className="size-4 shrink-0 text-sky-accent" aria-hidden="true" />} label="Playing">
        {track.title}
        <span className="font-normal text-foreground/60"> · {track.artist}</span>
      </Glance>,
    );
  }
  if (running) {
    items.push(
      <Glance key="focus" icon={<Timer className="size-4 shrink-0 text-sky-accent" aria-hidden="true" />} label={PHASE_LABELS[timer.phase]}>
        <span className="tabular-nums">{formatTimer(remainingAt(timer, nowMs))}</span>
        {timer.task && timer.phase === "focus" && <span className="font-normal text-foreground/60"> · {timer.task.title}</span>}
      </Glance>,
    );
  }
  if (items.length === 0) return null;
  return <div className="flex max-w-[min(1100px,92vw)] flex-wrap items-center justify-center gap-x-10 gap-y-3">{items}</div>;
}

/** Moves into or out of idle mode with the "sink into the sky" transition (index.css, `.vt-idle-*`). */
function transition(direction: "in" | "out", update: () => void) {
  const root = document.documentElement;
  if (reducedMotion() || typeof document.startViewTransition !== "function") {
    update();
    return;
  }
  root.classList.add(`vt-idle-${direction}`);
  const done = () => root.classList.remove(`vt-idle-${direction}`);
  try {
    document.startViewTransition(() => flushSync(update)).finished.then(done, done);
  } catch {
    done();
    update();
  }
}

/**
 * Idle mode (owner's request, 2026-11-27): the whole app steps back and the window becomes a quiet clock
 * on the sky: the date, the time, the hour's phase and the sun's arc, with what is next, the song and the
 * focus run along the bottom when there are any. Moving the mouse brings up full screen and close in the
 * corner (and the cursor); they go again after a moment. A click anywhere or Esc ends it.
 *
 * The move in and out is one view transition (owner's pick, "sink into the sky"): the app shrinks back a
 * little, blurs and fades while the clock comes into focus in its place; leaving runs it backwards. While
 * it is on, `<html data-idle>` lifts the real sky above the app (stars and all) and stops the app drawing.
 */
export function IdleMode() {
  const active = useIdleMode((state) => state.active);
  const setActive = useIdleMode((state) => state.setActive);
  const [shown, setShown] = useState(false);
  const [controls, setControls] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const theme = useTheme((state) => state.theme);
  const lightTheme = useThemePackages((state) => state.packages[theme]?.ink === "dark");
  const enteredFullscreen = useRef(false);
  const hideTimer = useRef<number | undefined>(undefined);

  const minutes = useMinuteClock();
  const today = todayString();
  const sun = useMemo(() => sunTimes(), [today]); // eslint-disable-line react-hooks/exhaustive-deps

  // Show or hide the layer (and lift or lower the sky) inside the transition, so both are in one snapshot.
  useEffect(() => {
    if (active === shown) return;
    transition(active ? "in" : "out", () => {
      setShown(active);
      if (active) document.documentElement.dataset.idle = "on";
      else delete document.documentElement.dataset.idle;
    });
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      delete document.documentElement.dataset.idle;
    },
    [],
  );

  // Esc ends it; moving the mouse shows the corner controls and the cursor for a moment.
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setActive(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, setActive]);

  function wake() {
    setControls(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setControls(false), CONTROLS_MS);
  }
  useEffect(() => () => window.clearTimeout(hideTimer.current), []);

  // Leaving idle mode leaves full screen too, if it was idle mode that went full screen.
  useEffect(() => {
    if (active || !enteredFullscreen.current) return;
    enteredFullscreen.current = false;
    void getCurrentWindow().setFullscreen(false).catch(() => {});
    setFullscreen(false);
  }, [active]);

  async function toggleFullscreen() {
    try {
      const appWindow = getCurrentWindow();
      const next = !(await appWindow.isFullscreen());
      await appWindow.setFullscreen(next);
      enteredFullscreen.current = next;
      setFullscreen(next);
    } catch {
      // Not in the desktop app.
    }
  }

  if (!shown) return null;

  const dateLine = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

  return createPortal(
    <div
      // Light ink on the dark themes; a light theme (ink "dark", e.g. Emperor) keeps its dark ink.
      className={cn(!lightTheme && "dark", "fixed inset-0 z-[45] text-foreground select-none", !controls && "cursor-none")}
      role="dialog"
      aria-modal="true"
      aria-label="Idle mode"
      onMouseMove={wake}
      onClick={() => setActive(false)}
    >
      <div
        className="relative grid h-full grid-rows-[1fr_auto_1fr] justify-items-center px-8 pt-[6vh] pb-[6vh]"
        style={{ viewTransitionName: "idle" }}
      >
        <div aria-hidden="true" />
        <div className="flex flex-col items-center text-center">
          <p className="text-[clamp(16px,1.5vw,22px)] font-medium text-foreground/75">{dateLine}</p>
          <div role="timer" aria-label={`${formatClock(minutes)}, ${dateLine}`} className="mt-2">
            <BigClock minutes={minutes} />
          </div>
          <p className="mt-3 text-[clamp(15px,1.3vw,19px)] text-foreground/70">{skyReadout(minutes, sun)}</p>
          <SunArc minutes={minutes} sun={sun} className="mt-[5vh] h-auto w-[min(440px,70vw)] overflow-visible text-foreground" />
        </div>
        <div className="flex items-end justify-center self-stretch">
          <Glances minutes={minutes} />
        </div>
      </div>

      {/* Full screen and close: only while the mouse moves. */}
      <div
        className={cn(
          "absolute top-4 right-4 flex items-center gap-1 transition-opacity duration-300",
          controls ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => void toggleFullscreen()}
          aria-label={fullscreen ? "Exit full screen" : "Full screen"}
          title={fullscreen ? "Exit full screen" : "Full screen"}
          className="grid size-10 place-items-center rounded-full text-foreground/70 outline-none transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {fullscreen ? <Minimize className="size-[18px]" /> : <Maximize className="size-[18px]" />}
        </button>
        <button
          type="button"
          onClick={() => setActive(false)}
          aria-label="Leave idle mode"
          title="Leave idle mode"
          className="grid size-10 place-items-center rounded-full text-foreground/70 outline-none transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <X className="size-5" />
        </button>
      </div>
    </div>,
    document.body,
  );
}
