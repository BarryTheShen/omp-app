import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { toolsIn, toolsOf } from "./chat-tools";
import { expect, realTest, screenshots } from "./real-omp";

/**
 * The questions that wait, one at a time in a window over the app, on real omp: one chat's from above its message box, on
 * top of its Workbench and from the lite view's card, every chat's from the dashboard. A click marks an answer, Next gives
 * it and brings the next question, for five seconds it can be taken back, and the chat gets what was said at last. What
 * the person has to do first is named at the end, and asked at a press.
 */
const round = (page: Page) => page.getByRole("dialog", { name: "Questions, one at a time" });
const asked = (page: Page, name: string) =>
  round(page).getByRole("region", { name: `Question: ${name}`, exact: true });
/** Waits for a question to be there and to take a press: the second of a double click is none for the next question. */
async function comes(page: Page, name: string): Promise<void> {
  await expect(asked(page, name)).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(400);
}
/** The key that gives what is marked or written; on the last question it says Send. */
const goesOn = (page: Page, name: "Next" | "Send" = "Next") =>
  round(page).getByRole("button", { name, exact: true });
const picture = (page: Page, name: string) =>
  page.screenshot({ path: join(screenshots, `question-round-${name}.png`) });
const twoSides = [{ label: "Before" }, { label: "After" }];
const choice = (header: string, more: object = {}) => ({
  id: header.toLowerCase(),
  type: "decide",
  header,
  question: `${header}: before the release or after it?`,
  options: twoSides,
  ...more,
});

