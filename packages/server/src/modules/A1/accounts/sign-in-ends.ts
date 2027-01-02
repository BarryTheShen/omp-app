import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { type SignInEnd, SignInWarned, signInEndsIn, signInWarning } from "@omp-app/contracts";
import { providerWord } from "@omp-app/contracts/chat-host";
import { z } from "zod";
import { writeFileAtomic } from "../fs";

/**
 * How long Claude lets a sign-in last that did not say its own end (omp before 19.8 kept none): omp's
 * `ANTHROPIC_OAUTH_GRANT_TTL_MS`.
 */
const CLAUDE_GRANT_MS = 30 * 24 * 60 * 60 * 1000;

const Kept = z.object({
  refreshExpires: z.number().optional(),
  authorizedAt: z.number().optional(),
  expires: z.number().optional(),
});

/** A stored sign-in or key, as omp's `agent.db` has it. */
export interface StoredCredential {
  readonly provider: string;
  readonly credential_type: string;
  readonly data: string;
}

/** What a stored sign-in says of its times; undefined for a key, and for one that cannot be read. */
function keptOf({ credential_type, data }: StoredCredential): z.infer<typeof Kept> | undefined {
  if (credential_type !== "oauth") return undefined;
  try {
    return Kept.parse(JSON.parse(data));
  } catch {
    return undefined;
  }
}

/**
 * When a stored sign-in ends, by omp's own rule (`formatReloginDeadline` in its `cli/usage-cli.ts`): when the provider
 * said it does, or, if later, when the access it gave last runs out. Undefined when nobody knows, and for a key.
 */
function endOf(stored: StoredCredential): number | undefined {
  const kept = keptOf(stored);
  if (kept === undefined) return undefined;
  const ends =
    kept.refreshExpires ??
    (stored.provider === "anthropic" && kept.authorizedAt !== undefined
      ? kept.authorizedAt + CLAUDE_GRANT_MS
      : undefined);
  return ends === undefined ? undefined : Math.max(ends, kept.expires ?? 0);
}

/** Each provider's end: the last of its sign-ins', and none when one of them, or a key, goes on. */
export function endsOf(stored: readonly StoredCredential[]): SignInEnd[] {
  const ends = new Map<string, number>();
  for (const each of stored) {
    const end = endOf(each) ?? Number.POSITIVE_INFINITY;
    ends.set(each.provider, Math.max(ends.get(each.provider) ?? 0, end));
  }
  return [...ends]
    .filter(([, endsAt]) => endsAt !== Number.POSITIVE_INFINITY)
    .map(([provider, endsAt]) => ({ provider, name: providerWord(provider), endsAt }));
}

/**
 * The sign-ins and keys omp's `agent.db` has now, without those that were ended; none without a file, or with one omp has
 * not signed in to yet. Throws while another program holds the file: it does not wait for it.
 */
function storedIn(dbPath: string): (StoredCredential & { readonly updated_at: number })[] {
  if (!existsSync(dbPath)) return [];
  const db = new Database(dbPath, { readonly: true });
  try {
    return db
      .query<StoredCredential & { readonly updated_at: number }, []>(
        "SELECT provider, credential_type, data, updated_at FROM auth_credentials WHERE disabled_cause IS NULL",
      )
      .all();
  } catch (error) {
    if (error instanceof Error && error.message.includes("no such table")) return [];
    throw error;
  } finally {
    db.close();
  }
}

/** When the sign-ins of omp's `agent.db` end. */
export const readSignInEnds = (dbPath: string): SignInEnd[] => endsOf(storedIn(dbPath));

/** When somebody last signed in to a provider (none given: to any), of the sign-ins and keys it still has; null for none. */
export function lastSignIn(dbPath: string, provider?: string): number | null {
  const times = storedIn(dbPath)
    .filter((each) => provider === undefined || each.provider === provider)
    // A sign-in's row is written again each time its access is renewed; the sign-in itself is `authorizedAt`.
    .map((each) => keptOf(each)?.authorizedAt ?? each.updated_at * 1000);
  return times.length === 0 ? null : Math.max(...times);
}

const LOOK_EVERY_MS = 10 * 60_000;

export interface SignInRemindersOptions {
  readonly file: string;
  readonly read: () => readonly SignInEnd[];
  readonly send: (message: {
    readonly title: string;
    readonly body: string;
    readonly path: string;
    readonly tag: string;
  }) => Promise<unknown>;
  readonly now?: () => number;
}

/**
 * Tells the person's devices, by a push, that a sign-in ends soon (`signInWarning`), each warning once over restarts:
 * what was told is kept in `file`.
 */
export class SignInReminders {
  readonly #options: SignInRemindersOptions;
  #told: Record<string, SignInWarned> = {};
  #timer: ReturnType<typeof setInterval> | undefined;

  private constructor(options: SignInRemindersOptions) {
    this.#options = options;
  }

  static async open(options: SignInRemindersOptions): Promise<SignInReminders> {
    const reminders = new SignInReminders(options);
    try {
      reminders.#told = z
        .record(z.string(), SignInWarned)
        .parse(JSON.parse(await readFile(options.file, "utf8")));
    } catch {
      // Nothing told yet, or a file it cannot read: at worst a warning comes twice.
    }
    return reminders;
  }

  /** Looks now and every ten minutes; `failed` hears of a look that could not read or tell. */
  start(failed: (error: unknown) => void): void {
    const look = (): void => void this.look().catch(failed);
    look();
    this.#timer = setInterval(look, LOOK_EVERY_MS);
    this.#timer.unref?.();
  }

  stop(): void {
    clearInterval(this.#timer);
  }

  async look(): Promise<void> {
    const now = (this.#options.now ?? Date.now)();
    for (const { provider, name, endsAt } of this.#options.read()) {
      const warning = signInWarning(endsAt, now, this.#told[provider]);
      if (warning === null) continue;
      await this.#options.send({
        title: `${name}'s sign-in expires ${signInEndsIn(endsAt, now)}`,
        body: `Its chats stop then. To sign in again, open one of them or Settings → Providers.`,
        path: "/",
        tag: `sign-in-ends-${provider}`,
      });
      this.#told = { ...this.#told, [provider]: warning };
      await writeFileAtomic(this.#options.file, `${JSON.stringify(this.#told)}\n`);
    }
  }
}
