import { useMemo } from "react";
import { Link } from "react-router-dom";
import { format, parseISO } from "date-fns";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useExpenseSettings, useExpenses } from "@/hooks/useExpenses";
import { bangkokMonthKey, bangkokToday } from "@/lib/bangkok";
import {
  budgetState,
  burnUpSeries,
  confirmedOnly,
  expensesInMonth,
  projectedMonthEnd,
  safeToSpend,
  sumSatang,
} from "@/lib/expenses";
import { formatBahtAmount, formatTHB } from "@/lib/money";
import { cn } from "@/lib/utils";

/** An amount with a small, quiet "THB" in front, as on the Expenses page. */
function Amount({ satang, className }: { satang: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-baseline gap-[0.25em] whitespace-nowrap tabular-nums", className)}>
      <span className="text-[0.55em] font-medium tracking-normal text-foreground/55">THB</span>
      {formatBahtAmount(satang)}
    </span>
  );
}

/**
 * The month's running total in miniature: the spending so far as a step line over a faint fill, the
 * budget as a dashed hairline and where this pace ends up as a dashed line from today's dot.
 */
function MiniRunningTotal({ monthKey, today, confirmed, budgetSatang }: {
  monthKey: string;
  today: string;
  confirmed: ReturnType<typeof confirmedOnly>;
  budgetSatang: number | null;
}) {
  const points = useMemo(() => burnUpSeries(confirmed, monthKey, today), [confirmed, monthKey, today]);
  const last = points.length;
  const todayPoint = [...points].reverse().find((point) => point.actual !== null);
  if (!todayPoint || last < 2) return null;

  const projectedEnd = points[last - 1]?.projected ?? null;
  const peak = Math.max(budgetSatang ?? 0, projectedEnd ?? 0, todayPoint.actual ?? 0, 1);
  const top = peak * 1.12;
  const x = (day: number) => ((day - 1) / (last - 1)) * 100;
  const y = (value: number) => 100 - (value / top) * 100;

  let line = "";
  for (const point of points) {
    if (point.actual === null) break;
    line += line === "" ? `M ${x(point.day)} ${y(point.actual)}` : ` H ${x(point.day)} V ${y(point.actual)}`;
  }
  const fill = `${line} V 100 H 0 Z`;
  const dot = { left: `${x(todayPoint.day)}%`, top: `${y(todayPoint.actual ?? 0)}%` };

  return (
    <div className="relative min-h-16 flex-1" aria-hidden="true">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
        {budgetSatang !== null && (
          <line
            x1="0"
            x2="100"
            y1={y(budgetSatang)}
            y2={y(budgetSatang)}
            stroke="color-mix(in srgb, var(--foreground) 50%, transparent)"
            strokeWidth="1"
            strokeDasharray="3 4"
            vectorEffect="non-scaling-stroke"
          />
        )}
        <path d={fill} fill="var(--viz-bar)" fillOpacity="0.16" />
        <path
          d={line}
          fill="none"
          stroke="var(--viz-bar)"
          strokeWidth="2"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        {projectedEnd !== null && todayPoint.day < last && (
          <line
            x1={x(todayPoint.day)}
            y1={y(todayPoint.actual ?? 0)}
            x2="100"
            y2={y(projectedEnd)}
            stroke="var(--viz-bar)"
            strokeOpacity="0.75"
            strokeWidth="2"
            strokeDasharray="3 5"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        )}
        <line x1="0" x2="100" y1="100" y2="100" stroke="var(--viz-grid)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      </svg>
      <span
        className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--viz-bar)] ring-2 ring-black/50"
        style={dot}
      />
      {/* One hover target per day so far, each with its running total. */}
      <div className="absolute inset-0 flex">
        {points.map((point) => (
          <span
            key={point.date}
            className="h-full flex-1"
            title={
              point.actual === null
                ? undefined
                : `${format(parseISO(point.date), "EEE, MMM d")}: ${formatTHB(point.actual)} so far`
            }
          />
        ))}
      </div>
    </div>
  );
}

export function SpentThisMonthWidget() {
  const expensesQuery = useExpenses();
  const settings = useExpenseSettings();
  const monthKey = bangkokMonthKey();
  const today = bangkokToday();
  const budget = settings.budgetSatang;

  const confirmed = useMemo(() => confirmedOnly(expensesQuery.data ?? []), [expensesQuery.data]);
  const spent = useMemo(() => sumSatang(expensesInMonth(confirmed, monthKey)), [confirmed, monthKey]);
  const projected = projectedMonthEnd(spent, monthKey, today);
  const safe = budget === null ? null : safeToSpend(budget, spent, monthKey, today);
  const state = budget === null ? null : budgetState(spent, budget);

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Spent this month</CardTitle>
        <CardAction>
          <Link to="/expenses" className="text-xs font-medium text-muted-foreground hover:text-foreground">
            View all
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <p className="display-num text-[30px]">
            <Amount satang={spent} />
          </p>
          {budget !== null && state !== null ? (
            <p
              className={cn(
                "flex items-center gap-1.5 text-xs",
                state === "over" ? "text-destructive" : state === "warning" ? "text-warning" : "text-muted-foreground",
              )}
            >
              {state === "ok" ? <CheckCircle2 className="size-3.5 shrink-0" /> : <AlertTriangle className="size-3.5 shrink-0" />}
              {state === "over"
                ? `${formatTHB(spent - budget)} over budget`
                : `${formatTHB(budget - spent)} left of ${formatTHB(budget)}`}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              No budget set ·{" "}
              <Link to="/expenses" className="font-medium text-foreground underline-offset-4 hover:underline">
                Set budget
              </Link>
            </p>
          )}
        </div>

        <MiniRunningTotal monthKey={monthKey} today={today} confirmed={confirmed} budgetSatang={budget} />

        {(safe !== null || projected !== null) && (
          <dl className="grid grid-cols-2 border-t border-foreground/12 pt-3">
            {safe !== null && (
              <div className="flex min-w-0 flex-col gap-1 pr-3">
                <dt className="text-xs text-muted-foreground">Safe per day</dt>
                <dd className="font-display text-[15px] leading-none font-semibold tracking-[-0.01em]">
                  <Amount satang={safe.perDaySatang} />
                </dd>
              </div>
            )}
            {projected !== null && (
              <div className={cn("flex min-w-0 flex-col gap-1", safe !== null && "border-l border-foreground/12 pl-3")}>
                <dt className="text-xs text-muted-foreground">By month end</dt>
                <dd
                  className={cn(
                    "flex items-center gap-1 font-display text-[15px] leading-none font-semibold tracking-[-0.01em]",
                    budget !== null && projected > budget && "text-warning",
                  )}
                >
                  {budget !== null && projected > budget && <AlertTriangle className="size-3.5" aria-label="Over budget" />}
                  <Amount satang={projected} />
                </dd>
              </div>
            )}
          </dl>
        )}
      </CardContent>
    </Card>
  );
}
