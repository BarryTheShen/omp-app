/** Signing in to a provider of pi's from the app, out again, and what a chat says that needs one. */
import { afterEach, expect } from "bun:test";
import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { noModelOf, signedOutOf } from "@omp-app/contracts/chat-host";
import { signedInTimes } from "../../src/harness/pi/signed-in";
import { endAll, entriesOf, HOME, place, test, until } from "./rig";

const AUTH = join(HOME, ".pi/agent/auth.json");
const providers: { stop: (now: boolean) => unknown }[] = [];
afterEach(async () => {
  await endAll();
  for (const provider of providers.splice(0)) await provider.stop(true);
  await rm(join(HOME, ".pi"), { recursive: true, force: true });
});

/** A provider with accounts: a page, codes, and tokens that it renews once each. */
function provider(lifeMs: number) {
  const asked: string[] = [];
  let given = 0;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const { searchParams, pathname } = new URL(request.url);
      asked.push(`${pathname}${searchParams.size > 0 ? `?${searchParams}` : ""}`);
      await Bun.sleep(100);
      given += 1;
      return Response.json({
        access: `token-${given}`,
        refresh: `renew-${given}`,
        expires: Date.now() + lifeMs,
      });
    },
  });
  providers.push(server);
  return { url: `http://127.0.0.1:${server.port}`, asked };
}

test("a chat without a sign-in says so, a sign-in from the app answers it, and signing out ends it", async () => {
  const accounts = provider(3_600_000);
  const at = await place(({ token }) => ({ text: `for ${token}` }));
  const chat = await at.start({ signIn: accounts.url });
  await chat.ask("set_model", { provider: "fake", modelId: "m" }).catch(() => undefined);
  await chat.say("hello");
  const { errorMessage } = (await entriesOf(chat.file)).at(-1).message;
  expect(errorMessage).toStartWith("No model is set up yet.");
  expect(at.model.asked.length).toBe(0);
  const listed = await chat.ask("get_login_providers", {});
  expect(listed.providers).toContainEqual({
    id: "fake",
    name: "Made up account",
    available: true,
    authenticated: false,
  });

  // The page opens, and what it ends on is pasted.
  chat.client.onRequest(async ({ method, params }) => {
    expect(method).toBe("ui.input");
    expect(params).toMatchObject({
      title: "Paste the code",
      signIn: { url: `${accounts.url}/page` },
    });
    return { value: "abc" };
  });
  expect(await chat.ask("login", { providerId: "fake" })).toEqual({
    providerId: "fake",
    cancelled: false,
  });
  expect(chat.events).toContainEqual(
    expect.objectContaining({ type: "ui_open_url", url: `${accounts.url}/page` }),
  );
  expect(accounts.asked).toEqual(["/token?code=abc"]);
  expect((await stat(AUTH)).mode & 0o777).toBe(0o600);
  expect((await signedInTimes(at.chats)).fake).toBeGreaterThan(Date.now() - 5_000);
  await chat.say("/retry");
  expect((await entriesOf(chat.file)).at(-1).message.content[0].text).toBe("for token-1");
  expect(at.model.asked.at(-1)?.lines).toEqual(["system", "user hello"]);
  expect(await chat.ask("get_provider_accounts", { providerId: "fake" })).toMatchObject({
    accounts: [{ label: "Made up", kind: "oauth" }],
  });
  expect(await chat.ask("logout_account", { providerId: "fake", credentialId: 1 })).toMatchObject({
    removed: true,
    accounts: [],
  });
  await chat.say("and now");
  const refused = (await entriesOf(chat.file)).at(-1).message;
  expect(signedOutOf(refused.errorMessage)).toMatchObject({
    title: "Made up account is signed out",
  });
  expect(at.model.asked.length).toBe(1);
  expect(await Bun.file(AUTH).json()).toEqual({});
});

test("a key signs in too: asked for as a secret, told nowhere, and each open chat has its models", async () => {
  const key = "made-up-key-123";
  const at = await place(({ token }) => ({ text: token === key ? "in" : "out" }));
  const given = { signIn: "http://127.0.0.1:1", also: ["groq"] };
  const [chat, other] = await Promise.all([at.start(given), at.start(given)]);
  const saysNone = ({ events }: typeof chat) =>
    events.filter((event) => event.type === "notice" && noModelOf(event.message) !== null).length;
  await until(() => saysNone(chat) === 1 && saysNone(other) === 1);
  expect((await chat.ask("get_login_providers", {})).providers).toContainEqual({
    id: "groq",
    name: "Groq",
    available: true,
    authenticated: false,
  });

  let typed = "!touch made-by-a-key";
  chat.client.onRequest(async ({ method, params }) => {
    expect(method).toBe("ui.input");
    expect(params).toMatchObject({ secret: true });
    return { value: typed };
  });
  const signIn = () => chat.ask("login", { providerId: "groq" });
  // pi would run it, in every chat from then on.
  await expect(signIn()).rejects.toThrow("exclamation mark");
  typed = " ";
  await expect(signIn()).rejects.toThrow("No key was entered.");
  typed = ` ${key}\n`;
  expect(await signIn()).toEqual({ providerId: "groq", cancelled: false });
  for (const each of [chat, other]) {
    await until(() => each.events.some(({ type }) => type === "model_changed"));
    expect((await each.ask("get_state", {})).model?.provider).toBe("groq");
    await each.say("hello");
    expect((await entriesOf(each.file)).at(-1).message.content[0].text).toBe("in");
    expect(JSON.stringify(each.events)).not.toContain(key);
    expect(await Bun.file(each.file).text()).not.toContain(key);
  }
  expect((await chat.ask("get_provider_accounts", { providerId: "groq" })).accounts).toMatchObject([
    { label: "Groq", detail: "Signed in with a key", kind: "api_key" },
  ]);
});

