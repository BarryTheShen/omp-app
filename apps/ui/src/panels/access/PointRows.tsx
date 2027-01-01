/** The points of a job as the person allows them: what each allows, its switch and its choice. */
import { type ReactNode, useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { longLength } from "../../lengths";
import { REORDERING } from "./grants";
import { type FolderPoint, JOB_LENGTHS, type Points, SUDO_LENGTHS } from "./points";

/** The lengths offered, with the one that was asked for among them. */
const offered = (lengths: readonly number[], asked: number): readonly number[] =>
  [...new Set([...lengths, asked])].sort((a, b) => a - b);

/** A small list of choices at the end of a row. */
export function Choice<Value extends string | number>({
  label,
  value,
  choices,
  disabled = false,
  className,
  onPick,
}: {
  readonly label: string;
  readonly value: Value;
  readonly choices: readonly { readonly value: Value; readonly label: string }[];
  readonly disabled?: boolean;
  readonly className?: string;
  readonly onPick: (value: Value) => void;
}): ReactNode {
  return (
    <Select
      items={choices.map((each) => ({ value: each.value, label: each.label }))}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        const picked = choices.find((each) => each.value === next);
        if (picked !== undefined) onPick(picked.value);
      }}
    >
      <SelectTrigger
        aria-label={label}
        size="sm"
        className={`max-sm:h-11! ${className ?? "shrink-0"}`}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {choices.map((each) => (
          <SelectItem key={each.value} value={each.value}>
            {each.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const length = (minutes: number): { readonly value: number; readonly label: string } => ({
  value: minutes,
  label: longLength(minutes * 60_000),
});

/** One point: what it allows, whether it is selected (null: it belongs to every job), and its choice. */
function Row({
  on,
  disabled,
  onSwitch,
  choice,
  children,
}: {
  readonly on: boolean | null;
  readonly disabled: boolean;
  readonly onSwitch?: (on: boolean) => void;
  readonly choice: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const id = useId();
  return (
    <li className="flex items-center gap-2.5 border-t border-l1 py-2">
      <Checkbox
        id={id}
        checked={on ?? true}
        disabled={disabled || on === null}
        onCheckedChange={(next) => onSwitch?.(next)}
        className="self-start mt-0.5"
      />
      <label htmlFor={id} className="min-w-0 flex-1 text-[0.8125rem] text-t1">
        {children}
      </label>
      {choice}
    </li>
  );
}

/** The points of a job, each with its switch and its choice. */
export function PointRows({
  points,
  disabled,
  onChange,
}: {
  readonly points: Points;
  readonly disabled: boolean;
  readonly onChange: (points: Points) => void;
}): ReactNode {
  const setFolder = (path: string, next: Partial<FolderPoint>): void =>
    onChange({
      ...points,
      folders: points.folders.map((each) => (each.path === path ? { ...each, ...next } : each)),
    });
  return (
    <ul aria-label="What to allow">
      <Row
        on={null}
        disabled={disabled}
        choice={
          <Choice
            label="Time"
            value={points.minutes}
            choices={offered(JOB_LENGTHS, points.minutes).map(length)}
            disabled={disabled}
            onPick={(minutes) => onChange({ ...points, minutes })}
          />
        }
      >
        Run commands as the agent account
      </Row>
      {points.folders.map(({ path, on, write, mayWrite }) => (
        <Row
          key={path}
          on={on}
          disabled={disabled}
          onSwitch={(next) => setFolder(path, { on: next })}
          choice={
            mayWrite && (
              <Choice
                label={`Access to ${path}`}
                value={write ? "change" : "read"}
                choices={[
                  { value: "read", label: "Read" },
                  { value: "change", label: "Change" },
                ]}
                disabled={disabled || !on}
                onPick={(next) => setFolder(path, { write: next === "change" })}
              />
            )
          }
        >
          {write ? "Read and change" : "Read"}{" "}
          <code className="block text-xs text-t2 [overflow-wrap:anywhere]">
            {path.replace(REORDERING, "")}
          </code>
        </Row>
      ))}
      {points.sudoMinutes !== null && (
        <Row
          on={points.sudo}
          disabled={disabled}
          onSwitch={(sudo) => onChange({ ...points, sudo })}
          choice={
            <Choice
              label="Time for sudo"
              value={points.sudoMinutes}
              choices={offered(SUDO_LENGTHS, points.sudoMinutes).map(length)}
              disabled={disabled || !points.sudo}
              onPick={(sudoMinutes) => onChange({ ...points, sudoMinutes })}
            />
          }
        >
          Administrator rights (sudo)
        </Row>
      )}
    </ul>
  );
}
