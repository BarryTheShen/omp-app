import { expect, test } from "bun:test";
import { type Item, inside, type Which } from "./desktop";
import { serverHas } from "./server";
import { world } from "./world";

// A server from before the agents has no section for them and nothing here to do.
const has = serverHas("host.agents");
const check = has ? world({ size: [1600, 900] }) : (name: string) => test.skip(name, () => undefined);

const KEEPER = "Board keeper";
const agentRow = (name: string, line = /./): Which => ({
  kind: "AgentListRow",
  name: new RegExp(`^${name}, .*${line.source}`),
});
const jobRow = (name: RegExp): Which => ({ kind: "JobLine", name });
/** The page beside the list, or beside the side panel too. */
const page: Which = { id: "agent-page" };
/** Presses what may be out of sight on the page: it is scrolled to first. */
const scrolled = async (
  app: Parameters<Parameters<typeof check>[1]>[0]["app"],
  which: Which,
): Promise<Item> => {
  const place = await app.one(page);
  for (let turn = 0; turn < 12; turn += 1) {
    const found = (await app.all(which)).find((item) => inside(place, item));
    if (found !== undefined && found.y > place.y + 60 && found.y + found.h < place.y + place.h - 8)
      return app.still(which);
    app.wheel(place, 3);
    await app.settle(1_000);
  }
  throw new Error("it is not on the page");
};

check("an agent is made at the head of the list, and its page opens", async ({ app }) => {
  // The section stands there before the first agent, for its ＋.
  await app.one({ text: "Agents" });
  await app.press({ name: "New agent" });
  await app.one({ text: "New agent", kind: "DialogTitle" });
  await app.settle();
  app.picture("agents-new");
  await app.press({ name: "Make it" });
  await app.one({ text: "Give it a name." });
  await app.press({ name: "Name", kind: "AppField" });
  app.type(KEEPER);
  await app.press({ name: "What it does", kind: "AppArea" });
  app.type("Keeps the board tidy.");
  await app.press({ name: "Make it" });
  await app.one(agentRow(KEEPER, /When you give it a job/), 20_000);
  const place = await app.one(page);
  for (const words of [
    "Jobs",
    "None yet.",
    "What it does",
    "What wakes it",
    "Nothing yet: it works when you give it a job.",
    "What it may use",
  ])
    await app.one({ text: words, in: place });
  await app.settle();
  app.picture("agents-page-new");
});

check("a job is a line on its page and a chat under it in the list, and opens its thread", async ({ app }) => {
  await app.press({ kind: "TextArea", name: `Give ${KEEPER} a job` });
  app.type("slow_tool 25");
  app.key("Return");
  await app.one(jobRow(/^slow_tool 25, /), 5_000);
  await app.one(jobRow(/^slow_tool 25, Working for/), 30_000);
  await app.one(agentRow(KEEPER, /Working/));
  const under: Which = { kind: "AgentListRow", name: "slow_tool 25, running" };
  await app.one(under);
  // The chat stands under its agent alone.
  expect(await app.all({ kind: "ChatListRow", name: /slow_tool/ })).toEqual([]);
  await app.settle();
  app.picture("agents-page-job");
  await app.press(jobRow(/^slow_tool 25, /));
  await app.one({ kind: "TextArea", name: "Write in the thread" }, 20_000);
  await app.one({ id: "transcript" });
  await app.gone(page);
  await app.settle();
  app.picture("agents-job-thread");
  // The page again by its row, with the panel beside it; back is the job's chat, forward the page.
  await app.press(agentRow(KEEPER));
  await app.one(page);
  await app.one({ kind: "TextArea", name: "Write in the thread" });
  app.key("alt+Left");
  await app.one({ id: "transcript" });
  app.key("alt+Right");
  await app.one(page);
  await app.press(under);
  await app.one({ id: "transcript" });
  await app.press(agentRow(KEEPER));
  await app.press({ name: "Stop slow_tool 25" });
  await app.one(jobRow(/^slow_tool 25, (Stopping|Stopped)/), 2_000);
  await app.one(jobRow(/^slow_tool 25, Stopped/), 30_000);
  await app.gone(under, 20_000);
  await app.press({ name: "Workbench", kind: /ToolButton/, top: true });
}, 120_000);

