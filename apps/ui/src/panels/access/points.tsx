/** The points of a job: its time, its folders and sudo, as a request asks for them and as the person allows them. */
import type { AccessAsk, AccessJob } from "@omp-app/contracts";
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

/** A chat's running job on a computer. */
export type Job = Pick<AccessJob, "threadId" | "until" | "sudoUntil" | "folders">;

interface FolderPoint {
  readonly path: string;
  readonly on: boolean;
  /** Its files may be changed. */
  readonly write: boolean;
  /** Changing them may be chosen: a request to read is not made one to change. */
  readonly mayWrite: boolean;
}

export interface Points {
  readonly minutes: number;
  readonly folders: readonly FolderPoint[];
  readonly sudo: boolean;
  /** Null: sudo was not asked for, and is not offered. */
  readonly sudoMinutes: number | null;
}

export const pointsOf = ({
  minutes,
  folders,
  sudoMinutes,
}: Pick<AccessAsk, "minutes" | "folders" | "sudoMinutes">): Points => ({
  minutes,
  folders: folders.map(({ path, write }) => ({ path, write, mayWrite: write, on: true })),
  sudo: sudoMinutes !== null,
  sudoMinutes,
});

/** What the window is asked for: only the points that are selected. */
export const jobArgs = ({ minutes, folders, sudo, sudoMinutes }: Points) => ({
  minutes,
  folders: folders.filter(({ on }) => on).map(({ path, write }) => ({ path, write })),
  sudoMinutes: sudo ? sudoMinutes : null,
});

const covers = (outer: string, inner: string): boolean =>
  inner === outer || inner.startsWith(`${outer}/`);

/**
 * What agents use already beside a chat's own points: every chat works as one account, so this one can use it too. The
 * computer's password dialog says the same. Null when there is nothing.
 */
export function alreadyShared(
  own: Points,
  others: {
    /** The folders shared with agents and those of other chats' jobs, as full paths. */
    readonly folders: readonly string[];
    readonly sudoUntil: string | null;
    readonly home: string | undefined;
  },
  now: number = Date.now(),
): { readonly folders: number; readonly sudoUntil: string | null } | null {
  const mine = own.folders.flatMap(({ path, on }) =>
    !on ? [] : [path.startsWith("~/") ? `${others.home ?? "~"}${path.slice(1)}` : path],
  );
  const all = [...new Set(others.folders)];
  const left = all.filter(
    (path) =>
      !all.some((outer) => outer !== path && covers(outer, path)) &&
      !mine.some((outer) => covers(outer, path)),
  );
  const ownSudo = own.sudo ? now + (own.sudoMinutes ?? 0) * 60_000 : 0;
  const sudoUntil =
    others.sudoUntil !== null && Date.parse(others.sudoUntil) > ownSudo ? others.sudoUntil : null;
  return left.length === 0 && sudoUntil === null ? null : { folders: left.length, sudoUntil };
}

/** A folder as the person knows it: below their home with `~/`, which its place on the computer tells. */
export function folderName({ path, at }: AccessJob["folders"][number]): string {
  const [real, mounted] = [path.split("/"), at.split("/")];
  let same = 0;
  while (same < real.length && real.at(-1 - same) === mounted.at(-1 - same)) same += 1;
  return same === 0 || same === real.length ? path : `~/${real.slice(-same).join("/")}`;
}

/** The lengths offered, with the one that was asked for among them. */
const offered = (lengths: readonly number[], asked: number): readonly number[] =>
  [...new Set([...lengths, asked])].sort((a, b) => a - b);

export const JOB_LENGTHS = [30, 60, 120, 240, 480] as const;
export const SUDO_LENGTHS = [5, 15, 30] as const;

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
          <code className="block text-xs text-t2 [overflow-wrap:anywhere]">{path}</code>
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
