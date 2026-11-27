import { useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CheckCircle2, Minus, Pencil } from "lucide-react";
import { format, parseISO } from "date-fns";
import { SpendingBurnUp } from "@/components/expenses/SpendingBurnUp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSaveBudget } from "@/hooks/useExpenses";
import type { Expense } from "@/lib/db/expenses";
import { budgetState, compareWithPreviousMonth, projectedMonthEnd, safeToSpend } from "@/lib/expenses";
import { formatBahtAmount, formatTHB, parseBahtToSatang, satangToInput } from "@/lib/money";
import { cn } from "@/lib/utils";

interface BudgetCardProps {
  monthKey: string;
  /** Today in Bangkok, "YYYY-MM-DD". */
  today: string;
  spentSatang: number;
  budgetSatang: number | null;
  /** Confirmed expenses of every month, for the comparison with last month and the running total. */
  confirmed: Expense[];
}

/** An amount with its currency set small and quiet, so the figure itself carries the weight. */
function Amount({ satang, className }: { satang: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-baseline gap-[0.22em] whitespace-nowrap tabular-nums", className)}>
      <span className="text-[0.52em] font-medium tracking-normal text-foreground/55">THB</span>
      {formatBahtAmount(satang)}
    </span>
  );
}

/** One fact about the month: a row of the list beside the total, name on the left, figure on the right. */
function Fact({
  label,
  detail,
  children,
  tone,
}: {
  label: string;
  detail?: ReactNode;
  children: ReactNode;
  tone?: "warn";
}) {
  return (
    <div className="flex items-center justify-between gap-6 py-3.5">
      <dt className="min-w-0">
        <span className="block text-sm text-foreground/85">{label}</span>
        {detail && <span className="mt-0.5 block text-xs text-foreground/60">{detail}</span>}
      </dt>
      <dd
        className={cn(
          "flex shrink-0 items-center gap-1.5 font-display text-[22px] leading-none font-semibold tracking-[-0.02em]",
          tone === "warn" && "text-warning",
        )}
      >
        {children}
      </dd>
    </div>
  );
}

/** Where the budget stands, in words with an icon, so the state never rests on colour alone. */
function BudgetStatus({ spentSatang, budgetSatang }: { spentSatang: number; budgetSatang: number }) {
  const state = budgetState(spentSatang, budgetSatang);
  const remaining = budgetSatang - spentSatang;
  const percent = Math.round((spentSatang / budgetSatang) * 100);
  return (
    <p
      className={cn(
        "flex items-center gap-1.5 text-sm",
        state === "over" ? "text-destructive" : state === "warning" ? "text-warning" : "text-foreground/75",
      )}
    >
      {state === "ok" ? <CheckCircle2 className="size-4 shrink-0" /> : <AlertTriangle className="size-4 shrink-0" />}
      {state === "over" ? (
        <span>
          {formatTHB(-remaining)} over the {formatTHB(budgetSatang)} budget
        </span>
      ) : (
        <span>
          {formatTHB(remaining)} left of {formatTHB(budgetSatang)} · {percent}% used
        </span>
      )}
    </p>
  );
}

/**
 * The month at the top of the page: the total set large on the sky with the budget's state under it and
 * the month's facts as a ruled list, beside the running-total chart that shows how it got there.
 */
