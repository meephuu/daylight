import { useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { AddToCalendarDialog } from "@/components/calendar/AddToCalendarDialog";
import { CalendarItemFormDialog } from "@/components/calendar/CalendarItemFormDialog";
import { DayCell } from "@/components/calendar/DayCell";
import { DayView } from "@/components/calendar/DayView";
import { EntryChip } from "@/components/calendar/EntryChip";
import { YearView } from "@/components/calendar/YearView";
import { TaskFormDialog } from "@/components/TaskFormDialog";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/PageHeader";
import { Segmented } from "@/components/Segmented";
import { useCalendarItems, useMoveCalendarItem, useOccurrenceStates } from "@/hooks/useCalendarItems";
import { useVisibleHolidays } from "@/hooks/useIcloud";
import { useProjects } from "@/hooks/useProjects";
import { useSetTaskDueDate, useTasks } from "@/hooks/useTasks";
import { stateMap } from "@/lib/calendarItems";
import {
  formatRangeTitle,
  getVisibleDays,
  shiftCursor,
  weekOf,
  WEEKDAY_LABELS,
  type CalendarMode,
} from "@/lib/calendar";
import { toDateString, todayString } from "@/lib/dates";
import { addDays, differenceInCalendarDays, format, parseISO } from "date-fns";
import type { CalendarItem, ItemKind } from "@/lib/db/calendarItems";
import type { Task } from "@/lib/db/tasks";
import { entriesByDate, type AddableKind, type ScheduleEntry } from "@/lib/schedule";
import { SyncLine } from "@/components/calendar/SyncLine";

export default function CalendarPage() {
  const [mode, setMode] = useState<CalendarMode>("month");
  const [cursor, setCursor] = useState(() => new Date());
  const [dragging, setDragging] = useState<ScheduleEntry | null>(null);

  // What the "add" chooser is asking about, and which form is open after choosing.
  const [chooserDate, setChooserDate] = useState<string | null>(null);
  const [taskForm, setTaskForm] = useState<{ task: Task | null; dueDate: string | null } | null>(null);
  const [itemForm, setItemForm] = useState<{
    item: CalendarItem | null;
    kind: ItemKind;
    date: string;
    occurrenceDate?: string;
  } | null>(null);

  const tasksQuery = useTasks();
  const itemsQuery = useCalendarItems();
  const statesQuery = useOccurrenceStates();
  const projectsQuery = useProjects();
  const setDueDate = useSetTaskDueDate();
  const moveItem = useMoveCalendarItem();
  const holidays = useVisibleHolidays();

  const tasks = useMemo(() => tasksQuery.data ?? [], [tasksQuery.data]);
  const items = useMemo(() => itemsQuery.data ?? [], [itemsQuery.data]);
  const states = useMemo(() => stateMap(statesQuery.data ?? []), [statesQuery.data]);
  const projects = useMemo(() => projectsQuery.data ?? [], [projectsQuery.data]);

  const projectColors = useMemo(
    () => new Map(projects.map((project) => [project.id, project.color])),
    [projects],
  );

  const days = useMemo(() => getVisibleDays(mode, cursor), [mode, cursor]);
  // The Day view also needs the rest of its week, for the strip that moves between days.
  const entryDays = useMemo(() => (mode === "day" ? weekOf(cursor) : days), [mode, cursor, days]);
  const entries = useMemo(
    () => entriesByDate(entryDays.map(toDateString), tasks, items, states, projectColors, holidays),
    [entryDays, tasks, items, states, projectColors, holidays],
  );

  // A small movement threshold keeps plain clicks on a chip from starting a drag.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  function handleDragStart(event: DragStartEvent) {
    setDragging((event.active.data.current?.entry as ScheduleEntry | undefined) ?? null);
  }

  function handleDragEnd(event: DragEndEvent) {
    const entry = event.active.data.current?.entry as ScheduleEntry | undefined;
    setDragging(null);
    if (!entry || !event.over) return;
    const newDate = String(event.over.id);
    if (newDate === entry.date) return;
    if (entry.task) setDueDate.mutate({ id: entry.task.id, dueDate: newDate });
    else if (entry.occurrence) {
      // Dragged from a later day of a multi-day item: the whole item moves by the same number of days.
      const shift = differenceInCalendarDays(parseISO(newDate), parseISO(entry.date));
      const startDate = format(addDays(parseISO(entry.occurrence.instanceDate), shift), "yyyy-MM-dd");
      moveItem.mutate({ id: entry.occurrence.item.id, startDate });
    }
  }

  function handleChoose(kind: AddableKind, date: string) {
    setChooserDate(null);
    if (kind === "task") setTaskForm({ task: null, dueDate: date });
    else setItemForm({ item: null, kind, date });
  }

  function handleEdit(entry: ScheduleEntry) {
    if (entry.task) setTaskForm({ task: entry.task, dueDate: null });
    else if (entry.occurrence) {
      const { item, instanceDate } = entry.occurrence;
      setItemForm({ item, kind: item.kind, date: item.startDate, occurrenceDate: instanceDate });
    }
  }

  // The page summary counts what falls in the year, month or week being shown.
  const inRange = useMemo(() => {
    const keys = days.filter((day) => mode !== "month" || day.getMonth() === cursor.getMonth()).map(toDateString);
    return keys.flatMap((key) => entries.get(key) ?? []);
  }, [days, entries, mode, cursor]);
  const visibleCount = inRange.filter((entry) => entry.kind !== "holiday").length;
  const openTasks = inRange.filter((entry) => entry.kind === "task" && !entry.done).length;

  /** "+N more" in a busy month cell opens that day in full. */
  function showDay(day: Date) {
    setCursor(day);
    setMode("day");
  }

  /** A month's name in the Year view opens that month. */
  function showMonth(month: Date) {
    setCursor(month);
    setMode("month");
  }

  const span = mode === "day" ? (toDateString(cursor) === todayString() ? "today" : "on this day") : `this ${mode}`;

  return (
    <div className="mx-auto flex max-w-[1480px] flex-col gap-4">
      <PageHeader
        title={formatRangeTitle(mode, days, cursor)}
        summary={`${visibleCount} ${visibleCount === 1 ? "thing" : "things"} ${span}${openTasks > 0 ? ` · ${openTasks} open ${openTasks === 1 ? "task" : "tasks"}` : ""}`}
        actions={
          <>
            <Segmented
              aria-label="Calendar view"
              track={false}
              value={mode}
              onChange={setMode}
              options={[
                { value: "year", label: "Year" },
                { value: "month", label: "Month" },
                { value: "week", label: "Week" },
                { value: "day", label: "Day" },
              ]}
            />
            <span className="mx-1 h-5 w-px bg-foreground/15" aria-hidden="true" />
            <Button variant="ghost" size="icon" onClick={() => setCursor(shiftCursor(mode, cursor, -1))} aria-label={`Previous ${mode}`}>
              <ChevronLeft className="size-4" />
            </Button>
            <Button variant="ghost" onClick={() => setCursor(new Date())}>
              Today
            </Button>
            <Button variant="ghost" size="icon" onClick={() => setCursor(shiftCursor(mode, cursor, 1))} aria-label={`Next ${mode}`}>
              <ChevronRight className="size-4" />
            </Button>
            <Button onClick={() => setChooserDate(mode === "day" ? toDateString(cursor) : todayString())} className="ml-1">
              <Plus className="size-4" />
              Add
            </Button>
          </>
        }
      />

      {(tasksQuery.isError || itemsQuery.isError) && (
        <p className="text-sm text-destructive">
          Could not load the calendar: {String(tasksQuery.error ?? itemsQuery.error)}
        </p>
      )}

      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setDragging(null)}
      >
        {mode === "year" ? (
          <YearView cursor={cursor} entriesByDate={entries} onPickDay={showDay} onPickMonth={showMonth} />
        ) : mode === "day" ? (
          <DayView day={cursor} entriesByDate={entries} onPickDay={setCursor} onAdd={setChooserDate} onEdit={handleEdit} />
        ) : (
        <div className="pane overflow-hidden">
          <div className="grid grid-cols-7">
            {WEEKDAY_LABELS.map((label) => (
              <div
                key={label}
                className="border-r border-b border-foreground/[0.08] px-3 py-2.5 text-xs font-semibold text-foreground/70 last:border-r-0"
              >
                {label}
              </div>
            ))}
            {days.map((day) => (
              <DayCell
                key={toDateString(day)}
                day={day}
                cursor={cursor}
                mode={mode}
                entries={entries.get(toDateString(day)) ?? []}
                onAdd={setChooserDate}
                onEdit={handleEdit}
                onShowDay={showDay}
              />
            ))}
          </div>
        </div>
        )}
        <DragOverlay>
          {dragging && <EntryChip entry={dragging} className="cursor-grabbing shadow-lg" />}
        </DragOverlay>
      </DndContext>

      <SyncLine />

      <AddToCalendarDialog date={chooserDate} onChoose={handleChoose} onClose={() => setChooserDate(null)} />

      <TaskFormDialog
        open={taskForm !== null}
        onOpenChange={(open) => !open && setTaskForm(null)}
        task={taskForm?.task ?? null}
        defaults={{ dueDate: taskForm?.dueDate ?? null }}
        projects={projects}
      />

      <CalendarItemFormDialog
        open={itemForm !== null}
        onOpenChange={(open) => !open && setItemForm(null)}
        item={itemForm?.item ?? null}
        kind={itemForm?.kind ?? "event"}
        defaultDate={itemForm?.date}
        occurrenceDate={itemForm?.occurrenceDate}
      />
    </div>
  );
}
