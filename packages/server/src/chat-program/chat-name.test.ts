/** The name a chat of a harness other than omp gets once its first message is answered. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withAppNotice, withAttached } from "@omp-app/contracts";
import type { ChatMessage } from "@omp-app/contracts/chat";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { ChatFile } from "./chat-file";
import { NameToKeep, nameAfterAnswer, STAYS_AFTER_MS } from "./chat-name";

let folder = "";
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "omp-names-"));
});
afterAll(() => removeTree(folder));

/** A chat whose naming model replies with `reply`. */
function chat(reply: () => string | Promise<string> = () => "<title>Retry queue</title>") {
  const begin = (): ChatFile => ChatFile.begin(folder, "/work", () => undefined);
  let file = begin();
  const [asked, logged]: [string[], string[]] = [[], []];
  const ends = new AbortController();
  let hold = Promise.resolve();
  const answered = (text: string, stopReason = "stop"): Promise<void> => {
    const said = [
      { role: "user", content: [{ type: "text", text }], timestamp: 0 },
      { role: "assistant", content: [{ type: "text", text: "ok" }], stopReason, timestamp: 0 },
    ] as ChatMessage[];
    for (const message of said) file.append({ type: "message", message });
    return nameAfterAnswer(
      {
        file: () => file,
        hold: () => hold,
        ask: async ({ text }) => {
          asked.push(text);
          return reply();
        },
        name: (title) => file.rename(title, "auto"),
        log: (words) => logged.push(words),
      },
      said,
      ends.signal,
    );
  };
  return {
    asked,
    logged,
    ends,
    answered,
    file: () => file,
    beginAnew: () => {
      file = begin();
    },
    paused: (until: Promise<void>) => {
      hold = until;
    },
  };
}

test("it is asked for once, of what the person said first, and saved as nobody's own", async () => {
  const at = chat();
  await at.answered(withAppNotice("watch", "The build is done."));
  expect(at.asked).toEqual([]);
  const other = chat();
  await other.answered("not finished", "error");
  expect(other.asked).toEqual([]);
  await other.answered(
    withAttached("the retry queue drops jobs", [{ name: "a.log", size: "1 B" }]),
  );
  expect(other.asked).toEqual(["<user>\nnot finished\n</user>"]);
  expect(other.file().title).toBe("Retry queue");
  const saved = ChatFile.open(other.file().path, () => undefined);
  expect(saved.title).toBe("Retry queue");
  expect(await Bun.file(other.file().path).text()).toContain('"source":"auto"');
  await other.answered("and now");
  expect(other.asked).toHaveLength(1);
});

test("one that began with a greeting is named by all that was said once it says what it is about", async () => {
  const at = chat(() => `<title>${at.asked.length === 1 ? "none" : "Retry queue"}</title>`);
  await at.answered("hi");
  expect(at.file().title).toBe("");
  await at.answered("the retry queue");
  expect(at.asked).toEqual([
    "<user>\nhi\n</user>",
    "<chat>\n<user>\nhi\n</user>\n\n<assistant>\nok\n</assistant>\n\n<user>\nthe retry queue\n</user>\n\n<assistant>\nok\n</assistant>\n</chat>",
  ]);
  expect(at.file().title).toBe("Retry queue");
  await at.answered("and now");
  expect(at.asked).toHaveLength(2);
});

test("a chat for which no name was found is asked about with its first three answers only, one that failed no more often", async () => {
  for (const reply of [
    "<title>none</title>",
    "I cannot say.",
    `<title>${"long ".repeat(20)}</title>`,
  ]) {
    const at = chat(() => reply);
    for (const text of ["hi", "hm", "ok", "the retry queue"]) await at.answered(text);
    expect([at.asked.length, at.file().title, at.logged]).toEqual([3, "", []]);
  }
  const at = chat(() => Promise.reject(new Error("no money left")));
  await at.answered("hi");
  await at.answered("the retry queue", "aborted");
  expect(at.asked).toHaveLength(1);
  expect(at.logged).toEqual(["the chat got no name: no money left"]);
});

test("a paused chat asks once it goes on; one named or begun anew meanwhile keeps what it has", async () => {
  const at = chat();
  const { promise, resolve } = Promise.withResolvers<void>();
  at.paused(promise);
  const naming = at.answered("the retry queue");
  expect(at.asked).toEqual([]);
  resolve();
  await naming;
  expect(at.file().title).toBe("Retry queue");

  const named = chat(() => {
    named.file().rename("Mine");
    return "<title>Retry queue</title>";
  });
  await named.answered("the retry queue");
  expect(named.file().title).toBe("Mine");

  const anew = chat(() => {
    anew.beginAnew();
    return "<title>Retry queue</title>";
  });
  await anew.answered("the retry queue");
  expect(anew.file().title).toBe("");
});

/** A chat named by nobody, whose own model replies with `reply`. */
function staying(reply: () => string = () => "<title>Message queue</title>") {
  let file = ChatFile.begin(folder, "/work", () => undefined);
  file.rename("Retry queue", "auto");
  const [asked, kept]: [string[], string[]] = [[], []];
  let now = Date.parse(file.startedAt) + STAYS_AFTER_MS;
  const name = new NameToKeep(
    {
      file: () => file,
      hold: async () => undefined,
      ask: async (text) => {
        asked.push(text);
        return reply();
      },
      keep: (title) => {
        kept.push(title);
        file.rename(title, "user");
      },
      log: () => undefined,
    },
    () => now,
  );
  return {
    asked,
    kept,
    file: () => file,
    beginAnew: () => {
      file = ChatFile.begin(folder, "/work", () => undefined);
    },
    earlier: (ms: number) => {
      now -= ms;
    },
    answered: (usage = { cacheRead: 0, cacheWrite: 900 }) =>
      name.answered(
        [{ role: "assistant", content: [], stopReason: "stop", usage, timestamp: 0 }] as never,
        new AbortController().signal,
      ),
  };
}

test("a chat that goes on another day gets the name it keeps, once", async () => {
  const at = staying();
  at.earlier(1);
  await at.answered();
  expect(at.asked).toEqual([]);
  at.earlier(-1);
  // The provider has nothing of the chat at hand: the question would cost all of it.
  await at.answered({ cacheRead: 0, cacheWrite: 0 });
  expect(at.asked).toEqual([]);
  await at.answered();
  await at.answered();
  expect(at.asked).toEqual([expect.stringContaining('Its name now is "Retry queue"')]);
  expect([at.kept, at.file().namedBy]).toEqual([["Message queue"], "user"]);
});

test("a name of the person's stays, and no name found or another chat begun changes nothing", async () => {
  const theirs = staying();
  theirs.file().rename("Mine");
  await theirs.answered();
  expect(theirs.asked).toEqual([]);
  const meanwhile = staying(() => {
    meanwhile.file().rename("Mine");
    return "<title>Message queue</title>";
  });
  const anew = staying(() => {
    anew.beginAnew();
    return "<title>Message queue</title>";
  });
  const none = staying(() => "I'd call it Message queue");
  for (const at of [meanwhile, anew, none]) {
    await at.answered();
    await at.answered();
    expect([at.asked.length, at.kept]).toEqual([1, []]);
  }
});
