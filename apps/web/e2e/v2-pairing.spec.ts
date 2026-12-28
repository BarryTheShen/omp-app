import { hostname } from "node:os";
import { brand } from "@omp-app/contracts/brand";
import type { Page } from "@playwright/test";
import { codeToType, expect, realTest } from "./real-omp";

/**
 * Device pairing in the new UI (`apps/ui/src/pairing`, Settings → App → Devices) against the real server: a page opened
 * without the launch link is a device that is not paired. It asks, and a paired page allows it after comparing 6 digits;
 * or it scans the code that page shows, which then asks there; or it enters a one-time code made in Settings, typed or
 * from the address `omp-app pair` prints. A removed device is refused at once and pairs again.
 */
const pairingHeading = (page: Page) => page.getByRole("heading", { name: "Pair this device" });
const devices = (page: Page) => page.getByRole("region", { name: "Devices" });

async function openDevices(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(devices(page)).toBeVisible();
}

async function ask(phone: Page): Promise<string> {
  await phone.getByRole("button", { name: /^Ask (to pair|again)$/ }).click();
  const waiting = phone.getByRole("region", { name: "Waiting to be allowed" });
  const digits = waiting.getByText(/^\d{3} \d{3}$/);
  await expect(digits).toBeVisible();
  return (await digits.textContent()) ?? "";
}

/**
 * The name a page on the harness's computer is suggested: its browser (Chromium's user agent says Chrome) and the
 * server's own hostname, since a page on the server's computer has no proxy in front of it. The wait for the hostname
 * is what shows the app answered: before that the suggestion carries the system's name. A hostname that is no valid
 * computer name (dots, say) is left out by the app, so only the shape is checked.
 */
const THIS_COMPUTER = /^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(hostname()) ? hostname() : null;
const SUGGESTED = THIS_COMPUTER === null ? /^Chrome on \S+/ : `Chrome on ${THIS_COMPUTER}`;

