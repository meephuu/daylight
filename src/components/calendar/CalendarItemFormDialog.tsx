import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { parseISO } from "date-fns";
import { Lock, SkipForward, Trash2 } from "lucide-react";
import { z } from "zod";
import { InlineConfirm } from "@/components/InlineConfirm";
import { OptionSelect } from "@/components/OptionSelect";
import { ColorSwatches } from "@/components/ColorSwatches";
import { CalendarSelect } from "@/components/calendar/CalendarSelect";
import { DatePicker } from "@/components/pickers/DatePicker";
import { TimePicker } from "@/components/pickers/TimePicker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  useCreateCalendarItem,
  useDeleteCalendarItem,
  useSetOccurrenceState,
  useUpdateCalendarItem,
} from "@/hooks/useCalendarItems";
import { useEventCalendars } from "@/hooks/useIcloud";
import { DEFAULT_EVENT_COLOR, formatTimeRange, REPEAT_LABELS, REPEAT_UNITS } from "@/lib/calendarItems";
import { todayString } from "@/lib/dates";
import {
  REPEAT_RULES,
  type CalendarItem,
  type CalendarItemInput,
  type ItemKind,
} from "@/lib/db/calendarItems";
import { DAY_SHORT } from "@/lib/training";
import { cn } from "@/lib/utils";

const TIME_PATTERN = /^(\d{2}:\d{2})?$/;
const DATE_PATTERN = /^(\d{4}-\d{2}-\d{2})?$/;

const formSchema = z
  .object({
    title: z.string().trim().min(1, "Title is required"),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date"),
    startTime: z.string().regex(TIME_PATTERN, "Use HH:MM"),
    endDate: z.string().regex(DATE_PATTERN, "Pick a date"),
    endTime: z.string().regex(TIME_PATTERN, "Use HH:MM"),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    calendarId: z.string(),
    repeatRule: z.enum(REPEAT_RULES),
    repeatInterval: z.number().int().min(1, "At least 1").max(99, "At most 99"),
    weekdays: z.array(z.number()),
    repeatUntil: z.string().regex(DATE_PATTERN, "Pick a date"),
    notes: z.string(),
  })
  .superRefine((values, context) => {
    const multiDay = values.endDate !== "" && values.endDate > values.startDate;
    if (values.endDate !== "" && values.endDate < values.startDate) {
      context.addIssue({ code: "custom", path: ["endDate"], message: "Must be on or after the start" });
    }
    if (values.endTime !== "" && values.startTime === "") {
      context.addIssue({ code: "custom", path: ["endTime"], message: "Set a start time first" });
    } else if (!multiDay && values.endTime !== "" && values.endTime <= values.startTime) {
      context.addIssue({ code: "custom", path: ["endTime"], message: "Must be after the start" });
    }
    if (values.repeatRule !== "none" && values.repeatUntil !== "" && values.repeatUntil < values.startDate) {
      context.addIssue({ code: "custom", path: ["repeatUntil"], message: "Must be on or after the start date" });
    }
  });

type FormValues = z.infer<typeof formSchema>;

const REPEAT_OPTIONS = REPEAT_RULES.map((rule) => ({ value: rule, label: REPEAT_LABELS[rule] }));

/** Weekday of a "YYYY-MM-DD" date: 0 = Sunday ... 6 = Saturday. */
function weekdayOf(date: string): number {
  return parseISO(date).getDay();
}

interface CalendarItemFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Item to edit; omit to create a new one. */
  item?: CalendarItem | null;
  /** Kind of a new item (ignored when editing). */
  kind: ItemKind;
  /** Day preselected for a new item. */
  defaultDate?: string;
  /** The day that was clicked, so one occurrence of a repeating item can be skipped. */
  occurrenceDate?: string;
}

