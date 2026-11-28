import { addMonths, format, isToday, startOfYear } from "date-fns";
import { monthWeeks } from "@/lib/calendar";
import { toDateString } from "@/lib/dates";
import type { ScheduleEntry } from "@/lib/schedule";
import { cn } from "@/lib/utils";

/** Dots under a day before the rest are only counted in its label. */
const MAX_DOTS = 3;

/** The month's days in a Sunday-first grid, padded with nulls to six full weeks. */
function sixWeeks(month: Date): (Date | null)[] {
  const cells = monthWeeks(month).flat();
  while (cells.length < 42) cells.push(null);
  return cells;
}

/** Single letters for the small months' header row; weeks start on Sunday. */
const WEEKDAY_INITIALS = ["S", "M", "T", "W", "T", "F", "S"];

interface YearViewProps {
  /** Any day in the year shown. */
  cursor: Date;
  entriesByDate: Map<string, ScheduleEntry[]>;
  /** A day opens in the Day view. */
  onPickDay: (day: Date) => void;
  /** A month's name opens it in the Month view. */
  onPickMonth: (month: Date) => void;
}

/** What gets a dot: everything planned, plus public holidays (observances are only named in the label). */
function dotted(entries: ScheduleEntry[]): ScheduleEntry[] {
  return entries.filter((entry) => entry.kind !== "holiday" || entry.holiday?.kind === "public");
}

function dayLabel(day: Date, entries: ScheduleEntry[]): string {
  const date = format(day, "EEE, MMM d");
  if (entries.length === 0) return date;
  const titles = entries.map((entry) => (entry.done ? `${entry.title} (done)` : entry.title));
  return `${date} · ${entries.length} ${entries.length === 1 ? "thing" : "things"}: ${titles.join(", ")}`;
}

function DayButton({ day, entries, onPick }: { day: Date; entries: ScheduleEntry[]; onPick: (day: Date) => void }) {
  const today = isToday(day);
  const dots = dotted(entries).slice(0, MAX_DOTS);
  const label = dayLabel(day, entries);
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onPick(day);
      }}
      aria-label={label}
      title={label}
      className="group/day flex h-full flex-col items-center justify-start gap-0.5 rounded-[10px] pt-0.5 outline-none transition-colors hover:bg-foreground/[0.08] focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span
        className={cn(
          "flex size-6 items-center justify-center rounded-full text-[12px] font-medium tabular-nums",
          today
            ? "bg-sky-accent font-semibold text-[var(--sky-accent-ink)] shadow-[0_2px_8px_-2px_var(--sky-accent)]"
            : entries.length > 0
              ? "text-foreground"
              : "text-foreground/60",
        )}
      >
        {day.getDate()}
      </span>
      {/* One dot per thing, in its own colour; a finished one is an empty ring, so done never rests on colour. */}
      <span className="flex h-1.5 items-center gap-[3px]" aria-hidden="true">
        {dots.map((entry) => {
          const color = entry.projectColor ?? entry.color;
          return (
            <span
              key={entry.key}
              className="size-1.5 rounded-full"
              style={entry.done ? { boxShadow: `inset 0 0 0 1px ${color}` } : { backgroundColor: color }}
            />
          );
        })}
      </span>
    </button>
  );
}

function SmallMonth({
  month,
  entriesByDate,
  onPickDay,
  onPickMonth,
}: { month: Date } & Omit<YearViewProps, "cursor">) {
  const now = new Date();
  const current = month.getFullYear() === now.getFullYear() && month.getMonth() === now.getMonth();
  return (
    // Clicking anywhere on the card except a day opens the month (the name is the keyboard way in).
    <section
      aria-label={format(month, "MMMM yyyy")}
      onClick={() => onPickMonth(month)}
      // The hover tint is its own layer behind the content that fades in (a background colour would replace the
      // glass, and a background can't fade).
      className="pane relative isolate flex cursor-pointer flex-col px-4 pt-4 pb-3 before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-[inherit] before:bg-foreground/5 before:opacity-0 before:transition-opacity before:duration-300 before:ease-out hover:before:opacity-100 motion-reduce:before:transition-none"
    >
      {/* The days fill the card's width. */}
      <div className="flex flex-col">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onPickMonth(month);
          }}
          title={`Open ${format(month, "MMMM")}`}
          className={cn(
            "relative self-start rounded-md px-1 font-display text-[17px] font-semibold tracking-[-0.02em] outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
            current ? "text-foreground" : "text-foreground/85",
          )}
        >
          {format(month, "MMMM")}
          {/*
            The month we are in carries a short sky-accent line, so it is found at a glance (not by colour alone: a
            line). Set below the name without taking room, so this card stays as tall as the others.
          */}
          {current && <span aria-hidden="true" className="absolute -bottom-0.5 left-1 h-0.5 w-5 rounded-full bg-sky-accent" />}
        </button>
        <div className="mt-2 grid grid-cols-7">
          {WEEKDAY_INITIALS.map((initial, index) => (
            <span key={index} aria-hidden="true" className="pb-1 text-center text-[11px] font-medium text-muted-foreground">
              {initial}
            </span>
          ))}
        </div>
        {/* Always six 34px week rows (blank ones at the end), so every month card is the same height. */}
        <div className="grid grid-cols-7 auto-rows-[34px]">
          {sixWeeks(month).map((day, index) =>
            day === null ? (
              <span key={`blank-${index}`} aria-hidden="true" />
            ) : (
              <DayButton key={toDateString(day)} day={day} entries={entriesByDate.get(toDateString(day)) ?? []} onPick={onPickDay} />
            ),
          )}
        </div>
      </div>
    </section>
  );
}

/** The whole year as twelve small months, one pane each; each day shows a dot per thing on it. */
export function YearView({ cursor, entriesByDate, onPickDay, onPickMonth }: YearViewProps) {
  const first = startOfYear(cursor);
  const months = Array.from({ length: 12 }, (_, index) => addMonths(first, index));
  return (
    <div className="@container">
      <div className="grid grid-cols-1 gap-3 @[34rem]:grid-cols-2 @[52rem]:grid-cols-3 @[72rem]:grid-cols-4">
        {months.map((month) => (
          <SmallMonth
            key={month.getMonth()}
            month={month}
            entriesByDate={entriesByDate}
            onPickDay={onPickDay}
            onPickMonth={onPickMonth}
          />
        ))}
      </div>
    </div>
  );
}
