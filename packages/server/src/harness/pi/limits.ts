/**
 * How full the plans are that the person is signed in to here, printed as `omp usage --json` prints it: the server reads
 * both alike (`UsageLimitStoreService`). Each is asked with the token that the chats use, which is renewed as theirs is. A
 * key has no such limits, and a plan that gives none, or does not answer, is left out.
 */
import { modelsOf, type PiOptions } from "./session";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The server gives the whole program half a minute. */
const ANSWER_MS = 10_000;
/** A provider asked too often says to come back in a moment, or answers with a failure that has passed by then. */
const AGAIN_MS = 2_000;

interface Limit {
  readonly window: {
    readonly id: string;
    readonly label: string;
    readonly durationMs: number;
    readonly resetsAt?: number;
  };
  readonly amount: { readonly usedFraction: number };
}
interface Plan {
  readonly limits: readonly (Limit | null)[];
  /** Whose it is: the server tells by it whether omp is signed in to the same one. */
  readonly metadata: { readonly accountId?: string; readonly email?: string };
}

/** An answer, read as far as it says something: a part that is missing, or in another form, is not said. */
type Said = Readonly<Record<string, unknown>>;
const within = (value: unknown): Said =>
  typeof value === "object" && value !== null ? (value as Said) : {};
const number = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

/** null: the window has no share to say. */
function limit(
  id: string,
  label: string,
  durationMs: number,
  percent: unknown,
  resetsAt: number | undefined,
): Limit | null {
  const used = number(percent);
  if (used === undefined) return null;
  return {
    window: {
      id,
      label,
      durationMs,
      ...(resetsAt !== undefined && Number.isFinite(resetsAt) ? { resetsAt } : {}),
    },
    amount: { usedFraction: used / 100 },
  };
}

const named = (accountId: unknown, email: unknown): Plan["metadata"] => {
  const [id, address] = [text(accountId), text(email)];
  return {
    ...(id === undefined ? {} : { accountId: id }),
    ...(address === undefined ? {} : { email: address }),
  };
};

/** Where a provider is asked, and what its answers say. `ask` gives the answer under an address of its. */
interface Reader {
  readonly at: string;
  read(
    ask: (path: string, headers?: Readonly<Record<string, string>>) => Promise<Said>,
    token: string,
  ): Promise<Plan>;
}

const READERS: Readonly<Record<string, Reader>> = {
  anthropic: {
    at: "https://api.anthropic.com/api/oauth",
    async read(ask) {
      const headers = { "anthropic-beta": "oauth-2025-04-20" };
      const [usage, profile] = await Promise.all([
        ask("/usage", headers),
        // Without its name the plan still has its limits.
        ask("/profile", headers).catch((): Said => ({})),
      ]);
      const listed = (Array.isArray(usage.limits) ? usage.limits : []).map(within);
      const until = (at: unknown): number | undefined =>
        text(at) === undefined ? undefined : Date.parse(text(at) as string);
      /** Named by itself, or in the list of all by its kind. */
      const shared = (id: string, label: string, ms: number, name: string, kind: string) => {
        const { utilization, resets_at } = within(usage[name]);
        const inList = listed.find((each) => each.kind === kind);
        return number(utilization) === undefined && inList !== undefined
          ? limit(id, label, ms, inList.percent, until(inList.resets_at))
          : limit(id, label, ms, utilization, until(resets_at));
      };
      return {
        limits: [
          shared("5h", "5 Hour", 5 * HOUR, "five_hour", "session"),
          shared("7d", "7 Day", 7 * DAY, "seven_day", "weekly_all"),
          // One kind of model's own part of the week.
          ...listed
            .filter(({ kind }) => kind === "weekly_scoped")
            .map((each) => limit("7d", "7 Day", 7 * DAY, each.percent, until(each.resets_at))),
        ],
        metadata: named(within(profile.account).uuid, within(profile.account).email),
      };
    },
  },
  "openai-codex": {
    at: "https://chatgpt.com/backend-api",
    async read(ask, token) {
      const claims = within(
        JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString() || "{}"),
      );
      const accountId = text(within(claims["https://api.openai.com/auth"]).chatgpt_account_id);
      const { rate_limit } = await ask(
        "/wham/usage",
        accountId === undefined ? {} : { "ChatGPT-Account-Id": accountId },
      );
      const { primary_window, secondary_window } = within(rate_limit);
      return {
        limits: [primary_window, secondary_window].map(within).map((window) => {
          const ms = (number(window.limit_window_seconds) ?? 0) * 1_000;
          if (ms <= 0) return null;
          const [count, unit] =
            ms >= DAY
              ? [Math.round(ms / DAY), "day"]
              : [Math.max(1, Math.round(ms / HOUR)), "hour"];
          const resetsIn = number(window.reset_after_seconds);
          const resetsAt =
            (number(window.reset_at) ?? 0) * 1_000 ||
            (resetsIn === undefined ? undefined : Date.now() + resetsIn * 1_000);
          return limit(
            `${count}${unit[0]}`,
            `${count} ${unit}${count === 1 ? "" : "s"}`,
            ms,
            window.used_percent,
            resetsAt,
          );
        }),
        metadata: named(accountId, within(claims["https://api.openai.com/profile"]).email),
      };
    },
  },
};

/** Asks once more where it was too often, or the provider had a failure of its own. */
async function answer(address: string, headers: Readonly<Record<string, string>>): Promise<Said> {
  for (let last = false; ; last = true) {
    const response = await fetch(address, { headers, signal: AbortSignal.timeout(ANSWER_MS) });
    if (response.ok) return within(await response.json());
    await response.body?.cancel();
    if (last || (response.status !== 429 && response.status < 500))
      throw new Error(`answered ${response.status}`);
    await Bun.sleep(AGAIN_MS);
  }
}

/** The program's whole work when it is started with this instead of a chat (`LIMITS`). */
export async function printLimits(options: PiOptions): Promise<void> {
  const models = await modelsOf(options);
  const reports = await Promise.all(
    Object.entries(READERS).map(async ([provider, { at, read }]) => {
      if (!models.isUsingSubscription(provider)) return [];
      try {
        const token = (await models.getAuth(provider))?.auth.apiKey;
        if (token === undefined) return [];
        const base = options.plansAt?.[provider] ?? at;
        const { limits, metadata } = await read(
          (path, headers) => answer(base + path, { ...headers, authorization: `Bearer ${token}` }),
          token,
        );
        const said = limits.filter((each) => each !== null);
        return said.length === 0 ? [] : [{ provider, limits: said, metadata }];
      } catch (failure) {
        // Its reason alone: a failure's own words may hold what was sent.
        console.error(`${provider}: ${failure instanceof Error ? failure.name : "failed"}`);
        return [];
      }
    }),
  );
  await Bun.write(Bun.stdout, JSON.stringify({ reports: reports.flat() }));
}
