import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { threadNamedIn } from "./chat-tools";
import { chatList, transcript } from "./middle";
import { expectInNotices } from "./notices";
import { expect, realTest, screenshots, waitForFiniteAnimations } from "./real-omp";

/**
 * A feature one chat asks another for, on real omp: it goes to the agent whose menu has the mark, which builds nothing
 * before the person's yes to its plan; its close comes back to the chat that asked, with the person's own words.
 */
const box = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const mark = (page: Page) =>
  page.getByRole("menuitemcheckbox", { name: "Receives feature requests" });
const row = (page: Page, title: string) =>
  chatList(page).getByRole("button", { name: new RegExp(`^${title}(,|$)`) });
const TITLE = "Sort the threads by age";
const OPENED = /tool said: Opened thread/;

/** Opens a chat and waits until it takes a message and works on nothing. */
async function openChat(page: Page, title: string): Promise<void> {
  await row(page, title).click();
  await expect(row(page, title)).toHaveAttribute("aria-current", "true");
  await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
  await atRest(page);
}

const atRest = (page: Page) =>
  expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, {
    timeout: 90_000,
  });

/** Has the open chat call a tool, and gives back what the tool said. */
async function call(page: Page, tool: string, args: unknown, answer: RegExp): Promise<Locator> {
  await box(page).fill(`call_tool ${tool} ${JSON.stringify(args)}`);
  await box(page).press("Enter");
  const said = transcript(page).getByText(answer).last();
  await expect(said).toBeVisible({ timeout: 90_000 });
  await atRest(page);
  return said;
}

