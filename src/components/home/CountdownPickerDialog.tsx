import { useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { Repeat } from "lucide-react";
import { Segmented } from "@/components/Segmented";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatTimeRange } from "@/lib/calendarItems";
import { MAX_COUNTDOWN_TASKS, calendarItemCountdown, countdownRefKey, daysUntil, type CountdownRef } from "@/lib/countdown";
import { formatDueDateTime, todayString } from "@/lib/dates";
import type { CalendarItem, OccurrenceState } from "@/lib/db/calendarItems";
import type { Project } from "@/lib/db/projects";
import type { Task } from "@/lib/db/tasks";

interface CountdownPickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tasks: Task[];
  items: CalendarItem[];
  states: Map<string, OccurrenceState>;
  projectsById: Map<number, Project>;
  selected: CountdownRef[];
  onChange: (refs: CountdownRef[]) => void;
}

type Source = "tasks" | "events";

interface Candidate {
  ref: CountdownRef;
  title: string;
  color: string | null;
  /** The day it counts down to. */
  date: string;
  detail: string;
  repeats: boolean;
  /** An event with no day left to come. */
  passed: boolean;
}

function daysText(days: number): string {
  return days < 0 ? `${-days}d late` : days === 0 ? "today" : `${days}d`;
}

/**
 * Tick up to three things to count down to: tasks with a due date, or calendar events and reminders
 * (a repeating one counts down to its next day). Things already chosen stay listed so they can be unticked.
 */
export function CountdownPickerDialog({
  open,
  onOpenChange,
  tasks,
  items,
  states,
  projectsById,
  selected,
  onChange,
}: CountdownPickerDialogProps) {
  const today = todayString();
  const [source, setSource] = useState<Source>("tasks");
  const selectedKeys = useMemo(() => new Set(selected.map(countdownRefKey)), [selected]);
  const full = selected.length >= MAX_COUNTDOWN_TASKS;

  const taskCandidates = useMemo<Candidate[]>(
    () =>
      tasks
        .filter((task) => task.dueDate !== null && (task.status !== "done" || selectedKeys.has(String(task.id))))
        .sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? "") || a.id - b.id)
        .map((task) => {
          const project = task.projectId === null ? undefined : projectsById.get(task.projectId);
          return {
            ref: { kind: "task", id: task.id },
            title: task.title,
            color: project?.color ?? null,
            date: task.dueDate ?? today,
            detail: `${formatDueDateTime(task.dueDate ?? today, task.dueTime)}${task.status === "done" ? " · done" : ""}`,
            repeats: false,
            passed: false,
          };
        }),
    [tasks, projectsById, selectedKeys, today],
  );

  // Worked out only while the dialog is open: a repeating event looks ahead for its next day.
  const eventCandidates = useMemo<Candidate[]>(() => {
    if (!open) return [];
    const list: Candidate[] = [];
    for (const item of items) {
      const key = `e${item.id}`;
      const status = calendarItemCountdown(item, states, today);
      if (status.passed && !selectedKeys.has(key)) continue;
      const time = formatTimeRange(item.startTime, item.endTime);
      list.push({
        ref: { kind: "event", id: item.id },
        title: item.title,
        color: item.color,
        date: status.date,
        detail: `${format(parseISO(status.date), "EEE, MMM d, yyyy")}${time ? ` · ${time}` : ""}`,
        repeats: item.repeatRule !== "none" || (item.occurrenceDates?.length ?? 0) > 0,
        passed: status.passed,
      });
    }
    return list.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  }, [open, items, states, today, selectedKeys]);

  const candidates = source === "tasks" ? taskCandidates : eventCandidates;
  const chosenTasks = selected.filter((ref) => ref.kind === "task").length;
  const chosenEvents = selected.length - chosenTasks;

  function toggle(ref: CountdownRef, checked: boolean) {
    const key = countdownRefKey(ref);
    onChange(checked ? [...selected, ref] : selected.filter((current) => countdownRefKey(current) !== key));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Choose what to count down to</DialogTitle>
        </DialogHeader>

        <Segmented<Source>
          aria-label="Count down to"
          semantics="tabs"
          size="sm"
          value={source}
          onChange={setSource}
          className="w-fit justify-self-start"
          options={[
            { value: "tasks", label: "Tasks", meta: chosenTasks > 0 ? chosenTasks : undefined },
            { value: "events", label: "Events", meta: chosenEvents > 0 ? chosenEvents : undefined },
          ]}
        />

        {candidates.length === 0 ? (
          <p className="rounded-lg border border-dashed py-6 text-center text-sm text-muted-foreground">
            {source === "tasks" ? "No open tasks with a due date." : "No upcoming events."}
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {candidates.map((candidate) => {
              const key = countdownRefKey(candidate.ref);
              const checked = selectedKeys.has(key);
              const disabled = !checked && full;
              const days = daysUntil(candidate.date, today);
              return (
                <li key={key}>
                  <label
                    className={
                      "flex items-center gap-3 rounded-lg border px-3 py-2 " +
                      (disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-accent/50")
                    }
                  >
                    <Checkbox
                      checked={checked}
                      disabled={disabled}
                      onCheckedChange={(value) => toggle(candidate.ref, value === true)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        {candidate.color && (
                          <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: candidate.color }} aria-hidden="true" />
                        )}
                        <span className="truncate text-sm font-medium">{candidate.title}</span>
                        {candidate.repeats && <Repeat className="size-3 shrink-0 text-muted-foreground" aria-label="Repeats" />}
                      </span>
                      <span className="block text-xs text-muted-foreground">{candidate.detail}</span>
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground">{candidate.passed ? "passed" : daysText(days)}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}

        <DialogFooter>
          {selected.length > 0 && (
            <Button type="button" variant="ghost" className="sm:mr-auto" onClick={() => onChange([])}>
              Clear all
            </Button>
          )}
          <Button type="button" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