test("a chat that ends takes a sign-in with it that waits for its provider", async () => {
  let asked = false;
  const silent = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: () => {
      asked = true;
      return new Promise<Response>(() => undefined);
    },
  });
  providers.push(silent);
  const at = await place(() => ({ text: "ok" }));
  const chat = await at.start({ signIn: `http://127.0.0.1:${silent.port}` });
  chat.client.onRequest(async () => ({ value: "abc" }));
  void chat.ask("login", { providerId: "fake" }).catch(() => undefined);
  await until(() => asked);
  expect(await chat.end()).toBe(0);
});

test("a job goes on over a message for which nobody was signed in, and its end wakes the chat", async () => {
  const accounts = provider(3_600_000);
  const signIn = () =>
    Bun.write(
      AUTH,
      JSON.stringify({
        fake: { type: "oauth", access: "a", refresh: "r", expires: Date.now() + 3_600_000 },
      }),
    );
  await signIn();
  const command = "until [ -e rain ]; do sleep 0.05; done; echo wet";
  const at = await place(({ lines }) =>
    lines.at(-1) === "user go"
      ? { calls: [{ name: "bg_run", args: { name: "Wait for the rain", command } }] }
      : { text: "done" },
  );
  const chat = await at.start({ signIn: accounts.url, plugins: ["background"] });
  const told = () => chat.events.filter(({ type }) => type === "prompt_result").length;
  const say = async (text: string): Promise<void> => {
    const before = told();
    await chat.ask("prompt", { text });
    await until(() => told() > before);
  };
  await say("go");
  await rm(AUTH);
  await say("are you there");
  expect(signedOutOf((await entriesOf(chat.file)).at(-1).message.errorMessage)).not.toBeNull();
  await signIn();
  await say("/retry");
  expect(at.model.asked.at(-1)?.lines.at(-1)).toBe("user are you there");
  const { jobs } = await chat.ask("get_jobs", {});
  expect(jobs?.running.map(({ label }) => label)).toEqual(["Wait for the rain"]);
  await Bun.write(join(at.folder, "rain"), "");
  await chat.settled();
  expect(at.model.asked.at(-1)?.lines.at(-1)).toContain("completed");
});

test("a sign-in is stopped by its question, or from outside", async () => {
  const accounts = provider(3_600_000);
  const at = await place(() => ({ text: "ok" }));
  const chat = await at.start({ signIn: accounts.url });
  let answers = true;
  chat.client.onRequest(() =>
    answers ? Promise.resolve({ cancelled: true }) : new Promise(() => undefined),
  );
  expect(await chat.ask("login", { providerId: "fake" })).toMatchObject({ cancelled: true });
  answers = false;
  const second = chat.ask("login", { providerId: "fake" });
  await until(() => chat.events.filter(({ type }) => type === "ui_open_url").length === 2);
  expect(await chat.ask("cancel_sign_in", {})).toEqual({ cancelled: true });
  expect(await second).toMatchObject({ cancelled: true });
  expect(accounts.asked).toEqual([]);
});

test("two chats whose token runs out at the same time renew it once", async () => {
  const accounts = provider(3_600_000);
  const at = await place(({ token }) => ({ text: `for ${token}` }));
  await Bun.write(
    AUTH,
    JSON.stringify({
      fake: { type: "oauth", access: "old", refresh: "renew-0", expires: Date.now() - 1 },
    }),
  );
  const given = { signIn: accounts.url };
  const chats = await Promise.all([at.start(given), at.start(given)]);
  await Promise.all(chats.map((chat) => chat.say("hello")));
  expect(accounts.asked).toEqual(["/token?refresh=renew-0"]);
  expect(at.model.asked.map(({ token }) => token)).toEqual(["token-1", "token-1"]);
});

test("the real providers' sign-ins begin outside pi's terminal: each gives its page or its code", async () => {
  const at = await place(() => ({ text: "ok" }));
  const chat = await at.start();
  const asked: string[] = [];
  chat.client.onRequest(async ({ method, params }) => {
    asked.push(`${method} ${JSON.stringify(params).slice(0, 200)}`);
    if (method === "ui.select") {
      const [first] = (params as { options: readonly string[] }).options;
      return { value: first };
    }
    if (JSON.stringify(params).includes("blank for github.com")) return { value: "" };
    return new Promise(() => undefined);
  });
  const begun = {
    anthropic: [/^https:\/\/claude\.ai\/oauth\/authorize\?/, "http://localhost:53692/callback"],
    "openai-codex": [/^https:\/\/auth\.openai\.com\/oauth\/authorize\?/, "http://localhost:1455/"],
    openai: [/^https:\/\/auth\.openai\.com\/api\/accounts\/authorize\?/, "http://127.0.0.1:1455/"],
    // Asked which GitHub it is; its code comes from the network, which there is none of here.
    "github-copilot": [/^$/, "company.ghe.com"],
  } as const;
  for (const [providerId, [page, question]] of Object.entries(begun)) {
    const before = chat.events.length;
    const done = chat.ask("login", { providerId }).then(
      ({ cancelled }) => cancelled,
      (error: Error) => error.message,
    );
    await Promise.race([done, Bun.sleep(1_500)]);
    await chat.ask("cancel_sign_in", {});
    const pages = chat.events
      .slice(before)
      .flatMap((event) => (event.type === "ui_open_url" ? [event.url] : []));
    expect(pages.join()).toMatch(page);
    expect(asked.splice(0).join()).toContain(question);
    expect(await done).toEqual(
      providerId === "github-copilot" ? expect.stringContaining("github.com") : true,
    );
  }
}, 20_000);
