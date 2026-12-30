import {
  appendFileSync,
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { BrowserContextOptions, Page } from "@playwright/test";
import { chats, messageBox, rail, workbenchBox } from "../bad-lines/app";
import { codeToType, expect, type RealApp, realTest } from "../e2e/real-omp";
import {
  ASKED,
  LEFT_ALONE,
  type Moment,
  momentTable,
  notWords,
  numbers,
  pick,
  plain,
} from "./choices";

/**
 * A robot that uses the app by itself, in two of the browser's tabs: it presses what it sees, scrolls, types, sends,
 * changes the window's size, loads the page anew, while chats write and the server starts anew. It knows the way back to a
 * chat and little else, so it also comes where no test goes. It judges by what holds everywhere: the page shows something
 * and breaks nowhere, lets one out again, and each message is in its chat once. What moved by itself, stood still or did
 * not fit the app tells of itself.
 */
const MINUTES = Number(process.env.ROBOT_MINUTES ?? 0);
const SEED = Number(process.env.ROBOT_SEED ?? 1);
const BROWSER = (process.env.ROBOT_BROWSER ?? "chromium") as "chromium" | "firefox" | "webkit";
const OUT = resolve(process.cwd(), "test-results");

realTest.use({
  browserName: BROWSER,
  channel: BROWSER === "chromium" ? "chrome" : "",
  seedSessions: 12,
  seedLongTurn: 60,
  seedWorkspace: {
    gitRepo: true,
    files: {
      "README.md": "# Read me\n\nWords to read, and [the plan](notes/plan.md).\n",
      "notes/plan.md": `# The plan\n\n${"A line of the plan that goes on for a while. ".repeat(40)}\n`,
      "notes/numbers.csv": "Town,People\nSome-town,30\nFew-town,4\n",
      "notes/data.json": '{"first":{"inner":"words"},"list":[1,2.5,true]}',
      "src/main.ts": 'export const words = ["one", "two"];\n'.repeat(400),
    },
  },
});

/** Something the page shows that the mouse reaches, and where. */
interface Thing {
  readonly name: string;
  readonly role: string;
  readonly x: number;
  readonly y: number;
}

/** In the page: what can be pressed or typed into, where the mouse would really meet it. */
function reachable(): Thing[] {
  const found: Thing[] = [];
  const asked =
    "a[href],button,summary,select,input,textarea,[contenteditable=true],[role=button],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=option],[role=tab],[role=switch],[role=checkbox],[role=radio],[role=treeitem]";
  for (const element of document.querySelectorAll<HTMLElement>(asked)) {
    const box = element.getBoundingClientRect();
    if (box.width < 4 || box.height < 4) continue;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    if (x <= 0 || y <= 0 || x >= innerWidth || y >= innerHeight) continue;
    const top = document.elementFromPoint(x, y);
    if (top === null || !(element.contains(top) || top.contains(element))) continue;
    if ((element as HTMLButtonElement).disabled) continue;
    const name = element.getAttribute("aria-label") ?? element.title ?? "";
    const typed = element.matches(
      "input:not([type=checkbox],[type=radio]),textarea,[contenteditable=true]",
    );
    found.push({
      name: (name || element.innerText || "").trim().slice(0, 120),
      role: typed ? "typed" : (element.getAttribute("role") ?? element.tagName.toLowerCase()),
      x,
      y,
    });
  }
  return found;
}

/** The chats of the list, by the button that opens each. */
const rows = (page: Page) =>
  chats(page).locator(
    'li button:not([aria-label="Pin"], [aria-label="Unpin"], [aria-label="More"])',
  );

/** What is only ever sent to the chat's own folder, or off the page: a real person's press, but none for a robot. */
const LEADS_AWAY = /^(open in|attach|choose|download|print|full screen)/i;

/** Whether `text` has these words of the robot's: "robot 3-1" is no part of "robot 3-12". */
const holds = (text: string, words: string): boolean => new RegExp(`${words}(?!\\d)`).test(text);

/** The reader's messages in the chats' files, a line each. */
function inFiles(app: RealApp): readonly string[] {
  const folder = join(app.agentDir, "sessions");
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".jsonl"))
    .flatMap((name) => readFileSync(join(folder, name), "utf8").split("\n"))
    .filter((line) => line.includes('"role":"user"'));
}

