/** The points of a job: its time, its folders and sudo, as a request asks for them and as the person allows them. */
import type { AccessAsk, AccessJob } from "@omp-app/contracts";
import { longLength } from "../../lengths";

/** A chat's running job on a computer. */
export type Job = Pick<AccessJob, "threadId" | "until" | "sudoUntil" | "folders">;

export interface FolderPoint {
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

export const JOB_LENGTHS = [30, 60, 120, 240, 480] as const;
export const SUDO_LENGTHS = [5, 15, 30] as const;

/** The lengths offered, in minutes, with the one that was asked for among them. */
export const lengthChoices = (
  lengths: readonly number[],
  asked: number,
): readonly { readonly value: number; readonly label: string }[] =>
  [...new Set([...lengths, asked])]
    .sort((a, b) => a - b)
    .map((minutes) => ({ value: minutes, label: longLength(minutes * 60_000) }));
