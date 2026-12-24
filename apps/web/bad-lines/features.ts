import { randomBytes } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  type App,
  chatRow,
  chats,
  FILES,
  LONG_TURN,
  messageBox,
  panel,
  rail,
  stands,
  THREAD,
  there,
  thread,
  workbenchBox,
} from "./app";

/** Something the app shows: how a person gets to it, and how to tell that its content is there. */
export interface Feature {
  readonly name: string;
  /** What comes before it and is not timed: the dialog it is in opens. */
  before?(app: App): Promise<void>;
  act(app: App): Promise<void>;
  /** The app shows that it took the click. */
  reacts(app: App): Promise<boolean>;
  /** The content stands there: the words that are in it only once it does, and nothing that says it waits. */
  done(app: App): Promise<boolean>;
  /** Puts things back, so it can be done again. */
  back(app: App): Promise<void>;
}

/** A part of the page that opens, shows `words`, and closes again. */
function opens(
  name: string,
  part: (page: Page) => Locator,
  words: RegExp,
  act: (page: Page) => Promise<void>,
  back: (page: Page) => Promise<void> = (page) => page.keyboard.press("Escape"),
): Feature {
  return {
    name,
    act: ({ page }) => act(page),
    reacts: ({ page }) => there(part(page)),
    done: ({ page }) => stands(part(page), words),
    back: async ({ page }) => {
      await back(page);
      await part(page).first().waitFor({ state: "hidden", timeout: 10_000 });
    },
  };
}

/** A side panel: its button opens it and closes it. */
const sidePanel = (name: string, words: RegExp): Feature =>
  opens(
    `${name} panel`,
    (page) => panel(page, name),
    words,
    (page) => rail(page, name).click(),
    (page) => rail(page, name).click(),
  );

const PANELS: readonly Feature[] = [
  sidePanel("Usage", /This chat[\s\S]*Your accounts/),
  sidePanel("Agents", /No subagents in this chat yet/),
  sidePanel("Progress", /Goal[\s\S]*Todos/),
  sidePanel("Jobs", /No background jobs/),
  sidePanel("Workbench", new RegExp(THREAD)),
  sidePanel("Questions", /./),
  sidePanel("Files", new RegExp(Object.keys(FILES)[0] as string)),
  sidePanel("Ports", /./),
  sidePanel("Browser", /Chats use/),
  sidePanel("Agent access", /./),
];

/** The menus of the message box and of the chat list. */
const menuPart = (page: Page): Locator => page.getByRole("menu");
const boxOf = (page: Page): Locator => messageBox(page).last();
const typed = (text: string) => async (page: Page) => {
  await boxOf(page).click();
  await boxOf(page).pressSequentially(text);
};
const untyped = async (page: Page): Promise<void> => {
  await page.keyboard.press("Escape");
  await boxOf(page).fill("");
};

const MENUS: readonly Feature[] = [
  opens(
    "Model menu",
    (page) => page.locator("[data-tour='model-menu']"),
    /Fake Model/,
    (page) =>
      page
        .getByRole("button", { name: /^Model: / })
        .last()
        .click(),
  ),
  opens("Thinking menu", menuPart, /low|medium|high|no thinking levels/, (page) =>
    page
      .getByRole("button", { name: /^Thinking: / })
      .last()
      .click(),
  ),
  opens(
    "Commands menu (/)",
    (page) => page.getByRole("listbox", { name: "omp's commands" }),
    /\/\w+/,
    typed("/"),
    untyped,
  ),
  opens(
    "Files menu (@)",
    (page) => page.getByRole("listbox", { name: /^Files/ }),
    /README\.md/,
    typed("@"),
    untyped,
  ),
  opens(
    "Palette",
    (page) =>
      page.getByRole("dialog").filter({
        has: page.getByRole("combobox", { name: "Search the palette" }),
      }),
    /hello/,
    (page) => page.keyboard.press("Control+k"),
  ),
  opens("Folder menu", menuPart, /workspace/, (page) =>
    page
      .getByRole("button", { name: /^Folder: / })
      .first()
      .click(),
  ),
  opens(
    "Inbox",
    (page) => page.locator("[data-tour='inbox']"),
    /Inbox/,
    (page) =>
      page
        .getByRole("button", { name: /^Inbox/ })
        .first()
        .click(),
  ),
  opens(
    "What's new",
    (page) => page.getByRole("dialog", { name: "What's new" }),
    /./,
    (page) => chats(page).getByRole("button", { name: "What's new" }).click(),
  ),
];

