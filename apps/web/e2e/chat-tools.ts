import type { Locator, Page } from "@playwright/test";
import { expect, startNewChat } from "./real-omp";

const box = (page: Page) => page.getByRole("textbox", { name: "Message" });

/** The id of the thread a reply names first: the reader sees the thread's name there. */
export const threadNamedIn = async (reply: Locator): Promise<string> =>
  (await reply.locator("a[data-thread]").first().getAttribute("data-thread")) ?? "";

/** Has the page's chat call the tools it is told to. */
export async function toolsIn(page: Page) {
  await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
  const answers = page.getByRole("region", { name: "Transcript" }).getByText(/^tool said: /);
  let said = "";
  /** Has the chat call a tool, and gives back what the tool said (each answer differs from the one before). */
  const call = async (tool: string, args: unknown, answer: RegExp): Promise<string> => {
    await box(page).fill(`call_tool ${tool} ${JSON.stringify(args)}`);
    await box(page).press("Enter");
    await expect
      .poll(async () => (await answers.allTextContents()).at(-1), { timeout: 90_000 })
      .toEqual(expect.stringMatching(answer));
    await expect
      .poll(async () => (await answers.allTextContents()).at(-1), { timeout: 90_000 })
      .not.toBe(said);
    said = (await answers.allTextContents()).at(-1) ?? "";
    return said;
  };
  /** Opens a Workbench thread, and gives back its id. */
  const opened = async (title: string): Promise<string> => {
    await call("thread_open", { title, kind: "task", text: "To do" }, /Opened thread/);
    return threadNamedIn(answers.last());
  };
  return { call, opened };
}

/** A new chat that calls the tools it is told to. */
export async function toolsOf(page: Page) {
  await startNewChat(page);
  return toolsIn(page);
}
