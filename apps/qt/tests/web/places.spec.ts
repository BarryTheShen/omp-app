import { gzipSync } from "node:zlib";
import { expect } from "@playwright/test";
import {
  type App,
  chatRow,
  FILES,
  LONG_TURN,
  messageBox,
  rail,
  THREAD,
  thread,
  workbenchBox,
} from "../bad-lines/app";
import { OPENED } from "../bad-lines/features";
import { realTest, startNewChat } from "./real-omp";

/**
 * Where the web app has each word of each screen, so the desktop app's can be held against it (`../app/places.test.ts`,
 * `../app/compare.ts`): the same server content, the same features one after another, the same window size. It runs among
 * the web's own tests (copied to `apps/web/e2e/`) and prints each screen as `PLACE <name> <part> <gzip in base64>`.
 */
realTest.use({
  seedSessions: 30,
  seedLongTurn: LONG_TURN,
  seedWorkspace: { files: FILES, gitRepo: true },
  serverEnv: { OMP_APP_DEVICE_ACCESS: "1" },
  viewport: { width: 1600, height: 900 },
});

/** Every word a person sees, and every named control, with its place. */
function look(): unknown {
  type Rect = { x: number; y: number; w: number; h: number };
  const out: unknown[] = [];
  const round = (value: number): number => Math.round(value * 10) / 10;
  const onTop = (element: Element, rect: Rect): boolean => {
    for (const part of [0.5, 0.1, 0.9]) {
      const at = document.elementFromPoint(rect.x + rect.w * part, rect.y + rect.h / 2);
      if (at !== null && (element.contains(at) || at.contains(element))) return true;
    }
    return false;
  };
  /** What of a place its scrollers let through. */
  const seen = (element: Element, rect: Rect): Rect | null => {
    let { x, y } = rect;
    let right = rect.x + rect.w;
    let bottom = rect.y + rect.h;
    for (let up: Element | null = element; up !== null; up = up.parentElement) {
      const style = getComputedStyle(up);
      if (style.visibility === "hidden" || Number(style.opacity) < 0.05) return null;
      if (
        style.overflow === "visible" &&
        style.overflowX === "visible" &&
        style.overflowY === "visible"
      )
        continue;
      const box = up.getBoundingClientRect();
      x = Math.max(x, box.left);
      y = Math.max(y, box.top);
      right = Math.min(right, box.right);
      bottom = Math.min(bottom, box.bottom);
    }
    right = Math.min(right, innerWidth);
    bottom = Math.min(bottom, innerHeight);
    x = Math.max(0, x);
    y = Math.max(0, y);
    return right - x > 1 && bottom - y > 1 ? { x, y, w: right - x, h: bottom - y } : null;
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
    const parent = node.parentElement;
    if (text === "" || parent === null || parent.closest("script, style, noscript") !== null)
      continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    const rect = { x: box.left, y: box.top, w: box.width, h: box.height };
    if (rect.w < 1 || rect.h < 1) continue;
    const at = seen(parent, rect);
    if (at === null || !onTop(parent, at)) continue;
    const style = getComputedStyle(parent);
    out.push({
      text,
      x: round(at.x),
      y: round(at.y),
      w: round(at.w),
      h: round(at.h),
      px: Number.parseFloat(style.fontSize),
      weight: Number(style.fontWeight),
      color: style.color,
      mono: /mono/i.test(style.fontFamily.split(",")[0] ?? ""),
    });
  }
  for (const element of document.querySelectorAll(
    "button, a[href], input, textarea, [role=button], [role=tab], [role=menuitem]",
  )) {
    const box = element.getBoundingClientRect();
    const rect = { x: box.left, y: box.top, w: box.width, h: box.height };
    if (rect.w < 2 || rect.h < 2) continue;
    const at = seen(element, rect);
    if (at === null || !onTop(element, at)) continue;
    const name =
      element.getAttribute("aria-label") ??
      (element as HTMLInputElement).placeholder ??
      (element.textContent ?? "").replace(/\s+/g, " ").trim();
    out.push({ control: name, x: round(at.x), y: round(at.y), w: round(at.w), h: round(at.h) });
  }
  return out;
}

/** The dashboard's tabs, and replies of each kind (the fake model's commands), beside what the features open. */
const TABS = ["Workbench", "Chats", "Tasks", "Usage", "Statistics", "Speed", "To do"];
const REPLIES = [
  "table_probe",
  "stream_code",
  "math_shapes",
  "file_links",
  "run_bash",
  "run_failing_bash",
  "make_todos",
  "ask_user",
];

realTest("the places of every word", async ({ realApp }) => {
  realTest.setTimeout(900_000);
  const page = await realApp.open({ path: "/" });
  const app = { page, near: page, name: "good", heard: () => "" } as unknown as App;
  const tell = async (name: string): Promise<void> => {
    await page.mouse.move(800, 2);
    await page.waitForTimeout(900);
    const text = gzipSync(JSON.stringify(await page.evaluate(look))).toString("base64");
    const parts = text.match(/.{1,220}/g) ?? [];
    for (const [at, part] of parts.entries())
      console.log(`PLACE ${name.replaceAll(/[^\w]+/g, "-")} ${at} ${parts.length} ${part}`);
  };
  await tell("first screen");
  await startNewChat(page);
  const box = messageBox(page).last();
  await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
  await tell("a new chat");
  await box.fill("hello");
  await box.press("Enter");
  await expect(page.getByText("pong", { exact: true }).last()).toBeVisible({ timeout: 90_000 });
  await rail(page, "Workbench").click();
  await workbenchBox(page).fill(THREAD);
  await workbenchBox(page).press("Enter");
  await expect(thread(page, THREAD)).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(2_000);
  await tell("a thread open");
  await thread(page, THREAD).getByRole("button", { name: "Threads", exact: true }).click();
  await rail(page, "Workbench").click();
  await tell("the chat");
  const missed: string[] = [];
  for (const feature of Object.values(OPENED).flat()) {
    try {
      await feature.before?.(app);
      await feature.act(app);
      await expect.poll(() => feature.done(app), { timeout: 20_000 }).toBe(true);
      await tell(feature.name);
      await feature.back(app);
      if (feature.name === "New chat") await chatRow(page, "hello").click();
    } catch (failure) {
      missed.push(`${feature.name}: ${String(failure).split("\n")[0]}`);
      await page.keyboard.press("Escape");
    }
  }
  for (const tab of TABS) {
    try {
      await page.keyboard.press("Control+Shift+D");
      await page.getByRole("tab", { name: new RegExp(`^${tab}`) }).click();
      await page.waitForTimeout(1_500);
      await tell(`Dashboard tab, ${tab}`);
      await page.keyboard.press("Control+Shift+W");
    } catch (failure) {
      missed.push(`Dashboard tab, ${tab}: ${String(failure).split("\n")[0]}`);
    }
  }
  for (const reply of REPLIES) {
    try {
      await startNewChat(page);
      await expect(messageBox(page).last()).toHaveAttribute("data-live", "true", {
        timeout: 60_000,
      });
      await messageBox(page).last().fill(reply);
      await messageBox(page).last().press("Enter");
      await page.waitForTimeout(8_000);
      await tell(`Reply, ${reply}`);
    } catch (failure) {
      missed.push(`Reply, ${reply}: ${String(failure).split("\n")[0]}`);
    }
  }
  expect(missed).toEqual([]);
});
