import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Item, inside, type Which } from "./desktop";
import { type Server, serverHas, until } from "./server";
import { world } from "./world";

// A server from before the agents has no section for them and nothing here to do.
const has = serverHas("host.agents");
const check = has
  ? world({ size: [1600, 900] })
  : (name: string) => test.skip(name, () => undefined);

const KEEPER = "Board keeper";
const agentRow = (name: string, line = /./): Which => ({
  kind: "AgentListRow",
  name: new RegExp(`^${name}, .*${line.source}`),
});
const jobRow = (name: RegExp): Which => ({ kind: "JobLine", name });
/** The page beside the list, or beside the side panel too. */
const page: Which = { id: "agent-page" };
/** What the server keeps of the first agent. */
const kept = (server: Server): string =>
  readFileSync(join(server.root, "data/agents/board-keeper/agent.json"), "utf8").replace(/\s/g, "");
type Hand = Parameters<Parameters<typeof check>[1]>[0]["app"];
/** Presses what may be out of sight on the page: it is scrolled to first. */
const scrolled = async (app: Hand, which: Which): Promise<Item> => {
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

check(
  "a job is a line on its page and a chat under it in the list, and opens its thread",
  async ({ app }) => {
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
  },
  120_000,
);

check(
  "a job given while the line is away goes on when the app is started again",
  async ({ app, server }) => {
    await app.press(agentRow(KEEPER));
    await server.halt("SIGKILL");
    await app.one({ name: /Connection: (?:Reconnecting|Disconnected)/ }, 20_000);
    await app.press({ kind: "TextArea", name: `Give ${KEEPER} a job` });
    app.type("slow_tool 26");
    app.key("Return");
    await app.one(jobRow(/^slow_tool 26, /), 5_000);
    await app.quit();
    await server.run();
    await app.start();
    await app.press(agentRow(KEEPER));
    await app.one(jobRow(/^slow_tool 26, Working for/), 30_000);
    await until(
      "one line of it",
      async () => (await app.all(jobRow(/^slow_tool 26, /))).length === 1,
      1_000,
    );
    await app.press({ name: "Stop slow_tool 26" });
    await app.one(jobRow(/^slow_tool 26, Stopped/), 30_000);
  },
);

check(
  "what a job noted stands on the page and opens its thread, and the row says what it used",
  async ({ app, server }) => {
    await app.press(agentRow(KEEPER));
    appendFileSync(
      join(server.root, "data/agents/board-keeper/spent.txt"),
      `${Date.now()} it 1.5\n`,
    );
    await app.press({ kind: "TextArea", name: `Give ${KEEPER} a job` });
    const note = { action: "add", text: "The **north** board asks for a sign-in." };
    app.type(`call_tool agent_notes ${JSON.stringify(note)}`);
    app.key("Return");
    await app.one({ text: /^The .*north.* board asks for a sign-in\.$/, kind: "Rich" }, 60_000);
    await app.one(agentRow(KEEPER, /\$1\.50 in seven days$/), 20_000);
    await app.settle();
    app.picture("agents-notes");
    // Its turn ends, which is not told in the inbox: a job takes many by itself.
    await Bun.sleep(5_000);
    await app.one({ id: "inbox-button", name: "Inbox" });
    await app.press({ name: /^Noted .* · call/ });
    await app.one({ kind: "TextArea", name: "Write in the thread" }, 20_000);
    await app.press(agentRow(KEEPER));
    // The app waits a while before it asks a quiet job whether it is done.
    await app.press({ name: /^Stop call_tool/ });
    await app.one(agentRow(KEEPER, /When you give it a job/), 30_000);
    await app.press({ name: "Workbench", kind: /ToolButton/, top: true });
  },
  90_000,
);

check(
  "its name, what it does, what it may use and how much change where they stand",
  async ({ app, server }) => {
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

    await app.press({ name: "Search the web", kind: "Allowed" });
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
    await until("the last change on the server", () => kept(server).includes('"jobsADay":3'));
    await app.quit();
    await app.start();
    await app.press(agentRow(KEEPER));
    await app.one({ text: /^Sorts the issues · / }, 20_000);
    await app.one({ text: /Asks before it closes one\./, kind: "Rich" });
    await scrolled(app, jobs);
    await app.one({ ...jobs, text: "3" }, 20_000);
    await app.one({ name: "Take away example.com" });
  },
  120_000,
);

check(
  "a search finds an agent by its name, a name taken is refused with what was typed",
  async ({ app }) => {
    await app.press({ name: "New agent" });
    await app.press({ name: "Name", kind: "AppField" });
    app.type("Gym");
    await app.press({ name: "What it does", kind: "AppArea" });
    app.type("Plans the week.");
    await app.press({ name: "Make it" });
    await app.one(agentRow("Gym"), 20_000);
    // The list may have it before the dialog has its answer, and goes.
    await app.one({ text: "Gym", in: await app.one(page) }, 10_000);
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
  },
);

check("what is typed on one agent's page opens no form on another's", async ({ app }) => {
  const field: Which = { name: "What it does", kind: "AppArea" };
  await app.press(agentRow(KEEPER));
  await app.press({ name: "Change", in: await app.one(page) });
  await app.one(field);
  await app.press(agentRow("Gym"));
  await app.gone(field);
  // The one begun is still open where it was begun.
  await app.press(agentRow(KEEPER));
  await app.one(field);
  await app.press(agentRow("Gym"));
  await app.one({ text: "Plans the week.", in: await app.one(page) });
  expect(await app.all(field)).toEqual([]);
  await app.press(agentRow(KEEPER));
  await app.press({ name: "Cancel", in: await app.one(page) });
  await app.gone(field);
});

check(
  "a number typed for an agent goes to it when Alt+← shows another before Enter",
  async ({ app, server }) => {
    const jobs: Which = { name: "Jobs a day, at most", kind: "AppField" };
    await app.press(agentRow("Gym"));
    await app.press(agentRow(KEEPER));
    await app.press(await scrolled(app, jobs));
    app.key("ctrl+a");
    app.type("7");
    app.key("alt+Left");
    await app.one({ text: "Gym", in: await app.one(page) });
    await until("the number on the server", () => kept(server).includes('"jobsADay":7'));
    const gym = readFileSync(join(server.root, "data/agents/gym/agent.json"), "utf8");
    expect(gym.replace(/\s/g, "")).not.toContain('"jobsADay":7');
  },
);

/** Opens the form of a new wake of this kind. */
const adding = async (app: Hand, kind: string): Promise<void> => {
  await app.press({ name: "Add", in: await app.one(page), at: 0 });
  await app.press({ says: kind, top: true });
};

check(
  "a time, a program, an issue and another chat wake it, each added and changed in its place",
  async ({ app }) => {
    await app.press(agentRow(KEEPER));
    await adding(app, "At a set time");
    await app.press({ name: "Add", at: 0, in: await app.one(page) });
    await app.one({ text: "Write what it does then." });
    await app.press({ text: "Tue" });
    await app.press({ name: ":30" });
    await app.press({ name: "What it does then", kind: "AppArea" });
    app.type("Look at the board.");
    await app.settle();
    app.picture("agents-wake-time");
    // Another agent's page has no such form; back here it is as it was left.
    await app.press(agentRow("Gym"));
    await app.one({ text: "Nothing yet: it works when you give it a job." });
    await app.press(agentRow(KEEPER));
    await app.one({ kind: "AppArea", name: "What it does then", text: "Look at the board." });
    await app.press({ name: "Add", at: 0, in: await app.one(page) });
    await app.one({ text: "Mon, Wed, Thu, Fri at 9:30 AM" });
    // What wakes it next is under its name.
    await app.one(agentRow(KEEPER, /Next: /), 10_000);

    await adding(app, "A program on this computer");
    await app.press({ name: "The program's name", kind: "Plain" });
    app.type("Night watch");
    await app.one({ text: /omp-app agent wake board-keeper --from night-watch / });
    await app.settle();
    app.picture("agents-wake-program");
    app.key("Return");
    await app.one({ text: "The program night-watch" });

    await adding(app, "A new GitHub issue");
    await app.press({ name: "Repository", kind: "Plain" });
    app.type("owner");
    await app.press({ name: "Whose issues", kind: "Plain" });
    app.type("@someone");
    app.key("Return");
    await app.one({ text: "Write the repository as owner/name." });
    await app.press({ name: "Repository", kind: "Plain" });
    app.key("ctrl+a");
    app.type("https://github.com/owner/name");
    app.key("Return");
    await app.one({ text: "A new issue in owner/name from someone" });

    // Why it cannot just now comes a moment later, and moves what stands under it.
    await app.one({ text: "GitHub CLI (gh) is not available." }, 20_000);
    await adding(app, "Another chat");
    await app.press({ name: "Add", at: 0, in: await app.one(page) });
    await app.one({ text: "Another chat" });
    await app.settle();
    app.picture("agents-wakes");

    await app.press({ name: "Change: Mon, Wed, Thu, Fri at 9:30 AM" });
    await app.press({ text: "Tue" });
    await app.press({ name: "Save", in: await app.one(page) });
    await app.one({ text: "Weekdays at 9:30 AM" });
    await app.press({ name: "Weekdays at 9:30 AM", kind: "AppSwitch" });
    await app.press({ name: "Remove: A new issue in owner/name from someone" });
    await app.gone({ text: "A new issue in owner/name from someone" });
    await app.one(agentRow(KEEPER, /When a program wakes it|When another chat wakes it/), 10_000);
  },
  120_000,
);

check("the model of its chats is chosen from the server's", async ({ app, server }) => {
  await app.press(agentRow(KEEPER));
  await app.press(await scrolled(app, { name: "Model", kind: "AppSelect" }));
  await app.settle();
  app.picture("agents-models");
  app.key("Down");
  app.key("Return");
  await until("the model on the server", () => /"model":"[^"]+"/.test(kept(server)));
  const model = /"model":"([^"]+)"/.exec(kept(server))?.[1] ?? "";
  expect(model).toContain("/");
});

