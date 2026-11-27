import { useMemo } from "react";
import { format, parseISO } from "date-fns";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { shiftMonthKey } from "@/lib/bangkok";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Expense } from "@/lib/db/expenses";
import { burnUpSeries, type BurnUpPoint } from "@/lib/expenses";
import { formatCompactBaht, formatTHB } from "@/lib/money";

interface SpendingBurnUpProps {
  monthKey: string;
  today: string;
  /** Confirmed expenses of every month (this one and the one before are read). */
  confirmed: Expense[];
  budgetSatang: number | null;
}

const PREVIOUS_STROKE = "color-mix(in srgb, var(--foreground) 34%, transparent)";
const BUDGET_STROKE = "color-mix(in srgb, var(--foreground) 55%, transparent)";
const TICK = { fill: "var(--muted-foreground)", fontSize: 11 };

/** Round ticks from 0 that clear the peak: steps of 1, 2, 2.5 or 5 times a power of ten, three or four of them. */
function niceTicks(peak: number): number[] {
  if (peak <= 0) return [0, 100];
  const raw = peak / 3;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((factor) => factor * power >= raw) ?? 10) * power;
  const count = Math.ceil(peak / step);
  return Array.from({ length: count + 1 }, (_, index) => index * step);
}

/** A legend key: a short stretch of the line it names, so solid / dashed / faint read without colour. */
function Key({ label, stroke, dashed, width = 2 }: { label: string; stroke: string; dashed?: boolean; width?: number }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="18" height="6" aria-hidden="true" className="shrink-0">
        <line
          x1="1"
          x2="17"
          y1="3"
          y2="3"
          stroke={stroke}
          strokeWidth={width}
          strokeLinecap="round"
          strokeDasharray={dashed ? "3 4" : undefined}
        />
      </svg>
      {label}
    </span>
  );
}

/**
 * The month as a running total: what has gone out so far, where this pace ends up, the budget it is
 * measured against and the month before as a faint line for comparison.
 */