export function BudgetCard({ monthKey, today, spentSatang, budgetSatang, confirmed }: BudgetCardProps) {
  const [editing, setEditing] = useState(false);
  const monthLabel = format(parseISO(`${monthKey}-01`), "MMMM");

  const safe = useMemo(
    () => (budgetSatang === null ? null : safeToSpend(budgetSatang, spentSatang, monthKey, today)),
    [budgetSatang, spentSatang, monthKey, today],
  );
  const projected = useMemo(() => projectedMonthEnd(spentSatang, monthKey, today), [spentSatang, monthKey, today]);
  const comparison = useMemo(
    () => compareWithPreviousMonth(confirmed, spentSatang, monthKey, today),
    [confirmed, spentSatang, monthKey, today],
  );
  const previousLabel = comparison ? format(parseISO(`${comparison.previousMonthKey}-01`), "MMMM") : "";
  const projectedOver = projected !== null && budgetSatang !== null && projected > budgetSatang;
  const hasFacts = (budgetSatang !== null && safe !== null) || comparison !== null || projected !== null;

  return (
    <section
      className="grid gap-3 xl:grid-cols-[minmax(440px,5fr)_minmax(0,7fr)]"
      aria-label={`Spent in ${monthLabel}`}
    >
      {/* The total and its facts, set as type on the sky. */}
      <div className="flex min-w-0 flex-col gap-7 px-1 pt-1 pb-1">
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <p className="text-sm font-medium text-foreground/75">Spent in {monthLabel}</p>
            {!editing && (
              <Button variant="ghost" size="xs" onClick={() => setEditing(true)}>
                <Pencil className="size-3" />
                {budgetSatang === null ? "Set budget" : "Edit budget"}
              </Button>
            )}
          </div>
          <p className="display-num text-[clamp(52px,5vw,68px)]">
            <Amount satang={spentSatang} />
          </p>
          {editing ? (
            <BudgetForm budgetSatang={budgetSatang} onDone={() => setEditing(false)} />
          ) : budgetSatang !== null ? (
            <BudgetStatus spentSatang={spentSatang} budgetSatang={budgetSatang} />
          ) : (
            <p className="text-sm text-foreground/70">No monthly budget</p>
          )}
        </div>

        {hasFacts && (
          <dl className="flex flex-col divide-y divide-foreground/12 border-y border-foreground/12">
            {budgetSatang !== null && safe !== null && (
              <Fact
                label="Safe to spend per day"
                detail={safe.perDaySatang === 0 ? "Budget used up" : `${safe.daysLeft} day${safe.daysLeft === 1 ? "" : "s"} left`}
              >
                <Amount satang={safe.perDaySatang} />
              </Fact>
            )}
            {comparison && (
              <Fact
                label={
                  comparison.deltaSatang === 0
                    ? `Same as ${previousLabel}`
                    : `${comparison.deltaSatang > 0 ? "More" : "Less"} than ${previousLabel}`
                }
                detail={
                  (comparison.percent !== null && comparison.deltaSatang !== 0
                    ? `${comparison.percent > 0 ? "+" : ""}${comparison.percent}% · `
                    : "") +
                  (comparison.throughDay === null
                    ? `${formatTHB(comparison.previousSatang)} in ${previousLabel}`
                    : `${formatTHB(comparison.previousSatang)} by day ${comparison.throughDay}`)
                }
              >
                {comparison.deltaSatang === 0 ? (
                  <Minus className="size-4 text-foreground/60" aria-label="No change" />
                ) : (
                  <>
                    {comparison.deltaSatang > 0 ? (
                      <ArrowUpRight className="size-4 text-foreground/60" aria-label="up" />
                    ) : (
                      <ArrowDownRight className="size-4 text-foreground/60" aria-label="down" />
                    )}
                    <Amount satang={Math.abs(comparison.deltaSatang)} />
                  </>
                )}
              </Fact>
            )}
            {projected !== null && (
              <Fact
                label="Projected by month end"
                tone={projectedOver ? "warn" : undefined}
                detail={
                  projectedOver && budgetSatang !== null
                    ? `${formatTHB(projected - budgetSatang)} over budget at this pace`
                    : "At this pace"
                }
              >
                {projectedOver && <AlertTriangle className="size-4" aria-label="Over budget" />}
                <Amount satang={projected} />
              </Fact>
            )}
          </dl>
        )}
      </div>

      <SpendingBurnUp monthKey={monthKey} today={today} confirmed={confirmed} budgetSatang={budgetSatang} />
    </section>
  );
}

function BudgetForm({ budgetSatang, onDone }: { budgetSatang: number | null; onDone: () => void }) {
  const save = useSaveBudget();
  const [text, setText] = useState(budgetSatang === null ? "" : satangToInput(budgetSatang));

  const parsed = text.trim() === "" ? null : parseBahtToSatang(text);
  const invalid = text.trim() !== "" && (parsed === null || parsed <= 0);

  async function submit() {
    if (invalid) return;
    await save.mutateAsync(parsed);
    onDone();
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className="flex flex-wrap items-end gap-3"
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="budget-amount">Monthly budget (THB)</Label>
        <Input
          id="budget-amount"
          inputMode="decimal"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="No budget"
          aria-invalid={invalid}
          className="w-44"
          autoFocus
        />
      </div>
      <Button type="submit" disabled={invalid || save.isPending}>
        Save
      </Button>
      <Button type="button" variant="outline" onClick={onDone}>
        Cancel
      </Button>
      {invalid && <p className="w-full text-xs text-destructive">Enter a positive amount, or leave empty for no budget.</p>}
    </form>
  );
}