check(
  "a folder it may use is chosen from the server's, to read or to change",
  async ({ app, server }) => {
    await app.press(agentRow(KEEPER));
    await app.press(await scrolled(app, { name: "Add a folder" }));
    await app.one({ text: "A folder it may use" });
    await app.press({ name: "Folder path" });
    app.key("ctrl+a");
    app.type(server.folder);
    await app.settle();
    app.picture("agents-folder");
    await app.press({ name: /^Allow/ });
    await app.one({ text: server.folder });
    const may: Which = { name: `What it may do in ${server.folder}` };
    await app.press(await scrolled(app, may));
    await app.press({ says: "May change", top: true });
    await until("the folder on the server", () =>
      kept(server).includes(`"writes":["${server.folder}"]`),
    );
    await app.one({
      text: "Whatever runs in a folder it may change later runs what it left there.",
    });
    await app.press({ name: `Take away ${server.folder}` });
    await app.gone({ text: server.folder });
  },
);

if (serverHas("host.agents") && serverHas("There is no git repository in"))
  check(
    "a repository it works on is chosen from the server's: one that is none is refused in the chooser",
    async ({ app, server }) => {
      const repo = join(server.folder, "a-repository");
      // The test's own folder is one, so what lies in it is no answer.
      const plain = join(server.root, "no-repository");
      mkdirSync(repo);
      mkdirSync(plain);
      const git = (...args: string[]): void => {
        const { status, stderr } = spawnSync("git", args, { cwd: repo, encoding: "utf8" });
        if (status !== 0) throw new Error(stderr);
      };
      git("init", "-q");
      git(
        "-c",
        "user.name=T",
        "-c",
        "user.email=t@t",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "One",
      );

      await app.press(agentRow(KEEPER));
      const add: Which = { name: "Choose a repository", kind: "AppButton" };
      await app.press(await scrolled(app, add));
      await app.one({ text: "A repository it works on", kind: "DialogTitle" });
      const choose = async (folder: string): Promise<void> => {
        await app.press({ name: "Folder path" });
        app.key("ctrl+a");
        app.type(folder);
        await app.settle();
        await app.press({ name: /^Choose (a|no)-repository$/, kind: "AppButton" });
      };
      await choose(plain);
      await app.one({ text: `There is no git repository in ${plain}.` }, 20_000);
      app.picture("agents-no-repository");
      await choose(repo);
      await app.gone({ name: "Folder path" }, 20_000);
      await until("the repository on the server", () => kept(server).includes(`"repo":"${repo}"`));
      await scrolled(app, { text: /^Each job works in a copy of its own/ });
      await app.settle();
      app.picture("agents-repository");
      await app.one({ name: "Choose another" });
      await app.press({ name: `Take away ${repo}` });
      await app.one(add);
      await until("no repository on the server", () => !kept(server).includes(`"repo":"`));
    },
  );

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
  // Out of the list at the press; the server's answer is what takes its page away.
  await app.gone(agentRow("Gym"), 500);
  await app.one({ text: KEEPER, in: await app.one(page) });
  app.key("alt+Right");
  await app.settle();
  await app.one({ text: KEEPER, in: await app.one(page) });
});

check("how many jobs work at once is in the settings", async ({ app }) => {
  app.key("ctrl+comma");
  await app.press({
    kind: "ItemDelegate",
    name: "App",
    in: await app.one({ id: "settings-sheet" }),
  });
  const choice: Which = { name: "Jobs at work at once", kind: "Picker" };
  for (let turn = 0; turn < 10 && (await app.all(choice)).length === 0; turn += 1) {
    app.wheel(await app.one({ id: "settings-sheet" }), 3);
    await app.settle(1_000);
  }
  await app.press(choice);
  await app.settle();
  app.key("Home", "Return");
  await app.settle();
  app.picture("agents-setting");
  await app.one({ text: "1", in: await app.one(choice) });
});
