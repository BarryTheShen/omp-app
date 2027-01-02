import { appendFile, mkdir, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { openFiles, panel, row, tree } from "./files-panel";
import { expect, realTest } from "./real-omp";
import { LateAnswers } from "./slow-link";

/** The WCAG contrast ratio of two computed `rgb(…)` colours. */
function contrast(first: string, second: string): number {
  const luminance = (color: string): number => {
    const [red = 0, green = 0, blue = 0] = (color.match(/[\d.]+/g) ?? [])
      .slice(0, 3)
      .map((part) => {
        const channel = Number(part) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [lighter = 0, darker = 0] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * The Files panel (#2782) on the real server: a folder's files listed, opened, edited and saved; a change made outside
 * reloads an unedited file; a save over a changed file shows both texts, and each way out leaves what it says on disk
 * and can be undone; one search finds a file in any folder; files dropped in are uploaded; a delete comes back with Undo; and an HTML preview runs in a sandbox
 * that reaches none of the app's page, cookies, storage or socket.
 */
realTest.describe("new UI: the Files panel", () => {
  realTest.setTimeout(240_000);

  const editor = (page: Page) => page.locator(".cm-content");

  /** Opens `notes/plan.md` from a collapsed `notes`, and puts its editor in Edit. */
  async function openPlan(page: Page): Promise<void> {
    await row(page, "notes").click();
    await row(page, "plan.md").click();
    await page.getByRole("button", { name: "Source" }).click();
    await page.getByRole("button", { name: "Edit" }).click();
    await expect(editor(page)).toHaveAttribute("contenteditable", "true");
  }

  /** Replaces the editor's text by typing. */
  async function type(page: Page, text: string): Promise<void> {
    await editor(page).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(text);
  }

  realTest(
    "a Markdown file opens from its directory, edits and saves; a change made outside reloads it",
    async ({ realApp }) => {
      await mkdir(join(realApp.folder, "notes"), { recursive: true });
      await writeFile(join(realApp.folder, "notes", "plan.md"), "# Plan\n");
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await openPlan(page);
      // A paragraph, not a list item: Enter on a list item starts the next one (the editor's Markdown keys).
      await type(page, "# Plan\n\nShip it.\n");
      await page.getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("Saved", { exact: true })).toBeVisible();
      expect(await readFile(join(realApp.folder, "notes", "plan.md"), "utf8")).toBe(
        "# Plan\n\nShip it.\n",
      );

      // No edits now: an outside change shows in place.
      await appendFile(join(realApp.folder, "notes", "plan.md"), "- from outside\n");
      await expect(editor(page)).toContainText("from outside", { timeout: 10_000 });
      await expect(page.getByText("Updated", { exact: true })).toBeVisible();
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "edits not saved come back after a reload, however long the file is on its way",
    async ({ realApp }) => {
      await mkdir(join(realApp.folder, "notes"), { recursive: true });
      await writeFile(join(realApp.folder, "notes", "plan.md"), "# Plan\n");
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: link.attach });
      await openFiles(page);
      await openPlan(page);
      await type(page, "Not saved yet.");
      // Kept every 2 s.
      await page.waitForTimeout(2_500);
      link.hold((call) => call.port === "A1.workspaceFiles" && call.method !== "list");
      await page.reload();
      await expect(panel(page)).toBeVisible({ timeout: 120_000 });
      await row(page, "plan.md").click();
      await expect(page.getByText("Opening…")).toBeVisible();
      await page.waitForTimeout(5_000);
      link.release();
      await expect(page.getByText("Restored unsaved edits.")).toBeVisible({ timeout: 30_000 });
      await page.getByRole("button", { name: "Source" }).click();
      await expect(editor(page)).toHaveText("Not saved yet.");
      expect(await readFile(join(realApp.folder, "notes", "plan.md"), "utf8")).toBe("# Plan\n");
    },
  );

  realTest(
    "the code editor loads while the panel shows, so the first file opened draws in it at once",
    async ({ realApp }) => {
      await writeFile(join(realApp.folder, "app.ts"), "export const answer = 42;\n");
      const loaded: string[] = [];
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (opened) => {
          opened.on("requestfinished", (request) => loaded.push(request.url()));
        },
      });
      await openFiles(page);
      await expect
        .poll(() => loaded.some((url) => /\/CodeEditor-[^/]+\.js$/.test(url)), { timeout: 15_000 })
        .toBe(true);
      // What the preload is for: the first file opened never waits for the editor's code, so "Loading the editor…" never
      // shows between the click and the editor. (A time limit measured the file's read over the link too, which a busy
      // machine stretched past it: #26.)
      const first = page.evaluate(
        () =>
          new Promise<{ fallback: boolean; ms: number }>((resolve) => {
            let clicked: number | undefined;
            let fallback = false;
            addEventListener("click", (event) => (clicked = event.timeStamp), {
              capture: true,
              once: true,
            });
            const observer = new MutationObserver(() => {
              if (clicked === undefined) return;
              if (document.body.innerText.includes("Loading the editor…")) fallback = true;
              if (document.querySelector(".cm-content") === null) return;
              observer.disconnect();
              resolve({ fallback, ms: performance.now() - clicked });
            });
            observer.observe(document.body, {
              childList: true,
              subtree: true,
              characterData: true,
            });
          }),
      );
      await row(page, "app.ts").click();
      const drawn = await first;
      expect(drawn.fallback).toBe(false);
      expect(drawn.ms).toBeLessThan(5_000);
      await expect(editor(page)).toContainText("export const answer = 42;");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a Markdown task list shows a tick box in each task's bullet place, open or ticked, seen against the panel (#2794)",
    async ({ realApp }) => {
      await writeFile(
        join(realApp.folder, "tasks.md"),
        "# Tasks\n\n- [ ] first to do\n- [x] second, done\n- plain item\n",
      );
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await row(page, "tasks.md").click();
      const rendered = page.getByRole("region", { name: "Rendered" });
      await expect(rendered).toBeVisible({ timeout: 30_000 });
      const boxes = rendered.getByRole("checkbox");
      await expect(boxes).toHaveCount(2);
      await expect(boxes.nth(0)).not.toBeChecked();
      await expect(boxes.nth(1)).toBeChecked();
      const panelColor = await page
        .getByRole("region", { name: "File tasks.md" })
        .evaluate((element) => getComputedStyle(element).backgroundColor);
      const looks = await boxes.evaluateAll((elements) =>
        elements.map((element) => {
          const style = getComputedStyle(element);
          const item = element.closest("li") ?? element;
          return {
            size: element.getBoundingClientRect().width,
            // From the top of its item: the same for an open and a ticked box on a line of the same text.
            top: element.getBoundingClientRect().top - item.getBoundingClientRect().top,
            border: style.borderTopColor,
            fill: style.backgroundColor,
            marker: getComputedStyle(item).listStyleType,
          };
        }),
      );
      const [open, ticked] = looks;
      if (open === undefined || ticked === undefined) throw new Error("two boxes expected");
      // Each box takes its item's bullet place, at a size and contrast that reads (3:1 for a control's edge).
      for (const look of looks) {
        expect(look.marker).toBe("none");
        expect(look.size).toBeGreaterThanOrEqual(14);
      }
      expect(contrast(open.border, panelColor)).toBeGreaterThanOrEqual(3);
      expect(contrast(ticked.fill, panelColor)).toBeGreaterThanOrEqual(3);
      expect(Math.abs(ticked.top - open.top)).toBeLessThanOrEqual(1);
      // An item that is not a task keeps its bullet.
      expect(
        await rendered
          .getByRole("listitem")
          .filter({ hasText: "plain item" })
          .evaluate((element) => getComputedStyle(element).listStyleType),
      ).toBe("disc");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a #section link in a rendered Markdown file scrolls to its heading in the panel, in any script, and opens no tab",
    async ({ realApp }) => {
      const filler = Array.from(
        { length: 80 },
        (_, line) => `Line ${line} of the English part.`,
      ).join("\n\n");
      await writeFile(
        join(realApp.folder, "guide.md"),
        `# Guide\n\n[English](#english) · [中文](#中文) · [For AI agents](#for-ai-agents)\n\n## English\n\n${filler}\n\n## 中文\n\n中文部分。\n\n${filler}\n\n## For AI agents\n\nThe agents' part.\n`,
      );
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await row(page, "guide.md").click();
      const rendered = page.getByRole("region", { name: "Rendered" });
      await expect(rendered).toBeVisible({ timeout: 30_000 });
      const pages = page.context().pages().length;
      for (const [link, heading] of [
        ["For AI agents", "For AI agents"],
        ["中文", "中文"],
      ] as const) {
        await rendered.getByRole("link", { name: link, exact: true }).click();
        await expect(rendered.getByRole("heading", { name: heading, exact: true })).toBeInViewport({
          timeout: 5_000,
        });
      }
      expect(page.context().pages()).toHaveLength(pages);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a Markdown file is edited from its Rendered view: Edit opens the source to type in, and Rendered shows the saved text (#2794)",
    async ({ realApp }) => {
      await writeFile(join(realApp.folder, "tasks.md"), "# Tasks\n\n- [ ] first to do\n");
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await row(page, "tasks.md").click();
      const rendered = page.getByRole("region", { name: "Rendered" });
      await expect(rendered).toBeVisible({ timeout: 30_000 });
      await page.getByRole("button", { name: "Edit" }).click();
      await expect(editor(page)).toHaveAttribute("contenteditable", "true");
      await type(page, "# Tasks\n\nAll done.\n");
      await page.getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("Saved", { exact: true })).toBeVisible();
      expect(await readFile(join(realApp.folder, "tasks.md"), "utf8")).toBe(
        "# Tasks\n\nAll done.\n",
      );
      await page.getByRole("button", { name: "Rendered" }).click();
      await expect(rendered).toContainText("All done.");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a long text loaded whole stays so as its file goes on, and Reload brings what came",
    async ({ realApp }) => {
      const line = `${"0123456789".repeat(10)}\n`;
      const log = join(realApp.folder, "run.log");
      await writeFile(log, line.repeat(25_000));
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await row(page, "run.log").click();
      await page.getByRole("button", { name: "Load all" }).click();
      await expect(page.getByText("Showing the first 2 MB")).toHaveCount(0, { timeout: 20_000 });

      await appendFile(log, "the last line of it\n");
      const told = page.getByText("Changed on disk since it was loaded.");
      await expect(told).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText("Showing the first 2 MB")).toHaveCount(0);
      await page.getByRole("button", { name: "Reload" }).click();
      await expect(told).toHaveCount(0, { timeout: 20_000 });
      await expect(page.getByText("Showing the first 2 MB")).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a save over a file changed on disk shows both texts; each way out leaves what it says, and Undo brings back what it dropped",
    async ({ realApp }) => {
      const plan = join(realApp.folder, "notes", "plan.md");
      await mkdir(join(realApp.folder, "notes"), { recursive: true });
      await writeFile(plan, "first\n");
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await openPlan(page);

      await type(page, "mine\n");
      await appendFile(plan, "theirs\n");
      await expect(page.getByText("Changed on disk while you were editing.")).toBeVisible({
        timeout: 10_000,
      });
      await page.getByRole("button", { name: "Save" }).click();
      const dialog = page.getByRole("dialog", { name: "This file changed since you opened it" });
      const both = dialog.getByTestId("merge-compare");
      await expect(both).toContainText("theirs");
      await expect(both).toContainText("mine");
      const undo = page.getByRole("button", { name: "Undo" });
      // What was typed goes, and comes back.
      await dialog.getByRole("button", { name: "Take theirs" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(editor(page)).toContainText("theirs");
      await undo.click();
      await expect(editor(page)).toHaveText("mine");
      expect(await readFile(plan, "utf8")).toBe("first\ntheirs\n");

      // Theirs goes, and comes back with mine still in the editor.
      await appendFile(plan, "more of theirs\n");
      await page.getByRole("button", { name: "Compare" }).click({ timeout: 10_000 });
      await dialog.getByRole("button", { name: "Keep mine" }).click();
      await expect(dialog).toHaveCount(0);
      expect(await readFile(plan, "utf8")).toBe("mine\n");
      await undo.click();
      await expect.poll(() => readFile(plan, "utf8")).toBe("first\ntheirs\nmore of theirs\n");
      await expect(editor(page)).toHaveText("mine");
      await page.getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("Saved", { exact: true })).toBeVisible();
      expect(await readFile(plan, "utf8")).toBe("mine\n");

      await type(page, "mine again\n");
      await appendFile(plan, "theirs again\n");
      await expect(page.getByText("Changed on disk while you were editing.")).toBeVisible({
        timeout: 10_000,
      });
      await page.getByRole("button", { name: "Save" }).click();
      await expect(both).toContainText("mine again");
      // A save that fails says so beside both texts, which stay.
      await rm(plan);
      await mkdir(plan);
      await dialog.getByRole("button", { name: "Keep mine" }).click();
      await expect(dialog.getByRole("alert")).toContainText("Could not complete the action.");
      await expect(both).toContainText("mine again");
      await rmdir(plan);
      await writeFile(plan, "mine\ntheirs again\n");
      await dialog.getByRole("button", { name: "Save mine as copy" }).click();
      await expect(dialog).toHaveCount(0);
      expect(await readFile(plan, "utf8")).toBe("mine\ntheirs again\n");
      await expect(row(page, "plan.md")).toBeVisible();
      const copy = tree(page).getByRole("treeitem", {
        name: /^plan \(conflict \d{4}-\d{2}-\d{2} \d{4}\)\.md$/,
      });
      await expect(copy).toBeVisible({ timeout: 10_000 });
      const copyName = (await copy.getAttribute("aria-label")) ?? "";
      expect(await readFile(join(realApp.folder, "notes", copyName), "utf8")).toBe("mine again\n");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "files dropped on the panel are uploaded, and a delete comes back with Undo",
    async ({ realApp }) => {
      await writeFile(join(realApp.folder, "keep.txt"), "kept\n");
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await expect(row(page, "keep.txt")).toBeVisible();

      const dropped = await page.evaluateHandle(() => {
        const transfer = new DataTransfer();
        transfer.items.add(new File(["dropped bytes\n"], "dropped.txt", { type: "text/plain" }));
        return transfer;
      });
      await panel(page).dispatchEvent("dragover", { dataTransfer: dropped });
      await panel(page).dispatchEvent("drop", { dataTransfer: dropped });
      await expect(row(page, "dropped.txt")).toBeVisible({ timeout: 10_000 });
      expect(await readFile(join(realApp.folder, "dropped.txt"), "utf8")).toBe("dropped bytes\n");

      await row(page, "keep.txt").hover();
      await page.getByRole("button", { name: "More for keep.txt" }).click();
      await page.getByRole("menuitem", { name: "Delete" }).click();
      await expect(row(page, "keep.txt")).toHaveCount(0);
      // The menu's press is not the row's: the file deleted does not open.
      await expect(panel(page).getByRole("separator", { name: "Resize the preview" })).toHaveCount(
        0,
      );
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(row(page, "keep.txt")).toBeVisible({ timeout: 10_000 });
      expect(await readFile(join(realApp.folder, "keep.txt"), "utf8")).toBe("kept\n");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "an upload goes on and is told of with another panel in front, and a taken name is asked about before it starts",
    async ({ realApp }) => {
      await writeFile(join(realApp.folder, "taken.txt"), "there\n");
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: (page) => link.attach(page) });
      await openFiles(page);
      await expect(row(page, "taken.txt")).toBeVisible();
      link.hold(({ method }) => method === "beginWrite");
      const dropped = await page.evaluateHandle(() => {
        const transfer = new DataTransfer();
        for (const name of ["first.txt", "taken.txt"])
          transfer.items.add(new File([`${name}\n`], name, { type: "text/plain" }));
        return transfer;
      });
      await panel(page).dispatchEvent("drop", { dataTransfer: dropped });
      const question = page.getByRole("dialog", { name: "taken.txt already exists" });
      await expect(question).toBeVisible();
      expect(link.waiting).toBe(0);
      await question.getByRole("button", { name: "Keep both" }).click();

      const tray = page.getByRole("region", { name: "Uploads" });
      await expect(tray.getByRole("progressbar", { name: "Uploading first.txt" })).toBeVisible();
      await page
        .getByRole("navigation", { name: "Side panel" })
        .getByRole("button", { name: "Usage", exact: true })
        .click();
      await expect(row(page, "taken.txt")).toHaveCount(0);
      await expect(tray.getByText("Waiting…")).toBeVisible();
      link.release();
      await expect(tray.getByText("Uploaded to the folder").last()).toBeVisible();
      await expect
        .poll(() => readFile(join(realApp.folder, "taken (1).txt"), "utf8").catch(() => ""))
        .toBe("taken.txt\n");
      expect(await readFile(join(realApp.folder, "taken.txt"), "utf8")).toBe("there\n");
    },
  );

  realTest(
    "an HTML preview runs sandboxed: it reaches neither the app's page, its cookies, its storage, its socket nor its address",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      const socketUrl = new URL("/ws", page.url()).toString().replace(/^http/, "ws");
      // The page's relative links would resolve against the app's own address: they must lead nowhere. The frame says
      // what it fetched itself (its resource timing): the test browser reports none of a sandboxed frame's requests.
      await writeFile(
        join(realApp.folder, "probe.html"),
        `<!doctype html><title>probe</title><link rel="stylesheet" href="probe.css"><img src="probe.png"><script>
const tried = {};
try { tried.parent = String(parent.document.title); } catch { tried.parent = "blocked"; }
try { tried.cookie = document.cookie; tried.cookie = "read"; } catch { tried.cookie = "blocked"; }
try { localStorage.setItem("probe", "1"); tried.storage = "used"; } catch { tried.storage = "blocked"; }
let socket = null;
let loaded = false;
let told = false;
const tell = () => {
  if (told || socket === null || !loaded) return;
  told = true;
  tried.socket = socket;
  // Only fetches count: a link that resolves to nothing is listed by some engines under its own words.
  tried.fetched = performance
    .getEntriesByType("resource")
    .map((entry) => entry.name)
    .filter((name) => /^https?:.*\\/probe\\.(css|png)$/.test(name))
    .map((name) => name.slice(name.lastIndexOf("/")));
  parent.postMessage({ probe: tried }, "*");
};
addEventListener("load", () => {
  loaded = true;
  tell();
});
try {
  const opened = new WebSocket(${JSON.stringify(socketUrl)});
  opened.onmessage = () => {
    socket ??= "reached";
    tell();
  };
  opened.onclose = (event) => {
    socket ??= "closed " + event.code;
    tell();
  };
} catch {
  socket = "blocked";
  tell();
}
</script>`,
      );
      await page.evaluate(() => {
        (window as unknown as { probe?: unknown }).probe = null;
        addEventListener("message", (event) => {
          const data = event.data as { probe?: unknown };
          if (data?.probe !== undefined)
            (window as unknown as { probe?: unknown }).probe = data.probe;
        });
      });
      await openFiles(page);
      await row(page, "probe.html").click();
      const frame = page.locator("iframe[title='probe.html, rendered']");
      await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
      // The socket may open: the server closes a page of another origin (here "null") at once, with 4403, before a word.
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { probe?: unknown }).probe), {
          timeout: 15_000,
        })
        .toEqual({
          parent: "blocked",
          cookie: "blocked",
          storage: "blocked",
          socket: "closed 4403",
          fetched: [],
        });
      expect(realApp.problems.filter((problem) => !problem.includes("WebSocket"))).toEqual([]);
    },
  );

  realTest(
    "after a reload the panel shows the folder as it listed it last, at once, while the new listing is still on its way (#2785)",
    async ({ realApp }) => {
      await writeFile(join(realApp.folder, "kept-list.txt"), "listed\n");
      // Once set, the page's listing calls never leave it, as on a connection where they wait behind a chat's history.
      let holdListings = false;
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (target) => {
          await target.routeWebSocket(/\/ws\?/, (socket) => {
            const server = socket.connectToServer();
            server.onMessage((message) => socket.send(message));
            socket.onMessage((message) => {
              const text = typeof message === "string" ? message : message.toString("utf8");
              const listing =
                text.includes('"A1.workspaceFiles"') && text.includes('"method":"list"');
              if (holdListings && listing) return;
              server.send(message);
            });
          });
        },
      });
      await openFiles(page);
      await expect(row(page, "kept-list.txt")).toBeVisible({ timeout: 30_000 });

      holdListings = true;
      await page.reload();
      await expect(panel(page)).toBeVisible({ timeout: 60_000 });
      await expect(row(page, "kept-list.txt")).toBeVisible({ timeout: 10_000 });
      await expect(panel(page).getByText("Loading the folder…")).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a preview height kept from a taller window fits the panel: the side panel does not scroll beside the preview (#2793)",
    async ({ realApp }) => {
      await writeFile(
        join(realApp.folder, "long.md"),
        Array.from(
          { length: 80 },
          (_, index) => `Paragraph ${index}: words to fill the line.\n`,
        ).join("\n"),
      );
      // The preview was dragged to 744 px in a window taller than this one.
      const page = await realApp.open({
        path: "/",
        beforeLoad: (target) =>
          target.addInitScript(() => localStorage.setItem("omp-app.files.previewHeight", "744")),
      });
      await page.setViewportSize({ width: 1280, height: 640 });
      await openFiles(page);
      await row(page, "long.md").click();
      await expect(page.getByRole("region", { name: "Rendered" })).toBeVisible({ timeout: 30_000 });
      // One scroll bar: the preview's own. The side panel's area holds the list and the preview without scrolling.
      const sideArea = page.locator("[data-tour='side-panel'] [role='tabpanel']");
      expect(
        await sideArea.evaluate((area) => area.scrollHeight - area.clientHeight),
      ).toBeLessThanOrEqual(1);
      // The preview's bottom edge is inside the panel, and the list keeps a row in view above it.
      const panelBox = await sideArea.boundingBox();
      const previewBox = await page.getByRole("region", { name: "File long.md" }).boundingBox();
      if (panelBox === null || previewBox === null) throw new Error("no panel or preview");
      expect(previewBox.y + previewBox.height).toBeLessThanOrEqual(
        panelBox.y + panelBox.height + 1,
      );
      await expect(row(page, "long.md")).toBeInViewport();
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "one search finds a file four folders down and opens it from the keyboard; a folder found opens in the tree",
    async ({ realApp }) => {
      const deep = join(realApp.folder, "docs", "release", "notes", "old");
      await mkdir(deep, { recursive: true });
      await writeFile(join(deep, "release-plan.txt"), "the old plan\n");
      await writeFile(join(realApp.folder, "plan.txt"), "the plan\n");
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      const search = panel(page).getByRole("combobox", { name: "Search files" });
      await search.fill("plan");
      const found = panel(page).getByRole("listbox", { name: "Files found" });
      await expect(found.getByRole("option", { selected: true })).toHaveCount(1);
      await expect(found.getByRole("option")).toHaveCount(2);
      await expect(tree(page)).toBeHidden();
      // Down to the one in the folders below, whichever the search put first.
      const other = found.getByRole("option", { name: "docs/release/notes/old/release-plan.txt" });
      if ((await other.getAttribute("aria-selected")) !== "true") await search.press("ArrowDown");
      await expect(other).toHaveAttribute("aria-selected", "true");
      await search.press("Enter");
      await expect(editor(page)).toContainText("the old plan");

      await search.fill("notes");
      await found.getByRole("option", { name: "docs/release/notes", exact: true }).click();
      await expect(search).toHaveValue("");
      await expect(row(page, "notes")).toHaveAttribute("aria-expanded", "true");
      await expect(row(page, "old")).toBeVisible();

      await search.fill("no-such-name");
      await expect(panel(page)).toContainText("No file or folder name contains “no-such-name”.");
      await search.press("Escape");
      await expect(tree(page)).toBeVisible();

      // Enter right after the letters: the list still shows what it found before, and the file typed opens.
      await search.fill("notes");
      await expect(found.getByRole("option").first()).toBeVisible();
      await search.fill("plan.txt");
      await search.press("Enter");
      await expect(editor(page)).toHaveText("the plan");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a folder cut short at 5,000 entries says so under its last row, and a name typed there finds the rest (#2799)",
    async ({ realApp }) => {
      const big = join(realApp.folder, "big");
      await mkdir(big);
      // 5,010 files: the listing stops at 5,000, so f5000 to f5009 are left out.
      for (let index = 0; index < 5_010; index += 1)
        await writeFile(join(big, `f${String(index).padStart(4, "0")}.txt`), "");
      // Rows after the folder: a find that shortens it moves its note far up the list.
      for (let index = 0; index < 200; index += 1)
        await writeFile(join(realApp.folder, `z${String(index).padStart(3, "0")}.txt`), "");
      const page = await realApp.open({ path: "/" });
      await openFiles(page);
      await row(page, "big").click();
      // The note is under the folder's last listed row.
      const find = tree(page).getByRole("textbox", { name: "Search big by name" });
      await expect(row(page, "f0000.txt")).toBeVisible({ timeout: 30_000 });
      await find.scrollIntoViewIfNeeded({ timeout: 30_000 });
      await expect(tree(page)).toContainText("Showing 5,000 of 5,010 entries in big.");
      await expect(row(page, "f5009.txt")).toHaveCount(0);

      // A name finds what the cut left out; the box keeps the focus and stays in view, with what it found, while the
      // folder is listed again.
      await find.click();
      await page.keyboard.type("f5009");
      await expect(row(page, "f5009.txt")).toBeInViewport({ timeout: 30_000 });
      await expect(tree(page)).toContainText("1 name in big contains “f5009”.");
      await expect(find).toBeFocused();
      await expect(find).toBeInViewport();

      // Esc empties the box, and the folder is listed whole again.
      await page.keyboard.press("Escape");
      await expect(row(page, "f5009.txt")).toHaveCount(0, { timeout: 30_000 });
      await tree(page).evaluate((element) => element.scrollTo(0, element.scrollHeight));
      await expect(tree(page)).toContainText("Showing 5,000 of 5,010 entries in big.");
      expect(realApp.problems).toEqual([]);
    },
  );
});
