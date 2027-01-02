import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { APP_ROOT, expect, realTest } from "./real-omp";

/**
 * About and updates, omp, on real omp: the omp release the chats run on; and, where a job beside the app updates omp at
 * night (it writes `<app data>/omp-update.json`), what its last run came to and what it does now, a new omp ready to
 * move to, why updates stopped, and the settings it reads before anything else, which the section writes to
 * `<app data>/omp-update-settings.json` (`{ "version": 1, "enabled", "everyNights", "installHour" }`): the switch, how
 * often it looks, the install hour; and Update now, which leaves the job `<app data>/omp-update-request.json`.
 */
realTest.describe("new UI omp updates", () => {
  realTest.setTimeout(180_000);

  const settingsButton = (page: Page) =>
    page.getByRole("button", { name: "Settings", exact: true }).first();
  const section = (page: Page) =>
    page
      .getByRole("dialog", { name: "Settings" })
      .getByRole("region", { name: "App settings" })
      .getByRole("region", { name: "omp", exact: true });
  const toggle = (page: Page) =>
    section(page).getByRole("switch", { name: "Automatic omp updates" });

  /** The omp the app pins, which its chat host is built from in every live test. */
  async function pinnedOmp(): Promise<string> {
    const manifest = JSON.parse(
      await readFile(join(APP_ROOT, "packages/server/package.json"), "utf8"),
    ) as {
      readonly dependencies: Readonly<Record<string, string>>;
    };
    const pin = manifest.dependencies["@oh-my-pi/pi-coding-agent"];
    if (pin === undefined) throw new Error("the server pins no omp");
    return pin;
  }

  async function openOmp(page: Page): Promise<void> {
    await expect(settingsButton(page)).toBeVisible({ timeout: 120_000 });
    await settingsButton(page).click();
    // The row opens on the settings where a job updates omp; without one there is nothing to open.
    const row = section(page).getByRole("button", { name: /^omp/ });
    await expect(section(page)).toContainText(`omp ${await pinnedOmp()}`);
    if ((await row.count()) > 0) await row.click();
  }

  realTest(
    "names the omp the chats run on, and has no updates switch where no job updates omp",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await openOmp(page);
      await expect(section(page)).toContainText(`omp ${await pinnedOmp()}`);
      await expect(toggle(page)).toHaveCount(0);
    },
  );

  realTest(
    "where a job updates omp: its last run and a ready omp; the switch writes what the job reads, and stays off after a reload",
    async ({ realApp }) => {
      const status = join(realApp.appDataDir, "omp-update.json");
      const settings = join(realApp.appDataDir, "omp-update-settings.json");
      await writeFile(
        status,
        JSON.stringify({
          version: 1,
          lastNight: {
            at: "2026-11-13T12:00:00.000Z",
            result: "No new omp to try yet: omp 18.20.0 came out less than a day ago.",
          },
          pending: "18.18.9",
        }),
      );
      const page = await realApp.open({ path: "/" });
      await openOmp(page);
      await expect(toggle(page)).toBeChecked();
      await expect(section(page)).toContainText(
        "Last run, Nov 13: No new omp to try yet: omp 18.20.0 came out less than a day ago.",
      );
      await expect(section(page)).toContainText(
        "omp 18.18.9 is ready and will be installed between 3:00 AM and 5:00 AM.",
      );

      await toggle(page).click();
      await expect(toggle(page)).not.toBeChecked();
      await expect
        .poll(async () => JSON.parse(await readFile(settings, "utf8").catch(() => "null")))
        .toEqual({ version: 1, enabled: false, everyNights: 3, installHour: 3 });
      await expect(section(page)).toContainText(
        "omp 18.18.9 is ready. It is installed when automatic updates are on.",
      );

      await page.reload();
      await openOmp(page);
      await expect(toggle(page)).not.toBeChecked();
      await toggle(page).click();
      await expect
        .poll(async () => JSON.parse(await readFile(settings, "utf8").catch(() => "null")))
        .toEqual({ version: 1, enabled: true, everyNights: 3, installHour: 3 });
    },
  );

  realTest("a job's block shows as an alert with its reason", async ({ realApp }) => {
    await writeFile(
      join(realApp.appDataDir, "omp-update.json"),
      JSON.stringify({
        version: 1,
        lastNight: {
          at: "2026-11-16T12:00:00.000Z",
          result: "Updates are stopped until you look.",
        },
        blocked: "back on 0.3.1632 after omp 18.18.9 failed its checks",
      }),
    );
    const page = await realApp.open({ path: "/" });
    await openOmp(page);
    await expect(section(page).getByRole("alert")).toHaveText(
      "Updates are stopped because of a problem: back on 0.3.1632 after omp 18.18.9 failed its checks",
    );
  });

  realTest(
    "how often and from when: each menu writes what the job reads; Update now leaves the job one request and follows what it does",
    async ({ realApp }) => {
      const status = join(realApp.appDataDir, "omp-update.json");
      const settings = join(realApp.appDataDir, "omp-update-settings.json");
      const request = join(realApp.appDataDir, "omp-update-request.json");
      const lastNight = { at: "2026-11-15T06:00:00.000Z", result: "Nothing to do tonight." };
      await writeFile(status, JSON.stringify({ version: 1, lastNight }));
      const page = await realApp.open({ path: "/" });
      await openOmp(page);
      await expect(section(page)).toContainText(
        "Every third night, the latest omp version is tested separately. If it passes, it is installed between 3:00 AM and 5:00 AM. All chats are paused during the update.",
      );

      // A few usual choices and Custom… at the foot, nothing more.
      await section(page).getByRole("combobox", { name: "Check for omp updates" }).click();
      await expect(page.getByRole("option")).toHaveText([
        "Every night",
        "Every 2 nights",
        "Every 3 nights",
        "Every week",
        "Every 2 weeks",
        "Custom…",
      ]);
      await page.getByRole("option", { name: "Every night", exact: true }).click();
      await expect
        .poll(async () => JSON.parse(await readFile(settings, "utf8").catch(() => "null")))
        .toEqual({ version: 1, enabled: true, everyNights: 1, installHour: 3 });
      await section(page).getByRole("combobox", { name: "Check for omp updates" }).click();
      await page.getByRole("option", { name: "Custom…", exact: true }).click();
      const custom = section(page).getByRole("spinbutton", {
        name: "Check for omp updates, custom",
      });
      await custom.fill("15");
      await expect(section(page).getByRole("button", { name: "Set" })).toBeDisabled();
      await custom.fill("5");
      await section(page).getByRole("button", { name: "Set" }).click();
      await expect
        .poll(async () => JSON.parse(await readFile(settings, "utf8").catch(() => "null")))
        .toEqual({ version: 1, enabled: true, everyNights: 5, installHour: 3 });
      // The value it shows; the button also holds its arrow.
      await expect(
        section(page).getByRole("combobox", { name: "Check for omp updates" }),
      ).toContainText("Every 5 nights");

      // The install hour on a clock: an hour's button sets it; one whose window would run past 11:00 PM is greyed.
      await section(page).getByRole("button", { name: "Install time: 3:00 AM" }).click();
      const dial = page.getByRole("group", { name: "Install time" });
      const hour = (name: string) => dial.getByRole("button", { name, exact: true });
      await expect(hour("3:00 AM")).toHaveAttribute("aria-pressed", "true");
      await expect(hour("10:00 PM")).toBeDisabled();
      await hour("1:00 AM").click();
      await expect
        .poll(async () => JSON.parse(await readFile(settings, "utf8").catch(() => "null")))
        .toEqual({ version: 1, enabled: true, everyNights: 5, installHour: 1 });
      await expect(section(page)).toContainText(
        "Every 5 nights, the latest omp version is tested separately. If it passes, it is installed between 1:00 AM and 3:00 AM.",
      );

      const updateNow = section(page).getByRole("button", { name: "Update now" });
      await updateNow.click();
      await expect(section(page).getByRole("status")).toContainText("Update requested at");
      await expect(updateNow).toBeDisabled();
      const asked = JSON.parse(await readFile(request, "utf8")) as { version: number; at: string };
      expect(asked.version).toBe(1);

      // The job takes the request and says what it does; the section follows it without a reload.
      await rename(request, `${request}.taken`);
      const running =
        "Update now: looking for a new omp and testing it, since 2:14 PM. One that passes installs between 1:00 AM and 3:00 AM.";
      await writeFile(status, JSON.stringify({ version: 1, lastNight, running }));
      await expect(section(page).getByRole("status")).toHaveText(running, { timeout: 30_000 });
      await expect(updateNow).toBeDisabled();
      // Done: a release waits for the install hour, also while automatic updates are off, since Update now asked for it.
      await writeFile(
        status,
        JSON.stringify({
          version: 1,
          lastNight: {
            at: "2026-11-15T21:00:00.000Z",
            result:
              "omp 18.21.0 is ready; the app moves to it the next night between 1:00 AM and 3:00 AM.",
          },
          pending: "18.21.0",
          byRequest: true,
        }),
      );
      await expect(section(page).getByRole("status")).toHaveCount(0, { timeout: 30_000 });
      await expect(updateNow).toBeEnabled();
      await toggle(page).click();
      await expect(toggle(page)).not.toBeChecked();
      await expect(section(page)).toContainText(
        "omp 18.21.0 is ready and will be installed between 1:00 AM and 3:00 AM.",
      );
    },
  );

  realTest(
    "from a device in another time zone: the install hour shows and is set on that device's clock",
    async ({ realApp, browser }) => {
      const settings = join(realApp.appDataDir, "omp-update-settings.json");
      const saved = async () => JSON.parse(await readFile(settings, "utf8").catch(() => "null"));
      // The hour of this computer, which is the server's, at which it is 3:00 AM in Shanghai.
      const three = (3 - 8 - new Date().getTimezoneOffset() / 60 + 48) % 24;
      const schedule = { version: 1, enabled: true, everyNights: 3 };
      await writeFile(settings, JSON.stringify({ ...schedule, installHour: three }));
      const lastNight = { at: "2026-11-15T06:00:00.000Z", result: "Nothing to do tonight." };
      await writeFile(
        join(realApp.appDataDir, "omp-update.json"),
        JSON.stringify({ version: 1, lastNight }),
      );
      const context = await browser.newContext({ timezoneId: "Asia/Shanghai" });
      try {
        const page = await realApp.open({ path: "/", context });
        await openOmp(page);
        await expect(section(page)).toContainText(
          "A tested omp version is installed between 3:00 AM and 5:00 AM. All chats",
        );
        await section(page).getByRole("button", { name: "Install time: 3:00 AM" }).click();
        const dial = page.getByRole("group", { name: "Install time" });
        await dial.getByRole("button", { name: "4:00 AM", exact: true }).click();
        await expect.poll(saved).toEqual({ ...schedule, installHour: three + 1 });
        await expect(section(page)).toContainText(
          "is installed between 4:00 AM and 6:00 AM. All chats",
        );
      } finally {
        await context.close();
      }
    },
  );
});