/** How often `words` were said in any chat: a copy of a chat has its messages with the same ids. */
const said = (lines: readonly string[], words: string): number =>
  new Set(
    lines
      .filter((line) => holds(line, words))
      .map((line) => (JSON.parse(line) as { id: string }).id),
  ).size;

/**
 * In the page, before the app: what happens to its text fields, the last of it kept in `told`. A letter that was typed
 * and is not there was never given by the browser, went elsewhere, or was written over; only this tells which.
 */
function keepTyping(): void {
  const told: string[] = [];
  Object.assign(window, { told });
  const tell = (what: string, field: EventTarget | null) => {
    const { value, selectionStart, selectionEnd } = field as HTMLTextAreaElement;
    const place = field instanceof HTMLElement ? field.tagName : String(field);
    const holds =
      typeof value === "string" ? ` "${value.slice(0, 16)}" ${selectionStart}-${selectionEnd}` : "";
    told.push(`${Math.round(performance.now())} ${what} ${place}${holds}`);
    if (told.length > 90) told.splice(0, 30);
  };
  for (const kind of ["keydown", "beforeinput", "input", "focusin", "focusout"])
    document.addEventListener(
      kind,
      (event) => {
        const { key, data, inputType } = event as KeyboardEvent & InputEvent;
        tell([kind, key ?? data, inputType].filter(Boolean).join(" "), event.target);
      },
      true,
    );
  const field = HTMLTextAreaElement.prototype;
  const value = Object.getOwnPropertyDescriptor(field, "value");
  const select = field.setSelectionRange;
  if (value === undefined) return;
  Object.defineProperty(field, "value", {
    ...value,
    set(next: string) {
      tell(`the app writes "${String(next).slice(0, 16)}" over`, this);
      value.set?.call(this, next);
    },
  });
  field.setSelectionRange = function (...range) {
    tell(`the app selects ${range[0]}-${range[1]} in`, this);
    select.apply(this, range);
  };
}

/** What `doing` gives, or a failure once nobody would wait for it any longer: a page that ended answers nothing. */
const within = <T>(ms: number, doing: Promise<T>): Promise<T> =>
  Promise.race([
    doing,
    new Promise<never>((_, fail) =>
      setTimeout(() => fail(new Error(`not done in ${ms / 1_000} s`)), ms),
    ),
  ]);

function moments(app: RealApp): Moment[] {
  const folder = join(dirname(app.appDataDir), "logs", "moments");
  try {
    return readdirSync(folder)
      .flatMap((day) => readFileSync(join(folder, day), "utf8").split("\n"))
      .filter((line) => line.includes('"ev":"moment"'))
      .map((line) => JSON.parse(line) as Moment);
  } catch {
    return [];
  }
}

/** What a browser says of a server that is away for a moment, and of a watched box that changed twice in one picture. */
const AWAY =
  /WebSocket|Failed to load resource|NetworkError|Load failed|fetch|establish a connection|interrupted while the page was loading|ResizeObserver loop/i;

const SIZES = [
  { width: 1600, height: 1000 },
  { width: 1600, height: 1000 },
  { width: 1280, height: 720 },
  { width: 1180, height: 820 },
  { width: 860, height: 700 },
  { width: 390, height: 844 },
];

