/** What a chat says as its provider refuses it: each provider's own answer, in the sentences the app reads. */
import { afterEach, expect } from "bun:test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { type ChatEvent, signedOutOf, waitOf } from "@omp-app/contracts/chat-host";
import { isSummary, type Reply } from "./model";
import { endAll, entriesOf, type Given, HOME, place, test, until } from "./rig";

const AUTH = join(HOME, ".pi/agent/auth.json");
afterEach(async () => {
  await endAll();
  await rm(join(HOME, ".pi"), { recursive: true, force: true });
});

const HOUR = 3_600;
const signedIn = { type: "oauth", refresh: "renew", expires: Date.now() + 24 * HOUR * 1_000 };
const part = (of: object): string => Buffer.from(JSON.stringify(of)).toString("base64url");
const token = `${part({})}.${part({ "https://api.openai.com/auth": { chatgpt_account_id: "me" } })}.x`;
const ACCOUNTS = {
  anthropic: { ...signedIn, access: "sk-ant-oat01-x" },
  "openai-codex": { ...signedIn, access: token, accountId: "me" },
  google: { type: "api_key", key: "k" },
  openrouter: { type: "api_key", key: "k" },
};
type Provider = keyof typeof ACCOUNTS;

/** What a chat last answered. */
const lastSaid = async (file: string): Promise<string> =>
  (await entriesOf(file)).findLast(({ message }) => message?.role === "assistant").message
    .errorMessage;

/** What each of pi's own providers makes of a refusal: a chat of its first model, asked once for each. */
async function refusedBy(provider: Provider, given: Given = {}) {
  let answer: Reply = {};
  const at = await place(() => answer);
  await Bun.write(AUTH, JSON.stringify(ACCOUNTS));
  const chat = await at.start({
    also: Object.keys(ACCOUNTS),
    settings: { retry: { baseDelayMs: 1 }, ...given.settings },
  });
  const { models } = await chat.ask("get_model_menu", {});
  const model = models.find((each) => each.provider === provider);
  if (model === undefined) throw new Error(`no model of ${provider}`);
  await chat.ask("set_model", model);
  return {
    chat,
    model,
    /** Says something, is refused with this, and gives what the chat says, how often it asked, and what it told. */
    with: async (refusal: Reply) => {
      answer = refusal;
      const [asked, told] = [at.model.asked.length, chat.events.length];
      await chat.say("hello");
      return {
        said: await lastSaid(chat.file),
        times: at.model.asked.length - asked,
        events: chat.events.slice(told) as ChatEvent[],
      };
    },
  };
}

const anthropics = (type: string, message: string): object => ({
  type: "error",
  error: { type, message },
});

test("a limit that is used up is said with the time it opens again, and pi asks no more", async () => {
  const at = Math.floor(Date.now() / 1_000) + 3 * HOUR;
  const RATE = "This request would exceed your account's rate limit. Please try again later.";
  const cases: readonly [Provider, name: string, hours: number, Reply, Given?][] = [
    [
      "anthropic",
      "Claude",
      3,
      {
        status: 429,
        headers: {
          "retry-after": String(3 * HOUR),
          "anthropic-ratelimit-unified-status": "rejected",
          "anthropic-ratelimit-unified-reset": String(at),
        },
        body: anthropics("rate_limit_error", RATE),
      },
    ],
    [
      "openai-codex",
      "ChatGPT",
      2,
      {
        event: {
          type: "error",
          status: 429,
          error: {
            type: "usage_limit_reached",
            message: "The usage limit has been reached",
            plan_type: "pro",
            resets_in_seconds: 2 * HOUR,
          },
        },
      },
    ],
    [
      "openai-codex",
      "ChatGPT",
      3,
      {
        status: 429,
        body: { error: { type: "usage_limit_reached", message: "It is reached", resets_at: at } },
      },
      { settings: { transport: "sse" } },
    ],
    [
      "google",
      "Google",
      18,
      {
        status: 429,
        body: {
          error: {
            code: 429,
            message: "You exceeded your current quota. Please retry in 18h0m2.5s.",
            status: "RESOURCE_EXHAUSTED",
          },
        },
      },
    ],
    [
      "openrouter",
      "OpenRouter",
      3,
      {
        status: 429,
        body: {
          error: {
            message: "Rate limit exceeded: free-models-per-day.",
            code: 429,
            metadata: { headers: { "X-RateLimit-Reset": String(at * 1_000) } },
          },
        },
      },
    ],
  ];
  for (const [provider, name, hours, refusal, given] of cases) {
    const { said, times, events } = await (await refusedBy(provider, given)).with(refusal);
    expect(said).toStartWith(`The limit of your ${name} account is used up. It opens again on `);
    expect((waitOf(said) ?? 0) / (HOUR * 1_000)).toBeCloseTo(hours, 1);
    expect(times).toBe(1);
    expect(events.filter(({ type }) => type === "auto_retry_start")).toEqual([]);
    await endAll();
  }
}, 60_000);

