import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createAppClient, type WebSocketLike } from "@omp-app/client";
import { ChatSessionPort, FolderPath, RunningChatsPort } from "@omp-app/contracts";
import type { Locator, Page } from "@playwright/test";
import { chatList, chatRow, messageBox, shownChat, transcript, welcome } from "./middle";
import { png } from "./png";
import {
  codeToType,
  expect,
  type RealApp,
  realTest,
  startNewChat,
  waitForFiniteAnimations,
} from "./real-omp";

/**
 * Chats of another program than omp in the web app, beside the real omp's: the echo
 * (`packages/server/test/harness-echo/`), which answers with the words it was sent and stands for every such program. One
 * test begins its chat as a person does, from New chat; the others ask the server for one (`newEcho`) and look at the rest.
 */
const echoTest = realTest.extend<{ newEcho: (folder?: string) => Promise<string> }>({
  newEcho: async ({ realApp }, use) => {
    const clients: { dispose(): void }[] = [];
    await use(async (folder = realApp.folder) => {
      const { origin, token } = realApp;
      const headers = { origin };
      const client = createAppClient({
        url: `${origin.replace(/^http/, "ws")}/ws`,
        token,
        webSocketFactory: (url) =>
          new WebSocket(url, { headers } as unknown as string[]) as unknown as WebSocketLike,
        reconnect: { maxAttempts: 1 },
      });
      clients.push(client);
      const { threadId } = await client.port(ChatSessionPort).open({
        folderPath: FolderPath.parse(folder),
        start: "new",
        harness: "echo",
        harnesses: true,
      });
      return threadId;
    });
    for (const client of clients) client.dispose();
  },
});

const MINUTE = 60_000;
const model = (page: Page) => page.getByRole("button", { name: /^Model: / });
const runsOn = (page: Page) => shownChat(page).getByRole("button", { name: /^Runs on: / });
const attached = (page: Page) =>
  page.getByRole("list", { name: "Attachments" }).getByRole("listitem");
const words = (name: string, count: number) =>
  Array.from({ length: count }, (_, at) => `${name}-${at}`).join(" ");

async function live(page: Page): Promise<void> {
  await expect(messageBox(page)).toHaveAttribute("data-live", "true", { timeout: 2 * MINUTE });
}

/** Shows a chat in a page that is signed in. */
async function show(page: Page, realApp: RealApp, chat: string): Promise<void> {
  await page.goto(`${realApp.origin}/?opened=${chat}#chat=${chat}`);
  await live(page);
}

async function open(realApp: RealApp, chat: string): Promise<Page> {
  const page = await realApp.open({ path: "/" });
  await show(page, realApp, chat);
  return page;
}

async function send(page: Page, text: string, key = "Enter"): Promise<void> {
  await messageBox(page).fill(text);
  await messageBox(page).press(key);
}

const answered = (page: Page, text: string) =>
  expect(transcript(page).getByText(text, { exact: true })).toBeVisible({ timeout: MINUTE });

/** The echo then answers in capitals, which tell its words from the person's. */
async function speakLoud(page: Page): Promise<void> {
  await model(page).click();
  await page.getByRole("option", { name: /^Loud echo/ }).click();
  await expect(model(page)).toHaveAccessibleName("Model: Loud echo");
}

async function palette(page: Page, command: string): Promise<void> {
  await page.keyboard.press("Control+k");
  const search = page
    .getByRole("dialog", { name: "Palette", exact: true })
    .getByRole("combobox", { name: "Search the palette" });
  await search.fill(command);
  await search.press("Enter");
}

