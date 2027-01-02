import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { brand } from "@omp-app/contracts/brand";
import type { Page } from "@playwright/test";
import { chatList, chatRow, messageBox, welcome } from "./middle";
import { expect, realTest, startNewChat } from "./real-omp";

/** A 1 x 1 PNG, as the desktop window's clipboard command answers it. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

/**
 * The window's `servers` answer: it shows a server on another computer, and knows two more, one named. The lab answers
 * the window's check; the old one does not.
 */
const SERVERS = {
  current: "devbox.tail1234.ts.net",
  remote: ["devbox.tail1234.ts.net", "lab.tail1234.ts.net", "old.tail1234.ts.net"],
  names: { "lab.tail1234.ts.net": "Lab" },
};
/** The window's refusal of a link of another shape (`remote.rs`). */
const LINK_SHAPE = "The address must start with https://, for example https://omp.example.com/";
const LINK = "https://lab.tail1234.ts.net/v2/#token=abc";

type Call = [string, Record<string, unknown> | null];

/**
 * The window's command bridge, faked where Tauri puts it on the window's pages (`window.__TAURI_INTERNALS__`): it
 * records each command with its arguments and answers as the window does; the link "not a link" is refused. The files a
 * file manager copied are `window.copiedFiles` (none unless a test puts some there).
 */
const fakeWindow = (target: Page) =>
  target.addInitScript(
    ({ png, servers, refusal }) => {
      const calls: [string, unknown][] = [];
      const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
      const copied = (): { name: string; text: string }[] =>
        (window as unknown as { copiedFiles?: { name: string; text: string }[] }).copiedFiles ?? [];
      Object.assign(window, {
        windowCalls: calls,
        __TAURI_INTERNALS__: {
          invoke: async (command: string, args?: Record<string, unknown>) => {
            calls.push([command, args ?? null]);
            if (command === "read_clipboard_png") return bytes.buffer;
            if (command === "list_clipboard_files")
              return copied().map((file) => ({ name: file.name, size: file.text.length }));
            if (command === "read_clipboard_file") {
              const file = copied()[Number(args?.index)];
              if (file === undefined) throw "The clipboard no longer contains this file.";
              return new TextEncoder().encode(file.text).buffer;
            }
            if (command === "servers") return servers;
            if (command === "plugin:app|version") return "0.3.1675";
            if (command === "check_server") return args?.host === "lab.tail1234.ts.net";
            if (command === "forget_server" && args?.host === servers.current)
              throw "This window shows the server that you want to remove. Open another server first.";
            if (command === "connect_server" && args?.link === "not a link") throw refusal;
            return null;
          },
        },
      });
    },
    { png: PNG, servers: SERVERS, refusal: LINK_SHAPE },
  );

const windowCalls = (page: Page): Promise<Call[]> =>
  page.evaluate(() => (window as unknown as { windowCalls: Call[] }).windowCalls);

/**
 * The new UI (`apps/ui`, under `/v2/`) in the desktop window, with the window's command bridge faked. The window's own
 * behaviour is the desktop smoke test's.
 */
