import type { AppClient } from "@omp-app/client";
import {
  SIGN_INS_SECTION,
  type SignInEnd,
  SignInEnds,
  SignInWarned,
  signInEndsIn,
  signInWarning,
} from "@omp-app/contracts";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { lastSeen } from "../lastSeen";
import { useStatusSection } from "../status/useStatus";
import type { ChatStore } from "./store";
import { useLacks } from "./useLacks";

const NO_ENDS: readonly SignInEnd[] = [];
/** The words count days, then hours. */
const LOOK_AGAIN_MS = 10 * 60_000;

/** When the providers' sign-ins end, as the server says it; none on a server from before. */
export function useSignInEnds(client: AppClient): readonly SignInEnd[] {
  const { value } = useStatusSection<unknown>(client, "threads", SIGN_INS_SECTION);
  return useMemo(() => {
    const read = SignInEnds.safeParse(value);
    return read.success ? read.data : NO_ENDS;
  }, [value]);
}

type PutOff = Readonly<Record<string, SignInWarned>>;
const NOTHING: PutOff = {};
/** The warnings put off on this device, by provider: each chat of it stops showing one at once. */
const putOff = lastSeen<PutOff>("sign-ins-put-off", (stored) => {
  if (typeof stored !== "object" || stored === null) return undefined;
  const read = Object.entries(stored).map(
    ([provider, warned]) => [provider, SignInWarned.safeParse(warned)] as const,
  );
  return Object.fromEntries(
    read.flatMap(([provider, warned]) => (warned.success ? [[provider, warned.data]] : [])),
  );
});
let current: PutOff | null = null;
const listeners = new Set<() => void>();
const readPutOff = (): PutOff => {
  current ??= putOff.get() ?? NOTHING;
  return current;
};
const listen = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const keepPutOff = (provider: string, warned: SignInWarned): void => {
  current = { ...readPutOff(), [provider]: warned };
  putOff.set(current);
  for (const listener of listeners) listener();
};

export interface SignInSoon {
  /** What the provider is called: `Claude`. */
  readonly name: string;
  /** `in 3 days`. */
  readonly left: string;
  /** Says it again only as the end is a day off. */
  readonly later: () => void;
  /** Signed in again: the server has the new end some seconds later, and nothing is said until then. */
  readonly done: () => void;
}

/**
 * That the sign-in a chat's model needs (`provider`, omp's id) ends within days, so that it can be made again before the
 * chat stops; null while it does not, or was put off on this device (`signInWarning`). The server says the ends of omp's
 * sign-ins alone, so a chat of another program, which has sign-ins of its own, is told of none: made again in there, the
 * one that ends would end all the same, with its warning gone.
 */
export function useSignInSoon(
  chat: {
    readonly client: AppClient;
    readonly store: ChatStore;
    readonly harness: string | undefined;
  },
  provider: string | undefined,
): SignInSoon | null {
  // What it lacks changes as its open says which program it is.
  useLacks(chat);
  const ends = useSignInEnds(chat.client);
  const end =
    chat.harness === undefined ? ends.find((each) => each.provider === provider) : undefined;
  const given = useSyncExternalStore(listen, readPutOff, readPutOff);
  const [at, setAt] = useState(Date.now);
  const known = end !== undefined;
  useEffect(() => {
    if (!known) return;
    setAt(Date.now());
    const timer = setInterval(() => setAt(Date.now()), LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [known]);
  if (end === undefined) return null;
  const warning = signInWarning(end.endsAt, at, given[end.provider]);
  if (warning === null) return null;
  return {
    name: end.name,
    left: signInEndsIn(end.endsAt, at),
    later: () => keepPutOff(end.provider, warning),
    done: () => keepPutOff(end.provider, { ...warning, before: 0 }),
  };
}
