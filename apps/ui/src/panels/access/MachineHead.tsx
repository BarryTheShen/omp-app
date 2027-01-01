import type { AccessState } from "@omp-app/contracts";
import { Ellipsis } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { longLength } from "../../lengths";
import { minutesLeft } from "./time";

/** The ⋯ of a computer or a job. */
export function Options({
  of,
  menu,
  disabled = false,
}: {
  readonly of: string;
  readonly menu: readonly { readonly label: string; readonly onPick: () => void }[];
  readonly disabled?: boolean;
}): ReactNode {
  if (menu.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Options for ${of}`}
            className="-my-1 shrink-0 max-sm:size-11"
          />
        }
      >
        <Ellipsis aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto">
        {menu.map(({ label, onPick }) => (
          <DropdownMenuItem key={label} disabled={disabled} onClick={onPick}>
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const shortState = (state: AccessState, reviewPending: boolean): string =>
  state.on
    ? state.until === null
      ? "On"
      : `On, ${longLength(minutesLeft(state.until) * 60_000)} left`
    : reviewPending
      ? "Off, review required"
      : "Off";

/** A computer's name, whether agents can reach it and for how long, and its Turn off. */
export function MachineHead({
  name,
  note,
  state,
  reviewPending,
  disabled = false,
  onTurnOff,
  menu,
}: {
  readonly name: string;
  readonly note?: string;
  /** Null until the computer said it. */
  readonly state: AccessState | null;
  readonly reviewPending: boolean;
  readonly disabled?: boolean;
  readonly onTurnOff: () => void;
  readonly menu: readonly { readonly label: string; readonly onPick: () => void }[];
}): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <h3 className="min-w-0 flex-1 truncate text-[0.8125rem] font-medium text-t1">
        {name}
        {note !== undefined && <span className="ml-1.5 font-normal text-t3">{note}</span>}
      </h3>
      {state !== null && (
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-t2">
          <span
            aria-hidden
            className={`size-2 shrink-0 rounded-full ${state.on ? "bg-ok" : "bg-l3"}`}
          />
          {shortState(state, reviewPending)}
        </span>
      )}
      {state?.on === true && (
        <Button
          size="sm"
          variant="destructive"
          className="shrink-0 max-sm:h-11"
          aria-label={`Turn off access to ${name}`}
          disabled={disabled}
          onClick={onTurnOff}
        >
          Turn off
        </Button>
      )}
      <Options of={name} menu={menu} disabled={disabled} />
    </div>
  );
}
