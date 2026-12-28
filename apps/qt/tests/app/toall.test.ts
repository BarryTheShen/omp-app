import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Desktop, Which } from "./desktop";
import { serverHas } from "./server";
import { world } from "./world";

// One message to all agents and chats (`MessageToAll.qml`, the server's `A0.broadcasts`), as the web's
// `v2-message-to-all.spec.ts`: it starts nothing, stands in each chat with that chat's next message, says who has read it,
// and can be taken back. A server from before them has nothing of it.
const check = serverHas("host.broadcasts")
  ? world({ size: [1600, 900] })
  : (name: string) => test.skip(name, () => undefined);

/** What a message in the list says of itself, under its words. */
const stands = (text: RegExp): Which => ({ id: "to-all-stands", text });
const title: Which = { text: "Message to all", kind: "DialogTitle" };
const open = async (app: Desktop): Promise<void> => {
  await app.press({ id: "to-all" });
  await app.one(title);
  await app.settle();
};

check(
  "a message to all is in the list at the press and in a chat with its next message, says who has read it, and can be taken back",
  async ({ app }) => {
    const say = async (word: string): Promise<void> => {
      await app.say(`count_reply ${word}`);
      await app.one({ text: new RegExp(`count-\\d+ ${word}`), in: await app.transcript() }, 90_000);
    };
    const notice = async (): Promise<Which> => ({
      text: /^From you to all agents and chats, until /,
      in: await app.transcript(),
    });
    await say("alpha");
    await open(app);
    // The box has the keys.
    app.type("The office is **closed** on Friday.");
    await app.settle();
    app.picture("to-all-typed");
    app.key("ctrl+Return");
    await app.one({ id: "to-all-stands" }, 2_000);
    await app.one(stands(/^Counts until .+ · Nobody has read it yet$/), 30_000);
    await app.one({ text: /^You to all agents and chats · \d/ });
    await app.settle();
    app.picture("to-all-sent");
    app.key("Escape");
    await app.gone(title);

    // It started nothing; the chat reads it with the next message.
    expect(await app.all(await notice())).toEqual([]);
    await say("bravo");
    await app.one(await notice());
    await say("charlie");
    expect(await app.all(await notice())).toHaveLength(1);
    await app.settle();
    app.picture("to-all-in-a-chat");

    app.key("ctrl+k");
    await app.settle();
    app.type("message to all");
    await app.one({ text: /^Message to all…/ });
    app.key("Return");
    await app.one(stands(/ · Read by 1 chat$/), 10_000);
    await app.press({ name: "Take back" });
    await app.one(stands(/^Taken back /), 2_000);
    await app.gone({ name: "Take back" });
    app.key("Escape");
    await app.gone(title);
  },
  240_000,
);

check(
  "an agent sends one in its own name, once its page allows it",
  async ({ app, server }) => {
    await app.press({ name: "New agent" });
    await app.press({ name: "Name", kind: "AppField" });
    app.type("Board keeper");
    await app.press({ name: "What it does", kind: "AppArea" });
    app.type("Looks after the boards.");
    await app.press({ name: "Make it" });
    const page: Which = { id: "agent-page" };
    const may: Which = { name: "Send a message to all agents and chats" };
    await app.one(page, 20_000);
    for (let turn = 0; turn < 10 && (await app.all(may)).length === 0; turn += 1) {
      app.wheel(await app.one(page), 3);
      await app.settle(1_000);
    }
    await app.press(may);
    const kept = (): string =>
      readFileSync(join(server.root, "data/agents/board-keeper/agent.json"), "utf8").replace(
        /\s/g,
        "",
      );
    await app.settle();
    app.picture("to-all-may");
    for (let look = 0; look < 40 && !kept().includes('"sends":true'); look += 1)
      await Bun.sleep(100);
    expect(kept()).toContain('"sends":true');

    app.wheel(await app.one(page), -30);
    await app.settle();
    await app.press({ kind: "TextArea", name: "Give Board keeper a job" });
    const news = { text: "The north board is **closed**.", to: "chats", hours: 24 };
    app.type(`call_tool broadcast ${JSON.stringify(news)}`);
    app.key("Return");
    await open(app);
    await app.one({ text: /^Board keeper to all chats · / }, 90_000);
    await app.settle();
    app.picture("to-all-by-an-agent");
    app.key("Escape");
  },
  180_000,
);