const settingsDialog = (page: Page): Locator => page.getByRole("dialog", { name: "Settings" });
const openSettings = (page: Page): Promise<void> =>
  chats(page).getByRole("button", { name: "Settings", exact: true }).last().click();
const section = (page: Page, name: string): Locator =>
  settingsDialog(page).getByRole("region", { name, exact: true });

/** A page of the settings, from the click on its name. */
const settingsTab = (tab: string): Feature => ({
  ...opens(
    `Settings, ${tab}`,
    (page) => section(page, tab),
    new RegExp(`${tab}[\\s\\S]{40}`),
    (page) =>
      settingsDialog(page)
        .getByRole("navigation", { name: "Settings sections" })
        .getByRole("button", { name: new RegExp(`^${tab}(,|$)`) })
        .click(),
  ),
  before: async ({ page }) => {
    await openSettings(page);
    await section(page, "App settings").waitFor();
  },
});

const SETTINGS: readonly Feature[] = [
  opens(
    "Settings",
    (page) => section(page, "App settings"),
    /This server runs (omp-app|a development build)[\s\S]*Theme/,
    openSettings,
  ),
  ...[
    "Appearance",
    "Model",
    "Interaction",
    "Context",
    "Memory",
    "Files",
    "Shell",
    "Tools",
    "Tasks",
    "Providers",
  ].map(settingsTab),
];

/** The dashboard, one feature for each of its sections: all of it opens with one click. */
const dashboardPart = (title: string, words: RegExp): Feature =>
  opens(
    `Dashboard, ${title}`,
    (page) =>
      page.locator("[data-tour='dashboard']").getByRole("region", { name: title, exact: true }),
    words,
    (page) => page.keyboard.press("Control+Shift+D"),
    (page) => page.keyboard.press("Control+Shift+W"),
  );

const DASHBOARD: readonly Feature[] = [
  dashboardPart("Overview", /Spent in 24 hours[\s\S]*Chats running/),
  dashboardPart("Briefing", /./),
  dashboardPart("Workbench", new RegExp(THREAD)),
  dashboardPart("Questions", /./),
  dashboardPart("Chats", /busy/),
];

/** The chat shown in the window everything is done in; the busy one stays beside it. */
const transcript = (page: Page): Locator => page.getByRole("region", { name: "Transcript" }).last();
const chat = (name: string, words: RegExp): Feature => ({
  name: `Open the chat "${name}"`,
  act: ({ page }) => chatRow(page, name).click(),
  reacts: ({ page }) => stands(chats(page).locator("[aria-current]"), new RegExp(name)),
  done: async ({ page }) =>
    (await stands(transcript(page), words)) && (await boxOf(page).isEditable()),
  back: async ({ page }) => {
    await chatRow(page, "hello").click();
    await page.getByText("hello", { exact: true }).last().waitFor({ timeout: 60_000 });
  },
});

const CHATS: readonly Feature[] = [
  chat("Run the long job", new RegExp(`All ${LONG_TURN} steps are done`)),
  chat("Seeded chat 3", /Seeded chat 3/),
  {
    name: "New chat",
    act: ({ page }) => page.keyboard.press("Control+o"),
    reacts: async ({ page }) => (await messageBox(page).count()) > 0,
    done: async ({ page }) =>
      (await there(page.getByText("What are we working on?"))) && (await boxOf(page).isEnabled()),
    back: ({ page }) => page.keyboard.press("Control+Shift+W"),
  },
];

const THREADS: readonly Feature[] = [
  {
    name: "Open a thread",
    act: async ({ page }) => {
      if (!(await there(panel(page, "Workbench")))) await rail(page, "Workbench").click();
      await panel(page, "Workbench")
        .getByRole("button", { name: new RegExp(`^${THREAD}, `) })
        .click();
    },
    reacts: ({ page }) => there(thread(page, THREAD)),
    done: ({ page }) => stands(thread(page, THREAD), /You opened it|opened/),
    back: ({ page }) =>
      thread(page, THREAD).getByRole("button", { name: "Threads", exact: true }).click(),
  },
];

/** Everything a person opens, in the groups the suite runs side by side. */
export const OPENED: Readonly<Record<string, readonly Feature[]>> = {
  "side panels": PANELS,
  menus: MENUS,
  settings: SETTINGS,
  dashboard: DASHBOARD,
  chats: [...CHATS, ...THREADS],
};

