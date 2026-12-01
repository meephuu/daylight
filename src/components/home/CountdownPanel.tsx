import { useEffect, useMemo, useState, type ReactNode } from "react";
import { format, parseISO } from "date-fns";
import { CalendarDays, CheckCircle2, Hourglass, ListChecks, Repeat } from "lucide-react";
import { CountdownPickerDialog } from "@/components/home/CountdownPickerDialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useCalendarItems, useOccurrenceStates } from "@/hooks/useCalendarItems";
import { useCountdownTasks } from "@/hooks/useCountdown";
import { formatTimeRange, REPEAT_LABELS, stateMap } from "@/lib/calendarItems";
import {
  calendarItemCountdown,
  countdownLabel,
  countdownRefKey,
  countdownTone,
  daysUntil,
  elapsedFraction,
  type CountdownTone,
} from "@/lib/countdown";
import { todayString } from "@/lib/dates";
import type { Project } from "@/lib/db/projects";
import type { Task } from "@/lib/db/tasks";
import { cn } from "@/lib/utils";

interface CountdownPanelProps {
  tasks: Task[];
  projectsById: Map<number, Project>;
}

/** Colour of the big number: normal text while there is time (including the last days), red only when late. */
const TONE_COLOR: Record<CountdownTone, string> = {
  later: "var(--foreground)",
  soon: "var(--foreground)",
  today: "var(--foreground)",
  overdue: "var(--viz-critical)",
};

