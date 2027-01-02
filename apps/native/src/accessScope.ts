/**
 * What allowing a chat's request on this device comes to, as the computer's own dialog says it: beside what it asks for,
 * the chat keeps what it was given there before, and it can use what other chats and lasting shares hold, as all agents
 * work there as one account. All of it is shown, and signed with the rest (`access-phone.ts` of the contracts).
 */
import {
  ACCESS_JOB_LIMITS,
  type AccessAsk,
  type AccessWork,
  type PhoneFolder,
} from "@omp-app/contracts";
import { jobArgs, type Points } from "../../ui/src/panels/access/points";

export interface Scope {
  /** The folders the chat was given before, as full paths. */
  readonly kept: readonly PhoneFolder[];
  /** The least minutes: its access is not made shorter here. 0 without any. */
  readonly least: number;
  /** The folders that agents use there already, beside the chat's own. */
  readonly shared: readonly PhoneFolder[];
  /** The other chats with access. */
  readonly others: readonly string[];
}

const covers = (outer: string, inner: string): boolean =>
  inner === outer || inner.startsWith(`${outer}/`);

/** Each folder once, to be changed when one holder may, and none that lies inside another. */
function outermost(folders: readonly PhoneFolder[]): PhoneFolder[] {
  const byPath = new Map<string, boolean>();
  for (const { path, write } of folders) byPath.set(path, write || byPath.get(path) === true);
  const all = [...byPath].map(([path, write]) => ({ path, write }));
  return all.filter(
    ({ path }) => !all.some((each) => each.path !== path && covers(each.path, path)),
  );
}

export function scopeOf(work: AccessWork, ask: AccessAsk, now: number = Date.now()): Scope {
  const jobs = work.jobs.filter(({ machineId }) => machineId === ask.machineId);
  const own = jobs.find(({ threadId }) => threadId === ask.threadId);
  const others = jobs.filter(({ threadId }) => threadId !== ask.threadId);
  const lasting = work.phones.find(({ machineId }) => machineId === ask.machineId)?.shared ?? [];
  const kept = outermost(own?.folders ?? []);
  // Whole minutes, and one more: the computer's clock and this one's may differ a little.
  const left = own === undefined ? 0 : Math.ceil((Date.parse(own.until) - now) / 60_000) + 1;
  return {
    kept,
    least: Math.min(ACCESS_JOB_LIMITS.minutes, Math.max(0, left)),
    shared: outermost([...lasting, ...others.flatMap(({ folders }) => folders)]).filter(
      ({ path }) => !kept.some((each) => covers(each.path, path)),
    ),
    others: others.map(({ chat }) => chat),
  };
}

/** What is signed: the points as they were chosen, with all that comes with them. */
export const signedParts = (points: Points, { kept, least, shared }: Scope) => {
  const { minutes, folders } = jobArgs(points);
  return { minutes: Math.max(minutes, least), folders: [...kept, ...folders], shared: [...shared] };
};