/** Something a person sends or changes: the box is free and it shows at once, and it arrives exactly once. */
export interface Sent {
  readonly name: string;
  /** What has to be so first, and is not timed. */
  before?(app: App, text: string): Promise<void>;
  /** Sends `text`, a text of its own. */
  act(app: App, text: string): Promise<void>;
  /** The box is free again, and the text shows where it belongs. */
  reacts(app: App, text: string): Promise<boolean>;
  /** The server has it, and the page says nothing else any more. */
  done(app: App, text: string): Promise<boolean>;
  /** How many of it the server has. */
  arrived(app: App, text: string): Promise<number>;
  /** Puts away what the step opened, also after one that failed. */
  after?(app: App): Promise<void>;
}

const empty = async (box: Locator): Promise<boolean> => (await box.inputValue()) === "";
/** How many times the chat `name` says `text`, on the page beside the server. */
async function saidIn({ near }: App, name: string, text: string): Promise<number> {
  await chatRow(near, name).click();
  const said = near
    .getByRole("region", { name: "Transcript" })
    .last()
    .getByText(text, { exact: true });
  await said.first().waitFor({ timeout: 60_000 });
  await near.waitForTimeout(1_000);
  return said.count();
}
const write = async (page: Page, text: string): Promise<void> => {
  await boxOf(page).fill(text);
  await boxOf(page).press("Enter");
};
/**
 * The message stands in the chat, or over the box as queued: a chat whose reply to something else has just begun (a
 * thread's message, in this very suite) takes it as a steer.
 */
const said = async (page: Page, text: string | RegExp): Promise<boolean> =>
  (await there(transcript(page).getByText(text))) ||
  (await there(page.getByRole("list", { name: "Queued messages" }).last().getByText(text)));
/** The box is free, and the message stands. */
const saidAtOnce = async ({ page }: App, text: string): Promise<boolean> =>
  (await empty(boxOf(page))) && (await said(page, new RegExp(`^${text}$`)));
/** omp answered it: it stands in the chat (not only over the box), with "pong" under it. */
const answered = async ({ page }: App, text: string): Promise<boolean> => {
  const after = (await transcript(page).innerText()).split(text).slice(1).at(-1);
  return after !== undefined && /pong/.test(after);
};
const stopButton = (page: Page): Locator => page.getByRole("button", { name: "Stop", exact: true });
/** A reply runs in the chat in front, over a minute long. */
async function longReply({ page }: App): Promise<void> {
  await write(page, "stream_steady");
  await stopButton(page).last().waitFor({ timeout: 60_000 });
}
/** The chat in front is quiet again. */
async function quiet({ page }: App): Promise<void> {
  if (await there(stopButton(page))) await stopButton(page).last().click();
  await stopButton(page).last().waitFor({ state: "hidden", timeout: 120_000 });
}
/** A picture that nothing makes smaller: three bytes a point, so about 60 KB with a `side` of 142. */
const picture = (side = 142): Buffer => {
  const pixels = randomBytes(3 * side * side + side);
  for (let row = 0; row < side; row += 1) pixels[row * (3 * side + 1)] = 0;
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const framed = Buffer.alloc(body.length + 8);
    framed.writeUInt32BE(data.length, 0);
    body.copy(framed, 4);
    framed.writeUInt32BE(crc32(body), body.length + 4);
    return framed;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(side, 0);
  head.writeUInt32BE(side, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};
/** Whether omp's setting "Goal Mode" is on, in the settings of `page`. */
const goalMode = (page: Page): Locator =>
  settingsDialog(page).getByRole("switch", { name: "Goal Mode" });
async function openTasksSettings(page: Page): Promise<void> {
  if (!(await there(settingsDialog(page)))) await openSettings(page);
  await settingsDialog(page)
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: /^Tasks(,|$)/ })
    .click();
  // The first time in this browser the list has to come first; from then on it is kept.
  await expect(goalMode(page)).toBeEnabled({ timeout: 60_000 });
}

const threadRows = (page: Page, title: string): Locator =>
  panel(page, "Workbench").getByRole("button", { name: new RegExp(`^${title}, `) });

/** The Workbench's list, when a thread is open in it. */
async function toList(page: Page): Promise<void> {
  const back = panel(page, "Workbench").getByRole("button", { name: "Threads", exact: true });
  if (await there(back)) await back.click();
}

async function attach({ page }: App, text: string, buffer: Buffer): Promise<void> {
  await page
    .getByLabel("Files to attach")
    .last()
    .setInputFiles({ name: `${text}.png`, mimeType: "image/png", buffer });
  await page.getByRole("list", { name: "Attachments" }).last().waitFor({ timeout: 10_000 });
}
/** Words behind the picture's marker, sent. */
const withPicture: Pick<Sent, "act" | "reacts" | "done" | "arrived"> = {
  act: async ({ page }, text) => {
    await boxOf(page).press("Control+End");
    await boxOf(page).pressSequentially(` ${text}`);
    await boxOf(page).press("Enter");
  },
  reacts: async ({ page }, text) => (await empty(boxOf(page))) && (await said(page, text)),
  done: answered,
  arrived: async ({ near }, text) => {
    await chatRow(near, "hello").click();
    const said = near.getByRole("region", { name: "Transcript" }).last().getByText(text);
    await said.first().waitFor({ timeout: 60_000 });
    return said.count();
  },
};