realTest(
  `a robot uses the app for ${MINUTES} minutes (${BROWSER}, seed ${SEED})`,
  async ({ realApp, browser }) => {
    realTest.skip(MINUTES === 0, "only when asked for: ROBOT_MINUTES");
    realTest.setTimeout((MINUTES + 12) * 60_000);
    // The server is stopped and started under the pages, so what they asked it for in between fails.
    realApp.allowProblem(AWAY);
    const random = numbers(SEED);
    const between = (least: number, most: number) => least + random() * (most - least);
    const place = join(OUT, `robot-${BROWSER}-${SEED}`);
    mkdirSync(place, { recursive: true });
    let count = 0;
    const note = (what: Record<string, unknown>) =>
      appendFileSync(
        join(place, "robot.jsonl"),
        `${JSON.stringify({ t: new Date().toISOString(), n: count, ...what })}\n`,
      );
    const found: string[] = [];

    /** A browser of its own. */
    const browse = async (options: BrowserContextOptions = {}) => {
      const context = await browser.newContext(options);
      await context.addInitScript(keepTyping);
      // Playwright's WebKit ends its page when asked for the push subscription, as Settings does; Safari answers.
      if (BROWSER === "webkit")
        await context.addInitScript(() => {
          Object.defineProperty(ServiceWorkerRegistration.prototype, "pushManager", {
            value: undefined,
          });
          Reflect.deleteProperty(window, "PushManager");
        });
      return context;
    };
    // Paired as a person's device is: the launch link's key is another one each time the server starts.
    const owner = await realApp.open({ path: "/", context: await browse() });
    owner.setDefaultTimeout(60_000);
    const code = (await codeToType(owner)).replace("-", "");
    // A film of each tab, to see what moved: its name and when it began are in the log.
    const context = await browse(
      process.env.ROBOT_FILMS === "1"
        ? { recordVideo: { dir: join(place, "films"), size: { width: 1280, height: 800 } } }
        : {},
    );
    const first = await realApp.open({ path: "/", hash: `#pair=${code}`, context });
    await owner.context().close();
    /** A tab of the robot's own is being opened: it is no page a link opened. */
    let opening = false;
    const openTab = async () => {
      opening = true;
      try {
        return await realApp.open({ path: "/", hash: "", context });
      } finally {
        opening = false;
      }
    };
    const pages: Page[] = [first, await openTab()];
    const ended = new Set<Page>();
    const watch = (page: Page) => {
      void page
        .video()
        ?.path()
        .then((film) => note({ film: basename(film) }));
      page.on("dialog", (dialog) => void dialog.accept().catch(() => undefined));
      page.on("crash", () => {
        ended.add(page);
        found.push(`the page ended by itself, at doing ${count}`);
        note({ found: "the page ended by itself" });
      });
    };
    const finds = (page: Page, what: string, name: string) => {
      const file = `${count}-${name}.png`;
      found.push(`${what}, at doing ${count} (${file})`);
      note({ found: what });
      return page.screenshot({ path: join(place, file) }).catch(() => undefined);
    };
    for (const page of pages) watch(page);
    let page = first;
    // The browser draws a tab behind another once a second.
    await page.bringToFront();

    const press = async (thing: Thing, button: "left" | "right" = "left") => {
      note({ press: thing.name.slice(0, 80), role: thing.role, button });
      await page.mouse.move(thing.x, thing.y, { steps: 3 });
      await page.mouse.click(thing.x, thing.y, { button });
    };

    /** The app in a new tab in place of the one looked at. */
    const openAnew = async (): Promise<void> => {
      const at = pages.indexOf(page);
      await within(5_000, page.close()).catch(() => undefined);
      page = await openTab();
      watch(page);
      pages[at] = page;
      await page.bringToFront();
    };

    /** What leads to a chat from anywhere, the nearest first. */
    const ways = () => [
      page.getByRole("button", { name: "Chat", exact: true }).first(),
      page.getByRole("button", { name: /^Back to/ }).first(),
      rows(page).first(),
      page.getByRole("button", { name: "New chat", exact: true }).first(),
      page.getByRole("button", { name: "Show the chat list", exact: true }).first(),
    ];
    /** Back to a chat with nothing over it, as a person would find it: Escape, then what leads there. */
    const toChat = async (): Promise<void> => {
      for (let tries = 0; tries < 8; tries += 1) {
        const box = messageBox(page).first();
        if (await box.isVisible()) {
          const over = await box.evaluate((element) => {
            const { x, y, width, height } = element.getBoundingClientRect();
            const top = document.elementFromPoint(x + width / 2, y + height / 2);
            return top !== null && !element.contains(top) && !top.contains(element);
          });
          if (!over) return;
        }
        await page.keyboard.press("Escape");
        await page.waitForTimeout(300);
        if (tries === 0) continue;
        for (const way of ways())
          if (await way.isVisible()) {
            await way.click({ timeout: 2_000 }).catch(() => undefined);
            break;
          }
        await page.waitForTimeout(300);
      }
      if (await messageBox(page).first().isVisible()) return;
      const names = (await page.evaluate(reachable)).map(({ name }) => name).filter(Boolean);
      await finds(page, `no way back to a chat from: ${names.slice(0, 12).join(" | ")}`, "stuck");
      await openAnew();
    };

    const wheel = async () => {
      const size = page.viewportSize() ?? { width: 1280, height: 720 };
      await page.mouse.move(size.width * between(0.05, 0.95), size.height * between(0.15, 0.85));
      const up = random() < 0.6;
      const steps = Math.ceil(between(1, 12));
      note({ wheel: up ? "up" : "down", steps });
      for (let step = 0; step < steps; step += 1) {
        await page.mouse.wheel(0, (up ? -1 : 1) * between(40, 900));
        await page.waitForTimeout(between(5, 60));
      }
    };

    const sent: { readonly words: string; readonly doing: number }[] = [];
    /** Those that came back into a box, and were written over there. */
    const back = new Set<string>();
    /** Those the robot took back into the box itself, to send them once more. */
    const again = new Set<string>();
    const unsaid = () => {
      const lines = inFiles(realApp);
      return sent.filter(({ words }) => said(lines, words) === 0);
    };
    /** In no file as the robot had deleted a chat: said there, or still waiting there or elsewhere. */
    const deleted = new Set<string>();
    const missing = () => unsaid().filter(({ words }) => !back.has(words) && !deleted.has(words));
    const pressed = new Map<string, number>();
    const seldom = (thing: Thing) => 1 / (1 + (pressed.get(plain(thing.name)) ?? 0));
    const doings: readonly {
      readonly name: string;
      readonly often: number;
      readonly run: () => Promise<unknown>;
    }[] = [
      {
        name: "presses something",
        often: 40,
        run: async () => {
          const things = (await page.evaluate(reachable)).filter(
            ({ name, role }) =>
              role !== "typed" && name !== "" && !LEFT_ALONE.test(name) && !LEADS_AWAY.test(name),
          );
          const thing = pick(random, things, seldom);
          if (thing === undefined) return;
          pressed.set(plain(thing.name), (pressed.get(plain(thing.name)) ?? 0) + 1);
          await press(thing, random() < 0.06 ? "right" : "left");
          if (thing.name === "Delete") {
            await page.waitForTimeout(3_000);
            for (const { words } of unsaid()) deleted.add(words);
          }
          if (thing.name !== "Edit this message") return;
          await page.waitForTimeout(300);
          const box = messageBox(page).first();
          const there = await box.inputValue({ timeout: 1_000 }).catch(() => "");
          for (const { words } of sent) if (holds(there, words)) again.add(words);
        },
      },
      { name: "scrolls", often: 18, run: wheel },
      {
        name: "reads a chat",
        often: 9,
        run: async () => {
          await toChat();
          const all = await rows(page).count();
          if (all === 0) return;
          await rows(page)
            .nth(Math.floor(random() * all))
            .click();
          for (let times = between(1, 6); times > 0; times -= 1) await wheel();
          const down = page.getByRole("button", { name: /^Jump to/ });
          if (random() < 0.4 && (await down.isVisible())) await down.click();
        },
      },
      {
        name: "writes in the Workbench",
        often: 3,
        run: async () => {
          await toChat();
          await rail(page, "Workbench").click();
          await workbenchBox(page).fill(`A thread of the robot's ${count}\nWith a second line.`);
          await workbenchBox(page).press("Enter");
          await page.waitForTimeout(500);
          await wheel();
        },
      },
      {
        name: "writes to a chat",
        often: 8,
        run: async () => {
          await toChat();
          const box = messageBox(page).first();
          const words = `robot ${SEED}-${count} ${pick(random, ASKED)}`.trim();
          await box.click();
          // What was not sent yet as Stop was pressed comes back into the box: written over here, it is not lost.
          const there = await box.inputValue();
          for (const one of sent) if (holds(there, one.words)) back.add(one.words);
          await box.fill("");
          await page.keyboard.type(words, { delay: 5 });
          if (random() < 0.15) {
            note({ typed: words });
            return;
          }
          await page.keyboard.press("Enter");
          await page.waitForTimeout(150);
          // A chat that is still opening keeps the words in its box, and says so; on a phone's width Enter ends a line.
          const left = await box.inputValue().catch(() => "");
          const kept = left.includes(words);
          if (!kept && left.trim() !== "") {
            const told = await page.evaluate(() => (window as unknown as { told: string[] }).told);
            note({ typed: words, holds: left, over: there, told });
            await finds(page, `"${words}" was typed, and the box holds "${left}"`, "letters");
            return;
          }
          if (!kept) sent.push({ words, doing: count });
          note({ [kept ? "kept" : "sent"]: words, at: page.url().split("#").at(-1) });
        },
      },
      {
        name: "types somewhere",
        often: 4,
        run: async () => {
          const into = pick(
            random,
            (await page.evaluate(reachable)).filter(
              ({ role, name }) => role === "typed" && !/^Message$/.test(name),
            ),
          );
          if (into === undefined) return;
          await press(into);
          await page.keyboard.type("robot", { delay: 5 });
          if (random() < 0.4) await page.keyboard.press("Enter");
        },
      },
      {
        name: "presses a key",
        often: 7,
        run: async () => {
          const key = pick(random, [
            "Escape",
            "Escape",
            "Tab",
            "Shift+Tab",
            "ArrowDown",
            "ArrowUp",
            "PageUp",
            "End",
            "Control+k",
            "Control+b",
            "Alt+ArrowLeft",
          ]);
          note({ key });
          await page.keyboard.press(key ?? "Escape");
          if (key !== "ArrowUp") return;
          // In an empty box it brings back what was sent last, and a later press sends that once more.
          const box = messageBox(page).first();
          const there = await box.inputValue({ timeout: 1_000 }).catch(() => "");
          for (const { words } of sent) if (holds(there, words)) again.add(words);
        },
      },
      {
        name: "changes the window's size",
        often: 2,
        run: async () => {
          const size = pick(random, SIZES) ?? { width: 1600, height: 1000 };
          note({ size });
          await page.setViewportSize(size);
        },
      },
      {
        name: "looks at the other tab",
        often: 4,
        run: async () => {
          page = pages.find((other) => other !== page) ?? page;
          await page.bringToFront();
        },
      },
      { name: "loads the page anew", often: 1.2, run: () => page.reload() },
      {
        name: "closes the tab and opens the app again",
        often: 0.6,
        run: openAnew,
      },
      { name: "the server starts anew", often: 0.4, run: () => realApp.restartServer() },
    ];

    context.on("page", (opened) => {
      // What a link opens beside the app.
      if (!opening) setTimeout(() => void opened.close().catch(() => undefined), 3_000);
    });

    const bad = new Set<string>();
    const looks = async () => {
      const names = await page.evaluate(() =>
        [...document.querySelectorAll("button,[role],h1,h2,h3,label,th,td")].map(
          (element) => element.getAttribute("aria-label") ?? element.textContent?.trim() ?? "",
        ),
      );
      for (const words of notWords(names))
        if (!bad.has(words)) {
          bad.add(words);
          await finds(page, `shows "${words}"`, "words");
        }
      const empty = () => page.evaluate(() => document.body.innerText.trim().length < 5);
      if (!(await empty())) return;
      await page.waitForTimeout(4_000);
      if (await empty()) {
        await finds(page, "shows nothing at all for four seconds", "empty");
        await page.reload();
      }
    };

    await toChat();
    const done = new Map<string, number>();
    const began = Date.now();
    let failures = 0;
    let told = realApp.problems.length;
    while (Date.now() - began < MINUTES * 60_000) {
      count += 1;
      const doing = pick(random, doings, ({ often }) => often);
      if (doing === undefined) break;
      note({ doing: doing.name });
      done.set(doing.name, (done.get(doing.name) ?? 0) + 1);
      try {
        if (ended.has(page) || page.isClosed()) await openAnew();
        await within(90_000, doing.run());
        await page.waitForTimeout(between(10, 400));
        await within(20_000, looks());
        if (count % 50 === 0) await toChat();
        failures = 0;
      } catch (failure) {
        note({ failed: String(failure).slice(0, 400) });
        failures += 1;
        if (failures % 6 === 5) {
          await finds(
            page,
            `six doings in a row fail: ${String(failure).slice(0, 200)}`,
            "failing",
          );
          await openAnew().catch(() => undefined);
        }
      }
      for (const problem of realApp.problems.slice(told))
        if (!AWAY.test(problem)) await finds(page, problem.slice(0, 500), "problem");
      told = realApp.problems.length;
    }
    const lasted = (Date.now() - began) / 60_000;

    // What was sent last still goes, and omp writes a message into its chat's file as its turn ends.
    for (const until = Date.now() + 120_000; missing().length > 0 && Date.now() < until; )
      await new Promise((later) => setTimeout(later, 2_000));
    // One in no file may still wait in its chat, behind a question of omp's or a long turn: it stands there then.
    const waits = new Set<string>();
    if (missing().length > 0) {
      await openAnew();
      // The list comes after the page, and on a phone's width it stands in a drawer: no row would be looked into.
      await page.setViewportSize({ width: 1280, height: 800 });
      await rows(page)
        .first()
        .waitFor({ timeout: 60_000 })
        .catch(() => undefined);
      await page.waitForTimeout(2_000);
      // A group the robot folded has no rows: what waits in its chats counted as lost.
      const folded = chats(page).locator('h2 button[aria-expanded="false"]');
      for (let left = await folded.count(); left > 0; left -= 1)
        await folded
          .first()
          .click({ timeout: 5_000 })
          .catch(() => undefined);
      const all = await rows(page).count();
      for (let at = 0; at < all; at += 1) {
        await rows(page)
          .nth(at)
          .click({ timeout: 5_000 })
          .catch(() => undefined);
        // A chat whose program ended with the server is started first, and then has what waits in it.
        await expect(messageBox(page).first())
          .toHaveAttribute("data-live", "true", { timeout: 30_000 })
          .catch(() => undefined);
        await page.waitForTimeout(1_000);
        const shown = await page.evaluate(() =>
          [
            document.body.innerText,
            ...[...document.querySelectorAll("textarea")].map(({ value }) => value),
          ].join("\n"),
        );
        for (const { words, doing } of missing())
          if (holds(shown, words) && !waits.has(words)) {
            waits.add(words);
            note({ waits: words, sentAt: doing });
            await page.screenshot({ path: join(place, `${doing}-waits.png`) });
          }
      }
    }
    for (const { words, doing } of missing())
      if (!waits.has(words)) found.push(`"${words}" is in no chat, at doing ${doing}`);
    const lines = inFiles(realApp);
    for (const { words, doing } of sent)
      if (!again.has(words) && said(lines, words) > 1)
        found.push(`"${words}" is in its chat more than once, at doing ${doing}`);

    // The page tells what it saw as it leaves the front.
    for (const each of pages)
      await each
        .evaluate(() => {
          Object.defineProperty(document, "visibilityState", {
            value: "hidden",
            configurable: true,
          });
          document.dispatchEvent(new Event("visibilitychange"));
        })
        .catch(() => undefined);
    await new Promise((later) => setTimeout(later, 3_000));
    // What to look into a find with.
    cpSync(join(dirname(realApp.appDataDir), "logs"), join(place, "logs"), { recursive: true });
    cpSync(join(realApp.agentDir, "sessions"), join(place, "sessions"), { recursive: true });
    const report = [
      `# A robot in the browser: ${BROWSER}, seed ${SEED}`,
      "",
      `${count} doings in ${lasted.toFixed(0)} minutes; ${sent.length} messages sent; ${pressed.size} different things pressed.`,
      "",
      ...found.map((each) => `- FOUND ${each}`),
      ...[...waits].map((words) => `- still waits in its chat: "${words}"`),
      ...[...deleted].map(
        (words) => `- gone with a deleted chat, or not said yet then: "${words}"`,
      ),
      ...[...new Set(realApp.misfits)].map((each) => `- MISFIT ${each}`),
      "",
      ...momentTable(moments(realApp)),
      "",
      "| What the robot did | Times |",
      "|---|---|",
      ...[...done.entries()].map(([name, times]) => `| ${name} | ${times} |`),
      "",
    ].join("\n");
    writeFileSync(join(place, "report.md"), report);
    writeFileSync(
      join(place, "pressed.json"),
      JSON.stringify(
        Object.fromEntries([...pressed].sort(([, one], [, two]) => two - one)),
        null,
        1,
      ),
    );
    console.log(report.replace(/^/gm, "TABLE "));
    realApp.allowMisfit(/./);
    realApp.allowProblem(/./);
    expect(found).toEqual([]);
  },
);
