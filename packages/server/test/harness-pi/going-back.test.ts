/** Going back to an earlier message of a chat whose entries are the app's own, and on from there. */
import { afterEach, expect } from "bun:test";
import { join } from "node:path";
import { ChatFile } from "../../src/chat-program/chat-file";
import { Secrets } from "../../src/chat-program/secrets";
import { PI_FOLDER } from "../../src/harness/pi/environment";
import { openModels, openSession } from "../../src/harness/pi/session";
import { isSummary, startModel } from "./model";
import { TOLD } from "./pi";
import { endAll, place, test } from "./rig";

afterEach(endAll);

const silent = { name: "nothing", factory: () => undefined };

test("pi goes back in the entries it was given, also to one from before a summary; so does a chat given only those up to there", async () => {
  const answer = ({ lines }: { readonly lines: readonly string[] }) =>
    isSummary(lines)
      ? { text: "in short" }
      : { text: `re: ${lines.at(-1)}`, tokens: lines.at(-1)?.includes("full") ? 95_000 : 10 };
  const at = await place(answer);
  const settings = { compaction: { keepRecentTokens: 12 } };
  const chat = await at.start({ settings });
  for (const text of ["one", "two", "this makes it full", "after"]) await chat.say(text);
  await chat.end();

  const model = startModel(answer);
  process.env[TOLD] = JSON.stringify({ url: model.url, window: 100_000, settings });
  const { options } = await import("./pi");
  const secrets = new Secrets();
  const models = await openModels(options(), { hold: async () => undefined, secrets });
  const file = ChatFile.open(chat.file, () => undefined);
  const saidAs = (text: string) =>
    file.entries.find(
      (entry) =>
        entry.type === "message" &&
        entry.message.role === "user" &&
        JSON.stringify(entry.message.content).includes(text),
    );
  const ask = async (of: ChatFile, back?: string) => {
    const { session } = await openSession(
      of,
      models,
      { ours: silent, notes: "", instructions: { files: [], skills: [] }, secrets },
      options(),
    );
    if (back !== undefined) await session.navigateTree(back);
    await session.prompt("instead");
    session.dispose();
    return model.asked.at(-1)?.lines;
  };

  // Since the summary: pi has them all.
  const summed = ["system", expect.stringContaining("in short"), "user this makes it full"];
  const since = [...summed, "assistant re: user this makes it full", "user instead"];
  expect(await ask(file, saidAs("after")?.id)).toEqual(since);

  // From before it: pi has not got them, and the chat's entries up to there make another session.
  const upTo = (id: string | undefined): ChatFile => {
    const cut = ChatFile.begin(join(PI_FOLDER, "cut", "sessions"), at.folder, () => undefined);
    for (const { parentId: _, timestamp: __, ...entry } of file.entries) {
      if (entry.id === id) break;
      cut.append(entry as never);
    }
    return cut;
  };
  expect(await ask(upTo(saidAs("two")?.id))).toEqual([
    "system",
    "user one",
    "assistant re: user one",
    "user instead",
  ]);
  expect(await ask(upTo(saidAs("after")?.id))).toEqual(since);
  await models.dispose();
  await model.stop();
});
