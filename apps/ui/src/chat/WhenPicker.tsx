import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { atMoment } from "../clock";
import { HourFace } from "../settings/HourDial";
import { localInput, minutesToChoose, quickTimes } from "./taskTime";

const two = (value: number): string => String(value).padStart(2, "0");

/**
 * A day and a time that every browser lets you pick (a `datetime-local` field pops up only a calendar in Firefox and
 * Zen, its time typed): quick choices, the day in the browser's date field, the hour on a clock and the minutes. The
 * value is local time as `datetime-local` takes it (`YYYY-MM-DDTHH:MM`, see `taskTime.ts`).
 */
export function WhenPicker({
  value,
  onChange,
  phone,
  quick = true,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly phone: boolean;
  /** The quick times above it; not where the menu it stands in has them already. */
  readonly quick?: boolean;
}): ReactNode {
  const [day = "", time = "00:00"] = value.split("T");
  const hour = Number(time.slice(0, 2)) || 0;
  const minute = Number(time.slice(3, 5)) || 0;
  const set = (nextDay: string, nextHour: number, nextMinute: number): void =>
    onChange(`${nextDay}T${two(nextHour)}:${two(nextMinute)}`);
  const at = new Date(value).getTime();
  return (
    <div className="flex flex-col gap-2">
      {quick && (
        <fieldset
          aria-label="Quick times"
          className="m-0 flex min-w-0 flex-wrap gap-1 border-0 p-0"
        >
          {quickTimes(Date.now()).map((each) => (
            <Button
              key={each.label}
              type="button"
              size="sm"
              variant="outline"
              className={`dark:bg-transparent ${phone ? "h-11" : ""}`}
              onClick={() => onChange(localInput(each.at))}
            >
              {each.label}
            </Button>
          ))}
        </fieldset>
      )}
      <Input
        aria-label="Day"
        type="date"
        className={`dark:bg-transparent ${phone ? "h-11" : "tablet:h-11"}`}
        value={day}
        onChange={(event) => {
          if (event.target.value !== "") set(event.target.value, hour, minute);
        }}
      />
      <TimeOfDay
        hour={hour}
        minute={minute}
        phone={phone}
        onChange={(nextHour, nextMinute) => set(day, nextHour, nextMinute)}
      />
      <p role="status" className="text-center text-xs text-t2">
        {Number.isFinite(at) ? `Sends ${atMoment(at)}` : "Select a day."}
      </p>
    </div>
  );
}

/** A time of day: the hour on a clock's face, the minutes as buttons. */
export function TimeOfDay({
  hour,
  minute,
  phone,
  onChange,
}: {
  readonly hour: number;
  readonly minute: number;
  readonly phone: boolean;
  readonly onChange: (hour: number, minute: number) => void;
}): ReactNode {
  return (
    <>
      <HourFace label="Hour" value={hour} onChoose={(next) => onChange(next, minute)} />
      <ToggleGroup
        aria-label="Minutes"
        className="justify-center"
        value={[String(minute)]}
        onValueChange={(next: string[]) => {
          const picked = next[0];
          if (picked !== undefined) onChange(hour, Number(picked));
        }}
      >
        {minutesToChoose(minute).map((each) => (
          <ToggleGroupItem
            key={each}
            value={String(each)}
            size="sm"
            aria-label={`:${two(each)}`}
            className={`tabular-nums ${phone ? "h-11 min-w-11" : ""}`}
          >
            :{two(each)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </>
  );
}