realTest.describe("feature requests", () => {
  realTest.setTimeout(300_000);
  realTest.use({ seedSessions: 2 });

  realTest(
    "what a chat asks for goes to the agent that takes them, waits for your yes to its plan, and its close wakes the chat that asked",
    async ({ realApp, browser }) => {
      mkdirSync(screenshots, { recursive: true });
      const page = await realApp.open({ path: "/" });
      await page.setViewportSize({ width: 1600, height: 900 });
      const more = async (title: string) => {
        const at = chatList(page).getByRole("listitem").filter({ hasText: title });
        await at.hover();
        await at.getByRole("button", { name: "More" }).click();
      };
      await more("Seeded chat 1");
      await expect(page.getByRole("menuitem", { name: "Move to Agents" })).toBeVisible();
      await expect(mark(page)).toHaveCount(0);
      await page.getByRole("menuitem", { name: "Move to Agents" }).click();
      const agents = chatList(page).getByRole("region", { name: "Agents", exact: true });
      await expect(agents).toContainText("Seeded chat 1");
      await more("Seeded chat 1");
      await expect(mark(page)).toHaveAttribute("aria-checked", "false");
      await mark(page).click();
      await expect(mark(page)).toHaveAttribute("aria-checked", "true");
      await page.keyboard.press("Escape");

      // Its quotes stand otherwise in a call's text: the app finds them where they were said, not in the call.
      const words = 'I want my threads in the order of their age, the "oldest" first.';
      await openChat(page, "Seeded chat 2");
      await box(page).fill(words);
      await box(page).press("Enter");
      await expect(transcript(page).getByText(words, { exact: true })).toBeVisible();
      await atRest(page);
      const request = {
        title: TITLE,
        kind: "feature",
        text: "The guide names no such order. Done: the list has it.",
        request: true,
        quotes: [{ chat: "this", words }],
      };
      const id = await threadNamedIn(await call(page, "thread_open", request, OPENED));

      await openChat(page, "Seeded chat 1");
      await expectInNotices(transcript(page), words);
      await atRest(page);
      const step = {
        id,
        text: "The list has the order.",
        progress: { done: 1, total: 1, steps: ["Order"] },
      };
      await call(page, "thread_update", step, /its plan comes first/);
      const plan = {
        id: "plan",
        type: "decide",
        plan: true,
        question: "A choice of order at the top of the list. Build it?",
        context: "You get **Newest** and **Oldest** in the list's Filter. Not the dashboard.",
        options: [{ label: "Build it" }],
        recommended: 0,
      };
      await call(page, "thread_ask", { id, questions: [plan] }, /tool said: Asked in thread/);
      await call(page, "thread_state", { id, state: "closed" }, /wait for their answer/);

      await page
        .getByRole("navigation", { name: "Side panel" })
        .getByRole("button", { name: /^Workbench/ })
        .click();
      const panel = page
        .getByRole("complementary", { name: "Side panel" })
        .getByRole("tabpanel", { name: "Workbench" });
      await panel.getByRole("button", { name: new RegExp(`^${TITLE}, Open`) }).click();
      const thread = panel.getByRole("region", { name: `Thread: ${TITLE}` });
      await expect(
        thread.getByText("The plan is waiting for your approval", { exact: true }),
      ).toBeVisible();

      const phone = await realApp.open({
        path: "/",
        context: await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        }),
      });
      await phone.getByRole("button", { name: "Chats", exact: true }).tap();
      await row(phone, "Seeded chat 1").tap();
      await expect(box(phone)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      const title = phone.getByRole("heading", { level: 1 }).getByRole("button");
      const showsThread = async () => {
        await phone.getByRole("button", { name: "Details" }).tap();
        const details = phone.getByRole("region", { name: "Chat details" });
        await details.getByRole("tab", { name: /^Workbench/ }).tap();
        await details.getByRole("button", { name: new RegExp(`^${TITLE}`) }).tap();
        return details.getByText("The plan is waiting for your approval", { exact: true });
      };
      // The menu and the line under the title, wide and on a phone, in both looks.
      const looks = ["light", "dark"] as const;
      const inLook = async (look: (typeof looks)[number]) => {
        const name = look === "light" ? "Light" : "Dark";
        await page.getByRole("group", { name: "Theme" }).getByRole("button", { name }).click();
        for (const each of [page, phone])
          await expect(each.locator("html")).toHaveAttribute("data-theme", `tern-${look}`);
      };
      for (const look of looks) {
        await inLook(look);
        await page.screenshot({ path: join(screenshots, `requests-line-${look}.png`) });
        await more("Seeded chat 1");
        await expect(mark(page)).toHaveAttribute("aria-checked", "true");
        await waitForFiniteAnimations(page);
        await page.screenshot({ path: join(screenshots, `requests-menu-${look}.png`) });
        await page.keyboard.press("Escape");
        await title.tap();
        await expect(mark(phone)).toHaveAttribute("aria-checked", "true");
        await waitForFiniteAnimations(phone);
        await phone.screenshot({ path: join(screenshots, `requests-menu-phone-${look}.png`) });
        await phone.keyboard.press("Escape");
        await expect(mark(phone)).toHaveCount(0);
      }
      await expect(await showsThread()).toBeVisible();
      for (const look of looks) {
        await inLook(look);
        await phone.screenshot({ path: join(screenshots, `requests-line-phone-${look}.png`) });
      }

      const card = thread.getByRole("region", { name: /^Question/ });
      // The app added the two the chat left out.
      await expect(card.getByRole("radio", { name: "Change it" })).toBeVisible();
      // The yes is a press of its own: the recommended one is not chosen as it comes.
      await expect(card.getByText("Recommended")).toBeVisible();
      await expect(card.getByRole("radio", { checked: true })).toHaveCount(0);
      await expect(card.getByRole("button", { name: "Send answer" })).toBeDisabled();
      await expect(card.getByRole("radio", { name: "Don't build it" })).toBeVisible();
      await card.getByRole("radio", { name: /^Build it/ }).click();
      await card.getByRole("button", { name: /^Send/ }).click();
      await expect(thread.getByText(/^You said yes, /)).toBeVisible({ timeout: 30_000 });
      await expectInNotices(transcript(page), "The user said yes: build it.");
      await atRest(page);
      await page.screenshot({ path: join(screenshots, "requests-yes.png") });

      await call(page, "thread_update", step, /tool said: Posted/);
      await call(page, "thread_state", { id, state: "closed" }, /is closed now/);
      await openChat(page, "Seeded chat 2");
      await expectInNotices(transcript(page), "You asked for it as the user had said:");
      expect(realApp.problems).toEqual([]);
      await phone.context().close();
    },
  );
});