export function SpendingBurnUp({ monthKey, today, confirmed, budgetSatang }: SpendingBurnUpProps) {
  const points = useMemo(() => burnUpSeries(confirmed, monthKey, today), [confirmed, monthKey, today]);
  const monthName = format(parseISO(`${monthKey}-01`), "MMMM");
  const previousName = format(parseISO(`${shiftMonthKey(monthKey, -1)}-01`), "MMMM");

  const todayPoint = [...points].reverse().find((point) => point.actual !== null) ?? null;
  const lastPoint = points[points.length - 1];
  const projectedEnd = lastPoint?.projected ?? null;
  const hasProjection = points.some((point) => point.projected !== null) && todayPoint !== null && todayPoint.day < points.length;
  const hasPrevious = points.some((point) => (point.previous ?? 0) > 0);
  const hasActual = points.some((point) => (point.actual ?? 0) > 0);

  const peak = Math.max(
    budgetSatang ?? 0,
    ...points.map((point) => Math.max(point.actual ?? 0, point.projected ?? 0, point.previous ?? 0)),
  );
  const yTicks = niceTicks(peak);
  const yMax = yTicks[yTicks.length - 1] ?? 100;

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Running total</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        {!hasActual && !hasPrevious ? (
          <p className="flex flex-1 items-center justify-center py-10 text-sm text-muted-foreground">
            No spending in {monthName} yet.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <Key label={monthName} stroke="var(--viz-bar)" />
              {hasProjection && <Key label="At this pace" stroke="var(--viz-bar)" dashed />}
              {hasPrevious && <Key label={previousName} stroke={PREVIOUS_STROKE} width={1.5} />}
              {budgetSatang !== null && <Key label="Budget" stroke={BUDGET_STROKE} dashed width={1} />}
            </div>

            <div className="min-h-56 flex-1" aria-hidden="true">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={points} margin={{ top: 14, right: 44, bottom: 0, left: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--viz-grid)" strokeWidth={1} />
                  <XAxis
                    dataKey="day"
                    type="number"
                    domain={[1, points.length]}
                    ticks={[1, 8, 15, 22, points.length]}
                    tickLine={false}
                    axisLine={false}
                    tick={TICK}
                  />
                  <YAxis
                    width={44}
                    domain={[0, yMax]}
                    ticks={yTicks}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(value) => formatCompactBaht(Number(value))}
                    tick={TICK}
                  />
                  <Tooltip
                    cursor={{ stroke: "color-mix(in srgb, var(--foreground) 30%, transparent)", strokeWidth: 1 }}
                    content={({ active, payload }) => {
                      const point = payload?.[0]?.payload as BurnUpPoint | undefined;
                      if (!active || !point) return null;
                      return (
                        <div className="glass-strong flex flex-col gap-0.5 rounded-lg px-3 py-2 text-xs text-popover-foreground">
                          <p className="mb-0.5 font-medium">{format(parseISO(point.date), "EEE, MMM d")}</p>
                          {point.actual !== null && (
                            <p className="text-muted-foreground">
                              Spent so far <span className="text-popover-foreground tabular-nums">{formatTHB(point.actual)}</span>
                            </p>
                          )}
                          {point.actual === null && point.projected !== null && (
                            <p className="text-muted-foreground">
                              At this pace <span className="text-popover-foreground tabular-nums">{formatTHB(point.projected)}</span>
                            </p>
                          )}
                          {point.previous !== null && (
                            <p className="text-muted-foreground">
                              {previousName} by day {point.day}{" "}
                              <span className="text-popover-foreground tabular-nums">{formatTHB(point.previous)}</span>
                            </p>
                          )}
                        </div>
                      );
                    }}
                  />

                  {budgetSatang !== null && (
                    <ReferenceLine
                      y={budgetSatang}
                      stroke={BUDGET_STROKE}
                      strokeDasharray="4 4"
                      strokeWidth={1}
                      label={{ value: "Budget", position: "insideBottomLeft", fill: "var(--muted-foreground)", fontSize: 11 }}
                    />
                  )}
                  {hasProjection && todayPoint && (
                    <ReferenceLine
                      x={todayPoint.day}
                      stroke="color-mix(in srgb, var(--foreground) 22%, transparent)"
                      strokeWidth={1}
                      label={{ value: "Today", position: "top", fill: "var(--muted-foreground)", fontSize: 11 }}
                    />
                  )}

                  {hasPrevious && (
                    <Line
                      dataKey="previous"
                      type="stepAfter"
                      stroke={PREVIOUS_STROKE}
                      strokeWidth={1.5}
                      dot={false}
                      activeDot={false}
                      isAnimationActive={false}
                    />
                  )}
                  <Area
                    dataKey="actual"
                    type="stepAfter"
                    stroke="var(--viz-bar)"
                    strokeWidth={2}
                    fill="var(--viz-bar)"
                    fillOpacity={0.16}
                    dot={false}
                    activeDot={{ r: 4, fill: "var(--viz-bar)", stroke: "rgb(0 0 0 / 0.55)", strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                  {hasProjection && (
                    <Line
                      dataKey="projected"
                      type="linear"
                      stroke="var(--viz-bar)"
                      strokeOpacity={0.75}
                      strokeWidth={2}
                      strokeDasharray="4 5"
                      strokeLinecap="round"
                      dot={false}
                      activeDot={false}
                      isAnimationActive={false}
                    />
                  )}
                  {hasProjection && todayPoint?.actual != null && (
                    <ReferenceDot
                      x={todayPoint.day}
                      y={todayPoint.actual}
                      r={4.5}
                      fill="var(--viz-bar)"
                      stroke="rgb(0 0 0 / 0.55)"
                      strokeWidth={2}
                    />
                  )}
                  {hasProjection && projectedEnd !== null && lastPoint && (
                    <ReferenceDot
                      x={lastPoint.day}
                      y={projectedEnd}
                      r={3}
                      fill="var(--viz-bar)"
                      stroke="none"
                      label={{
                        value: formatCompactBaht(projectedEnd),
                        position: "right",
                        offset: 8,
                        fill: "var(--foreground)",
                        fontSize: 11,
                      }}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            {/* Table view of the same data, for screen readers. */}
            <table className="sr-only">
              <caption>Running total of spending in {monthName}</caption>
              <thead>
                <tr>
                  <th>Day</th>
                  <th>Spent so far</th>
                  <th>{previousName} by the same day</th>
                </tr>
              </thead>
              <tbody>
                {points
                  .filter((point) => point.actual !== null)
                  .map((point) => (
                    <tr key={point.date}>
                      <td>{format(parseISO(point.date), "EEEE, MMM d")}</td>
                      <td>{formatTHB(point.actual ?? 0)}</td>
                      <td>{point.previous === null ? "-" : formatTHB(point.previous)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </>
        )}
      </CardContent>
    </Card>
  );
}
