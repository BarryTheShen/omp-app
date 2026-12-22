import type { Locator, Page } from "@playwright/test";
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
    /This server runs omp-app[\s\S]*Theme/,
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
    (await stands(transcript(page), words)) &&
    (await boxOf(page).getAttribute("placeholder")) === "Message omp",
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
  /** Sends `text`, a text of its own. */
  act(app: App, text: string): Promise<void>;
  /** The box is free again, and the text shows where it belongs. */
  reacts(app: App, text: string): Promise<boolean>;
  /** The server has it, and the page says nothing else any more. */
  done(app: App, text: string): Promise<boolean>;
  /** How many of it the server has. */
  arrived(app: App, text: string): Promise<number>;
}

const empty = async (box: Locator): Promise<boolean> => (await box.inputValue()) === "";
const threadRows = (page: Page, title: string): Locator =>
  panel(page, "Workbench").getByRole("button", { name: new RegExp(`^${title}, `) });

/** The Workbench's list, when a thread is open in it. */
async function toList(page: Page): Promise<void> {
  const back = panel(page, "Workbench").getByRole("button", { name: "Threads", exact: true });
  if (await there(back)) await back.click();
}

export const SENT: readonly Sent[] = [
  {
    name: "Send a message",
    act: async ({ page }, text) => {
      await boxOf(page).fill(text);
      await boxOf(page).press("Enter");
    },
    reacts: async ({ page }, text) =>
      (await empty(boxOf(page))) &&
      (await there(transcript(page).getByText(text, { exact: true }))),
    // omp answered it: "pong" stands under it.
    done: async ({ page }, text) => {
      const said = (await transcript(page).innerText()).split(text).at(-1) ?? "";
      return /pong/.test(said);
    },
    arrived: async ({ near }, text) => {
      await chatRow(near, "hello").click();
      await near.getByText(text, { exact: true }).first().waitFor({ timeout: 30_000 });
      await near.waitForTimeout(1_000);
      return near
        .getByRole("region", { name: "Transcript" })
        .last()
        .getByText(text, { exact: true })
        .count();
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
      if (!(await there(panel(page, "Workbench")))) await rail(page, "Workbench").click();
      if (!(await there(thread(page, THREAD)))) {
        await toList(page);
        await threadRows(page, THREAD).click();
      }
      const box = thread(page, THREAD).getByRole("textbox", { name: "Write in the thread" });
      await box.fill(text);
      await box.press("Enter");
    },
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
  },
];
