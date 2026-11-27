import { useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { AppWindow, Hourglass } from "lucide-react";
import { PeriodStepper } from "@/components/PeriodStepper";
import { Segmented } from "@/components/Segmented";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useScreenTimeApps, useScreenTimeUsage } from "@/hooks/useScreenTime";
import { bangkokToday } from "@/lib/bangkok";
import { dayTitle, weekTitle } from "@/lib/dates";
import type { ScreenTimeApp } from "@/lib/db/screenTime";
import {
  formatScreenTime,
  periodDays,
  shiftDay,
  totalsByApp,
  totalsByDay,
  totalsByHour,
  weekStart,
  type ScreenTimeRange,
} from "@/lib/screenTime";
import { cn } from "@/lib/utils";

/** Apps shown before "Show all". */
const TOP_APPS = 8;
const CHART_HEIGHT = 88;

function AppIcon({ app }: { app: ScreenTimeApp }) {
  if (app.icon) {
    return <img src={app.icon} alt="" draggable={false} className="size-7 shrink-0 object-contain drop-shadow-[0_1px_2px_rgb(0_0_0/0.35)]" />;
  }
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-lg glass-well" aria-hidden="true">
      <AppWindow className="size-3.5 text-muted-foreground" />
    </span>
  );
}

/**
 * One bar per hour (a day) or per day (a week), in the app's main colour. Hovering a bar says what it
 * holds in the line above the bars; in a week, a bar opens its day.
 */
