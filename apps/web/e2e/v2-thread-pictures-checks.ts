import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { toolsOf } from "./chat-tools";
import { anyByte, png } from "./png";
import { expect, realTest } from "./real-omp";

/** A BMP, a kind whose size the server does not tell: it has a smaller room until it is here. */
function bmp(width: number, height: number): Buffer {
  const head = Buffer.alloc(54);
  const row = Math.ceil((3 * width) / 4) * 4;
  head.write("BM");
  head.writeUInt32LE(head.length + row * height, 2);
  head.writeUInt32LE(head.length, 10);
  head.writeUInt32LE(40, 14);
  head.writeInt32LE(width, 18);
  head.writeInt32LE(height, 22);
  head.writeUInt16LE(1, 26);
  head.writeUInt16LE(24, 28);
  return Buffer.concat([head, Buffer.alloc(row * height, 120)]);
}

const words = (count: number, what: string): string =>
  Array.from({ length: count }, (_, at) => `Line ${at + 1} of what ${what}.`).join("\n\n");

/**
 * The pictures of a thread's text come while one reads: each has its room before it is here, and one whose room was
 * another grows out of sight. In Chromium and in WebKit, the desktop window's engine.
 */
export function defineThreadPictureChecks(engine: "chromium" | "webkit"): void {
  realTest.describe(
    `new UI: a thread's pictures in ${engine === "webkit" ? "WebKit" : "Chromium"}`,
    () => {
      realTest.setTimeout(240_000);

      realTest(
        "each has its room before it is here, and what is read stays where it is as they come",
        async ({ realApp }) => {
          const shots = join(realApp.folder, "shots");
          mkdirSync(shots);
          const looks = [1, 2, 3, 4, 5, 6].map((at) => `look-${at}.png`);
          const plans = [1, 2, 3].map((at) => `plan-${at}.bmp`);
          for (const look of looks)
            writeFileSync(
              join(shots, look),
              png(450, 900, () => [anyByte(), 120, 120]),
            );
          for (const plan of plans) writeFileSync(join(shots, plan), bmp(450, 900));
          const shown = (names: readonly string[]): string =>
            names.map((name) => `![${name}](shots/${name})`).join("\n\n");

          const page = await realApp.open({ path: "/" });
          // The pictures' files wait as on a slow line, until they are let through.
          let letThrough = (): void => undefined;
          let gate: Promise<void> = Promise.resolve();
          const holdBack = (): void => {
            gate = new Promise((done) => {
              letThrough = done;
            });
          };
          await page.route("**/download/**", async (route) => {
            await gate;
            await route.continue();
          });
          const { call, opened } = await toolsOf(page);
          const last = await opened("Last look");
          await call(
            "thread_update",
            {
              id: last,
              text: `${words(30, "came before")}\n\n${shown(["plan-1.bmp"])}\n\nIts end.`,
            },
            /Posted/,
          );
          const many = await opened("Many looks");
          const text = `${shown([...looks, ...plans])}\n\nUnder them.\n\n${words(30, "follows")}`;
          await call("thread_update", { id: many, text }, /Posted/);

          await page
            .getByRole("navigation", { name: "Side panel" })
            .getByRole("button", { name: /^Workbench/ })
            .click();
          const panel = page.getByRole("complementary", { name: "Side panel" });
          const threadOf = (title: string) =>
            panel.getByRole("region", { name: `Thread: ${title}` });
          const heights = (title: string) =>
            threadOf(title)
              .locator(".tr-picture")
              .evaluateAll((all) =>
                all.map((each) => Math.round(each.getBoundingClientRect().height)),
              );
          const topOf = (title: string, words: string) =>
            threadOf(title)
              .getByText(words, { exact: true })
              .evaluate((element) => element.getBoundingClientRect().top);

          // Read at its end, with a picture in view: the end stays in view.
          holdBack();
          await panel.getByRole("button", { name: /^Last look, Open/ }).click();
          await expect.poll(() => heights("Last look"), { timeout: 30_000 }).toEqual([200]);
          await expect(threadOf("Last look").getByText("Its end.")).toBeInViewport();
          const end = await topOf("Last look", "Its end.");
          letThrough();
          await expect.poll(() => heights("Last look"), { timeout: 30_000 }).toEqual([400]);
          expect(Math.abs((await topOf("Last look", "Its end.")) - end)).toBeLessThanOrEqual(1);

          // Under pictures: those whose size the server tells have their room, and the others grow over the view.
          holdBack();
          await threadOf("Last look").getByRole("button", { name: "Threads" }).click();
          await panel.getByRole("button", { name: /^Many looks, Open/ }).click();
          await expect
            .poll(() => heights("Many looks"), { timeout: 30_000 })
            .toEqual([...looks.map(() => 400), 400, 200, 200]);
          // A reader gets there by the wheel.
          const view = await threadOf("Many looks").locator(".overflow-y-auto").boundingBox();
          if (view === null) throw new Error("the thread's text is not there");
          await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
          await expect(async () => {
            const away = (await topOf("Many looks", "Under them.")) - view.y;
            if (Math.abs(away) <= 40) return;
            await page.mouse.wheel(0, away - 20);
            throw new Error(`${away} px from the view's top`);
          }).toPass({ timeout: 20_000 });
          const before = await topOf("Many looks", "Under them.");
          letThrough();
          await expect
            .poll(() => heights("Many looks"), { timeout: 30_000 })
            .toEqual([...looks, ...plans].map(() => 400));
          expect(Math.abs((await topOf("Many looks", "Under them.")) - before)).toBeLessThanOrEqual(
            1,
          );
          expect(realApp.problems).toEqual([]);
        },
      );

      realTest(
        "the way to a question leads there, also when a picture over it comes at that moment",
        async ({ realApp }) => {
          const shots = join(realApp.folder, "shots");
          mkdirSync(shots);
          writeFileSync(join(shots, "plan.bmp"), bmp(450, 900));
          const page = await realApp.open({ path: "/" });
          const { call, opened } = await toolsOf(page);
          const id = await opened("A question in it");
          const text = `![plan](shots/plan.bmp)\n\n${words(12, "came before")}`;
          await call("thread_update", { id, text }, /Posted/);
          const options = [{ label: "Today" }, { label: "Tomorrow" }];
          const asked = "When does it go out?";
          await call(
            "thread_ask",
            { id, questions: [{ id: "when", type: "decide", question: asked, options }] },
            /Asked in thread/,
          );
          await call("thread_update", { id, text: words(60, "follows") }, /Posted/);
          await page
            .getByRole("navigation", { name: "Side panel" })
            .getByRole("button", { name: /^Workbench/ })
            .click();
          const panel = page.getByRole("complementary", { name: "Side panel" });
          await panel.getByRole("button", { name: /^A question in it, Open/ }).click();
          const thread = panel.getByRole("region", { name: "Thread: A question in it" });
          await expect(thread.locator(".tr-picture img")).toHaveCount(1, { timeout: 30_000 });
          const list = thread.locator(".overflow-y-auto");
          const view = await list.boundingBox();
          if (view === null) throw new Error("the thread's text is not there");
          await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
          await expect(async () => {
            await page.mouse.wheel(0, 2_000);
            await expect(thread.getByText("Line 60 of what follows.")).toBeInViewport({
              timeout: 500,
            });
          }).toPass({ timeout: 20_000 });
          // Its height changes before the page has told of the new place.
          await thread.getByRole("button", { name: "1 question is waiting for you" }).evaluate((way) => {
            const picture = way.closest("section, [role=region]")?.querySelector(".tr-picture");
            if (!(picture instanceof HTMLElement)) throw new Error("the picture is not there");
            picture.style.height = "900px";
            (way as HTMLElement).click();
          });
          await page.waitForTimeout(500);
          const question = thread.getByText(asked, { exact: true }).first();
          await expect(question).toBeInViewport();
          const { y } = (await question.boundingBox()) ?? { y: Number.NaN };
          expect(y - view.y).toBeLessThan(120);
          expect(realApp.problems).toEqual([]);
        },
      );
    },
  );
}