test("after a short wait pi asks again by itself, which is told as omp's own tries are", async () => {
  const claude = await refusedBy("anthropic");
  const { said, times, events } = await claude.with({
    status: 429,
    headers: { "retry-after": "20" },
    body: anthropics("rate_limit_error", "Slow down."),
  });
  expect(said).toContain("Slow down.");
  expect(waitOf(said)).toBe(20_000);
  expect(times).toBe(4);
  const tries = events.filter(({ type }) => type.startsWith("auto_retry"));
  const starts = [1, 2, 3].map((attempt) =>
    expect.objectContaining({
      type: "auto_retry_start",
      attempt,
      maxAttempts: 3,
      delayMs: expect.any(Number),
      errorMessage: said,
    }),
  );
  expect(tries).toEqual([
    ...starts,
    expect.objectContaining({ type: "auto_retry_end", success: false, attempt: 3 }),
  ]);
});

test("a sign-in the provider takes no longer is said as signed out, until somebody signs in again", async () => {
  const cases: readonly [Provider, name: string, Reply][] = [
    [
      "anthropic",
      "Claude",
      { status: 401, body: anthropics("authentication_error", "OAuth token has been revoked.") },
    ],
    [
      "openai-codex",
      "ChatGPT",
      {
        event: {
          type: "error",
          status: 401,
          error: {
            code: "token_invalidated",
            message: "Your authentication token has been invalidated. Please try signing in again.",
          },
        },
      },
    ],
  ];
  for (const [provider, name, refusal] of cases) {
    const refused = await refusedBy(provider);
    const { said, times } = await refused.with(refusal);
    expect(signedOutOf(said)).toMatchObject({ name });
    expect(times).toBe(1);
    const authenticated = async () =>
      (await refused.chat.ask("get_login_providers", {})).providers.find(
        ({ id }) => id === provider,
      )?.authenticated;
    expect(await authenticated()).toBeFalse();
    const again = { ...ACCOUNTS, [provider]: { ...ACCOUNTS[provider], refresh: "another" } };
    await Bun.write(AUTH, JSON.stringify(again));
    expect(await authenticated()).toBeTrue();
    await endAll();
  }
  // Nobody can sign in to a key again: what the provider says of it stays.
  const { said } = await (await refusedBy("openrouter")).with({
    status: 401,
    body: { error: { message: "User not found.", code: 401 } },
  });
  expect(said).toBe("401 User not found.");
}, 30_000);

test("any other refusal is said in the provider's words and not in its JSON, and pi asks again as before", async () => {
  const refused = await refusedBy("anthropic");
  const busy = await refused.with({ status: 529, body: anthropics("overloaded_error", "Busy") });
  expect(busy.said).toBe("529 Busy (overloaded_error)");
  expect(busy.times).toBe(4);
  // pi knows this one by its JSON alone, and stays with it.
  const own = await refused.with({ status: 400, body: anthropics("api_error", "Not now") });
  expect(own.said).toContain('"type":"api_error"');
  expect(own.times).toBe(4);
}, 30_000);

test("a token that is not renewed says signed out where the renewal was refused, and not where the provider was down", async () => {
  const at = await place(() => ({ text: "ok" }));
  let answer = new Response();
  const accounts = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => answer.clone() as Response,
  });
  const old = { ...signedIn, access: "old", expires: Date.now() - 1 };
  await Bun.write(AUTH, JSON.stringify({ fake: old }));
  const chat = await at.start({
    signIn: `http://127.0.0.1:${accounts.port}`,
    settings: { retry: { baseDelayMs: 1 } },
  });
  const says = async (): Promise<string> => {
    await chat.say("hello");
    return lastSaid(chat.file);
  };
  answer = new Response("busy", { status: 503 });
  expect(signedOutOf(await says())).toBeNull();
  answer = Response.json({ error: "invalid_grant" }, { status: 400 });
  expect(signedOutOf(await says())).toMatchObject({ name: "Made up account" });
  expect(at.model.asked).toEqual([]);
  await accounts.stop(true);
});

