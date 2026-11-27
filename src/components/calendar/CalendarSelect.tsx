import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { IcloudCalendar } from "@/lib/db/icloud";

/** Picks the iCloud calendar an event lives in; it takes that calendar's colour. */
export function CalendarSelect({
  id,
  value,
  onChange,
  calendars,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  calendars: IcloudCalendar[];
}) {
  const byId = new Map(calendars.map((calendar) => [String(calendar.id), calendar]));
  return (
    <Select
      items={calendars.map((calendar) => ({ value: String(calendar.id), label: calendar.name }))}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue>
          {(selected: string) => {
            const calendar = byId.get(selected);
            return calendar ? (
              <span className="flex min-w-0 items-center gap-2">
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: calendar.color }} aria-hidden="true" />
                <span className="truncate">{calendar.name}</span>
              </span>
            ) : (
              "Pick a calendar"
            );
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {calendars.map((calendar) => (
          <SelectItem key={calendar.id} value={String(calendar.id)}>
            <span className="flex items-center gap-2">
              <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: calendar.color }} aria-hidden="true" />
              {calendar.name}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