realTest.describe("new UI in the desktop window", () => {
  realTest.setTimeout(240_000);

  const settingsButton = (page: Page) =>
    page.getByRole("button", { name: "Settings", exact: true });
  const appSettings = (page: Page) =>
    page.getByRole("dialog", { name: "Settings" }).getByRole("region", { name: "App settings" });
  const linkField = (page: Page) =>
    appSettings(page).getByRole("textbox", { name: "Connect to another server" });

  async function newChat(page: Page) {
    await startNewChat(page);
    const box = page.getByRole("textbox", { name: "Message" });
    await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
    return box;
  }

  realTest(
    "a picture pasted in the window is read from the window's clipboard; pasted text stays text",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/", beforeLoad: fakeWindow });
      const box = await newChat(page);
      // The clipboard's commands only: the side bar's server menu asks the window for its servers too.
      const calls = async () =>
        (await windowCalls(page))
          .map(([command]) => command)
          .filter((command) => command.includes("clipboard"));
      // WebKitGTK's paste event: text when text was copied, nothing at all for a copied picture.
      const paste = (text: string) =>
        box.evaluate((element, value) => {
          const data = new DataTransfer();
          if (value !== "") data.setData("text/plain", value);
          element.dispatchEvent(
            new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
          );
        }, text);

      await paste("plain words");
      expect(await calls()).toEqual([]);
      // Nothing at all: the window is asked for copied files first, then for a picture (#2833).
      await paste("");
      await expect(page.getByRole("button", { name: "Remove Image 1" })).toBeVisible();
      await expect(box).toHaveValue(/^\[Image #1(, \d+x\d+)?\] $/);
      expect(await calls()).toEqual(["list_clipboard_files", "read_clipboard_png"]);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a picture pasted in a Workbench box in the window is read from the window's clipboard; pasted text stays text",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/", beforeLoad: fakeWindow });
      const box = await newChat(page);
      // A chat with its id (it opened a thread), whose Workbench takes a message.
      await box.fill(
        'call_tool thread_open {"title":"Paste here","kind":"task","text":"A thread so the chat has its Workbench."}',
      );
      await box.press("Enter");
      await expect(page.getByText(/tool said: Opened thread/)).toBeVisible({ timeout: 90_000 });
      await page
        .getByRole("navigation", { name: "Side panel" })
        .getByRole("button", { name: /^Workbench/ })
        .click();
      const message = page.getByRole("textbox", { name: "Message the Workbench" });
      const calls = async () =>
        (await windowCalls(page))
          .map(([command]) => command)
          .filter((command) => command.includes("clipboard"));
      // WebKitGTK's paste event: text when text was copied, nothing at all for a copied picture.
      const paste = (text: string) =>
        message.evaluate((element, value) => {
          const data = new DataTransfer();
          if (value !== "") data.setData("text/plain", value);
          element.dispatchEvent(
            new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
          );
        }, text);

      await paste("plain words");
      expect(await calls()).toEqual([]);
      // Nothing at all: the window is asked for copied files first, then for a picture, as in the chat's box.
      await paste("");
      await expect(page.getByRole("button", { name: "Remove Image 1" })).toBeVisible();
      expect(await calls()).toEqual(["list_clipboard_files", "read_clipboard_png"]);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a file a file manager copied, pasted in the window, is read from the window's clipboard and uploaded; a copied path alone goes in as text (#2833)",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/", beforeLoad: fakeWindow });
      const box = await newChat(page);
      const calls = async () =>
        (await windowCalls(page))
          .map(([command]) => command)
          .filter((command) => command.includes("clipboard"));
      // WebKitGTK's paste event for a file manager's copy: the file's path as text, or nothing.
      const paste = (text: string) =>
        box.evaluate((element, value) => {
          const data = new DataTransfer();
          if (value !== "") data.setData("text/plain", value);
          element.dispatchEvent(
            new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
          );
        }, text);

      // A path copied as text, with no file on the clipboard: the path goes in as text.
      await paste("/home/someone/notes 2833.txt");
      await expect(box).toHaveValue("/home/someone/notes 2833.txt");
      expect(await calls()).toEqual(["list_clipboard_files"]);
      await box.fill("");

      // The file itself on the clipboard: it is read and uploaded to the chat's folder, its path not typed.
      await page.evaluate(() =>
        Object.assign(window, {
          copiedFiles: [{ name: "notes 2833.txt", text: "copied from the file manager\n" }],
        }),
      );
      await paste("/home/someone/notes 2833.txt");
      const attached = page.getByRole("list", { name: "Attachments" });
      await expect(
        attached.getByRole("listitem").filter({ hasText: "notes 2833.txt" }),
      ).toContainText("29 B", { timeout: 30_000 });
      await expect(box).toHaveValue("");
      expect(await calls()).toEqual([
        "list_clipboard_files",
        "list_clipboard_files",
        "read_clipboard_file",
      ]);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "Settings → App says first which omp-app the server runs, and in the window which the desktop app is; so does the list's last line",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/", beforeLoad: fakeWindow });
      await settingsButton(page).click();
      const version = appSettings(page).getByRole("region", { name: brand.name });
      // The test server runs from source; the desktop app answers its release.
      await expect(version).toContainText(`This server runs a development build of ${brand.name}.`);
      await expect(version).toContainText(`This desktop app is ${brand.name} 0.3.1675.`);
      expect(await windowCalls(page)).toContainEqual(["plugin:app|version", null]);
      // Under the list of tabs, all three at a glance.
      await expect(
        page.getByText(new RegExp(`^omp \\S+ · ${brand.name} dev · desktop 0\\.3\\.1675$`)),
      ).toBeVisible();
      // Outside the window, only the server's.
      const browser = await realApp.open({ path: "/" });
      await browser.getByRole("button", { name: "Settings", exact: true }).click();
      const plain = browser
        .getByRole("dialog", { name: "Settings" })
        .getByRole("region", { name: brand.name });
      await expect(plain).toContainText(`This server runs a development build of ${brand.name}.`);
      await expect(plain).not.toContainText("desktop app");
      await expect(browser.getByText(new RegExp(`^omp \\S+ · ${brand.name} dev$`))).toBeVisible();
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "the App tab lists the window's servers by name: one click opens one, a pasted link connects, a code pairs, a refused link says why",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/", beforeLoad: fakeWindow });
      await settingsButton(page).click();
      const app = appSettings(page);
      await expect(app.getByRole("button", { name: "Use this computer's server" })).toBeVisible();
      // A named server shows its name over its address.
      const lab = app.getByRole("button", { name: "Open the server on Lab" });
      await expect(app.getByText("lab.tail1234.ts.net")).toBeVisible();
      await expect(lab).toBeVisible();
      // The server the window shows is named, without a button.
      await expect(app.getByText("devbox.tail1234.ts.net")).toBeVisible();
      await expect(app.getByText("Open now")).toHaveCount(1);
      await expect(app.getByRole("button", { name: /devbox/ })).toHaveCount(0);

      const connect = app.getByRole("button", { name: "Connect", exact: true });
      await linkField(page).fill("not a link");
      await connect.click();
      await expect(app.getByRole("alert")).toHaveText(LINK_SHAPE);
      await linkField(page).fill(`  ${LINK} `);
      await connect.click();
      await expect.poll(() => windowCalls(page)).toContainEqual(["connect_server", { link: LINK }]);
      await expect(app.getByRole("alert")).toHaveCount(0);

      // The window leaves the page when it moves; the sheet opened again offers the servers again.
      await page.keyboard.press("Escape");
      await expect(app).toHaveCount(0);
      await settingsButton(page).click();
      // An address with a one-time code: the window opens it with `#pair=<code>` for its pairing screen.
      await linkField(page).fill("new.tail1234.ts.net");
      await app.getByRole("textbox", { name: "One-time code (optional)" }).fill("ab12 cd34");
      await connect.click();
      await expect
        .poll(() => windowCalls(page))
        .toContainEqual(["connect_server", { link: "https://new.tail1234.ts.net/#pair=AB12CD34" }]);
      await page.keyboard.press("Escape");
      await expect(app).toHaveCount(0);
      await settingsButton(page).click();
      await lab.click();
      await expect
        .poll(() => windowCalls(page))
        .toContainEqual(["open_server", { host: "lab.tail1234.ts.net" }]);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "the palette offers the window's servers by name and Add a server; a browser has neither",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/", beforeLoad: fakeWindow });
      const palette = page.getByRole("dialog", { name: "Palette" });
      const search = async (target: Page) => {
        await expect(settingsButton(target)).toBeVisible({ timeout: 120_000 });
        await target.keyboard.press("Control+k");
        await target.getByRole("dialog", { name: "Palette" }).getByRole("combobox").fill("server");
      };

      await search(page);
      const local = palette.getByRole("option", { name: "Use this computer's server" });
      await expect(palette.getByRole("option", { name: "Add server…" })).toBeVisible();
      await expect(local).toBeVisible();
      await expect(palette.getByRole("option", { name: "Open the server on Lab" })).toBeVisible();
      await expect(palette.getByRole("option", { name: /devbox/ })).toHaveCount(0);
      await local.click();
      await expect.poll(() => windowCalls(page)).toContainEqual(["use_this_computer", null]);

      await search(page);
      await palette.getByRole("option", { name: "Add server…" }).click();
      const add = page.getByRole("dialog", { name: "Add server" });
      await expect(add.getByRole("textbox", { name: "Server address" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(add).toHaveCount(0);

      const browser = await realApp.open({ path: "/" });
      await search(browser);
      // Only the window's server options: a tour's title can name a server ("Tour: Signing in to an MCP server").
      await expect(
        browser.getByRole("dialog", { name: "Palette" }).getByRole("option", {
          name: /^(Add server|Use this computer's server|Open the server on )/,
        }),
      ).toHaveCount(0);
      await browser.keyboard.press("Escape");
      await settingsButton(browser).click();
      await expect(appSettings(browser)).toContainText("Connected to");
      await expect(linkField(browser)).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "the side bar's foot names the window's server and switches to another in two clicks; a browser keeps the connection line",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/", beforeLoad: fakeWindow });
      const line = page.getByRole("button", {
        name: "Server: devbox.tail1234.ts.net. Connection: Connected",
      });
      await expect(line).toBeVisible({ timeout: 120_000 });
      await expect(line).toContainText("devbox.tail1234.ts.net");

      await line.click();
      const menu = page.getByRole("menu");
      // This computer and each server the window opened, by the name given it, the one it shows marked; the others say
      // whether they answer now.
      await expect(menu.getByRole("menuitemradio", { name: "This computer" })).not.toBeChecked();
      await expect(
        menu.getByRole("menuitemradio", { name: "devbox.tail1234.ts.net" }),
      ).toBeChecked();
      const lab = menu.getByRole("menuitemradio", { name: "Lab" });
      await expect(lab).toContainText("lab.tail1234.ts.net");
      await expect(lab.getByRole("img", { name: "Reachable" })).toBeVisible();
      await expect(
        menu
          .getByRole("menuitemradio", { name: "old.tail1234.ts.net" })
          .getByRole("img", { name: "Not reachable" }),
      ).toBeVisible();
      await lab.click();
      await expect
        .poll(() => windowCalls(page))
        .toContainEqual(["open_server", { host: "lab.tail1234.ts.net" }]);

      await line.click();
      await menu.getByRole("menuitemradio", { name: "This computer" }).click();
      await expect.poll(() => windowCalls(page)).toContainEqual(["use_this_computer", null]);

      // Manage servers: a name is kept on Enter; a server opens in a new window, this one staying; the server the window
      // shows is not forgotten, another one is.
      await line.click();
      await menu.getByRole("menuitem", { name: "Manage servers…" }).click();
      const manage = page.getByRole("dialog", { name: "Manage servers" });
      const oldName = manage.getByRole("textbox", { name: "Name of old.tail1234.ts.net" });
      await oldName.fill("Old box");
      await oldName.press("Enter");
      await expect
        .poll(() => windowCalls(page))
        .toContainEqual(["rename_server", { host: "old.tail1234.ts.net", name: "Old box" }]);
      await manage.getByRole("button", { name: "Open Lab in a new window" }).click();
      await expect
        .poll(() => windowCalls(page))
        .toContainEqual(["open_server_window", { host: "lab.tail1234.ts.net" }]);
      await expect(manage).toBeVisible();
      const forgets = manage.getByRole("button", { name: "Remove" });
      await expect(forgets.first()).toBeDisabled();
      await forgets.nth(2).click();
      await expect
        .poll(() => windowCalls(page))
        .toContainEqual(["forget_server", { host: "old.tail1234.ts.net" }]);
      await page.keyboard.press("Escape");
      await expect(manage).toHaveCount(0);

      // A server not opened before, from the keyboard: Ctrl+Shift+S, Add a server, its address and one-time code in one
      // dialog; the window opens it with the code for its pairing screen.
      await page.keyboard.press("Control+Shift+S");
      await menu.getByRole("menuitem", { name: "Add server…" }).click();
      const add = page.getByRole("dialog", { name: "Add server" });
      await add.getByRole("textbox", { name: "Server address" }).fill("new.tail1234.ts.net");
      await add.getByRole("textbox", { name: "One-time code (optional)" }).fill("ab12 cd34");
      await add.getByRole("button", { name: "Add and open" }).click();
      await expect
        .poll(() => windowCalls(page))
        .toContainEqual(["connect_server", { link: "https://new.tail1234.ts.net/#pair=AB12CD34" }]);

      const browser = await realApp.open({ path: "/" });
      await expect(
        browser.getByRole("button", { name: "Connection: Connected", exact: true }),
      ).toBeVisible({
        timeout: 120_000,
      });
      await expect(browser.getByRole("button", { name: /^Server: / })).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "Ctrl+Shift+N and the palette's New app window ask the window for another window; a browser has neither",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/", beforeLoad: fakeWindow });
      await expect(settingsButton(page)).toBeVisible({ timeout: 120_000 });
      const asked = async () =>
        (await windowCalls(page)).filter(([command]) => command === "new_window").length;
      await page.keyboard.press("Control+Shift+N");
      await expect.poll(asked).toBe(1);

      await page.keyboard.press("Control+k");
      const palette = page.getByRole("dialog", { name: "Palette" });
      await palette.getByRole("combobox").fill("new app window");
      await palette.getByRole("option", { name: "New app window" }).click();
      await expect.poll(asked).toBe(2);

      await page.keyboard.press("Control+/");
      const keys = page.getByRole("dialog", { name: "Keyboard shortcuts" });
      await expect(keys.getByText("New app window")).toBeVisible();

      // A browser keeps Ctrl+Shift+N for itself: no row in the palette, no line in the keys.
      const browser = await realApp.open({ path: "/" });
      await expect(settingsButton(browser)).toBeVisible({ timeout: 120_000 });
      await browser.keyboard.press("Control+k");
      const browserPalette = browser.getByRole("dialog", { name: "Palette" });
      await browserPalette.getByRole("combobox").fill("new app window");
      await expect(browserPalette.getByRole("option", { name: "New app window" })).toHaveCount(0);
      await browser.keyboard.press("Escape");
      await browser.keyboard.press("Control+/");
      const browserKeys = browser.getByRole("dialog", { name: "Keyboard shortcuts" });
      await expect(browserKeys).toBeVisible();
      await expect(browserKeys.getByText("New app window")).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest.describe("with saved chats", () => {
    realTest.use({ seedSessions: 2 });
    const shown = (target: Page, title: string) =>
      expect(chatRow(target, title)).toHaveAttribute("aria-current", "true", { timeout: 120_000 });
    const back = (target: Page) => target.keyboard.press("Alt+ArrowLeft");
    /** What this browser kept of the first window's place, for its next start. */
    const kept = (target: Page) => target.evaluate(() => localStorage.getItem("omp-app.ui.place"));

    realTest(
      "Alt+Left and Alt+Right go through what was shown; the first window starts where it ended, with its way back; another window's place is its own",
      async ({ realApp, browser }) => {
        const context = await browser.newContext();
        const page = await realApp.open({ path: "/", context, beforeLoad: fakeWindow });
        for (const title of ["Seeded chat 1", "Seeded chat 2"]) {
          await chatRow(page, title).click();
          await shown(page, title);
        }
        await back(page);
        await shown(page, "Seeded chat 1");
        await page.keyboard.press("Alt+ArrowRight");
        await shown(page, "Seeded chat 2");
        await expect(messageBox(page)).toBeFocused();

        // The next start is another web view: it has nothing of its own yet, and what the last one kept.
        const next = await realApp.open({ path: "/", context, beforeLoad: fakeWindow });
        await shown(next, "Seeded chat 2");
        await back(next);
        await shown(next, "Seeded chat 1");
        await back(next);
        await expect(welcome(next)).toBeVisible();
        // The way ends there: no key and no button at a mouse's side leaves the app.
        const address = next.url();
        await back(next);
        await next.evaluate(() => history.back());
        await next.waitForTimeout(1_000);
        await expect(welcome(next)).toBeVisible();
        expect(next.url()).toBe(address);
        await next.keyboard.press("Alt+ArrowRight");
        await shown(next, "Seeded chat 1");

        // Another window begins at New chat, and the first one's next start knows nothing of it.
        const first = await kept(next);
        const other = await realApp.open({
          path: "/",
          search: "?window=window-2",
          context,
          beforeLoad: fakeWindow,
        });
        await expect(welcome(other)).toBeVisible({ timeout: 120_000 });
        await expect(chatList(other).locator('[aria-current="true"]')).toHaveCount(0);
        await chatRow(other, "Seeded chat 2").click();
        await shown(other, "Seeded chat 2");
        expect(await kept(other)).toBe(first);
        await other.reload();
        await shown(other, "Seeded chat 2");

        // A browser's tab ignores that name: what it shows is kept for the next start too.
        const tab = await realApp.open({ path: "/", search: "?window=window-2", context });
        await shown(tab, "Seeded chat 1");
        await chatRow(tab, "Seeded chat 2").click();
        await shown(tab, "Seeded chat 2");
        expect(await kept(tab)).not.toBe(first);
        await context.close();
        expect(realApp.problems).toEqual([]);
      },
    );
  });

  realTest(
    "a chat that starts waiting while the window is in the background raises a notification with its title",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/", beforeLoad: fakeWindow });
      const box = await newChat(page);
      const questions = page.getByRole("dialog", { name: "The chat's questions", exact: true });
      const notices = async () =>
        (await windowCalls(page)).filter(([command]) => command === "notify");
      const ask = async () => {
        await box.fill("ask_user");
        await box.press("Enter");
        await expect(questions).toBeVisible({ timeout: 60_000 });
      };

      // In the foreground, nothing is raised.
      await ask();
      await questions.getByRole("radio", { name: "Postgres" }).click();
      await questions.getByRole("button", { name: "Submit" }).click();
      await expect(questions).toBeHidden();
      await expect(page.getByText(/^tool said: /).last()).toContainText("Postgres", {
        timeout: 60_000,
      });
      expect(await notices()).toEqual([]);

      await page.evaluate(() => {
        document.hasFocus = () => false;
      });
      await ask();
      await expect
        .poll(notices)
        .toEqual([["notify", { summary: "ask_user", body: "Waiting for you" }]]);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a turn that ends while the window is in the background raises omp's notice for it, as omp's settings say",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/", beforeLoad: fakeWindow });
      const box = await newChat(page);
      const transcript = page.getByRole("region", { name: "Transcript" });
      const notices = async () =>
        (await windowCalls(page)).filter(([command]) => command === "notify");
      const turn = async (word: string) => {
        await box.fill(`count_reply ${word}`);
        await box.press("Enter");
        await expect(transcript.getByText(new RegExp(`count-\\d+ ${word}`))).toBeVisible({
          timeout: 90_000,
        });
      };
      const settings = (line: string) =>
        appendFile(join(realApp.agentDir, "config.yml"), `\n${line}\n`);

      // In the foreground, nothing is raised.
      await turn("front");
      await page.waitForTimeout(1_500);
      expect(await notices()).toEqual([]);

      // In the background, a turn done: omp's "Complete", titled as the chat is in the list.
      await page.evaluate(() => {
        document.hasFocus = () => false;
      });
      const title = (await chatList(page).locator('[aria-current="true"]').innerText()).trim();
      await turn("back");
      await expect.poll(notices).toEqual([["notify", { summary: title, body: "Completed" }]]);

      // completion.notify off: a turn done raises nothing.
      await settings("completion.notify: off");
      await page.waitForTimeout(3_000);
      await turn("quiet");
      await page.waitForTimeout(2_000);
      expect(await notices()).toHaveLength(1);

      // error.notify on: a turn stopped by an error raises omp's "Stopped with error".
      await settings("error.notify: on");
      await page.waitForTimeout(3_000);
      await box.fill("provider_failure_long");
      await box.press("Enter");
      await expect.poll(notices, { timeout: 90_000 }).toEqual([
        ["notify", { summary: title, body: "Completed" }],
        ["notify", { summary: title, body: "Stopped with an error" }],
      ]);
      expect(realApp.problems).toEqual([]);
    },
  );
});