test("a model the provider has no more is named, and so is one the chat is too long for", async () => {
  const cases: readonly [Provider, gone: Reply, long: Reply, Given?][] = [
    [
      "anthropic",
      { status: 404, body: anthropics("not_found_error", "model: claude-x") },
      {
        status: 400,
        body: anthropics(
          "invalid_request_error",
          "prompt is too long: 213462 tokens > 200000 maximum",
        ),
      },
    ],
    [
      "openai-codex",
      {
        status: 400,
        body: { detail: "The 'x' model is not supported when using Codex with a ChatGPT account." },
      },
      {
        status: 400,
        body: {
          error: {
            code: "context_length_exceeded",
            message: "Your input exceeds the context window of this model.",
          },
        },
      },
      { settings: { transport: "sse" } },
    ],
    [
      "google",
      {
        status: 404,
        body: {
          error: {
            code: 404,
            message: "models/x is not found for API version v1beta.",
            status: "NOT_FOUND",
          },
        },
      },
      {
        status: 400,
        body: {
          error: {
            code: 400,
            message:
              "The input token count (1196265) exceeds the maximum number of tokens allowed (1048575).",
            status: "INVALID_ARGUMENT",
          },
        },
      },
    ],
    [
      "openrouter",
      { status: 400, body: { error: { message: "x/y is not a valid model ID", code: 400 } } },
      {
        status: 400,
        body: {
          error: {
            message:
              "This endpoint's maximum context length is 200000 tokens. However, you requested about 300000 tokens.",
            code: 400,
          },
        },
      },
    ],
  ];
  for (const [provider, gone, long, given] of cases) {
    const refused = await refusedBy(provider, given);
    const { modelId, name } = refused.model;
    expect((await refused.with(gone)).said).toBe(
      `This chat used ${provider}/${modelId}, which is no longer available. Select another model to continue.`,
    );
    const { said } = await refused.with(long);
    expect(said).toMatch(
      /^This chat is too long for .+: it exceeds the context window of [\d,]+ tokens\.$/,
    );
    expect(said).toContain(name ?? "");
    await endAll();
  }
}, 60_000);

test("a chat that is too long is summed up by pi and answered, and says so where that does not help", async () => {
  const LONG = "Your input exceeds the context window of this model.";
  let helps = true;
  const at = await place(({ lines }) => {
    if (isSummary(lines)) return { text: "in short" };
    if (lines.at(-1) === "user hello") return { text: "ok" };
    return helps && lines.join().includes("in short")
      ? { text: "done" }
      : { status: 400, text: LONG };
  });
  const chat = await at.start({ settings: { compaction: { keepRecentTokens: 1 } } });
  await chat.say("hello");
  await chat.say("go on");
  expect((await entriesOf(chat.file)).at(-1).message.content[0].text).toBe("done");
  helps = false;
  await chat.say("go on");
  expect(await lastSaid(chat.file)).toStartWith("This chat is too long for Made up: ");
  expect(chat.events).toContainEqual(
    expect.objectContaining({
      type: "notice",
      message: expect.stringContaining("too long for its model, even with a summary"),
    }),
  );
});

test("a chat goes on with its own model alone: not with another provider's while its own is signed out, nor for one that is gone", async () => {
  const at = await place(() => ({ text: "ok" }));
  const accounts = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const signIn = `http://127.0.0.1:${accounts.port}`;
  const fake = { ...signedIn, access: "good" };
  const others = { google: ACCOUNTS.google };
  const also = ["google"];
  await Bun.write(AUTH, JSON.stringify({ fake, ...others }));
  const first = await at.start({ signIn, also });
  await first.ask("set_model", { provider: "fake", modelId: "other" });
  await first.say("hello");
  await first.end();

  await Bun.write(AUTH, JSON.stringify(others));
  const out = await at.start({ signIn, also }, first.file);
  expect((await out.ask("get_state", {})).model).toMatchObject({ provider: "fake", id: "other" });
  await out.say("and now");
  expect(signedOutOf(await lastSaid(out.file))).toMatchObject({ name: "Made up account" });
  await out.end();

  await Bun.write(AUTH, JSON.stringify({ fake, ...others }));
  const without = await at.start({ signIn, also, has: ["m"] }, first.file);
  expect((await without.ask("get_state", {})).model).toBeUndefined();
  await without.say("and now");
  expect(await lastSaid(without.file)).toStartWith(
    "This chat used fake/other, which is no longer available",
  );
  expect(at.model.asked.length).toBe(1);
  // Another one chosen, it goes on.
  await without.ask("set_model", { provider: "fake", modelId: "m" });
  await without.say("/retry");
  await until(() => at.model.asked.length === 2);
  expect(at.model.asked.at(-1)?.body.model).toBe("m");
  await accounts.stop(true);
}, 30_000);