/** The thread every page finds, open in the Workbench. */
async function toThread(page: Page): Promise<void> {
  if (!(await there(panel(page, "Workbench")))) await rail(page, "Workbench").click();
  // A new thread sent just before opens by itself as the server has it: that may still come between the two.
  await expect(async () => {
    if (await there(thread(page, THREAD))) return;
    await toList(page);
    await threadRows(page, THREAD).click({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}
/** Words written in that thread. */
const inThread: Pick<Sent, "reacts" | "done" | "arrived"> = {
  reacts: async ({ page }, text) =>
    (await empty(thread(page, THREAD).getByRole("textbox", { name: "Write in the thread" }))) &&
    (await there(thread(page, THREAD).getByText(text, { exact: true }))),
  done: async ({ page }, text) => {
    const entry = thread(page, THREAD).getByRole("listitem").filter({ hasText: text });
    return (await entry.count()) > 0 && !/Sending…/.test(await entry.last().innerText());
  },
  arrived: async ({ near }, text) => {
    if (!(await there(thread(near, THREAD)))) await threadRows(near, THREAD).click();
    const entries = thread(near, THREAD).getByText(text, { exact: true });
    await entries.first().waitFor({ timeout: 30_000 });
    return entries.count();
  },
};

export const SENT: readonly Sent[] = [
  {
    name: "Send a message",
    act: ({ page }, text) => write(page, text),
    reacts: saidAtOnce,
    done: answered,
    arrived: (app, text) => saidIn(app, "hello", text),
  },
  {
    name: "Send right after a reload",
    before: async ({ page }) => {
      await page.reload({ waitUntil: "commit" });
      await boxOf(page).waitFor({ timeout: 60_000 });
      await page.getByText("pong", { exact: true }).last().waitFor({ timeout: 60_000 });
    },
    act: ({ page }, text) => write(page, text),
    reacts: saidAtOnce,
    done: answered,
    arrived: (app, text) => saidIn(app, "hello", text),
  },
  {
    name: "Send a picture with it",
    before: (app, text) => attach(app, text, picture()),
    ...withPicture,
  },
  {
    // 300 KB: 10 s on the evening line, had it not gone up while the person writes.
    name: "Send a big picture once it is up",
    before: async (app, text) => {
      const big = picture(316);
      // The page's link packs base64 back to about the picture's own bytes.
      const till = app.line.bytes.up + big.length;
      await attach(app, text, big);
      await expect.poll(() => app.line.bytes.up, { timeout: 90_000 }).toBeGreaterThan(till);
      await app.page.waitForTimeout(3_000);
    },
    ...withPicture,
  },
  {
    name: "Send while omp works",
    before: longReply,
    act: ({ page }, text) => write(page, text),
    reacts: async ({ page }, text) =>
      (await empty(boxOf(page))) && (await there(page.getByText(text, { exact: true }))),
    // omp has it: it waits in the queue, not on its way there any more, or is in the chat.
    done: async ({ page }, text) => {
      const queued = page
        .getByRole("list", { name: "Queued messages" })
        .locator("li:not([data-going])")
        .getByText(text, { exact: true });
      return (
        (await there(queued)) || (await there(transcript(page).getByText(text, { exact: true })))
      );
    },
    arrived: async (app, text) => {
      const { near } = app;
      await chatRow(near, "hello").click();
      await near.getByText(text, { exact: true }).first().waitFor({ timeout: 60_000 });
      const times = await near.getByText(text, { exact: true }).count();
      await quiet(app);
      // What Stop took out of the queue comes into the box again with its answer, after the reply's end on a slow line:
      // cleared before that, it stood in the box beside what the next step wrote.
      await app.page
        .waitForFunction(
          (said) =>
            [...document.querySelectorAll("textarea")].some((box) => box.value.includes(said)),
          text,
          { timeout: 15_000 },
        )
        .catch(() => undefined);
      await boxOf(app.page).fill("");
      return times;
    },
  },
  {
    name: "First message of a new chat",
    before: async ({ page }) => {
      await page.keyboard.press("Control+o");
      await page.getByText("What are we working on?").waitFor({ timeout: 60_000 });
    },
    act: ({ page }, text) => write(page, text),
    reacts: saidAtOnce,
    done: answered,
    arrived: async (app, text) => {
      await app.page.keyboard.press("Control+Shift+W");
      return saidIn(app, text, text);
    },
  },
  {
    name: "Stop a reply",
    before: longReply,
    act: ({ page }) => stopButton(page).last().click(),
    reacts: ({ page }) => there(page.getByText(/^Stopping/)),
    done: async ({ page }) => !(await there(stopButton(page))),
    arrived: async ({ near }) => {
      await chatRow(near, "hello").click();
      await stopButton(near).last().waitFor({ state: "hidden", timeout: 30_000 });
      return 1;
    },
  },
  {
    name: "Rename a chat",
    before: async ({ page }) => {
      const row = chats(page).getByRole("listitem").filter({ hasText: "Seeded chat" }).first();
      await row.hover();
      await row.getByRole("button", { name: "More" }).click();
      await page.getByRole("menuitem", { name: "Rename" }).click();
    },
    act: async ({ page }, text) => {
      const field = chats(page).getByRole("textbox", { name: "Chat title" });
      await field.fill(text);
      await field.press("Enter");
    },
    reacts: ({ page }, text) => there(chatRow(page, text)),
    done: async ({ page, near }, text) =>
      (await there(chatRow(near, text))) &&
      (await chatRow(page, text).getAttribute("aria-busy")) !== "true",
    arrived: ({ near }, text) => chatRow(near, text).count(),
  },
  {
    name: "Change a setting",
    before: async ({ page, near }) => {
      await openTasksSettings(near);
      await openTasksSettings(page);
    },
    act: ({ page }) => goalMode(page).click(),
    reacts: async ({ page, near }) =>
      (await goalMode(page).isChecked()) !== (await goalMode(near).isChecked()),
    done: async ({ page, near }) =>
      (await goalMode(page).isChecked()) === (await goalMode(near).isChecked()),
    arrived: () => Promise.resolve(1),
    after: async ({ page, near }) => {
      for (const shown of [page, near])
        if (await there(settingsDialog(shown))) await shown.keyboard.press("Escape");
    },
  },
  {
    name: "Send a new thread",
    act: async ({ page }, text) => {
      if (!(await there(panel(page, "Workbench")))) await rail(page, "Workbench").click();
      await toList(page);
      await workbenchBox(page).fill(text);
      await workbenchBox(page).press("Enter");
    },
    reacts: async ({ page }, text) =>
      (await there(threadRows(page, text))) || (await there(thread(page, text))),
    done: async ({ page, near }, text) => {
      await toList(near);
      return (
        (await there(threadRows(near, text))) &&
        !/Sending…/.test(await panel(page, "Workbench").innerText())
      );
    },
    arrived: async ({ near }, text) => {
      await toList(near);
      return threadRows(near, text).count();
    },
  },
  {
    name: "Write in a thread",
    act: async ({ page }, text) => {
      await toThread(page);
      const box = thread(page, THREAD).getByRole("textbox", { name: "Write in the thread" });
      await box.fill(text);
      await box.press("Enter");
    },
    ...inThread,
  },
  {
    name: "Send a picture in a thread",
    before: async ({ page }, text) => {
      await toThread(page);
      await thread(page, THREAD)
        .locator('input[type="file"]')
        .setInputFiles({ name: `${text}.png`, mimeType: "image/png", buffer: picture() });
      const attached = thread(page, THREAD).getByRole("list", { name: "Attachments" });
      await attached.waitFor({ timeout: 10_000 });
    },
    act: async ({ page }, text) => {
      const box = thread(page, THREAD).getByRole("textbox", { name: "Write in the thread" });
      await box.press("Control+End");
      await box.pressSequentially(text);
      await box.press("Enter");
    },
    ...inThread,
    // The words stand behind the picture's marker.
    reacts: async ({ page }, text) =>
      (await empty(thread(page, THREAD).getByRole("textbox", { name: "Write in the thread" }))) &&
      (await there(thread(page, THREAD).getByText(text).last())),
    // The entry that says it, with its picture: one of each.
    arrived: async ({ near }, text) => {
      if (!(await there(thread(near, THREAD)))) await threadRows(near, THREAD).click();
      const entry = thread(near, THREAD).getByRole("listitem").filter({ hasText: text });
      const shown = entry.getByRole("button", { name: "Open image 1 of 1 full size" });
      await shown.first().waitFor({ timeout: 30_000 });
      return shown.count();
    },
  },
];