async function choose(page: Page, title: string, item: string): Promise<void> {
  const row = chatList(page).getByRole("listitem").filter({ hasText: title });
  await row.hover();
  await row.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

/** Has the new chat on the screen run on another program, and waits until its box is that one's. */
async function runOn(page: Page, program: "omp" | "Echo"): Promise<void> {
  await runsOn(page).click();
  await page.getByRole("menuitemradio", { name: program, exact: true }).click();
  await expect(runsOn(page)).toHaveAccessibleName(`Runs on: ${program}`);
  await live(page);
  if (program === "Echo") await expect(model(page)).toHaveAccessibleName("Model: Echo");
  else await expect(model(page)).not.toHaveAccessibleName("Model: Echo");
}

/** What a chat's program does not answer was never asked of it. */
const nothingRefused = (realApp: RealApp) =>
  expect(
    realApp
      .log()
      .split("\n")
      .filter((line) => /cannot do that|unknown method/i.test(line)),
  ).toEqual([]);

realTest.describe("a chat of another program than omp", () => {
  echoTest.setTimeout(5 * MINUTE);
  echoTest.use({
    echo: true,
    serverEnv: { ECHO_WORD_MS: "25" },
    seedWorkspace: {
      files: {
        "notes.txt": "milk and eggs",
        ".omp/skills/baking/SKILL.md":
          "---\nname: baking\ndescription: Bread and cakes\n---\nWarm the oven first.\n",
      },
      gitRepo: false,
    },
  });

  echoTest(
    "is begun from New chat, with what stands in the box, over a change of mind and a reload; the setting has the next begin so",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await live(page);
      await expect(runsOn(page)).toHaveAccessibleName("Runs on: omp");
      await messageBox(page).fill("and this");
      await runOn(page, "Echo");
      await expect(messageBox(page)).toHaveValue("and this");
      await page.reload();
      await live(page);
      await expect(runsOn(page)).toHaveAccessibleName("Runs on: Echo");
      await expect(messageBox(page)).toHaveValue("and this");

      const list = Buffer.from("bread and butter");
      await page
        .getByLabel("Files to attach")
        .setInputFiles({ name: "a list.txt", mimeType: "text/plain", buffer: list });
      const file = attached(page).filter({ hasText: "a list.txt" });
      await expect(file).toContainText("16 B");
      for (const program of ["omp", "Echo"] as const) {
        await runOn(page, program);
        await expect(messageBox(page)).toHaveValue("and this");
        await expect(messageBox(page)).toBeFocused();
        await expect(file).toContainText("16 B");
      }
      await messageBox(page).press("Enter");
      await answered(page, "bread and butter");
      await expect(runsOn(page)).toHaveCount(0);
      await page.keyboard.press("Control+Alt+KeyB");
      const facts = page.getByRole("region", { name: "This chat", exact: true });
      await expect(facts).toContainText("Runs onEcho");

      // The choice was for that chat alone; the setting is for every one after it, on every device.
      await startNewChat(page);
      await live(page);
      await expect(runsOn(page)).toHaveAccessibleName("Runs on: omp");
      await expect(facts).toContainText("Runs onomp");
      const other = await realApp.open({ path: "/" });
      await expect(runsOn(other)).toHaveAccessibleName("Runs on: omp");
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("combobox", { name: "New chats run on" }).click();
      await page.getByRole("option", { name: "Echo" }).click();
      await page.keyboard.press("Escape");
      for (const each of [page, other]) {
        await expect(runsOn(each)).toHaveAccessibleName("Runs on: Echo");
        await expect(model(each)).toHaveAccessibleName("Model: Echo");
      }
      // A side panel in another app has no choice of its own: it goes by the setting.
      const panel = await realApp.open({ path: "/lite" });
      await live(panel);
      await expect(model(panel)).toHaveAccessibleName("Model: Echo");
      for (const each of [other, panel]) {
        await send(each, "hello there");
        await expect(transcript(each).getByText("hello there", { exact: true })).toHaveCount(2, {
          timeout: MINUTE,
        });
      }
      nothingRefused(realApp);
      expect(realApp.problems).toEqual([]);
    },
  );

  echoTest(
    "answers word by word, is stopped, asked again and paused, takes what waits for its turn, and uses its tool",
    async ({ realApp, newEcho }) => {
      const page = await open(realApp, await newEcho());
      await expect(model(page)).toHaveAccessibleName("Model: Echo");
      await speakLoud(page);
      await send(page, "hello there");
      await answered(page, "HELLO THERE");

      await send(page, words("long", 400));
      await expect(transcript(page)).toContainText("LONG-9 ", { timeout: MINUTE });
      await page.getByRole("button", { name: "Stop", exact: true }).click();
      await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: MINUTE });
      await expect(transcript(page)).toContainText("LONG-9 ");
      await expect(transcript(page)).not.toContainText("LONG-399");

      await send(page, words("more", 400));
      await expect(transcript(page)).toContainText("MORE-1 ", { timeout: MINUTE });
      await send(page, "and then this", "Control+Enter");
      const waiting = page.getByRole("list", { name: "Queued messages" });
      await expect(waiting).toContainText("and then this");
      await answered(page, "AND THEN THIS");
      await expect(waiting).toHaveCount(0);
      await expect(transcript(page)).toContainText("MORE-399");

      await send(page, "fail the line broke");
      const failure = page.getByRole("alert").filter({ hasText: "The request failed" });
      await expect(failure).toContainText("the line broke", { timeout: MINUTE });
      await failure.getByRole("button", { name: "Retry" }).click();
      await answered(page, "FAIL THE LINE BROKE");

      await palette(page, "Pause this chat");
      const paused = page.locator('[data-tour="paused"]');
      await expect(paused).toBeVisible();
      await send(page, "after the pause");
      await expect(waiting).toContainText("after the pause");
      await paused.getByRole("button", { name: "Resume" }).click();
      await answered(page, "AFTER THE PAUSE");
      await expect(paused).toHaveCount(0);

      await send(page, "read notes.txt");
      await answered(page, "MILK AND EGGS");
      await expect(
        transcript(page)
          .getByRole("button", { name: /notes\.txt/ })
          .first(),
      ).toBeVisible();
      nothingRefused(realApp);
      expect(realApp.problems).toEqual([]);
    },
  );

  echoTest(
    "gets a picture, a file and a large paste sent along, which its tool opens",
    async ({ realApp, newEcho }) => {
      const page = await open(realApp, await newEcho());
      const picker = page.getByLabel("Files to attach");
      const red = png(64, 64, () => [200, 40, 40]);
      await picker.setInputFiles({ name: "red.png", mimeType: "image/png", buffer: red });
      await expect(attached(page)).toHaveCount(1);
      await messageBox(page).press("Control+End");
      await messageBox(page).pressSequentially("look");
      await messageBox(page).press("Enter");
      await answered(page, "(pictures: 1)");
      const picture = transcript(page).getByRole("img", { name: "Image 1" });
      await expect(picture).toBeVisible();
      // Read back from the chat's file, which has only its hash.
      await page.reload();
      await expect(picture).toBeVisible({ timeout: MINUTE });
      await live(page);

      const list = Buffer.from("bread and butter");
      await picker.setInputFiles({ name: "a list.txt", mimeType: "text/plain", buffer: list });
      await expect(attached(page).filter({ hasText: "a list.txt" })).toContainText("16 B");
      await send(page, "and this");
      await answered(page, "bread and butter");
      const sent = transcript(page).getByRole("list", { name: "Attached files" });
      await expect(sent.getByRole("button", { name: "Open a list.txt" })).toBeVisible();

      const pasted = `${"x".repeat(50_001)} the end of the paste`;
      await messageBox(page).evaluate((element, text) => {
        const data = new DataTransfer();
        data.setData("text/plain", text);
        element.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
        );
      }, pasted);
      await expect(attached(page).filter({ hasText: "pasted-text.txt" })).toContainText("KB");
      await messageBox(page).press("Enter");
      await expect(transcript(page)).toContainText("the end of the paste", { timeout: MINUTE });

      // The messages stand in the chat's file as they were sent: no path of the server's is read back.
      await page.reload();
      await expect(sent.getByRole("button", { name: "Open a list.txt" })).toBeVisible({
        timeout: MINUTE,
      });
      await expect(sent.getByRole("button", { name: "Open pasted-text.txt" })).toBeVisible();
      await expect(transcript(page)).not.toContainText("Attached files:");
      nothingRefused(realApp);
      expect(realApp.problems).toEqual([]);
    },
  );

  echoTest(
    "is in the list of every device, goes on after a restart of the server, is renamed, found and deleted",
    async ({ realApp, newEcho }) => {
      // A paired page: its pairing outlasts the restart, where a launch link does not.
      const owner = await realApp.open({ path: "/" });
      const code = (await codeToType(owner)).replace("-", "");
      const page = await realApp.open({ path: "/", hash: `#pair=${code}` });
      await expect(chatList(page)).toBeVisible({ timeout: MINUTE });
      await owner.close();
      await show(page, realApp, await newEcho());
      await speakLoud(page);
      await send(page, "hello there");
      await answered(page, "HELLO THERE");

      const other = await realApp.open({ path: "/" });
      await chatRow(other, "hello there").click({ timeout: MINUTE });
      await answered(other, "HELLO THERE");
      await send(page, words("both", 300));
      for (const each of [page, other])
        await expect(transcript(each)).toContainText("BOTH-9 ", { timeout: MINUTE });
      await expect(transcript(other)).toContainText("BOTH-299", { timeout: MINUTE });
      await other.close();

      await choose(page, "hello there", "Rename");
      const field = chatList(page).getByRole("textbox", { name: "Chat title" });
      await field.fill("My echo");
      await field.press("Enter");
      await expect(chatRow(page, "My echo")).not.toHaveAttribute("aria-busy", "true");

      // Its program ends with the server here: the chat goes on from its file, on the model it had.
      realApp.allowProblem(/WebSocket|401|403|expired|ERR_CONNECTION_REFUSED/i);
      await realApp.restartServer();
      await live(page);
      await send(page, "after the restart");
      await answered(page, "AFTER THE RESTART");
      await page.reload();
      await answered(page, "AFTER THE RESTART");
      await live(page);
      await expect(model(page)).toHaveAccessibleName("Model: Loud echo");

      const search = chatList(page).getByRole("searchbox", { name: "Search chats" });
      await search.fill("nothing of the kind");
      await expect(chatRow(page, "My echo")).toHaveCount(0);
      await search.fill("echo");
      await expect(chatRow(page, "My echo")).toBeVisible();
      await search.fill("");

      await choose(page, "My echo", "Delete…");
      const dialog = page.getByRole("alertdialog", { name: "Delete this chat?" });
      await dialog.getByRole("button", { name: "Delete" }).click();
      await expect(chatRow(page, "My echo")).toHaveCount(0, { timeout: MINUTE });
      await expect(welcome(page)).toBeVisible({ timeout: MINUTE });
      await page.reload();
      await expect(welcome(page)).toBeVisible({ timeout: MINUTE });
      await expect(chatRow(page, "My echo")).toHaveCount(0);
      nothingRefused(realApp);
    },
  );

  echoTest(
    "at work in another folder is known as its program's on a device that never listed it",
    async ({ realApp, newEcho, browser }) => {
      const there = await open(realApp, await newEcho(realApp.otherFolder));
      const long = words("roof", 3_000);
      await send(there, long);
      await expect(there.getByRole("button", { name: "Stop", exact: true })).toBeVisible({
        timeout: MINUTE,
      });

      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await realApp.open({ path: "/", context });
      const row = chatList(page).getByRole("listitem").filter({ hasText: "roof-0" });
      await expect(row).toBeVisible({ timeout: MINUTE });
      await row.hover();
      await row.getByRole("button", { name: "More" }).click();
      await expect(page.getByRole("menuitem", { name: "Continue in omp…" })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "Continue in Echo…" })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await there.getByRole("button", { name: "Stop", exact: true }).click();
      await context.close();
    },
  );

  echoTest(
    "begins again on its own program when nothing was said in it and the server ended",
    async ({ realApp, newEcho }) => {
      const owner = await realApp.open({ path: "/" });
      const code = (await codeToType(owner)).replace("-", "");
      const page = await realApp.open({ path: "/", hash: `#pair=${code}` });
      await expect(chatList(page)).toBeVisible({ timeout: MINUTE });
      await owner.close();
      await show(page, realApp, await newEcho());
      await expect(model(page)).toHaveAccessibleName("Model: Echo");
      realApp.allowProblem(/WebSocket|401|403|expired|ERR_CONNECTION_REFUSED/i);
      await realApp.restartServer();
      await live(page);
      await expect(model(page)).toHaveAccessibleName("Model: Echo");
      await send(page, "hello there");
      // The person's words and the echo's.
      await expect(transcript(page).getByText("hello there", { exact: true })).toHaveCount(2, {
        timeout: MINUTE,
      });
      nothingRefused(realApp);
    },
  );

  echoTest(
    "goes back to an earlier message in every window, and its numbers have what it left; a skill and a summary are typed after a /",
    async ({ realApp, newEcho }) => {
      const chat = await newEcho();
      const page = await open(realApp, chat);
      await speakLoud(page);
      for (const text of ["first", "second", "third"]) {
        await send(page, text);
        await answered(page, text.toUpperCase());
      }
      const other = await open(realApp, chat);
      await answered(other, "THIRD");

      const edit = page.getByRole("button", { name: "Edit this message" });
      await expect(edit).toHaveCount(3, { timeout: MINUTE });
      await transcript(page).getByText("second", { exact: true }).hover();
      await edit.nth(1).click();
      await expect(messageBox(page)).toHaveValue("second");
      for (const each of [page, other]) {
        await expect(transcript(each)).not.toContainText(/second|third/i, { timeout: MINUTE });
        await expect(transcript(each)).toContainText("FIRST");
      }
      // Its model has nothing of what it left.
      await send(page, "earlier");
      for (const each of [page, other])
        await expect(transcript(each).getByText("FIRST", { exact: true })).toHaveCount(2, {
          timeout: MINUTE,
        });
      await other.close();

      await page.keyboard.press("Control+Alt+KeyB");
      await page.getByRole("button", { name: "Tokens and messages" }).click({ timeout: MINUTE });
      const numbers = (title: string) => page.getByRole("group", { name: title, exact: true });
      await expect(numbers("Current context")).toContainText(/Your messages\s*2\s*Replies\s*2/, {
        timeout: MINUTE,
      });
      await expect(numbers("Entire chat")).toContainText(/Replies\s*4/, { timeout: MINUTE });

      const commands = page.getByRole("listbox", { name: "Commands" });
      await messageBox(page).pressSequentially("/");
      await expect(commands.getByRole("option")).toHaveCount(2, { timeout: MINUTE });
      await expect(commands).toContainText("Bread and cakes");
      await send(page, "/skill:baking a loaf");
      await answered(page, "A LOAF");
      await expect(transcript(page)).toContainText("/skill:baking a loaf");
      await send(page, "/compact the bread");
      await expect(transcript(page)).toContainText("context compacted", { timeout: MINUTE });
      await send(page, "and on");
      await answered(page, "AND ON");
      nothingRefused(realApp);
      expect(realApp.problems).toEqual([]);
    },
  );

  echoTest(
    "offers what its program does and nothing of omp's: its menus, panels and the palette",
    async ({ realApp, newEcho }) => {
      const page = await open(realApp, await newEcho());
      await send(page, "hello there");
      await expect(chatRow(page, "hello there")).toBeVisible({ timeout: MINUTE });

      const offered: string[] = [];
      const menus = shownChat(page).locator("[aria-haspopup]:visible:not([disabled])");
      expect(await menus.count()).toBeGreaterThan(0);
      const surface = page.locator(
        ':is([role="menu"],[role="dialog"],[role="listbox"],[data-slot="popover-content"]):visible',
      );
      for (const menu of await menus.all()) {
        offered.push((await menu.getAttribute("aria-label")) ?? (await menu.innerText()));
        await menu.click();
        await expect(surface.last()).toBeVisible();
        offered.push(await surface.last().innerText());
        await page.keyboard.press("Escape");
        await expect(surface).toHaveCount(0);
      }

      // The dashboard is of all chats, and opens in the chat's place.
      const rail = page
        .getByRole("navigation", { name: "Side panel" })
        .locator('button[aria-pressed]:not([aria-label="Dashboard"])');
      const column = page.getByRole("complementary", { name: "Side panel" });
      for (const button of await rail.all()) {
        const name = (await button.getAttribute("aria-label")) ?? "";
        await button.click();
        await expect(column.getByRole("tabpanel", { name })).toBeVisible();
        offered.push(name, await column.innerText());
      }

      await page.keyboard.press("Control+k");
      const options = page.getByRole("dialog", { name: "Palette", exact: true });
      await expect(options.getByRole("option", { name: /Pause this chat/ })).toBeVisible();
      offered.push(...(await options.getByRole("option").allInnerTexts()));
      await page.keyboard.press("Escape");

      const omps =
        /thinking|plan mode|goal|subagent|helper|pause this chat at|budget|resets|model for |side question|session|^\/(usage|btw)/i;
      expect(offered.filter((each) => omps.test(each))).toEqual([]);
      // Its program says that it puts a secret's value in its placeholder's place.
      expect(offered.filter((each) => /Add secret/i.test(each))).not.toEqual([]);
      nothingRefused(realApp);
      expect(realApp.problems).toEqual([]);
    },
  );

  echoTest.describe("with a provider's key in the .env of omp's folder", () => {
    echoTest.use({ seedAgentDotEnv: "OF_OMPS_FILE=kept-for-omp\n" });
    echoTest(
      "omp's chats have it, and the other program's have not",
      async ({ realApp, newEcho }) => {
        const page = await open(realApp, await newEcho());
        await send(page, "env OF_OMPS_FILE");
        await answered(page, "OF_OMPS_FILE: not there");
        await startNewChat(page);
        await live(page);
        const command = "echo it is $OF_OMPS_FILE";
        await send(page, `call_tool bash ${JSON.stringify({ command })}`);
        await expect(transcript(page)).toContainText("it is kept-for-omp", { timeout: MINUTE });
      },
    );
  });

  echoTest.describe("whose program says its accounts' limits", () => {
    const limit = (label: string, hours: number, usedFraction: number) => ({
      window: {
        id: `${hours}h`,
        label,
        durationMs: hours * 3_600_000,
        resetsAt: Date.now() + 3_600_000,
      },
      amount: { usedFraction },
    });
    echoTest.use({
      echo: {
        limits: {
          reports: [
            {
              provider: "echo",
              metadata: { email: "pat@example.com" },
              limits: [limit("5 Hour", 5, 0.6), limit("7 Day", 168, 0.2)],
            },
          ],
        },
      },
    });
    echoTest(
      "shows them in its Usage panel and pauses at its mark by them, and the dashboard has them beside omp's",
      async ({ realApp, newEcho }) => {
        const page = await open(realApp, await newEcho());
        await send(page, "hello there");
        await answered(page, "hello there");
        await page.keyboard.press("Control+Alt+KeyB");
        const accounts = page.getByRole("region", { name: "Limits in Echo" });
        const full = (within: Locator) =>
          within.getByRole("progressbar", { name: "echo, 5 hour limit" });
        await expect(full(accounts)).toHaveAttribute("aria-valuenow", "60", { timeout: MINUTE });

        const pause = page.getByRole("region", { name: "Pause this chat at" });
        await pause.getByRole("button", { name: "Limit", exact: true }).click();
        const percent = pause.getByRole("textbox", { name: "Percent of the 5-hour window" });
        await percent.fill("50");
        await percent.press("Enter");
        const paused = page.locator('[data-tour="paused"]');
        await expect(paused).toContainText("At 50% of echo's 5-hour limit", { timeout: MINUTE });
        await pause.getByRole("button", { name: "Off", exact: true }).click();
        await expect(paused).toHaveCount(0, { timeout: MINUTE });

        // An omp chat's panel has omp's accounts, which are none here.
        await startNewChat(page);
        await live(page);
        await expect(page.getByRole("region", { name: "Limits", exact: true })).toContainText(
          "Your accounts report no usage limits.",
          { timeout: MINUTE },
        );
        await expect(accounts).toHaveCount(0);
        await page.keyboard.press("Control+Shift+KeyD");
        await expect(full(page.getByRole("region", { name: "Limits in Echo" }))).toHaveAttribute(
          "aria-valuenow",
          "60",
          { timeout: MINUTE },
        );
        nothingRefused(realApp);
        expect(realApp.problems).toEqual([]);
      },
    );
  });

  echoTest.describe("beside an omp that has no model", () => {
    echoTest.use({ noModel: true });

    echoTest(
      "words written for omp that come back to the box are still for omp, over a look elsewhere and a reload",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await page.getByRole("button", { name: "Settings", exact: true }).click();
        await page.getByRole("combobox", { name: "New chats run on" }).click();
        await page.getByRole("option", { name: "Echo" }).click();
        await page.keyboard.press("Escape");
        await startNewChat(page);
        await runOn(page, "omp");
        await send(page, "hello there");
        const still = async (): Promise<void> => {
          await live(page);
          await expect(messageBox(page)).toHaveValue("hello there", { timeout: MINUTE });
          await expect(runsOn(page)).toHaveAccessibleName("Runs on: omp");
        };
        // omp refuses it: the box, empty since Enter, has it again.
        await still();
        await page.keyboard.press("Control+Shift+KeyD");
        await expect(messageBox(page)).toHaveCount(0);
        await startNewChat(page);
        await still();
        await page.reload();
        await still();
        // Refused once more, they can go to the other program.
        await messageBox(page).press("Enter");
        await still();
        await runOn(page, "Echo");
        await expect(messageBox(page)).toHaveValue("hello there");
        await messageBox(page).press("Enter");
        await expect(transcript(page).getByText("hello there", { exact: true })).toHaveCount(2, {
          timeout: MINUTE,
        });
        nothingRefused(realApp);
      },
    );
  });

  echoTest.describe("that wants a sign-in", () => {
    echoTest.use({ echo: { signIn: true } });
    const noModel = (page: Page) =>
      transcript(page).getByRole("alert").filter({ hasText: "No model is set up yet" });
    const settings = (page: Page) => page.getByRole("dialog", { name: "Settings", exact: true });
    const signIn = (page: Page) => settings(page).getByRole("region", { name: "Sign-in for Echo" });
    /** A page in the colours of its system, which `picture` changes. */
    const opened = async (realApp: RealApp): Promise<Page> => {
      const page = await realApp.open({ path: "/" });
      await page.getByRole("button", { name: "Match the system" }).click();
      return page;
    };
    const picture = async (page: Page, name: string) => {
      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ colorScheme });
        await waitForFiniteAnimations(page);
        await page.screenshot({ path: echoTest.info().outputPath(`${name}-${colorScheme}.png`) });
      }
    };
    /** A new chat on the echo, as a person begins it. */
    const begin = async (page: Page): Promise<void> => {
      await startNewChat(page);
      await runsOn(page).click();
      await page.getByRole("menuitemradio", { name: "Echo", exact: true }).click();
      await expect(runsOn(page)).toHaveAccessibleName("Runs on: Echo");
      await live(page);
    };
    const choose = async (page: Page, provider: string): Promise<void> => {
      await signIn(page).getByRole("combobox", { name: "Provider to sign in to" }).click();
      await page.getByRole("option", { name: provider }).click();
      await signIn(page).getByRole("button", { name: "Sign in", exact: true }).click();
    };

    echoTest(
      "says so in its new chat, and from there leads to its own sign-in in Settings, whose key is hidden and gives the chat its models",
      async ({ realApp }) => {
        const KEY = "made-up-key-of-the-echo";
        const page = await opened(realApp);
        await begin(page);
        await expect(noModel(page)).toBeVisible({ timeout: MINUTE });
        await picture(page, "no-model");

        // The menu with nothing in it leads there too.
        await model(page).click();
        await page
          .getByText("You are not signed in to a provider yet.")
          .waitFor({ timeout: MINUTE });
        await picture(page, "no-model-menu");
        await page
          .getByRole("dialog")
          .getByRole("button", { name: "Sign in", exact: true })
          .click();
        await expect(signIn(page)).toBeInViewport({ timeout: MINUTE });
        await page.keyboard.press("Escape");
        await expect(settings(page)).toHaveCount(0);
        await noModel(page).getByRole("button", { name: "Sign in" }).click();
        await expect(signIn(page)).toBeInViewport({ timeout: MINUTE });

        await choose(page, "Valleys");
        await signIn(page).getByRole("button", { name: "With a key" }).click({ timeout: MINUTE });
        const box = signIn(page).getByLabel("Enter the Valleys key");
        await expect(box).toHaveAttribute("type", "password");
        await box.fill(KEY);
        await picture(page, "sign-in-key");
        await signIn(page).getByRole("button", { name: "Finish sign-in" }).click();
        const valleys = signIn(page).getByRole("listitem", { name: "Valleys", exact: true });
        await expect(valleys).toContainText("Signed in with a key", { timeout: MINUTE });
        await expect(valleys.getByRole("button", { name: "Sign in again" })).toBeVisible();
        await expect(valleys).not.toContainText("Used by this chat");
        await picture(page, "signed-in");

        // Settings' own chat stands nowhere: what runs is the chat the page opened with, and this one.
        const client = createAppClient({
          url: `${realApp.origin.replace(/^http/, "ws")}/ws`,
          token: realApp.token,
          webSocketFactory: (url) =>
            new WebSocket(url, {
              headers: { origin: realApp.origin },
            } as unknown as string[]) as unknown as WebSocketLike,
          reconnect: { maxAttempts: 1 },
        });
        const { chats } = await client.port(RunningChatsPort).list({});
        client.dispose();
        expect(chats).toHaveLength(2);

        await page.keyboard.press("Escape");
        await expect(model(page)).toHaveAccessibleName("Model: Echo", { timeout: MINUTE });
        await expect(noModel(page)).toHaveCount(0);
        await send(page, "hello there");
        await expect(transcript(page).getByText("hello there", { exact: true })).toHaveCount(2, {
          timeout: MINUTE,
        });
        expect(realApp.log()).not.toContain(KEY);
        nothingRefused(realApp);
        expect(realApp.problems).toEqual([]);
      },
    );

    echoTest(
      "goes on with the message it stopped at once somebody has signed in on a phone, where its sign-in says why it does not start",
      async ({ realApp }) => {
        const page = await opened(realApp);
        await begin(page);
        await send(page, "hello there");
        await expect(noModel(page).getByRole("button", { name: "Sign in" })).toBeVisible({
          timeout: MINUTE,
        });
        await expect(noModel(page)).toHaveCount(1);

        const missing = join(realApp.appDataDir, "echo-missing");
        await writeFile(missing, "");
        const phone = await opened(realApp);
        await phone.setViewportSize({ width: 390, height: 844 });
        await phone.keyboard.press("Control+,");
        await settings(phone).getByRole("button", { name: "Providers" }).click();
        await expect(signIn(phone).getByRole("alert")).toContainText(
          "Echo is not set up on this computer.",
          { timeout: MINUTE },
        );
        await signIn(phone).scrollIntoViewIfNeeded();
        await picture(phone, "phone-not-started");
        await rm(missing);
        await signIn(phone).getByRole("button", { name: "Try again" }).click();
        await choose(phone, "Hills");
        await signIn(phone)
          .getByRole("button", { name: "With an account" })
          .click({ timeout: MINUTE });
        await expect(
          signIn(phone).getByRole("link", { name: "Open the sign-in page" }),
        ).toBeVisible({ timeout: MINUTE });
        await signIn(phone).getByLabel("Paste the code").fill("abc");
        await picture(phone, "phone-sign-in");
        await signIn(phone).getByRole("button", { name: "Finish sign-in" }).click();
        await expect(
          signIn(phone).getByRole("listitem", { name: "Hills", exact: true }),
        ).toContainText("Signed in with an account", { timeout: MINUTE });
        await picture(phone, "phone-signed-in");

        await page.getByRole("button", { name: "Continue" }).click({ timeout: MINUTE });
        await expect(transcript(page).getByText("hello there", { exact: true })).toHaveCount(2, {
          timeout: MINUTE,
        });
        nothingRefused(realApp);
        expect(realApp.problems).toEqual([]);
      },
    );
  });
});