realTest.describe("new UI: the questions that wait, one at a time", () => {
  realTest.setTimeout(300_000);
  realTest.beforeAll(() => {
    mkdirSync(screenshots, { recursive: true });
  });

  realTest(
    "a chat's own, from above its box: picked, taken back, written; the chat gets what was said at last",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await page.setViewportSize({ width: 1600, height: 1000 });
      const { call, opened } = await toolsOf(page);
      const plan = await opened("The plan");
      const reason = Array.from({ length: 24 }, (_, at) => `Point ${at + 1} of the reason.`);
      const four = {
        id: plan,
        questions: [
          choice("When", {
            context: reason.join("\n\n"),
            options: [
              { label: "Tonight", description: "The checks are done." },
              { label: "Later" },
            ],
            recommended: 0,
          }),
          choice("What", {
            question: "What goes with it?",
            options: [{ label: "Pictures" }, { label: "Sounds" }, { label: "Films" }],
            multi: true,
          }),
          { id: "name", type: "tell", header: "Name", question: "What should it be called?" },
          { ...choice("Ring"), type: "do", question: "Does it ring on your own phone?" },
        ],
      };
      await call("thread_ask", four, /Asked in thread/);
      const pill = page.getByRole("button", { name: "3 questions for you", exact: true });
      await expect(pill).toBeVisible({ timeout: 30_000 });
      await picture(page, "pill");
      await pill.click();

      await comes(page, "When");
      await expect(round(page).getByText("1 of 3", { exact: true })).toBeVisible();
      await expect(asked(page, "When")).toContainText("The plan");
      await expect(asked(page, "When").getByRole("button", { name: "More" })).toBeVisible();
      await picture(page, "first");
      const place = await round(page).boundingBox();

      // Nothing is marked beforehand. A key is a click: it marks, and the question stays until Next, which does not move.
      await expect(goesOn(page)).toBeDisabled();
      const key = await goesOn(page).boundingBox();
      await page.keyboard.press("1");
      const tonight = asked(page, "When").getByRole("button", { name: "Tonight, recommended" });
      await expect(tonight).toHaveAttribute("aria-pressed", "true");
      await expect(goesOn(page)).toBeEnabled();
      expect(await goesOn(page).boundingBox()).toEqual(key);
      await page.waitForTimeout(700);
      await expect(round(page).getByText("1 of 3", { exact: true })).toBeVisible();
      await picture(page, "marked");
      await goesOn(page).click();
      await comes(page, "What");
      await expect(round(page).getByText("2 of 3", { exact: true })).toBeVisible();
      // Taken back, it was never sent, and its mark is there. A key moves the mark off the answer clicked last, and Enter
      // gives the one that is marked.
      await round(page).getByRole("button", { name: "Take back", exact: true }).click();
      await comes(page, "When");
      await expect(tonight).toHaveAttribute("aria-pressed", "true");
      await tonight.click();
      await page.keyboard.press("2");
      await page.keyboard.press("Enter");
      await comes(page, "What");
      // Nothing of the window moves from a long question to a short one.
      expect(await round(page).boundingBox()).toEqual(place);

      await page.keyboard.press("1");
      await page.keyboard.press("3");
      const films = asked(page, "What").getByRole("button", { name: "Films", exact: true });
      await expect(films).toHaveAttribute("aria-pressed", "true");
      await picture(page, "several");
      await asked(page, "What").getByRole("button", { name: "Add a note", exact: true }).click();
      const note = asked(page, "What").getByRole("textbox", { name: "Your note" });
      await expect(note).toBeFocused();
      await note.fill("Both are ready");
      await picture(page, "note");
      await note.press("Enter");

      await comes(page, "Name");
      const field = asked(page, "Name").getByRole("textbox", { name: "Your answer" });
      await expect(field).toBeFocused();
      await field.fill("Atlas");
      await expect(goesOn(page, "Send")).toBeEnabled();
      await picture(page, "written");
      await field.press("Enter");

      await expect(round(page).getByRole("heading", { name: "All done" })).toBeVisible();
      await expect(round(page).getByText(/^3 questions, in /)).toBeVisible();
      await page.waitForTimeout(700);
      await picture(page, "end");
      await round(page).getByRole("button", { name: "1 thing to do yourself" }).click();
      await comes(page, "Ring");
      await picture(page, "to-do");
      await page.keyboard.press("Escape");
      await expect(round(page)).toHaveCount(0);
      await expect(page.getByRole("button", { name: / for you$/ })).toHaveCount(0);

      // The thread has the answers given at last, and nothing of the one taken back.
      await call("thread_read", { id: plan }, /The plan/);
      const read = page.getByRole("region", { name: "Transcript" });
      await expect(read).toContainText(/answered when of ask \S+\s*Later/);
      await expect(read).toContainText(/answered what of ask \S+\s*Pictures; Films/);
      await expect(read).toContainText("Both are ready");
      await expect(read).toContainText(/answered name of ask \S+\s*Atlas/);
      await expect(read).not.toContainText(/answered when of ask \S+\s*Tonight/);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "one its chat takes back while it is written to stays, and the words go to its thread",
    async ({ realApp }) => {
      const chat = await realApp.open({ path: "/" });
      await chat.setViewportSize({ width: 1600, height: 1000 });
      const { call, opened } = await toolsOf(chat);
      const question = "What shall it be called?";
      const name = { id: "name", type: "decide", header: "Name", question };
      const plan = await opened("The plan");
      await call("thread_ask", { id: plan, questions: [name] }, /Asked in thread/);
      const other = await opened("The other");
      // What only the person knows comes after what they decide.
      const when = choice("When", { type: "tell" });
      await call("thread_ask", { id: other, questions: [when] }, /Asked in thread/);
      // The round in a window of its own: in the first one the chat is told what to do meanwhile.
      const page = await realApp.open({ path: "/" });
      await page.setViewportSize({ width: 1600, height: 1000 });
      await page.getByRole("button", { name: /^Dashboard(,|$)/ }).click();
      await page.getByRole("button", { name: "2 questions for you", exact: true }).click();
      await comes(page, "Name");
      const field = asked(page, "Name").getByRole("textbox", { name: "Your answer" });
      await field.pressSequentially("Atlas, as");
      const back = { id: plan, text: "It has a name by now.", withdraw: true };
      await call("thread_resolve", back, /Withdrew/);
      const line = round(page).getByRole("status");
      await expect(line).toHaveText("No longer asked: your words go to its thread");
      await expect(field).toBeFocused();
      await field.pressSequentially(" the old one was");
      await expect(field).toHaveValue("Atlas, as the old one was");
      await picture(page, "taken-back");
      await field.press("Enter");
      await comes(page, "When");
      // It can be taken back as any other; then it goes, as a message with the question over it.
      await expect(line).toContainText("Take back");
      await expect(line).toHaveText("No longer asked: your words went to its thread", {
        timeout: 15_000,
      });
      await round(page).getByRole("button", { name: "Skip", exact: true }).click();
      await round(page).getByRole("button", { name: "Done", exact: true }).click();

      // On the thread's own card what was written goes to the reply box under it.
      await call("thread_ask", { id: plan, questions: [name] }, /Asked in thread/);
      await chat
        .getByRole("navigation", { name: "Side panel" })
        .getByRole("button", { name: /^Workbench/ })
        .click();
      const panel = chat.getByRole("complementary", { name: "Side panel" });
      await panel.getByRole("button", { name: /^The plan/ }).click();
      const thread = panel.getByRole("region", { name: "Thread: The plan" });
      await expect(thread).toContainText("Atlas, as the old one was", { timeout: 30_000 });
      await thread.getByRole("textbox", { name: "Your answer" }).fill("Half a na");
      await call("thread_resolve", back, /Withdrew/);
      await expect(thread.getByRole("textbox", { name: "Write in the thread" })).toHaveValue(
        `> ${question}\n\nHalf a na`,
        { timeout: 15_000 },
      );
      await picture(chat, "taken-back-card");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a chat's own, from its Workbench: left for the end, put away, moved, and its thread opened on the way",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await page.setViewportSize({ width: 1600, height: 1000 });
      const { call, opened } = await toolsOf(page);
      const id = await opened("Three to answer");
      const three = { id, questions: [choice("One"), choice("Two"), choice("Three")] };
      await call("thread_ask", three, /Asked in thread/);
      await page
        .getByRole("navigation", { name: "Side panel" })
        .getByRole("button", { name: "Workbench, 1 waiting for you" })
        .click();
      const panel = page.getByRole("complementary", { name: "Side panel" });
      const offer = panel.getByRole("button", { name: /^Answer 3 questions/ });
      await expect(offer).toBeVisible({ timeout: 30_000 });
      await picture(page, "workbench");
      await offer.click();

      await comes(page, "One");
      await round(page).getByRole("button", { name: "At the end", exact: true }).click();
      await comes(page, "Two");
      await round(page).getByRole("button", { name: "Remind me", exact: true }).click();
      const menu = page.getByRole("menu");
      await expect(menu).toContainText("Ask me again");
      await picture(page, "remind");
      await menu.getByRole("menuitem").first().click();
      await comes(page, "Three");
      await expect(round(page).getByRole("status")).toContainText(/^Back /);

      // Its thread opens in the window, at the question; Esc comes back to the same question, and once more closes.
      await asked(page, "Three")
        .getByRole("button", { name: "Open the thread Three to answer" })
        .click();
      const thread = round(page).getByRole("region", { name: "Thread: Three to answer" });
      await expect(thread).toBeVisible({ timeout: 30_000 });
      await picture(page, "thread");
      await thread.getByRole("button", { name: "Questions", exact: true }).click();
      await comes(page, "Three");
      await asked(page, "Three")
        .getByRole("button", { name: /^Needs of you: / })
        .click();
      await page.getByRole("menuitemradio", { name: /^Do yourself/ }).click();
      await comes(page, "One");
      await round(page).getByRole("button", { name: "Skip", exact: true }).click();
      await expect(round(page).getByRole("heading", { name: "All done" })).toBeVisible();
      await expect(round(page)).toContainText("1 comes back");
      await round(page).getByRole("button", { name: "Done", exact: true }).click();
      await expect(round(page)).toHaveCount(0);
      await expect(offer).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "every chat's, from the dashboard, on a phone and with several chats asking",
    async ({ realApp, browser }) => {
      const page = await realApp.open({ path: "/" });
      await page.setViewportSize({ width: 1600, height: 1000 });
      for (const name of ["First", "Second"]) {
        const { call, opened } = await toolsOf(page);
        const id = await opened(`${name} thread`);
        await call("thread_ask", { id, questions: [choice(name)] }, /Asked in thread/);
      }
      await page.getByRole("button", { name: /^Dashboard(,|$)/ }).click();
      const pill = (from: Page) =>
        from.getByRole("button", { name: "2 questions for you", exact: true });
      await expect(pill(page)).toBeVisible({ timeout: 30_000 });
      await picture(page, "dashboard");

      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      });
      const phone = await realApp.open({ path: "/", context });
      await phone.getByRole("button", { name: "Chats", exact: true }).tap();
      await phone.getByRole("button", { name: /^Dashboard(,|$)/ }).tap();
      await expect(pill(phone)).toBeVisible({ timeout: 60_000 });
      await picture(phone, "phone-dashboard");
      await pill(phone).tap();
      await expect(round(phone)).toBeVisible();
      const first = round(phone).getByRole("button", { name: "Before", exact: true });
      await expect(first).toBeVisible({ timeout: 30_000 });
      await phone.waitForTimeout(400);
      await picture(phone, "phone");
      expect((await round(phone).boundingBox())?.width).toBe(390);
      await round(phone).getByRole("button", { name: "Other…", exact: true }).tap();
      const field = round(phone).getByRole("textbox", { name: "Your answer" });
      await field.fill("In between");
      // Enter starts a line where the keyboard is a part of the screen.
      await field.press("Enter");
      await expect(field).toHaveValue("In between\n");
      // An answer marked by mistake takes the words' place; they are there again.
      await first.tap();
      await expect(field).toHaveCount(0);
      await round(phone).getByRole("button", { name: "Other…", exact: true }).tap();
      await expect(field).toHaveValue("In between\n");
      await picture(phone, "phone-written");
      // The keys of the foot are one row, whole on the screen.
      const [skip, key] = [
        await round(phone).getByRole("button", { name: "Skip", exact: true }).boundingBox(),
        await goesOn(phone).boundingBox(),
      ];
      expect(key?.y).toBe(skip?.y);
      expect((key?.x ?? 0) + (key?.width ?? 0)).toBeLessThanOrEqual(390);
      await goesOn(phone).tap();
      await expect(round(phone).getByText("2 of 2", { exact: true })).toBeVisible();
      // Answered here, it is gone there: the other window counts the one that is left.
      await expect(
        page.getByRole("button", { name: "1 question for you", exact: true }),
      ).toBeVisible({ timeout: 30_000 });
      await phone.waitForTimeout(400);
      await round(phone).getByRole("button", { name: "After", exact: true }).tap();
      await goesOn(phone, "Send").tap();
      await expect(round(phone).getByRole("heading", { name: "All done" })).toBeVisible();
      await expect(round(phone).getByText(/^2 questions from 2 chats, in /)).toBeVisible();
      await phone.waitForTimeout(700);
      await picture(phone, "phone-end");
      await round(phone).getByRole("button", { name: "Done", exact: true }).tap();
      await expect(round(phone)).toHaveCount(0);
      await expect(page.getByRole("button", { name: / for you$/ })).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest("a chat's own, from the lite view's card", async ({ realApp, browser }) => {
    const context = await browser.newContext({ viewport: { width: 400, height: 800 } });
    const page = await realApp.open({ path: "/lite", context });
    const { call, opened } = await toolsIn(page);
    const id = await opened("In the panel");
    await call("thread_ask", { id, questions: [choice("One"), choice("Two")] }, /Asked in thread/);
    const start = page.getByRole("button", { name: "One at a time", exact: true });
    await expect(start).toBeVisible({ timeout: 30_000 });
    await picture(page, "lite-card");
    await start.click();
    await comes(page, "One");
    await picture(page, "lite");
    const place = await round(page).boundingBox();
    expect((place?.x ?? 0) + (place?.width ?? 0)).toBeLessThanOrEqual(400);
    // Enter goes on from the answer just clicked, too.
    await asked(page, "One").getByRole("button", { name: "Before", exact: true }).click();
    await page.keyboard.press("Enter");
    await comes(page, "Two");
    await page.keyboard.press("2");
    await page.keyboard.press("Enter");
    await expect(round(page).getByRole("heading", { name: "All done" })).toBeVisible();
    await expect(round(page).getByRole("button", { name: "Done", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(round(page)).toHaveCount(0);
    await expect(start).toHaveCount(0);
    expect(realApp.problems).toEqual([]);
  });
});