check("its name, what it does, what it may use and how much change where they stand", async ({ app }) => {
  await app.press({ name: "Something may wake it" });
  await app.one(agentRow(KEEPER, /Off/));
  await app.press({ name: "Something may wake it" });
  await app.one(agentRow(KEEPER, /When you give it a job/));

  await app.press({ name: "More", in: await app.one(page) });
  await app.press({ says: "Name and purpose", top: true });
  await app.press({ name: "What it is for, in a line (may stay empty)", kind: "AppField" });
  app.type("Sorts the issues");
  app.key("Return");
  await app.one({ text: /^Sorts the issues · / });

  await app.press({ name: "Change", in: await app.one(page) });
  await app.press({ name: "What it does", kind: "AppArea" });
  app.key("ctrl+End");
  app.type(" Asks before it closes one.");
  await app.press({ name: "Save", in: await app.one(page) });
  await app.one({ text: /Asks before it closes one\./, kind: "Rich" });

  await app.press({ name: "Search the web", kind: "AbstractButton" });
  await app.one({ name: "Search the web", checked: true } as Which);

  await scrolled(app, { name: "A site to add" });
  await app.press({ name: "A site to add" });
  app.type("not a site");
  app.key("Return");
  await app.one({ text: "Write a site as example.com." });
  app.key("ctrl+a");
  app.type("https://Example.com/page");
  app.key("Return");
  await app.one({ name: "Take away example.com" });
  await app.gone({ text: "Write a site as example.com." });

  const jobs = { name: "Jobs a day, at most", kind: "AppField" };
  await app.press(await scrolled(app, jobs));
  app.key("ctrl+a");
  app.type("900");
  app.key("Return");
  await app.one({ text: "Write a number from 1 to 200." });
  app.key("ctrl+a");
  app.type("3");
  app.key("Return");
  await app.gone({ text: "Write a number from 1 to 200." });
  await app.settle();
  app.picture("agents-page-more");
  // All of it is the server's: the app started again shows the same.
  await app.quit();
  await app.start();
  await app.press(agentRow(KEEPER));
  await app.one({ text: /^Sorts the issues · / }, 20_000);
  await app.one({ text: /Asks before it closes one\./, kind: "Rich" });
  await scrolled(app, jobs);
  expect((await app.one(jobs)).text).toBe("3");
  await app.one({ name: "Take away example.com" });
}, 120_000);

check("a search finds an agent by its name, a name taken is refused with what was typed", async ({ app }) => {
  await app.press({ name: "New agent" });
  await app.press({ name: "Name", kind: "AppField" });
  app.type("Gym");
  await app.press({ name: "What it does", kind: "AppArea" });
  app.type("Plans the week.");
  await app.press({ name: "Make it" });
  await app.one(agentRow("Gym"), 20_000);
  await app.press({ name: "Search chats" });
  app.type("board");
  await app.gone(agentRow("Gym"));
  await app.one(agentRow(KEEPER));
  app.key("Escape");
  await app.one(agentRow("Gym"));

  await app.press({ name: "More", in: await app.one(page) });
  await app.press({ says: "Name and purpose", top: true });
  await app.press({ name: "Name", kind: "AppField" });
  app.key("ctrl+a");
  app.type(KEEPER);
  app.key("Return");
  // The form is back with the name, and why.
  await app.one({ name: "Name", kind: "AppField", text: KEEPER }, 10_000);
  await app.one(agentRow("Gym"));
  await app.settle();
  app.picture("agents-name-refused");
  await app.press({ name: "Cancel", in: await app.one(page) });
});

check("one deleted is gone from the list, and back passes over it", async ({ app }) => {
  await app.press(agentRow(KEEPER));
  await app.one({ text: KEEPER, in: await app.one(page) });
  await app.press(agentRow("Gym"));
  await app.press({ name: "More", in: await app.one(page) });
  await app.press({ says: "Delete…", top: true });
  await app.one({ text: "Delete Gym?" });
  await app.settle();
  app.picture("agents-delete");
  await app.press({ name: "Delete", top: true });
  await app.gone(agentRow("Gym"), 10_000);
  await app.one({ text: KEEPER, in: await app.one(page) });
  app.key("alt+Right");
  await app.settle();
  await app.one({ text: KEEPER, in: await app.one(page) });
});
