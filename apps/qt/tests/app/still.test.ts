import { afterAll, beforeAll, expect, test } from "bun:test";
import { type ChildProcess, spawn } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Desktop, Item } from "./desktop";
import { closePanel, DOINGS, longChat, openWorkbench, PANELS, shows } from "./doings";
import { railButton } from "./line";
import { HAS_OWN, type Own, openOwn } from "./own";
import { until } from "./server";

/**
 * How long each thing a person does holds the window still, one at a time (`own.ts` data):
 *   OMP_TEST_STEPS  which: `all`, or words of their names, with `;` between them
 *   OMP_TEST_TIMES  how often each (5)
 * With OMP_DESKTOP_QML_PROFILE=<port> Qt's profiler watches each: its trace is kept in OMP_TEST_OUT as `<step>-<time>.qtd`,
 * which `frames.ts` reads. OMP_TEST_WATCH is a command that runs beside each until it is done (`perf record -g -p $PID
 * -o "$FILE.perf"`).
 */
const WANTED = process.env.OMP_TEST_STEPS ?? "";
const TIMES = Number(process.env.OMP_TEST_TIMES ?? 5);
const STILL = Number(process.env.OMP_TEST_STILL_MS ?? 200);
const WATCH = process.env.OMP_TEST_WATCH;
const PORT = process.env.OMP_DESKTOP_QML_PROFILE;
const OUT = process.env.OMP_TEST_OUT ?? "";

/** What is done `times` times: made ready out of the measure, then done. */
interface Step {
  readonly name: string;
  ready?(app: Desktop, time: number): Promise<unknown>;
  run(app: Desktop, time: number, own: Own): Promise<unknown>;
}
/** A chat with months of its own, another each time; its row is pressed as a person does. */
async function otherChat(app: Desktop, time: number): Promise<void> {
  await app.press(await otherRow(app, time));
  await shows(app, { id: "transcript" }, "the chat");
}
async function otherRow(app: Desktop, time: number): Promise<Item> {
  const list = await app.one({ id: "chat-list" });
  const rows = (await app.all({ kind: "ChatListRow", in: list })).filter(
    (row) => !row.selected && row.seen === undefined && / \d+(?:,|$)/.test(row.name ?? ""),
  );
  const row = rows[time % Math.max(1, rows.length)];
  if (row === undefined) throw new Error("no other chat in the list");
  return row;
}
async function thread(app: Desktop, time: number): Promise<void> {
  const panel = await openWorkbench(app);
  // A chat may have no open thread.
  if (panel === undefined) return;
  const rows = (await app.all({ kind: "ThreadRow", in: panel })).filter((row) => !row.seen);
  await app.press(rows[time % rows.length] as Item);
  await shows(app, { id: "thread-entries" }, "the thread");
}

const STEPS: readonly Step[] = [
  ...PANELS.flatMap((panel) => [
    {
      name: `open ${panel}`,
      ready: closePanel,
      run: async (app: Desktop) => {
        await app.press(railButton(panel));
        await shows(app, { id: "side-panel" }, panel);
      },
    },
    {
      name: `another chat beside ${panel}`,
      ready: async (app: Desktop) => {
        if ((await app.all({ name: `Close ${panel}` })).length === 0)
          await app.press(railButton(panel));
        if (panel === "Workbench") await openWorkbench(app);
      },
      run: otherChat,
    },
    {
      name: `the long chat beside ${panel}`,
      ready: async (app: Desktop, time: number) => {
        await otherChat(app, time);
        if ((await app.all({ name: `Close ${panel}` })).length === 0)
          await app.press(railButton(panel));
      },
      run: longChat,
    },
  ]),
  {
    name: "another chat, a thread open in both",
    ready: async (app, time) => {
      await otherChat(app, time);
      await thread(app, time);
      await longChat(app);
      await thread(app, time);
    },
    run: async (app, time) => {
      await otherChat(app, time);
      await app.settle();
      await longChat(app);
    },
  },
  {
    name: "a thread from the list",
    ready: async (app) => {
      await longChat(app);
      await openWorkbench(app);
    },
    run: thread,
  },
  {
    name: "the closed threads",
    ready: async (app) => {
      await longChat(app);
      await openWorkbench(app);
      await app.press({ kind: "PanelButton", name: /^Open \d/ });
    },
    run: (app) => app.press({ kind: "PanelButton", name: /^Closed \d/ }),
  },
  ...["Overview", "Workbench", "Chats", "Tasks", "Usage", "Statistics", "To do"].map((tab) => ({
    name: `dashboard: ${tab}`,
    run: async (app: Desktop) => {
      app.key("ctrl+shift+d");
      const dashboard = await app.one({ id: "dashboard" });
      await app.press({ text: tab, kind: "Label", in: dashboard, at: 0 });
      await app.settle(3_000);
      app.wheel(dashboard, 8);
      await app.settle(2_000);
      app.key("ctrl+shift+w");
      await app.gone({ id: "dashboard" });
    },
  })),
  {
    name: "each page of settings",
    run: async (app) => {
      app.key("ctrl+comma");
      const sheet = await app.one({ id: "settings-sheet" });
      const pages = (await app.all({ kind: "ItemDelegate", in: sheet })).length;
      for (let at = 0; at < pages; at += 1) {
        await app.press({ kind: "ItemDelegate", in: sheet, at });
        await app.settle(1_500);
        app.wheel(sheet, 6);
        await app.settle(1_000);
      }
      app.key("Escape");
      await app.gone({ id: "settings-sheet" });
    },
  },
  {
    name: "a long reply beside a chat that is read",
    ready: async (app) => {
      await app.newChat();
      await app.say("long_reply_probe");
      await longChat(app);
    },
    run: async (app) => {
      const chat = await app.one({ id: "transcript" });
      for (let turn = 0; turn < 12; turn += 1) {
        app.wheel(chat, turn < 6 ? -6 : 6);
        await Bun.sleep(400);
      }
    },
  },
  {
    name: "a long chat, read up and back",
    ready: longChat,
    run: async (app) => {
      const chat = await app.one({ id: "transcript" });
      for (let turn = 0; turn < 50; turn += 1) {
        app.wheel(chat, turn < 25 ? -8 : 8);
        await Bun.sleep(120);
      }
    },
  },
  ...["stream_figures", "stream_math", "table_probe"].map((words) => ({
    name: `a reply with ${words}`,
    ready: (app: Desktop) => app.newChat(),
    run: async (app: Desktop) => {
      await app.say(words);
      await app.settle(3_000);
    },
  })),
  ...DOINGS.filter(({ name }) => !/nothing|line away/.test(name)).map((doing) => ({
    name: `robot: ${doing.name}`,
    run: (_app: Desktop, _time: number, own: Own) => doing.run(own),
  })),
];

