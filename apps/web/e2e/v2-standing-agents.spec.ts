import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, realTest, screenshots } from "./real-omp";
import { LateAnswers } from "./slow-link";

/**
 * The agents of the chat list (`apps/ui/src/standing`, the server's `A0.agents`), on real omp: one is made from the list,
 * its page stands in a chat's place, a job given there runs in a chat of its own that stands under it, and what wakes it
 * and what it may use change where they stand.
 */
realTest.describe("new UI agents", () => {
  realTest.setTimeout(240_000);
  const chats = (page: Page) => page.getByRole("navigation", { name: "Chats" });
  const agents = (page: Page) => chats(page).getByRole("region", { name: "Agents" });
  const part = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

  async function make(page: Page, name: string, does: string): Promise<void> {
    await agents(page).getByRole("button", { name: "New agent" }).click();
    const dialog = page.getByRole("dialog", { name: "New agent" });
    await dialog.getByRole("textbox", { name: "Name" }).fill(name);
    await dialog.getByRole("textbox", { name: "What it does" }).fill(does);
    await dialog.getByRole("button", { name: "Make it" }).click();
    await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible({ timeout: 30_000 });
  }

  realTest(
    "one is made from the list, and a job given on its page runs in a chat that stands under it until it is stopped",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await make(page, "Board keeper", "Looks after the **boards**. Changes nothing by itself.");
      const row = agents(page).getByRole("button", { name: /^Board keeper, / });
      await expect(row).toHaveAccessibleName("Board keeper, When you give it a job");
      await expect(row).toHaveAttribute("aria-current", "true");
      await expect(part(page, "What it does").locator("strong")).toHaveText("boards");

      const box = page.getByRole("textbox", { name: "Give Board keeper a job" });
      await box.fill("stream_held look at the boards");
      await box.press("Enter");
      const jobs = part(page, "Jobs");
      const job = jobs.getByRole("button", { name: /^stream_held look at the boards/ });
      await expect(job).toContainText("Working for less than a minute · from you", {
        timeout: 120_000,
      });
      await expect(box).toHaveValue("");
      await expect(row).toHaveAccessibleName("Board keeper, Working", { timeout: 30_000 });

      // Its chat stands under it, in no other part of the list, and opens there.
      const chat = agents(page)
        .getByRole("list", { name: "Board keeper's chats" })
        .getByRole("button", { name: "stream_held look at the boards, running" });
      await chat.click();
      await expect(chat).toHaveAttribute("aria-current", "true", { timeout: 60_000 });
      await expect(
        chats(page)
          .getByRole("region", { name: "Chats", exact: true })
          .getByText("stream_held look at the boards"),
      ).toHaveCount(0);

      // Its row leads back to its page, and Stop there ends the job.
      await row.click();
      await jobs.getByRole("button", { name: "Stop stream_held look at the boards" }).click();
      await expect(job).toContainText("Stopped", { timeout: 60_000 });
      await expect(row).toHaveAccessibleName("Board keeper, When you give it a job", {
        timeout: 30_000,
      });

      // What a job notes for the next one stands on the page, with the job that did.
      const notes = part(page, "Notes");
      await expect(notes).toContainText("Nothing yet.");
      const note = { action: "add", text: "The **north** board asks for a sign-in." };
      await box.fill(`call_tool agent_notes ${JSON.stringify(note)}`);
      await box.press("Enter");
      await expect(notes.locator("strong")).toHaveText("north", { timeout: 120_000 });
      await expect(notes.getByRole("button", { name: /^Noted .* · call/ })).toBeVisible();
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "what wakes it, what it may use and its name change on its page, stay after a reload, and it can be deleted",
    async ({ realApp }) => {
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: link.attach });
      await make(page, "Night watch", "Reads the logs.");
      const row = agents(page).getByRole("button", { name: /^Night watch, / });

      const wakes = part(page, "What wakes it");
      const add = async (kind: string): Promise<void> => {
        await wakes.getByRole("button", { name: "Add", exact: true }).click();
        await page.getByRole("menuitem", { name: kind }).click();
      };
      await add("At a set time");
      const time = wakes.getByRole("form", { name: "At a set time" });
      await time.getByRole("button", { name: "Add" }).click();
      await expect(time.getByRole("alert")).toHaveText("Write what it does then.");
      await time.getByRole("textbox", { name: "What it does then" }).fill("Read the night's logs");
      for (const day of ["Sat", "Sun"]) await time.getByRole("button", { name: day }).click();
      await time.getByRole("button", { name: "Add" }).click();
      const daily = wakes.getByRole("listitem").filter({ hasText: "Every day at 9:00" });
      await expect(daily).toContainText("Read the night's logs");
      await expect(row).toHaveAccessibleName(/^Night watch, Next: /, { timeout: 30_000 });

      await add("A new GitHub issue");
      const issue = wakes.getByRole("form", { name: "A new GitHub issue" });
      await issue.getByRole("textbox", { name: "Repository" }).fill("https://github.com/a/b");
      await issue.getByRole("button", { name: "Add" }).click();
      await expect(issue.getByRole("alert")).toHaveText(
        "Say whose issues count: anybody can open one.",
      );
      await issue.getByRole("textbox", { name: "Whose issues" }).fill("@one, two");
      await issue.getByRole("button", { name: "Add" }).click();
      await expect(wakes.getByRole("listitem").nth(1)).toContainText(
        "A new issue in a/b from one, two",
      );

      // Turned off, a set time wakes it no more: what is left does.
      await daily.getByRole("switch").click();
      await expect(row).toHaveAccessibleName("Night watch, At the next new issue", {
        timeout: 30_000,
      });

      const uses = part(page, "What it may use");
      await uses.getByRole("checkbox", { name: "Search the web" }).click();
      await uses.getByRole("textbox", { name: "A site to add" }).fill("https://example.com/page");
      await uses.getByRole("button", { name: "Add", exact: true }).click();
      const site = uses.getByText("example.com", { exact: true });
      // Never two of it: the press stands over the page a moment longer than the server's answer takes.
      const most = await uses.evaluate(async (part) => {
        let seen = 0;
        for (const end = performance.now() + 2_000; performance.now() < end; ) {
          const rows = part.querySelectorAll('[aria-label="Take away example.com"]');
          seen = Math.max(seen, rows.length);
          await new Promise(requestAnimationFrame);
        }
        return seen;
      });
      expect(most).toBe(1);
      // A repository each job gets a copy of: a folder that lies in none is refused where it is chosen.
      await uses.getByRole("button", { name: "Choose a repository" }).click();
      const repository = page.getByRole("dialog", { name: "A repository it works on" });
      const path = repository.getByRole("textbox", { name: "Folder path" });
      await path.fill("/");
      await repository.getByRole("button", { name: /^Choose/ }).click();
      await expect(repository.getByText("There is no git repository in /.")).toBeVisible();
      const project = join(realApp.otherFolder, "project");
      mkdirSync(project);
      const git = (...args: readonly string[]) =>
        execFileSync("git", ["-c", "user.name=Kim", "-c", "user.email=kim@work.example", ...args], {
          cwd: project,
        });
      git("init", "-q");
      git("commit", "-q", "--allow-empty", "-m", "One");
      await path.fill(project);
      await repository.getByRole("button", { name: /^Choose/ }).click();
      await expect(repository).toBeHidden();
      await expect(uses.getByText(project)).toBeVisible();
      await expect(uses.getByText(/^Each job works in a copy of its own/)).toBeVisible();
      const deep = join(
        realApp.otherFolder,
        "a-folder-with-a-rather-long-name-of-its-own",
        "and-another-one-below-it-with-one-just-as-long",
      );
      mkdirSync(deep, { recursive: true });
      await uses.getByRole("button", { name: "Add a folder" }).click();
      const choose = page.getByRole("dialog", { name: "A folder it may use" });
      await choose.getByRole("textbox", { name: "Folder path" }).fill(deep);
      await choose.getByRole("button", { name: /^Allow/ }).click();
      await expect(choose).toBeHidden();
      await expect(uses.getByText(deep)).toBeVisible();
      // The path gives way, not what stands beside it.
      const endOf = async (of: Locator) => {
        const box = await of.boundingBox();
        return box === null ? Number.NaN : box.x + box.width;
      };
      const away = uses.getByRole("button", { name: `Take away ${deep}` });
      expect(await endOf(away)).toBeLessThanOrEqual(await endOf(uses));
      await uses.screenshot({ path: join(screenshots, "agent-repository.png") });

      await page.getByRole("button", { name: "More", exact: true }).last().click();
      await page.getByRole("menuitem", { name: "Name and purpose" }).click();
      const names = page.getByRole("form", { name: "Name and purpose" });
      await names.getByRole("textbox", { name: "Name" }).fill("Log reader");
      await names.getByRole("button", { name: "Save" }).click();
      await expect(page.getByRole("heading", { name: "Log reader", level: 2 })).toBeVisible();

      await page.reload();
      const kept = agents(page).getByRole("button", { name: /^Log reader, / });
      await kept.click({ timeout: 60_000 });
      await expect(uses.getByRole("checkbox", { name: "Search the web" })).toBeChecked({
        timeout: 30_000,
      });
      await expect(site).toBeVisible();
      await expect(uses.getByText(deep)).toBeVisible();
      await expect(daily.getByRole("switch")).not.toBeChecked();
      await uses.getByRole("button", { name: `Take away ${project}` }).click();
      await expect(uses.getByRole("button", { name: "Choose a repository" })).toBeVisible();

      await page.getByRole("button", { name: "More", exact: true }).last().click();
      await page.getByRole("menuitem", { name: "Delete…" }).click();
      const deletion = page
        .getByRole("alertdialog", { name: "Delete Log reader?" })
        .getByRole("button", { name: "Delete" });
      await expect(deletion).toBeVisible();
      // At the press, however long the server's answer takes.
      link.stall();
      await deletion.click();
      await expect(kept).toHaveCount(0);
      const leaving = page.getByText("Deleting…");
      await expect(leaving).toBeVisible();
      link.release();
      await expect(leaving).toHaveCount(0, { timeout: 30_000 });
      await expect(agents(page).getByRole("button", { name: "New agent" })).toBeVisible();
      await expect(kept).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );
});
