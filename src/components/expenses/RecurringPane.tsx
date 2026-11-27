import { useMemo } from "react";
import { format, parseISO } from "date-fns";
import { Check, Repeat, X } from "lucide-react";
import { CategoryAvatar } from "@/components/expenses/CategoryAvatar";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Category } from "@/lib/db/categories";
import type { Expense } from "@/lib/db/expenses";
import type { RecurringExpense } from "@/lib/db/recurring";
import { sumSatang } from "@/lib/expenses";
import { formatTHB } from "@/lib/money";
import { upcomingInMonth } from "@/lib/recurring";

interface RecurringPaneProps {
  /** Recurring expenses that fell due and wait for a yes; they count towards nothing until confirmed. */
  pending: Expense[];
  rules: RecurringExpense[];
  monthKey: string;
  today: string;
  categoriesById: Map<number, Category>;
  onConfirm: (expenses: Expense[]) => void;
  onEdit: (expense: Expense) => void;
  onSkip: (expense: Expense) => void;
}

interface UpcomingItem {
  key: string;
  date: string;
  rule: RecurringExpense;
}

function upcomingItems(rules: RecurringExpense[], monthKey: string, today: string): UpcomingItem[] {
  return rules
    .filter((rule) => rule.active)
    .flatMap((rule) => upcomingInMonth(rule, monthKey, today).map((date) => ({ key: `${rule.id}-${date}`, date, rule })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.rule.id - b.rule.id);
}

function Avatar({ category }: { category: Category | undefined }) {
  return category ? (
    <CategoryAvatar category={category} className="size-9" />
  ) : (
    <span className="size-9 shrink-0 rounded-full bg-foreground/15" aria-hidden="true" />
  );
}

/**
 * The month's recurring expenses in one slim pane: the ones that came due and wait to be confirmed
 * (with Confirm / Skip), then the ones still to come this month. Hidden when there are neither.
 */
export function RecurringPane({ pending, rules, monthKey, today, categoriesById, onConfirm, onEdit, onSkip }: RecurringPaneProps) {
  const upcoming = useMemo(() => upcomingItems(rules, monthKey, today), [rules, monthKey, today]);
  const ordered = useMemo(
    () => [...pending].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id),
    [pending],
  );
  if (ordered.length === 0 && upcoming.length === 0) return null;

  const upcomingTotal = upcoming.reduce((sum, item) => sum + item.rule.amountSatang, 0);
  const summary = [
    ordered.length > 0 && `${ordered.length} waiting (${formatTHB(sumSatang(ordered))})`,
    upcoming.length > 0 && `${upcoming.length} still to come (${formatTHB(upcomingTotal)})`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Card size="sm" className="gap-2 py-4">
      <CardHeader className="px-5">
        <CardTitle className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span className="flex items-center gap-2">
            <Repeat className="size-4 self-center" />
            Recurring
          </span>
          <span className="font-sans text-xs font-normal tracking-normal text-muted-foreground">{summary}</span>
        </CardTitle>
        {ordered.length > 1 && (
          <CardAction>
            <Button size="sm" onClick={() => onConfirm(ordered)}>
              <Check className="size-4" />
              Confirm all
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="px-3">
        <ul className="grid gap-x-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,460px),580px))]">
          {ordered.map((expense) => {
            const category = categoriesById.get(expense.categoryId);
            const name = category?.name ?? "Unknown category";
            return (
              <li key={`p-${expense.id}`} className="flex items-center gap-3 rounded-2xl px-2 py-1.5 hover:bg-foreground/[0.05]">
                <Avatar category={category} />
                <button
                  type="button"
                  onClick={() => onEdit(expense)}
                  aria-label={`Review ${name} ${formatTHB(expense.amountSatang)} due ${expense.date}`}
                  className="flex min-w-0 flex-1 flex-col items-start rounded-md px-1 py-0.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className="max-w-full truncate text-sm font-medium">{expense.note || name}</span>
                  <span className="max-w-full truncate text-xs text-muted-foreground">
                    Due {format(parseISO(expense.date), "EEE, MMM d")} · not counted yet
                  </span>
                </button>
                <span className="shrink-0 text-right text-sm font-medium tabular-nums">{formatTHB(expense.amountSatang)}</span>
                <Button size="sm" onClick={() => onConfirm([expense])} aria-label={`Confirm ${name} ${formatTHB(expense.amountSatang)}`}>
                  <Check className="size-4" />
                  Confirm
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => onSkip(expense)}
                  aria-label={`Skip ${name} ${formatTHB(expense.amountSatang)}`}
                  title="Skip this one"
                >
                  <X className="size-4" />
                </Button>
              </li>
            );
          })}
          {upcoming.map(({ key, date, rule }) => {
            const category = categoriesById.get(rule.categoryId);
            return (
              <li key={`u-${key}`} className="flex items-center gap-3 rounded-2xl px-2 py-1.5">
                <span className="opacity-60">
                  <Avatar category={category} />
                </span>
                <span className="min-w-0 flex-1 px-1">
                  <span className="block truncate text-sm font-medium text-foreground/80">
                    {rule.note || category?.name || "Recurring expense"}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">Coming {format(parseISO(date), "EEE, MMM d")}</span>
                </span>
                <span className="shrink-0 text-right text-sm tabular-nums text-muted-foreground">{formatTHB(rule.amountSatang)}</span>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
