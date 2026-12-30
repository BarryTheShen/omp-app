/** What the lists of wakes have in common, an agent's own (`Wakes.tsx`) and those of a chat (`wakeUps/WakeUps.tsx`). */
import { type LucideIcon, Pencil, Trash2 } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TimeOfDay } from "../chat/WhenPicker";
import { usePhone } from "../phone";
import { clockWords, WEEK, zoneHere } from "./words";

/** One wake in its list: when it comes and what is done then, with a switch, and the ways to change it or take it away. */
export function WakeRow({
  ref,
  icon: Icon,
  words,
  text,
  line,
  failing,
  on,
  onTurn,
  onChange,
  onRemove,
}: {
  readonly ref?: Ref<HTMLLIElement>;
  readonly icon: LucideIcon;
  readonly words: string;
  readonly text: string;
  /** How it stands. */
  readonly line?: string;
  /** Why it does not come. */
  readonly failing?: string | undefined;
  readonly on: boolean;
  /** Answers once the server has it, for the switch to stay as it was pressed until then. */
  readonly onTurn: (on: boolean) => Promise<void>;
  readonly onChange: () => void;
  readonly onRemove: () => void;
}): ReactNode {
  return (
    <li ref={ref} className="flex items-start gap-2 rounded-lg border border-l2 py-1.5 pr-1.5 pl-3">
      <Icon aria-hidden="true" className="mt-1.5 size-4 shrink-0 text-t3" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-1">
        <span className="text-[0.8125rem] break-words text-t1">{words}</span>
        {text !== "" && (
          <span className="line-clamp-2 text-xs whitespace-pre-wrap text-t3">{text}</span>
        )}
        {line !== undefined && <span className="text-xs text-t2">{line}</span>}
        {failing !== undefined && <span className="text-xs text-warn-ink">{failing}</span>}
      </div>
      <div className="flex h-8 shrink-0 items-center gap-1">
        <Switch size="sm" aria-label={words} checked={on} onCheckedChange={onTurn} />
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-t3 hover:text-t1 max-sm:size-11 tablet:size-11"
          aria-label={`Change: ${words}`}
          onClick={onChange}
        >
          <Pencil />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-t3 hover:text-t1 max-sm:size-11 tablet:size-11"
          aria-label={`Remove: ${words}`}
          onClick={onRemove}
        >
          <Trash2 />
        </Button>
      </div>
    </li>
  );
}

const two = (value: number): string => String(value).padStart(2, "0");

/** The days and the time of one, in its form. */
export function WakeTime({
  days,
  at,
  zone,
  onType,
}: {
  readonly days: readonly number[];
  /** "09:00". */
  readonly at: string;
  readonly zone: string;
  readonly onType: (part: { readonly days: readonly number[] } | { readonly at: string }) => void;
}): ReactNode {
  const phone = usePhone();
  const [hour = 9, minute = 0] = at.split(":").map(Number);
  return (
    <>
      <ToggleGroup
        multiple
        aria-label="Days"
        className="flex-wrap"
        value={days.map(String)}
        onValueChange={(next: string[]) => onType({ days: next.map(Number) })}
      >
        {WEEK.map(({ day, name: short }) => (
          <ToggleGroupItem
            key={day}
            value={String(day)}
            size="sm"
            className={phone ? "h-11 min-w-11" : ""}
          >
            {short}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="flex w-72 max-w-full flex-col gap-2">
        <TimeOfDay
          hour={hour}
          minute={minute}
          phone={phone}
          onChange={(nextHour, nextMinute) => onType({ at: `${two(nextHour)}:${two(nextMinute)}` })}
        />
        <p role="status" className="text-center text-xs text-t2">
          {clockWords(at)}
          {zone === zoneHere() ? "" : `, ${zone}`}
        </p>
      </div>
    </>
  );
}