realTest.describe("new UI device pairing", () => {
  realTest.setTimeout(180_000);

  realTest(
    "a device asks to pair; a paired page denies it, then allows it after the same digits; removed, it pairs again",
    async ({ realApp }) => {
      const owner = await realApp.open({ path: "/" });
      const phone = await realApp.open({ path: "/", hash: "", expectApp: false });
      await expect(pairingHeading(phone)).toBeVisible({ timeout: 30_000 });
      // The screen carries omp app's marker, so the Firefox and Zen panel's tools refuse it at any address.
      await expect(phone.locator("main[data-omp-app]")).toBeVisible();
      const name = phone.getByLabel("This device's name");
      await expect(name).not.toHaveValue("");
      await name.fill("Test phone");

      // Denied in the prompt: the device says so and may ask again.
      let digits = await ask(phone);
      const prompt = owner.getByRole("alertdialog", { name: "A device wants to pair" });
      await expect(prompt).toContainText("Test phone (browser) asks to pair");
      await expect(prompt).toContainText(digits);
      await prompt.getByRole("button", { name: "Deny" }).click();
      await expect(phone.getByRole("status")).toHaveText("The request was turned down.");
      await expect(prompt).toBeHidden();

      // Put away with Esc, the request stays in Settings → Devices, where Allow pairs it.
      digits = await ask(phone);
      await expect(prompt).toContainText(digits);
      await owner.keyboard.press("Escape");
      await expect(prompt).toBeHidden();
      await openDevices(owner);
      const asking = devices(owner).getByRole("list", { name: "Asking to pair" });
      await expect(asking).toContainText(`Test phone asks to pair, showing ${digits}`);
      await asking.getByRole("button", { name: "Allow" }).click();
      await expect(phone.locator("[data-app-root='true']")).toBeVisible({ timeout: 30_000 });
      await expect(asking).toHaveCount(0);

      const row = devices(owner).getByRole("listitem", { name: "Test phone" });
      await expect(row).toContainText("browser · Paired");
      await expect(row).toContainText("Last seen");
      await expect(row).not.toContainText("This device");
      await openDevices(phone);
      const itself = devices(phone).getByRole("listitem", { name: "Test phone" });
      await expect(itself).toContainText("This device");
      // It said which app it runs as it connected: the one this server serves.
      await expect(itself).toContainText(`${brand.name} dev, the newest`);

      // Removed: its page is refused at once, and a reload shows the pairing screen. What that page asks just then meets a
      // link that is closing.
      realApp.allowProblem(/WebSocket/i);
      await row.getByRole("button", { name: "Remove" }).click();
      await owner
        .getByRole("alertdialog", { name: "Remove Test phone?" })
        .getByRole("button", { name: "Remove" })
        .click();
      await expect(row).toHaveCount(0);
      await expect(
        phone.getByText("This device is not paired with the app. Reload the page to pair it."),
      ).toBeVisible({ timeout: 30_000 });
      await phone.reload();
      await expect(pairingHeading(phone)).toBeVisible({ timeout: 30_000 });
    },
  );

  realTest(
    "a code to scan: it asks for the server first, then the page that shows it allows it; two scans end it",
    async ({ realApp }) => {
      // What the QR code holds, as the page got it from the server: a test has no camera.
      const links: string[] = [];
      const owner = await realApp.open({
        path: "/",
        beforeLoad: async (page) => {
          page.on("websocket", (socket) =>
            socket.on("framereceived", ({ payload }) => {
              const link = /"link":"([^"]+#scan=[^"]+)"/.exec(String(payload))?.[1];
              if (link !== undefined) links.push(link);
            }),
          );
        },
      });
      await openDevices(owner);
      await devices(owner).getByRole("button", { name: "Pair a new device" }).click();
      const code = devices(owner).getByRole("region", { name: "Code to scan" });
      const qr = code.getByRole("img", { name: "QR code for the new device to scan" });
      const scan = async (): Promise<Page> => {
        await expect(qr).toBeVisible();
        const link = new URL(links.at(-1) ?? "about:blank");
        const phone = await realApp.open({ path: "/", hash: link.hash, expectApp: false });
        await expect(pairingHeading(phone)).toBeVisible({ timeout: 30_000 });
        // The code left the address, and nothing is sent before the person said yes to this server.
        expect(new URL(phone.url()).hash).toBe("");
        await expect(phone.getByText(`Pair this device with ${link.host}?`)).toBeVisible();
        await expect(qr).toBeVisible();
        await phone.getByRole("button", { name: "Pair", exact: true }).click();
        return phone;
      };
      const digitsOf = async (phone: Page): Promise<string> => {
        const digits = phone
          .getByRole("region", { name: "Waiting to be allowed" })
          .getByText(/^\d{3} \d{3}$/);
        await expect(digits).toBeVisible();
        return (await digits.textContent()) ?? "";
      };

      // Two devices scan one code: neither gets in.
      const stranger = await scan();
      await expect(code).toContainText(await digitsOf(stranger));
      const link = new URL(links.at(-1) ?? "about:blank");
      const second = await realApp.open({ path: "/", hash: link.hash, expectApp: false });
      await second.getByRole("button", { name: "Pair", exact: true }).click();
      const both = "Another device scanned this code too, so neither was let in.";
      await expect(second.getByRole("status")).toContainText(both);
      await expect(stranger.getByRole("status")).toContainText(both);
      await expect(code.getByRole("alert")).toContainText("Two devices scanned this code");
      await expect(code.getByRole("button", { name: "Allow" })).toHaveCount(0);

      // Turned down, the device says so.
      await code.getByRole("button", { name: "New code" }).click();
      const denied = await scan();
      await expect(code).toContainText(await digitsOf(denied));
      await code.getByRole("button", { name: "Deny" }).click();
      await expect(denied.getByRole("status")).toHaveText("The request was turned down.");

      // Allowed, it opens the app. The other prompt, for devices that ask without a code, never showed.
      await code.getByRole("button", { name: "New code" }).click();
      const phone = await scan();
      await expect(code).toContainText("scanned the code and asks to pair");
      await expect(code).toContainText(await digitsOf(phone));
      await expect(owner.getByRole("alertdialog")).toHaveCount(0);
      await expect(devices(owner)).toContainText("No device is paired yet.");
      await code.getByRole("button", { name: "Allow" }).click();
      await expect(code).toContainText("is paired.");
      await expect(phone.locator("[data-app-root='true']")).toBeVisible({ timeout: 30_000 });
      await expect(
        devices(owner).getByRole("list", { name: "Paired devices" }).getByRole("listitem"),
      ).toHaveCount(1);

      // A code to type lets in whoever enters it: it stands in the QR code's place, never beside it.
      await code.getByRole("button", { name: "Pair another device" }).click();
      await expect(qr).toBeVisible();
      await devices(owner).getByRole("button", { name: "Type a code instead" }).click();
      await expect(devices(owner).getByRole("region", { name: "One-time code" })).toBeVisible();
      await expect(code).toHaveCount(0);
      await devices(owner).getByRole("button", { name: "Scan a code instead" }).click();

      // Closed, the code is over at once.
      await expect(qr).toBeVisible();
      const last = new URL(links.at(-1) ?? "about:blank");
      await devices(owner).getByRole("button", { name: "Close", exact: true }).click();
      await expect(code).toHaveCount(0);
      const late = await realApp.open({ path: "/", hash: last.hash, expectApp: false });
      await late.getByRole("button", { name: "Pair", exact: true }).click();
      await expect(late.getByRole("status")).toContainText("That code no longer works.");
    },
  );

  realTest(
    "a one-time code: a wrong one counts down, the address `omp-app pair` prints pairs at once, and the code works once",
    async ({ realApp }) => {
      const owner = await realApp.open({ path: "/" });
      const shown = await codeToType(owner);
      await expect(devices(owner)).toContainText("No device is paired yet.");

      const tablet = await realApp.open({ path: "/", hash: "", expectApp: false });
      await expect(pairingHeading(tablet)).toBeVisible({ timeout: 30_000 });
      await tablet.getByRole("button", { name: "Enter a code instead" }).click();
      const codeField = tablet.getByLabel("One-time code");
      await codeField.fill(shown === "AAAA-AAAA" ? "BBBB-BBBB" : "AAAA-AAAA");
      await tablet.getByRole("button", { name: "Pair", exact: true }).click();
      await expect(tablet.getByRole("status")).toHaveText("That code is not right: 4 tries left.");

      // What the terminal's QR code opens: the app pairs with the code and loads, and the code leaves the address.
      const scanned = await realApp.open({ path: "/", hash: `#pair=${shown.replace("-", "")}` });
      expect(new URL(scanned.url()).hash).toBe("");
      await expect(
        devices(owner).getByRole("list", { name: "Paired devices" }).getByRole("listitem"),
      ).toHaveCount(1);
      // It was named as the other path names a device: after the computer's name came.
      await expect(
        devices(owner).getByRole("list", { name: "Paired devices" }).getByRole("listitem"),
      ).toContainText(SUGGESTED);

      // Used once, the code no longer works.
      await codeField.fill(shown);
      await tablet.getByRole("button", { name: "Pair", exact: true }).click();
      await expect(tablet.getByRole("status")).toContainText("That code no longer works.");
    },
  );

  realTest(
    "two devices asking at once stand side by side, each with its digits and where it comes from",
    async ({ realApp, browser }) => {
      const owner = await realApp.open({ path: "/" });
      // A stranger asks first, by the name the person's own device goes by.
      const away = await browser.newContext({
        extraHTTPHeaders: { "x-forwarded-for": "203.0.113.9" },
      });
      const open = (more: object) =>
        realApp.open({ path: "/", hash: "", expectApp: false, ...more });
      const stranger = await open({ context: away });
      await stranger.getByLabel("This device's name").fill("iPhone");
      const theirs = await ask(stranger);
      const mine = await open({});
      await mine.getByLabel("This device's name").fill("iPhone");
      const own = await ask(mine);

      const both = owner.getByRole("alertdialog", { name: "2 devices want to pair" });
      await expect(both).toContainText("Allow only the one you are pairing now");
      const rows = owner.getByRole("alertdialog").getByRole("listitem", { name: "iPhone" });
      await expect(rows).toHaveCount(2);
      await expect(rows.filter({ hasText: theirs })).toContainText(
        "The server sees it come from outside your tailnet.",
      );
      await expect(rows.filter({ hasText: own })).toContainText(
        "The server sees it come from its own computer",
      );

      // Allowed, the person's own is in; the stranger's still waits, and is turned down.
      await rows.filter({ hasText: own }).getByRole("button", { name: "Allow" }).click();
      await expect(mine.locator("[data-app-root='true']")).toBeVisible({ timeout: 30_000 });
      const last = owner.getByRole("alertdialog", { name: "A device wants to pair" });
      await expect(last).toContainText(theirs);
      await expect(last).not.toContainText(own);
      await last.getByRole("button", { name: "Deny" }).click();
      await expect(stranger.getByRole("status")).toHaveText("The request was turned down.");
      await expect(owner.getByRole("alertdialog")).toHaveCount(0);
      await away.close();
    },
  );

  realTest(
    "the link omp-app starts the browser with opens the app once, and says so when it was used",
    async ({ realApp }) => {
      const owner = await realApp.open({ path: "/" });
      // As the command asks for it, with the token that only this account's programs can read.
      const made = await fetch(new URL("/launch-ticket", owner.url()), {
        method: "POST",
        headers: { authorization: `Bearer ${realApp.token}` },
      });
      const { ticket } = (await made.json()) as { ticket: string };
      const page = await realApp.open({ path: "/", hash: `#ticket=${ticket}` });
      expect(new URL(page.url()).hash).toBe("");
      await page.reload();
      await expect(page.locator("[data-app-root='true']")).toBeVisible({ timeout: 30_000 });

      // The browser writes each refused request into its console.
      realApp.allowProblem(/\b410\b/);
      const again = await realApp.open({
        path: "/",
        hash: `#ticket=${ticket}`,
        expectApp: false,
      });
      await expect(
        again.getByText("This link opens the app once, within a minute: it was used"),
      ).toBeVisible({ timeout: 30_000 });
      await again.getByRole("button", { name: "Pair this device instead" }).click();
      await expect(pairingHeading(again)).toBeVisible();
    },
  );

  realTest(
    "the suggested name says the browser and the computer the page is on",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/", hash: "", expectApp: false });
      await expect(pairingHeading(page)).toBeVisible({ timeout: 30_000 });
      await expect(page.getByLabel("This device's name")).toHaveValue(SUGGESTED, {
        timeout: 30_000,
      });
    },
  );
});
