import type { AppClient } from "@omp-app/client";
import { OMP_UPDATE_HOURS, OMP_UPDATE_NIGHTS } from "@omp-app/contracts";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { atMoment, day } from "../clock";
import { OMP } from "../ompName";
import { AboutRow } from "./AboutRow";
import { ompState } from "./about";
import { HourDial } from "./HourDial";
import { Line } from "./Line";
import {
  CUSTOM,
  everyWords,
  hourHere,
  menuChoices,
  NIGHT_PRESETS,
  nightsLabel,
  windowWords,
} from "./ompUpdates";
import { useHoursAhead } from "./serverClock";
import type { OmpHere } from "./useOmpUpdates";

/** One of the job's settings: its name and what it does, a menu of usual values, and Custom… for any other. */
function ScheduleRow(props: {
  readonly label: string;
  readonly detail: string;
  readonly value: number;
  readonly presets: readonly number[];
  readonly choiceLabel: (value: number) => string;
  /** The Custom… field: its range and the word after it ("nights"). */
  readonly custom: { readonly least: number; readonly most: number; readonly unit: string };
  readonly disabled: boolean;
  readonly onChange: (value: number) => void;
}): ReactNode {
  const [typing, setTyping] = useState<string | null>(null);
  const choices = menuChoices(props.presets, props.value, props.choiceLabel);
  const typed = typing === null ? Number.NaN : Number(typing);
  const valid =
    Number.isInteger(typed) && typed >= props.custom.least && typed <= props.custom.most;
  const set = (): void => {
    if (!valid) return;
    setTyping(null);
    if (typed !== props.value) props.onChange(typed);
  };
  return (
    <div>
      <Line title={props.label} words={props.detail}>
        <Select
          items={choices}
          value={String(props.value)}
          disabled={props.disabled}
          onValueChange={(next) => {
            if (next === CUSTOM) setTyping(String(props.value));
            else if (typeof next === "string") {
              setTyping(null);
              if (Number(next) !== props.value) props.onChange(Number(next));
            }
          }}
        >
          <SelectTrigger
            aria-label={props.label}
            size="sm"
            className="min-w-36 justify-between dark:bg-transparent"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choices.map((choice) => (
              <SelectItem key={choice.value} value={choice.value}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Line>
      {typing !== null && (
        <form
          className="flex items-center justify-end gap-2 pb-3 text-xs text-t2"
          onSubmit={(event) => {
            event.preventDefault();
            set();
          }}
        >
          <input
            type="number"
            aria-label={`${props.label}, custom`}
            min={props.custom.least}
            max={props.custom.most}
            step={1}
            // biome-ignore lint/a11y/noAutofocus: opened by choosing Custom…, for typing the number at once
            autoFocus
            value={typing}
            onChange={(event) => setTyping(event.target.value)}
            className="h-7 w-16 rounded-md border border-l2 bg-transparent px-2 text-sm text-t1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <span>
            {props.custom.unit} ({props.custom.least} to {props.custom.most})
          </span>
          <Button type="submit" size="sm" variant="secondary" disabled={!valid || props.disabled}>
            Set
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setTyping(null)}>
            Cancel
          </Button>
        </form>
      )}
    </div>
  );
}

/**
 * omp's row of About and updates: the omp the chats run on and, where a job beside the app updates it at night (one that
 * writes `<app data>/omp-update.json`), whether it updates by itself. The row opens on the switch, how often it looks,
 * from when it installs, Update now and its last run. A problem shows while it is closed too.
 */
export function OmpRow({
  client,
  omp,
}: {
  readonly client: AppClient;
  readonly omp: OmpHere;
}): ReactNode {
  const { version, updates, saving, following, problem, save } = omp;
  const job = updates?.job ?? null;
  const [open, setOpen] = useState(false);
  const inside = useId();
  const schedule = updates?.schedule;
  const ahead = useHoursAhead(client);
  const window = schedule === undefined ? "" : windowWords(schedule.installHour, ahead);
  const settable = updates !== null && schedule !== undefined && job !== null;
  return (
    <section aria-label={OMP} data-tour="omp-updates">
      <AboutRow
        name={OMP}
        version={
          version === undefined
            ? ""
            : version === null
              ? "Not installed on this server"
              : `${OMP} ${version}`
        }
        state={ompState(updates)}
        fold={settable ? { open, inside, onToggle: () => setOpen((now) => !now) } : undefined}
      />
      {job?.blocked !== undefined && (
        <p role="alert" className="pb-2 text-xs text-bad-ink">
          Updates are stopped because of a problem: {job.blocked}
        </p>
      )}
      {settable && open && (
        <div id={inside} className="border-b border-l1 pb-3 pl-4">
          <Line
            title="Automatic updates"
            words={`${everyWords(schedule.everyNights)}, the latest ${OMP} version is tested separately. If it passes, it is installed ${window}. All chats are paused during the update.`}
          >
            <Switch
              aria-label={`Automatic ${OMP} updates`}
              checked={updates.enabled}
              disabled={saving}
              onCheckedChange={(enabled) => save({ enabled }, "Could not save the setting")}
            />
          </Line>
          <ScheduleRow
            label={`Check for ${OMP} updates`}
            detail={`How often to check for a new ${OMP} version.`}
            value={schedule.everyNights}
            presets={NIGHT_PRESETS}
            choiceLabel={nightsLabel}
            custom={{
              least: OMP_UPDATE_NIGHTS.least,
              most: OMP_UPDATE_NIGHTS.most,
              unit: "nights",
            }}
            disabled={saving}
            onChange={(everyNights) => save({ everyNights }, "Could not save the interval")}
          />
          <Line
            title="Install time"
            words={`A tested ${OMP} version is installed ${window}. All chats and running replies are paused during the update and continue afterwards.`}
          >
            <HourDial
              label="Install time"
              value={hourHere(schedule.installHour, ahead)}
              allowed={(hour) => {
                const there = hourHere(hour, -(ahead ?? 0));
                return there >= OMP_UPDATE_HOURS.least && there <= OMP_UPDATE_HOURS.most;
              }}
              length={2}
              disabled={saving}
              onChange={(hour) =>
                save(
                  { installHour: hourHere(hour, -(ahead ?? 0)) },
                  "Could not save the install time",
                )
              }
            />
          </Line>
          <Line
            title="Update now"
            words={`Checks for a new ${OMP} version now and tests it, which takes about 45 minutes. If it passes, it is installed ${window}, even when automatic updates are off.`}
          >
            <Button
              size="sm"
              variant="outline"
              disabled={saving || following}
              onClick={() => void omp.request()}
            >
              Update now
            </Button>
          </Line>
          {updates.request !== null && job.running === undefined && (
            <p role="status" className="text-xs text-t2">
              Update requested {atMoment(updates.request.at)}. The update starts in a moment.
            </p>
          )}
          {job.running !== undefined && (
            <p role="status" className="text-xs text-t2">
              {job.running}
            </p>
          )}
          <p className="mt-1 text-xs text-t3">
            Last run, {day(job.lastNight.at)}: {job.lastNight.result}
          </p>
          {job.pending !== undefined && (
            <p className="mt-1 text-xs text-t2">
              {updates.enabled || job.byRequest === true
                ? `${OMP} ${job.pending} is ready and will be installed ${window}.`
                : `${OMP} ${job.pending} is ready. It is installed when automatic updates are on.`}
            </p>
          )}
        </div>
      )}
      {problem !== null && (
        <p role="alert" className="mt-2 text-sm text-bad-ink">
          {problem}
        </p>
      )}
    </section>
  );
}
