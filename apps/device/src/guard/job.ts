/**
 * A job: one chat on this computer, for a time, with its folders and maybe sudo, allowed with one password. This module
 * says what a job is, which folders fit together, and what the password dialog says of it; the guard does it
 * (`Guard.job`) and ends it. Jobs live in the guard's memory only, so nothing of one outlives the guard.
 */
import { brand } from "@omp-app/contracts/brand";
import { clockText, cutEnd, cutMiddle, lengthText, oneLine } from "./words";

/** The most folders one job may have: each is a line of its dialog, which has to fit a screen. */
export const JOB_FOLDERS_MAX = 6;

/** A folder that agents may use, as the guard checked it. */
export interface HeldFolder {
  /** Its real path. */
  readonly path: string;
  /** Its place below the person's home. */
  readonly place: string;
  readonly write: boolean;
}

export interface Job {
  /** The chat's id on its server. */
  readonly thread: string;
  /** The chat's name, one line. */
  readonly chat: string;
  readonly server: string | null;
  readonly startedAt: number;
  readonly until: number;
  readonly folders: readonly HeldFolder[];
  /** Set to null once sudo ended. */
  sudoUntil: number | null;
  /** The phone that allowed it last; null when it was allowed here, with the password. */
  readonly phone: string | null;
}

/** What a job's dialog is built from, all of it checked: compared again after the password. */
export interface JobPlan extends Omit<Job, "startedAt" | "phone"> {
  /** Access is off and goes on with this job. */
  readonly turnsOn: boolean;
  /** The other chats with access at that time. */
  readonly others: readonly string[];
  /** The folders agents use already, beside its own: all chats work as one account, so this one can use them too. */
  readonly already: readonly { readonly path: string; readonly write: boolean }[];
  /** Until when sudo is allowed already; null when it is not. */
  readonly sudoAlready: number | null;
  /** What the last access left to review, which the person says they did; empty when nothing was. */
  readonly reviewed: readonly string[];
}

/** Whether `inner` is `outer` or lies inside it. */
export const covers = (outer: string, inner: string): boolean =>
  inner === outer || inner.startsWith(`${outer}/`);

/** Whether these folders give `folder` already, with changes when it has them. */
export const within = (
  given: readonly { readonly path: string; readonly write: boolean }[],
  folder: { readonly path: string; readonly write: boolean },
): boolean => given.some((each) => covers(each.path, folder.path) && (each.write || !folder.write));

/**
 * The folders to mount for everyone who holds one: each path once, to be changed when one holder may change it, and none
 * inside another, so mount points never nest (what is inside is reached through the outer one).
 */
export function outermost(held: readonly HeldFolder[]): HeldFolder[] {
  const byPath = new Map<string, HeldFolder>();
  for (const each of held) {
    const known = byPath.get(each.path);
    byPath.set(
      each.path,
      known === undefined ? each : { ...each, write: each.write || known.write },
    );
  }
  const all = [...byPath.values()];
  return all.filter(
    (each) => !all.some((outer) => outer !== each && covers(outer.path, each.path)),
  );
}

/**
 * Why `wanted` cannot be given beside what others hold, or null: a folder that may be changed inside one that is only
 * read, or the other way round, would need one mount inside another.
 */
export function folderConflict(
  wanted: readonly HeldFolder[],
  held: readonly HeldFolder[],
): string | null {
  for (const folder of wanted)
    for (const other of [...held, ...wanted]) {
      if (other.path === folder.path) continue;
      if (folder.write && !other.write && covers(other.path, folder.path))
        return `~/${folder.place} is inside ~/${other.place}, which is shared read only. Ask for ~/${other.place} with changes`;
      if (!folder.write && other.write && covers(folder.path, other.path))
        return `~/${other.place}, inside ~/${folder.place}, is shared with changes: ask for ~/${folder.place} with changes, or for other folders inside it`;
    }
  return null;
}

/** A chat's name between quotes in a dialog: one line, no quote of its own that could end it early. */
export const named = (chat: string, most: number): string =>
  `“${cutEnd(
    oneLine(chat)
      .replace(/["“”„‟«»]/g, "'")
      .trim(),
    most,
  )}”`;

/** What every access with sudo leaves to review, before what was seen to have changed. */
export const SUDO_WAS_ALLOWED =
  "Sudo was allowed during this session. Commands run as root were not checked";

/**
 * What the last access left to review, as a dialog says it: a path is an agent's own text there and could hold a line
 * break, a control character or an endless name, so each entry is one clean line, cut, and the list ends after `count`.
 */
export function reviewText(review: readonly string[], count = 5): string {
  const shown = review
    .slice(0, count)
    .map((each) => cutEnd(oneLine(each), 100))
    .join("; ");
  return review.length > count ? `${shown}; and ${review.length - count} more` : shown;
}

/** What the person says, with their password, before anything is allowed again after sudo. */
export function reviewedText(review: readonly string[], count?: number): string {
  const changed = review.filter((each) => each !== SUDO_WAS_ALLOWED);
  const what = changed.length === 0 ? "" : `: ${reviewText(changed, count)}`;
  return `you confirm that you have reviewed this computer after agents had sudo access${what}.`;
}

/** What the password dialog says: every point the guard will do, a line each, sudo before the folders. */
export function jobText(plan: JobPlan, now: number): string {
  const where =
    plan.server === null
      ? `in ${brand.name}`
      : `on the ${brand.name} server ${cutMiddle(plan.server, 60)}`;
  const length = lengthText(Math.ceil((plan.until - now) / 60_000));
  const shared = plan.folders.length > 0 || plan.sudoUntil !== null;
  const names = plan.others.slice(0, 4).map((chat) => named(chat, 40));
  const more = plan.others.length - names.length;
  const folders = plan.already.length;
  const already = [
    ...(folders === 0 ? [] : [`${folders} folder${folders === 1 ? "" : "s"}`]),
    ...(plan.sudoAlready === null || plan.sudoAlready <= (plan.sudoUntil ?? 0)
      ? []
      : [`sudo until ${clockText(plan.sudoAlready)}`]),
  ];
  return [
    ...(plan.reviewed.length === 0 ? [] : [`By continuing, ${reviewedText(plan.reviewed, 2)}`]),
    `The chat ${named(plan.chat, 60)} ${where} will be able to do the following on this computer until ${clockText(plan.until)} (${length}):`,
    `• Run commands as the agent account${plan.turnsOn ? " (turns agent access on)" : ""}`,
    ...(plan.sudoUntil === null
      ? []
      : [`• Run commands as administrator (sudo) until ${clockText(plan.sudoUntil)}`]),
    ...plan.folders.map(
      (folder) =>
        `• ${folder.write ? "Read and change" : "Read"} ${cutMiddle(oneLine(`~/${folder.place}`), 72)}`,
    ),
    ...(already.length === 0
      ? []
      : [`• Use what is already shared with agents: ${already.join(", ")}`]),
    ...(names.length === 0
      ? []
      : [
          `Other chats with access${shared ? ", which can use the same folders and sudo" : ""}: ${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}`,
        ]),
  ].join("\n");
}