function UsageBars({
  values,
  labels,
  ticks,
  describe,
  onPick,
  picked,
}: {
  values: number[];
  /** Axis label under each bar ("" for none). */
  labels: string[];
  ticks: "all" | "some";
  describe: (index: number) => string;
  onPick?: (index: number) => void;
  picked?: number | null;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const peak = Math.max(1, ...values);
  const readout = hover === null ? null : describe(hover);

  return (
    <div className="flex flex-col gap-1.5">
      <p className="h-4 text-xs text-muted-foreground tabular-nums" aria-hidden="true">
        {readout ?? ""}
      </p>
      <div className="flex items-end gap-[3px] border-b border-foreground/12" style={{ height: CHART_HEIGHT }} onMouseLeave={() => setHover(null)}>
        {values.map((value, index) => {
          const height = value > 0 ? Math.max(3, (value / peak) * CHART_HEIGHT) : 0;
          const Tag = onPick ? "button" : "span";
          return (
            <Tag
              key={index}
              type={onPick ? "button" : undefined}
              onClick={onPick ? () => onPick(index) : undefined}
              onMouseEnter={() => setHover(index)}
              onFocus={() => setHover(index)}
              onBlur={() => setHover(null)}
              aria-label={onPick ? describe(index) : undefined}
              className={cn(
                "flex h-full min-w-0 flex-1 items-end justify-center outline-none",
                onPick && "cursor-pointer rounded-t-[4px] focus-visible:ring-2 focus-visible:ring-ring/60",
              )}
            >
              <span
                className={cn(
                  "w-full max-w-7 rounded-t-[4px] rounded-b-[1px] transition-[height,opacity] duration-300",
                  hover !== null && hover !== index && "opacity-60",
                )}
                style={{ height, backgroundColor: "var(--viz-bar)" }}
              />
            </Tag>
          );
        })}
      </div>
      <div className="flex gap-[3px] text-[11px] text-muted-foreground" aria-hidden="true">
        {labels.map((label, index) => (
          <span
            key={index}
            className={cn(
              "min-w-0 flex-1 text-center",
              ticks === "some" && "overflow-visible text-left whitespace-nowrap",
              picked === index && "font-semibold text-foreground",
            )}
          >
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Screen Time on the App page (owner's choices, 2026-11-27): how long each app on this PC was in front,
 * counted only while someone is at the PC (src-tauri screentime.rs). A Day / Week switch with chevrons to
 * look back; the total with a comparison; the day by hour or the week by day; then the apps ranked.
 */
export function ScreenTimePanel() {
  const today = bangkokToday();
  const [range, setRange] = useState<ScreenTimeRange>("day");
  const [anchor, setAnchor] = useState(today);
  const [showAll, setShowAll] = useState(false);

  const days = useMemo(() => periodDays(range, anchor), [range, anchor]);
  const from = days[0] ?? anchor;
  const to = days[days.length - 1] ?? anchor;
  // The period before, for the comparison under the total.
  const previousFrom = range === "day" ? shiftDay(from, -1) : shiftDay(from, -7);

  const appsQuery = useScreenTimeApps();
  const usageQuery = useScreenTimeUsage(previousFrom, to);
  const appsById = useMemo(() => new Map((appsQuery.data ?? []).map((app) => [app.id, app])), [appsQuery.data]);
  const allUsage = useMemo(() => usageQuery.data ?? [], [usageQuery.data]);
  const usage = useMemo(() => allUsage.filter((row) => row.day >= from && row.day <= to), [allUsage, from, to]);
  const previous = useMemo(() => allUsage.filter((row) => row.day < from), [allUsage, from]);

  const ranked = useMemo(() => totalsByApp(usage, appsById), [usage, appsById]);
  const total = ranked.reduce((sum, item) => sum + item.seconds, 0);
  const previousTotal = previous.reduce((sum, row) => sum + row.seconds, 0);
  const isCurrent = range === "day" ? anchor === today : weekStart(anchor) === weekStart(today);
  // A week still running is averaged over its days so far.
  const daysSoFar = range === "week" ? days.filter((day) => day <= today).length : 1;

  const title =
    range === "day"
      ? dayTitle(anchor, today)
      : weekTitle(weekStart(anchor), today);

  let comparison: string | null = null;
  if (range === "day") {
    if (total > 0 || previousTotal > 0) {
      const delta = total - previousTotal;
      const word = anchor === today ? "yesterday" : "the day before";
      comparison =
        Math.abs(delta) < 60 ? `About the same as ${word}` : `${formatScreenTime(Math.abs(delta))} ${delta > 0 ? "more" : "less"} than ${word}`;
    }
  } else if (total > 0) {
    comparison = `${formatScreenTime(total / Math.max(1, daysSoFar))} a day on average`;
  }

  const hourValues = useMemo(() => totalsByHour(usage, anchor), [usage, anchor]);
  const dayValues = useMemo(() => totalsByDay(usage, days), [usage, days]);
  const shown = showAll ? ranked : ranked.slice(0, TOP_APPS);
  const top = ranked[0]?.seconds ?? 1;

  function step(direction: -1 | 1) {
    const next = shiftDay(anchor, direction * (range === "day" ? 1 : 7));
    setAnchor(next > today ? today : next);
    setShowAll(false);
  }

  return (
    <Card className="min-h-[320px] min-w-0">
      <CardHeader className="flex items-center justify-between gap-3">
        <CardTitle>Screen Time</CardTitle>
        <Segmented<ScreenTimeRange>
          aria-label="Period"
          size="sm"
          value={range}
          onChange={(next) => {
            setRange(next);
            setAnchor(today);
            setShowAll(false);
          }}
          options={[
            { value: "day", label: "Day" },
            { value: "week", label: "Week" },
          ]}
        />
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">{title}</p>
            <p className="display-num mt-1.5 text-[40px] tabular-nums">{formatScreenTime(total)}</p>
            {comparison && <p className="mt-1.5 text-xs text-muted-foreground">{comparison}</p>}
          </div>
          <PeriodStepper
            unit={range}
            onStep={step}
            canForward={!isCurrent}
            onCurrent={isCurrent ? undefined : () => setAnchor(today)}
            currentLabel={range === "day" ? "Today" : "This week"}
          />
        </div>

        {total === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 py-8 text-center">
            <Hourglass className="size-5 text-muted-foreground/80" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">{isCurrent && range === "day" ? "No screen time yet today." : "No screen time recorded."}</p>
          </div>
        ) : (
          <>
            {range === "day" ? (
              <UsageBars
                values={hourValues}
                labels={hourValues.map((_, hour) => (hour % 6 === 0 ? String(hour).padStart(2, "0") : ""))}
                ticks="some"
                describe={(hour) => `${String(hour).padStart(2, "0")}:00 – ${String((hour + 1) % 24).padStart(2, "0")}:00 · ${formatScreenTime(hourValues[hour] ?? 0)}`}
              />
            ) : (
              <UsageBars
                values={dayValues}
                labels={days.map((day) => format(parseISO(day), "EEEEE"))}
                ticks="all"
                describe={(index) => `${format(parseISO(days[index] ?? from), "EEE d MMM")} · ${formatScreenTime(dayValues[index] ?? 0)}`}
                onPick={(index) => {
                  const day = days[index];
                  if (!day || day > today) return;
                  setRange("day");
                  setAnchor(day);
                }}
                picked={days.indexOf(today)}
              />
            )}

            <ol className="flex flex-col gap-1" aria-label="Apps by time">
              {shown.map(({ app, seconds }) => (
                <li key={app.id} className="flex items-center gap-3 rounded-xl py-1.5">
                  <AppIcon app={app} />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="truncate text-sm font-medium" title={app.name}>
                        {app.name}
                      </span>
                      <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{formatScreenTime(seconds)}</span>
                    </div>
                    <span className="h-[3px] overflow-hidden rounded-full bg-foreground/[0.08]" aria-hidden="true">
                      <span className="block h-full rounded-full" style={{ width: `${Math.max(2, (seconds / top) * 100)}%`, backgroundColor: "var(--viz-bar)" }} />
                    </span>
                  </div>
                </li>
              ))}
            </ol>
            {ranked.length > TOP_APPS && (
              <button
                type="button"
                onClick={() => setShowAll((open) => !open)}
                className="self-start rounded-full px-3 py-1.5 text-xs font-medium text-foreground/75 outline-none transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {showAll ? "Show less" : `Show all (${ranked.length})`}
              </button>
            )}

            {/* The same numbers as a table, for screen readers. */}
            <table className="sr-only">
              <caption>
                Screen Time, {title}
              </caption>
              <thead>
                <tr>
                  <th>{range === "day" ? "Hour" : "Day"}</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {(range === "day" ? hourValues : dayValues).map((value, index) =>
                  value > 0 ? (
                    <tr key={index}>
                      <td>{range === "day" ? `${String(index).padStart(2, "0")}:00` : format(parseISO(days[index] ?? from), "EEEE d MMMM")}</td>
                      <td>{formatScreenTime(value)}</td>
                    </tr>
                  ) : null,
                )}
              </tbody>
            </table>
          </>
        )}
      </CardContent>
    </Card>
  );
}