let own: Own | undefined;
let profiler: ChildProcess | undefined;
const on = HAS_OWN && WANTED !== "";
beforeAll(async () => {
  if (!on) return;
  if (PORT !== undefined)
    profiler = spawn("qmlprofiler", ["--attach", "127.0.0.1", "--port", PORT, "--interactive"], {
      stdio: ["pipe", "ignore", "ignore"],
    });
  own = await openOwn();
  // The app starts only once the profiler records: what it has so far goes.
  profiler?.stdin?.write("record\nclear\n");
}, 300_000);
afterAll(async () => {
  profiler?.stdin?.write("quit\n");
  await own?.close();
}, 60_000);

const wanted = WANTED.split(";").map((name) => name.trim());
for (const step of on ? STEPS : [])
  if (WANTED === "all" || wanted.some((name) => step.name.includes(name)))
    test(step.name, async () => {
      const { app } = own as Own;
      const stood: number[] = [];
      const worked: number[] = [];
      for (let time = 0; time < TIMES; time += 1) {
        await step.ready?.(app, time);
        await app.settle();
        const said = app.log().length;
        await app.stood();
        const name = join(OUT, `${step.name.replace(/[^a-z0-9]+/gi, "-")}-${time}`);
        profiler?.stdin?.write("record\n");
        const env = { ...process.env, PID: String(app.pid), FILE: name };
        const watch =
          WATCH === undefined
            ? undefined
            : spawn("sh", ["-c", `exec ${WATCH}`], { env, stdio: "ignore" });
        if (watch !== undefined) await Bun.sleep(500);
        await step.run(app, time, own as Own);
        await app.settle();
        const still = await app.stood();
        stood.push(still);
        worked.push(app.busy);
        if (watch !== undefined) {
          const ended = new Promise((resolve) => watch.once("exit", resolve));
          watch.kill("SIGINT");
          await ended;
        }
        if (profiler !== undefined) {
          const file = `${name}.qtd`;
          profiler.stdin?.write(`flush ${file}\n`);
          await until("the trace", () => existsSync(file) && Bun.file(file).size > 0, 60_000);
          await Bun.sleep(1_000);
        }
        if (still > 100 && OUT !== "")
          appendFileSync(
            join(OUT, "still.txt"),
            `\n== ${step.name}, ${time}: ${still} ms\n${app.log().slice(said)}`,
          );
      }
      const line = [...stood].sort((a, b) => a - b);
      const work = [...worked].sort((a, b) => a - b);
      const said = `still | ${step.name} | middle ${line[TIMES >> 1]} | worst ${line.at(-1)} | ${stood.join(" ")} | work: middle ${work[TIMES >> 1]} | worst ${work.at(-1)} | ${worked.join(" ")}`;
      console.log(said);
      if (OUT !== "") appendFileSync(join(OUT, "still.md"), `${said}\n`);
      expect(line.at(-1)).toBeLessThanOrEqual(STILL);
    }, 600_000);