/** Follows the calendar day while the app stays open, so a countdown ticks over at midnight. */
function useToday(): string {
  const [today, setToday] = useState(todayString);
  useEffect(() => {
    const timer = window.setInterval(() => setToday(todayString()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return today;
}

/** One countdown, whether it is a task's deadline or a calendar event's day. */
interface CountdownEntry {
  key: string;
  title: string;
  /** The day counted down to. */
  date: string;
  /** "09:00", "09:00 – 10:30" or null. */
  time: string | null;
  /** The project's or the event's own colour. */
  accent: string;
  /** Nothing left to count: a finished task, or an event that has passed. */
  finished: { label: string } | null;
  /** An event happening today (counted as "Today", never as late). */
  onNow: boolean;
  /** How much of the wait has gone by, 0 to 1. */
  fraction: number;
  meta: ReactNode;
  notes: string;
}

function taskEntry(task: Task, project: Project | undefined, today: string): CountdownEntry {
  const date = task.dueDate ?? today;
  const done = task.status === "done";
  return {
    key: `t${task.id}`,
    title: task.title,
    date,
    time: task.dueTime,
    accent: project?.color ?? "var(--primary)",
    finished: done ? { label: "Done" } : null,
    onNow: false,
    fraction: done ? 1 : elapsedFraction(task.createdAt, date, today),
    // Project only; the priority word was dropped (owner's call).
    meta: project && (
      <span className="flex items-center gap-1.5">
        <span className="size-2 rounded-full" style={{ backgroundColor: project.color }} aria-hidden="true" />
        {project.name}
      </span>
    ),
    notes: task.notes,
  };
}

function CountdownTile({ entry, today }: { entry: CountdownEntry; today: string }) {
  const { accent, finished } = entry;
  const days = entry.onNow ? 0 : daysUntil(entry.date, today);
  const tone = countdownTone(days);

  return (
    // At least as tall as two rows of projects (4 projects), the Projects pane beside it; more scroll there.
    <Card className="relative min-h-[132px] gap-0 overflow-hidden py-0">
      {/* Grows to the row's height, so every tile's bar sits on the same line at the bottom. */}
      <div className="flex flex-1 items-stretch">
        {/* The ticket stub: days left, big, in the project's or event's colour wash. */}
        <div
          className="flex w-32 shrink-0 flex-col items-center justify-center border-r border-dashed border-foreground/15 px-3 py-5 text-center"
          style={{ backgroundColor: `color-mix(in srgb, ${accent} 14%, transparent)` }}
          aria-label={finished ? finished.label : days === 0 ? "Today, 0 day left" : `${Math.abs(days)} ${countdownLabel(days)}`}
        >
          {finished ? (
            <>
              <CheckCircle2 className="size-11" style={{ color: accent }} />
              <span className="mt-1.5 text-xs font-medium text-muted-foreground">{finished.label}</span>
            </>
          ) : days === 0 ? (
            <span className="display-num text-[28px]" style={{ color: TONE_COLOR[tone] }}>
              Today
            </span>
          ) : (
            <>
              <span className="display-num text-[56px]" style={{ color: TONE_COLOR[tone] }}>
                {Math.abs(days)}
              </span>
              <span className="mt-1.5 text-xs font-medium text-muted-foreground first-letter:uppercase">{countdownLabel(days)}</span>
            </>
          )}
        </div>

        {/* Right padding keeps a long title clear of the change button in the corner. */}
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5 py-4 pr-11 pl-5">
          <p className="line-clamp-2 font-display text-[18px] leading-snug font-semibold tracking-[-0.015em] break-words">{entry.title}</p>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <CalendarDays className="size-3.5 shrink-0" />
            {format(parseISO(entry.date), "EEE, MMM d, yyyy")}
            {entry.time ? ` · ${entry.time}` : ""}
          </p>
          {entry.meta && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">{entry.meta}</div>}
          {entry.notes.trim() !== "" && <p className="line-clamp-1 text-xs text-muted-foreground/80">{entry.notes}</p>}
        </div>
      </div>

      {/* How much of the wait has gone by: since the task was added, or since the event last happened. */}
      <div
        role="progressbar"
        aria-label="Time elapsed until the day"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(entry.fraction * 100)}
        className="h-1.5 w-full"
        style={{ backgroundColor: `color-mix(in srgb, ${accent} 14%, transparent)` }}
      >
        <div
          className={cn("h-full transition-all", entry.fraction < 1 && "rounded-r-full")}
          style={{
            width: `${entry.fraction * 100}%`,
            backgroundColor: !finished && tone === "overdue" ? "var(--viz-critical)" : accent,
          }}
        />
      </div>
      {/*
        The glass rim, drawn again over the content: the pane's rim is an inset shadow, so the stub's wash
        and a full progress bar (Today, Done) would otherwise paint over the card's edge.
      */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_1px_0_var(--glass-edge),inset_0_0_0_1px_var(--glass-rim)]"
      />
    </Card>
  );
}

export function CountdownPanel({ tasks, projectsById }: CountdownPanelProps) {
  const { refs, setRefs, isLoading } = useCountdownTasks();
  const itemsQuery = useCalendarItems();
  const statesQuery = useOccurrenceStates();
  const [pickerOpen, setPickerOpen] = useState(false);
  const today = useToday();

  const items = useMemo(() => itemsQuery.data ?? [], [itemsQuery.data]);
  const states = useMemo(() => stateMap(statesQuery.data ?? []), [statesQuery.data]);

  // Tasks and events that were deleted since are skipped; the soonest day comes first.
  const chosen = useMemo(() => {
    const entries: CountdownEntry[] = [];
    for (const ref of refs) {
      if (ref.kind === "task") {
        const task = tasks.find((candidate) => candidate.id === ref.id);
        if (!task || task.dueDate === null) continue;
        entries.push(taskEntry(task, task.projectId === null ? undefined : projectsById.get(task.projectId), today));
      } else {
        const item = items.find((candidate) => candidate.id === ref.id);
        if (!item) continue;
        const status = calendarItemCountdown(item, states, today);
        const fraction = status.passed || status.onNow ? 1 : elapsedFraction(status.since, status.date, today);
        entries.push({
          key: countdownRefKey(ref),
          title: item.title,
          date: status.date,
          time: formatTimeRange(item.startTime, item.endTime),
          accent: item.color,
          finished: status.passed ? { label: "Passed" } : null,
          onNow: status.onNow,
          fraction,
          meta: (
            <>
              <span className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ backgroundColor: item.color }} aria-hidden="true" />
                {item.calendarName ?? (item.kind === "event" ? "Event" : "Reminder")}
              </span>
              {item.repeatRule !== "none" && (
                <span className="flex items-center gap-1">
                  <Repeat className="size-3" aria-hidden="true" />
                  {REPEAT_LABELS[item.repeatRule]}
                </span>
              )}
            </>
          ),
          notes: item.notes,
        });
      }
    }
    return entries.sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
  }, [refs, tasks, items, states, projectsById, today]);

  if (isLoading) return null;

  return (
    <section aria-label="Countdown" className="relative flex flex-col gap-3">
      {/* No title (owner's call): only the change button, in the top-right corner of the (first) slab (2026-12-01). */}
      <Button
        variant="ghost"
        size="icon-sm"
        className="absolute top-2.5 right-2.5 z-10"
        onClick={() => setPickerOpen(true)}
        aria-label={chosen.length === 0 ? "Choose countdowns" : "Change countdowns"}
        title={chosen.length === 0 ? "Choose countdowns" : "Change countdowns"}
      >
        <ListChecks className="size-4" />
      </Button>

      {chosen.length === 0 ? (
        <Card className="flex-1 items-center justify-center gap-3 border-dashed py-8 text-center">
          <Hourglass className="size-8 text-muted-foreground/60" />
          <p className="text-sm font-medium">Count down to something that matters</p>
          <Button size="sm" onClick={() => setPickerOpen(true)}>
            Choose a task or event
          </Button>
        </Card>
      ) : (
        <div className="grid flex-1 auto-rows-fr grid-cols-[repeat(auto-fit,minmax(22rem,1fr))] gap-3">
          {chosen.map((entry) => (
            <CountdownTile key={entry.key} entry={entry} today={today} />
          ))}
        </div>
      )}

      <CountdownPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        tasks={tasks}
        items={items}
        states={states}
        projectsById={projectsById}
        selected={refs}
        onChange={setRefs}
      />
    </section>
  );
}
