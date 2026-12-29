/**
 * A saved chat whose model's provider nobody is signed in to: it opens on its own model and says so, a message says what
 * to do, and after a sign-in the next one runs, in the same chat host. Runs from source and compiled
 * (`sdk-chat-host-harness.ts`).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { signedOutWords } from "@omp-app/contracts/chat-host";
import {
  type ChatFolders,
  chatHostChats,
  lastReply,
  PROGRAMS,
  realTest,
} from "./sdk-chat-host-harness";

/** The sign-in of `signed-out`, a provider of `models.yml` that answers as the fake one does. */
const EXTENSION = `
export default function (pi) {
  pi.registerProvider("signed-out", {
    oauth: {
      name: "Signed Out",
      async login(callbacks) {
        callbacks.onAuth({ url: "https://login.example.invalid/authorize" });
        return await callbacks.onPrompt({ message: "Paste the code" });
      },
    },
  });
}
`;

const at = new Date("2026-12-24T10:00:00Z").toISOString();
const entry = (id: string, parentId: string | null, rest: object) =>
  JSON.stringify({ id, parentId, timestamp: at, ...rest });

/** A chat of one question and answer on `model`, with the provider `signed-out` beside the fake one. */
const savedOn =
  (model: string, name = "saved") =>
  async ({ agentDir, folder }: ChatFolders): Promise<string> => {
    const models = join(agentDir, "models.yml");
    const yaml = await readFile(models, "utf8");
    const url = /baseUrl: (\S+)/.exec(yaml)?.[1];
    if (!yaml.includes("signed-out:"))
      await writeFile(
        models,
        yaml.replace(
          "providers:\n",
          `providers:
  signed-out:
    baseUrl: ${url}
    auth: oauth
    api: openai-completions
    models:
      - id: fake-model
        name: Signed Out Model
`,
        ),
      );
    const file = join(agentDir, "sessions", `${name}.jsonl`);
    await mkdir(join(agentDir, "sessions"), { recursive: true });
    const lines = [
      JSON.stringify({
        type: "session",
        version: 3,
        id: `${name}-chat`,
        timestamp: at,
        cwd: folder,
      }),
      entry("m1", null, { type: "model_change", model }),
      entry("u1", "m1", {
        type: "message",
        message: { role: "user", content: [{ type: "text", text: "Hello" }], timestamp: 1 },
      }),
      entry("a1", "u1", {
        type: "message",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Hello back" }],
          api: "openai-completions",
          provider: model.split("/")[0],
          model: "fake-model",
          usage: {
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 2,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: "stop",
          timestamp: 2,
        },
      }),
    ];
    await writeFile(file, `${lines.join("\n")}\n`);
    return file;
  };

const chats = chatHostChats();
afterEach(() => chats.stopAll(), 60_000);

describe("a saved chat whose provider is signed out", () => {
  for (const program of PROGRAMS) {
    const programTest = program.command === undefined ? test.skip : realTest;
    const command = program.command ?? [];

    programTest(
      `${program.name}: it opens on its own model, says what is missing, and goes on after a sign-in, as does another`,
      async () => {
        const folders = await chats.prepare({
          agentFiles: { "extensions/sign-in.ts": EXTENSION },
          nativeDiscovery: true,
        });
        const saved = savedOn("signed-out/fake-model");
        const chat = await chats.start(command, { folders, saved });
        const other = await chats.start(command, {
          folders,
          saved: savedOn("signed-out/fake-model", "other"),
        });
        const signedIn = async () =>
          (await other.client.request("get_login_providers", {})).providers.find(
            ({ id }) => id === "signed-out",
          )?.authenticated;
        await other.client.hello;
        // An extension's provider is there a moment after the hello.
        while ((await signedIn()) === undefined) await Bun.sleep(50);
        expect(await signedIn()).toBe(false);
        chat.client.onRequest(async () => ({ value: "a-key" }));
        const { session } = await chat.client.hello;
        const said = signedOutWords("signed-out");
        await chat.next((event) => event.type === "ui_notify" && event.message === said);
        const before = await chat.client.request("get_state", {});
        expect(before.model).toMatchObject({ provider: "signed-out", id: "fake-model" });
        const file = session.file ?? "";
        expect(await readFile(file, "utf8")).not.toContain("fake/fake-model");

        const words = signedOutWords("Signed Out");
        await chat.client.request("prompt", { text: "Go on" });
        expect(await chat.next((event) => event.type === "prompt_result")).toMatchObject({
          status: "error",
          error: { message: words },
        });
        await chat.next((event) => event.type === "ui_notify" && event.message === words);

        await chat.client.request("login", { providerId: "signed-out" });
        await chat.client.request("prompt", { text: "Go on" });
        await chat.next((event) => event.type === "agent_end");
        expect(lastReply(chat)).not.toBe("");

        // The other chat hears of it as it is asked, and goes on without a sign-in of its own.
        expect(await signedIn()).toBe(true);
        await other.client.request("prompt", { text: "Go on" });
        await other.next((event) => event.type === "agent_end");
        expect(lastReply(other)).not.toBe("");
      },
      120_000,
    );

    programTest(
      `${program.name}: messages that waited in a paused chat wait on when it goes on signed out, and go after a sign-in`,
      async () => {
        const chat = await chats.start(command, {
          folders: await chats.prepare({
            agentFiles: { "extensions/sign-in.ts": EXTENSION },
            nativeDiscovery: true,
          }),
          saved: savedOn("signed-out/fake-model"),
        });
        chat.client.onRequest(async () => ({ value: "a-key" }));
        await chat.client.hello;
        const waits = async () => {
          const { queuedMessages, pausedAt } = await chat.client.request("get_state", {});
          return [queuedMessages.steering, pausedAt !== undefined];
        };
        const said = (from: number) =>
          chat.events.slice(from).flatMap(({ event }) => {
            if (event.type !== "message_end" || event.message.role !== "user") return [];
            const { content } = event.message;
            if (typeof content === "string") return [content];
            return content.flatMap((part) => (part.type === "text" ? [part.text] : []));
          });
        await chat.client.request("pause", {});
        const messages = ["say hello", "and then this"];
        for (const text of messages) await chat.client.request("prompt", { text });
        expect(await waits()).toEqual([messages, true]);

        const before = chat.events.length;
        await chat.client.request("resume", {});
        await chat.nextAfter(
          before,
          (event) => event.type === "ui_notify" && event.message === signedOutWords("Signed Out"),
        );
        await chat.nextAfter(
          before,
          (event) => event.type === "pause_changed" && event.pausedAt !== null,
        );
        await Bun.sleep(1_000);
        expect(await waits()).toEqual([messages, true]);
        expect(said(before)).toEqual([]);

        await chat.client.request("login", { providerId: "signed-out" });
        await chat.client.request("resume", {});
        await chat.nextAfter(before, (event) => event.type === "session_settled");
        expect(await waits()).toEqual([[], false]);
        expect(said(before)).toEqual(messages);
        const results = chat.events.flatMap(({ event }) =>
          event.type === "prompt_result" ? [event.status] : [],
        );
        expect(results).toEqual(["completed", "completed"]);
      },
      120_000,
    );

    programTest(
      `${program.name}: a model omp does not know is refused as before`,
      async () => {
        const chat = await chats.start(command, { saved: savedOn("gone/some-model") });
        await expect(chat.client.hello).rejects.toThrow();
      },
      60_000,
    );
  }
});
