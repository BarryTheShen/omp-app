import type { TaskWhen } from "@omp-app/contracts";
import { Clock } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { formKey } from "./formKeys";
import { SHEET_ROW } from "./PlusMenu";
import { fromLocalInput, inAnHour, localInput } from "./taskTime";
import { WhenPicker } from "./WhenPicker";

const ROW = "flex items-center gap-2 text-[0.8125rem] text-t1";

/**
 * Queue for later (#14), once words are typed: beside Send on a computer, a row of the ＋ sheet on a phone (its sheet
 * opens over that one). The message becomes a task for this chat, sent as soon as the chat is free, after its
 * provider's 5-hour window resets, or at a time; till then it waits on the dashboard's Tasks. Not a form of its own:
 * the message box around it is one.
 */
export function QueueLater({
  phone,
  disabled,
  resets,
  onQueue,
}: {
  readonly phone: boolean;
  readonly disabled: boolean;
  /** The app knows when the chat's window resets: one whose accounts are omp's. */
  readonly resets: boolean;
  readonly onQueue: (when: TaskWhen) => Promise<void>;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [when, setWhen] = useState<TaskWhen["kind"]>("free");
  const [at, setAt] = useState(() => localInput(inAnHour(Date.now())));
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const going = useRef(false);
  const row = `${ROW} ${phone ? "min-h-11" : "min-h-9 tablet:min-h-11"}`;

  const queue = async (): Promise<void> => {
    // Enter held down, or pressed again on a slow line: the message went as often.
    if (going.current) return;
    let goes: TaskWhen = { kind: "free" };
    if (when === "at") {
      const ms = fromLocalInput(at);
      if (ms === null) {
        setProblem("Select a time.");
        return;
      }
      goes = { kind: "at", at: ms };
    } else if (when === "reset") {
      goes = { kind: "reset" };
    }
    going.current = true;
    setSaving(true);
    setProblem(null);
    try {
      await onQueue(goes);
      setOpen(false);
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : String(failure));
    } finally {
      going.current = false;
      setSaving(false);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setProblem(null);
      }}
    >
      <PopoverTrigger
        render={
          phone ? (
            <Button
              type="button"
              variant="ghost"
              className={SHEET_ROW}
              data-tour="queue-later"
              disabled={disabled}
            />
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="tablet:size-11"
              aria-label="Queue for later"
              data-tour="queue-later"
              disabled={disabled}
            />
          )
        }
      >
        <Clock />
        {phone && "Queue for later"}
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        aria-label="Queue for later"
        className="flex w-72 max-w-[calc(100vw-1rem)] flex-col gap-2"
        onKeyDown={(event) => {
          // Enter on an hour, a quick time or another button picks that.
          if (event.defaultPrevented || formKey(event) !== "submit") return;
          event.preventDefault();
          void queue();
        }}
      >
        <p className="text-[0.8125rem] font-medium text-t1">Queue this message for later</p>
        <RadioGroup
          aria-label="Send time"
          className="gap-0"
          value={when}
          onValueChange={(next) => {
            if (next === "free" || next === "reset" || next === "at") setWhen(next);
          }}
        >
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control */}
          <label className={row}>
            <RadioGroupItem value="free" aria-label="When this chat is idle" />
            When this chat is idle
          </label>
          {resets && (
            // biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control
            <label className={row}>
              <RadioGroupItem value="reset" aria-label="After the usage window resets" />
              After the usage window resets
            </label>
          )}
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control */}
          <label className={row}>
            <RadioGroupItem value="at" aria-label="At a set time" />
            At a set time
          </label>
        </RadioGroup>
        {when === "at" && <WhenPicker value={at} onChange={setAt} phone={phone} />}
        <p className="text-xs text-pretty text-t3">
          The message waits in Tasks on the dashboard. It is sent only while this chat is idle and
          not paused.
        </p>
        {problem !== null && (
          <p role="alert" className="text-xs text-bad-ink">
            {problem}
          </p>
        )}
        <Button
          type="button"
          className={`self-start ${phone ? "h-11" : ""}`}
          disabled={saving}
          onClick={() => void queue()}
        >
          Queue message
        </Button>
      </PopoverContent>
    </Popover>
  );
}
