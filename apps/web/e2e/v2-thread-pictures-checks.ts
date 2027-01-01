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
          const under = threadOf("Many looks").getByText("Under them.", { exact: true });
          await under.evaluate((element) => element.scrollIntoView({ block: "start" }));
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
    },
  );
}