export function CalendarItemFormDialog({
  open,
  onOpenChange,
  item,
  kind,
  defaultDate,
  occurrenceDate,
}: CalendarItemFormDialogProps) {
  const shownKind = item?.kind ?? kind;
  const noun = shownKind === "event" ? "event" : "reminder";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{item ? (item.readOnly ? item.title : `Edit ${noun}`) : `New ${noun}`}</DialogTitle>
        </DialogHeader>
        {item?.readOnly ? (
          <ReadOnlyDetails item={item} onDone={() => onOpenChange(false)} />
        ) : (
          <ItemForm
            item={item ?? null}
            kind={shownKind}
            defaultDate={defaultDate ?? todayString()}
            occurrenceDate={occurrenceDate}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** An event Daylight can show but not change: what it is, and why it's edited on the iPhone. */
function ReadOnlyDetails({ item, onDone }: { item: CalendarItem; onDone: () => void }) {
  const reason =
    item.parentId !== null
      ? "This day of a repeating event was changed on another device."
      : item.occurrenceDates !== null
        ? "It repeats in a way Daylight can show but not edit."
        : `“${item.calendarName ?? "This calendar"}” is shared with you to view only.`;
  const range = formatTimeRange(item.startTime, item.endTime);
  const when = [
    parseISO(item.startDate).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" }),
    item.endDate ? `to ${parseISO(item.endDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : null,
    range ?? "All day",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-sm">
        <dt className="text-muted-foreground">When</dt>
        <dd className="tabular-nums">{when}</dd>
        {item.calendarName && (
          <>
            <dt className="text-muted-foreground">Calendar</dt>
            <dd className="flex items-center gap-2">
              <span className="size-2.5 rounded-full" style={{ backgroundColor: item.color }} aria-hidden="true" />
              {item.calendarName}
            </dd>
          </>
        )}
        {item.notes && (
          <>
            <dt className="text-muted-foreground">Notes</dt>
            <dd className="whitespace-pre-wrap">{item.notes}</dd>
          </>
        )}
      </dl>
      <p className="glass-well flex items-start gap-2.5 rounded-2xl px-3.5 py-3 text-xs text-muted-foreground">
        <Lock className="mt-px size-3.5 shrink-0" aria-hidden="true" />
        <span>{reason} Edit it in Calendar on your iPhone or Mac; Daylight follows on its next sync.</span>
      </p>
      <DialogFooter>
        <Button type="button" onClick={onDone}>
          Close
        </Button>
      </DialogFooter>
    </div>
  );
}

interface ItemFormProps {
  item: CalendarItem | null;
  kind: ItemKind;
  defaultDate: string;
  occurrenceDate?: string;
  onDone: () => void;
}

function ItemForm({ item, kind, defaultDate, occurrenceDate, onDone }: ItemFormProps) {
  const createItem = useCreateCalendarItem();
  const updateItem = useUpdateCalendarItem();
  const deleteItem = useDeleteCalendarItem();
  // Deleting asks inside the form's own footer, never in a second dialog stacked on this one.
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const setState = useSetOccurrenceState();
  const { connected, calendars, defaultId } = useEventCalendars();

  // An item saved before signing in (or in a calendar since hidden) gets the default calendar.
  const initialCalendar =
    item?.calendarId !== undefined && item.calendarId !== null && calendars.some((c) => c.id === item.calendarId)
      ? item.calendarId
      : defaultId;

  const startDate = item?.startDate ?? defaultDate;
  const {
    register,
    control,
    watch,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      title: item?.title ?? "",
      startDate,
      startTime: item?.startTime ?? "",
      endDate: item?.endDate ?? "",
      endTime: item?.endTime ?? "",
      color: item?.color ?? DEFAULT_EVENT_COLOR,
      calendarId: initialCalendar === null ? "" : String(initialCalendar),
      repeatRule: item?.repeatRule ?? "none",
      repeatInterval: item?.repeatInterval ?? 1,
      weekdays: item && item.repeatWeekdays.length > 0 ? item.repeatWeekdays : [weekdayOf(startDate)],
      repeatUntil: item?.repeatUntil ?? "",
      notes: item?.notes ?? "",
    },
  });

  const repeatRule = watch("repeatRule");
  const repeatInterval = watch("repeatInterval");
  const repeating = repeatRule !== "none";
  const isRepeatingItem = item !== null && item.repeatRule !== "none";
  const useCalendars = connected && calendars.length > 0;

  async function onSubmit(values: FormValues) {
    const calendar = useCalendars ? calendars.find((c) => String(c.id) === values.calendarId) : undefined;
    const input: CalendarItemInput = {
      kind,
      title: values.title.trim(),
      notes: values.notes.trim(),
      startDate: values.startDate,
      startTime: values.startTime === "" ? null : values.startTime,
      endTime: kind === "event" && values.endTime !== "" ? values.endTime : null,
      endDate: kind === "event" && values.endDate !== "" && values.endDate > values.startDate ? values.endDate : null,
      color: calendar?.color ?? values.color,
      calendarId: calendar?.id ?? (useCalendars ? null : (item?.calendarId ?? null)),
      repeatRule: values.repeatRule,
      repeatInterval: values.repeatRule === "none" ? 1 : values.repeatInterval,
      repeatWeekdays: values.repeatRule === "weekly" ? values.weekdays : [],
      repeatUntil: values.repeatRule !== "none" && values.repeatUntil !== "" ? values.repeatUntil : null,
    };
    if (item) await updateItem.mutateAsync({ id: item.id, input });
    else await createItem.mutateAsync(input);
    onDone();
  }

  async function handleDelete() {
    if (!item) return;
    await deleteItem.mutateAsync(item.id);
    onDone();
  }

  async function handleSkip() {
    if (!item || !occurrenceDate) return;
    await setState.mutateAsync({ itemId: item.id, date: occurrenceDate, state: "skipped" });
    onDone();
  }

  const datePicker = (name: "startDate" | "endDate", id: string, clearable: boolean) => (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <DatePicker id={id} value={field.value} onChange={field.onChange} clearable={clearable} invalid={Boolean(errors[name])} />
      )}
    />
  );
  const timePicker = (name: "startTime" | "endTime", id: string) => (
    <Controller
      control={control}
      name={name}
      render={({ field }) => <TimePicker id={id} value={field.value} onChange={field.onChange} invalid={Boolean(errors[name])} />}
    />
  );

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="item-title">Title</Label>
        <Input
          id="item-title"
          autoFocus
          placeholder={kind === "event" ? "e.g. Calculus lecture, Netflix" : "e.g. Submit report, Call mum"}
          {...register("title")}
        />
        {errors.title && <p className="text-xs text-destructive">{errors.title.message}</p>}
      </div>

      {/* Events: when it starts and when it ends, each a day and a time (like Calendar on the iPhone). */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="item-date">{kind === "event" ? "Starts" : repeating ? "Starts on" : "Date"}</Label>
          {datePicker("startDate", "item-date", false)}
          {errors.startDate && <p className="text-xs text-destructive">{errors.startDate.message}</p>}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="item-start">{kind === "event" ? "Start time" : "Time"}</Label>
          {timePicker("startTime", "item-start")}
        </div>
        {kind === "event" && (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="item-end-date">Ends</Label>
              {datePicker("endDate", "item-end-date", true)}
              {errors.endDate && <p className="text-xs text-destructive">{errors.endDate.message}</p>}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="item-end">End time</Label>
              {timePicker("endTime", "item-end")}
              {errors.endTime && <p className="text-xs text-destructive">{errors.endTime.message}</p>}
            </div>
          </>
        )}
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">
        Leave the time empty for an all-day {kind}.{kind === "event" ? " Leave Ends empty if it ends the same day." : ""}
      </p>

      {useCalendars ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="item-calendar">Calendar</Label>
          <Controller
            control={control}
            name="calendarId"
            render={({ field }) => (
              <CalendarSelect id="item-calendar" value={field.value} onChange={field.onChange} calendars={calendars} />
            )}
          />
          <p className="text-xs text-muted-foreground">Saved to this iCloud calendar, in its colour.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <Label>Colour</Label>
          <Controller
            control={control}
            name="color"
            render={({ field }) => <ColorSwatches value={field.value} onChange={field.onChange} allowCustom />}
          />
        </div>
      )}

      <div className={cn("grid gap-4", repeating ? "grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,1.2fr)]" : "grid-cols-2")}>
        <div className="flex flex-col gap-1.5">
          <Label>Repeat</Label>
          <Controller
            control={control}
            name="repeatRule"
            render={({ field }) => (
              <OptionSelect value={field.value} onChange={(value) => field.onChange(value)} options={REPEAT_OPTIONS} />
            )}
          />
        </div>
        {repeating && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="item-every">Every</Label>
            <div className="flex items-center gap-2">
              <Input
                id="item-every"
                type="number"
                min={1}
                max={99}
                inputMode="numeric"
                className="w-16 tabular-nums"
                aria-invalid={Boolean(errors.repeatInterval)}
                {...register("repeatInterval", { valueAsNumber: true })}
              />
              <span className="text-sm text-muted-foreground">
                {REPEAT_UNITS[repeatRule]}
                {repeatInterval === 1 ? "" : "s"}
              </span>
            </div>
            {errors.repeatInterval && <p className="text-xs text-destructive">{errors.repeatInterval.message}</p>}
          </div>
        )}
        {repeating && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="item-until">Until (optional)</Label>
            <Controller
              control={control}
              name="repeatUntil"
              render={({ field }) => (
                <DatePicker id="item-until" value={field.value} onChange={field.onChange} invalid={Boolean(errors.repeatUntil)} />
              )}
            />
            {errors.repeatUntil && <p className="text-xs text-destructive">{errors.repeatUntil.message}</p>}
          </div>
        )}
      </div>

      {repeatRule === "weekly" && (
        <div className="flex flex-col gap-1.5">
          <Label>On these days</Label>
          <Controller
            control={control}
            name="weekdays"
            render={({ field }) => (
              <div className="flex flex-wrap gap-1.5">
                {DAY_SHORT.map((label, index) => {
                  const selected = field.value.includes(index);
                  return (
                    <Button
                      key={label}
                      type="button"
                      size="sm"
                      variant={selected ? "default" : "outline"}
                      aria-pressed={selected}
                      onClick={() =>
                        field.onChange(selected ? field.value.filter((day) => day !== index) : [...field.value, index])
                      }
                    >
                      {label}
                    </Button>
                  );
                })}
              </div>
            )}
          />
          <p className="text-xs text-muted-foreground">With none selected it repeats on the start date's weekday.</p>
        </div>
      )}
      {repeatRule === "monthly" && (
        <p className="-mt-2 text-xs text-muted-foreground">
          Repeats on the same day of the month (the last day of shorter months).
        </p>
      )}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="item-notes">Notes</Label>
        <Textarea id="item-notes" rows={2} placeholder="Room, link, price…" {...register("notes")} />
      </div>

      {isRepeatingItem && <p className="text-xs text-muted-foreground">Changes apply to every repeat of this {kind}.</p>}

      {item && confirmingDelete ? (
        <InlineConfirm
          title={`Delete “${item.title}”${isRepeatingItem ? " and all its repeats" : ""}?`}
          detail={`${item.calendarId !== null ? "Also removed from Apple Calendar. " : ""}Can’t be undone.`}
          confirmLabel={isRepeatingItem ? "Delete all" : "Delete"}
          busy={deleteItem.isPending}
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={() => void handleDelete()}
        />
      ) : (
      <DialogFooter className="sm:justify-between">
        <div className="flex gap-1">
          {item && (
            <Button type="button" variant="ghost" className="text-destructive" onClick={() => setConfirmingDelete(true)}>
              <Trash2 className="size-4" />
              {isRepeatingItem ? "Delete all" : "Delete"}
            </Button>
          )}
          {isRepeatingItem && occurrenceDate && (
            <Button type="button" variant="ghost" onClick={() => void handleSkip()} title="Hide only this day, keep the rest">
              <SkipForward className="size-4" />
              Skip this day
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={isSubmitting}>
            {item ? "Save" : `Add ${kind}`}
          </Button>
        </div>
      </DialogFooter>
      )}
    </form>
  );
}
