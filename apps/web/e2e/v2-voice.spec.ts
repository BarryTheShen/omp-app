import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { type Browser, type BrowserContext, chromium, type Page } from "@playwright/test";
import { APP_ROOT, expect, realTest, startNewChat } from "./real-omp";

/**
 * Voice input (V259) in Chrome with a fake microphone playing a recorded voice and a fake transcription server that speaks llama.cpp's
 * chat API: the recording bar takes the box's place, Done puts the text in the box, a part that could not be transcribed
 * keeps its audio and Retry writes it out, a reload in the middle of a recording loses nothing, and the phone's bar has
 * a thumb's Done.
 */
const TEXT = "第一段 part one";

/** The fake transcription server: answers with TEXT, or with an error while `failing`. */
async function transcriber(): Promise<{
  url: string;
  set: (failing: boolean) => void;
  calls: () => number;
  close: () => Promise<void>;
}> {
  let failing = false;
  let calls = 0;
  const server: Server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      calls += 1;
      if (failing || !request.url?.endsWith("/chat/completions") || !body.includes("input_audio")) {
        response.writeHead(503, { "Content-Type": "text/plain" });
        response.end("model not loaded");
        return;
      }
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          choices: [{ message: { content: `language Chinese<asr_text>${TEXT}` } }],
        }),
      );
    });
  });
  const port = await new Promise<number>((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      done(typeof address === "object" && address !== null ? address.port : 0);
    });
  });
  return {
    url: `http://127.0.0.1:${port}/v1`,
    set: (next) => {
      failing = next;
    },
    calls: () => calls,
    close: () =>
      new Promise((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

/**
 * What the fake microphone says, looped by Chrome: a recorded voice (LibriSpeech 1272-128104-0001, CC BY 4.0). The
 * server's speech detector sends a part to be transcribed only when it hears a voice, so Chrome's own beeps, or a
 * made-up tone, would give no text at all.
 */
const VOICE = join(APP_ROOT, "packages/server/test/fixtures/speech-en.wav");

/** Chrome with a fake microphone that speaks (`VOICE`), the microphone allowed. */
async function withMicrophone(): Promise<Browser> {
  return chromium.launch({
    channel: "chrome",
    headless: true,
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-audio-capture=${VOICE}`,
    ],
  });
}

/** Settings → App → Voice input: a server at `url`, then voice input on. */
async function turnOn(page: Page, url: string): Promise<void> {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  const voice = settings.getByRole("region", { name: "Voice input settings" });
  await voice.getByRole("button", { name: "Add server" }).click();
  await voice.getByRole("textbox", { name: "Name" }).fill("fake");
  await voice.getByRole("textbox", { name: "Address" }).fill(url);
  await voice.getByRole("button", { name: "Save servers" }).click();
  const on = voice.getByRole("switch", { name: "Voice input" });
  await expect(on).toBeEnabled();
  await on.click();
  await expect(on).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
}

realTest.describe("new UI voice input", () => {
  realTest.setTimeout(240_000);
  let browser: Browser;
  let context: BrowserContext;
  realTest.beforeEach(async () => {
    browser = await withMicrophone();
    context = await browser.newContext({ permissions: ["microphone"] });
  });
  realTest.afterEach(async () => {
    await context.close();
    await browser.close();
  });
  const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
  const bar = (page: Page) => page.getByRole("group", { name: "Voice input" });

  realTest(
    "the bar takes the box's place, and Done puts what was said in the box",
    async ({ realApp }) => {
      const asr = await transcriber();
      try {
        const page = await realApp.open({ path: "/", context });
        await turnOn(page, asr.url);
        await startNewChat(page);
        await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await box(page).fill("Before:");
        await page.getByRole("button", { name: "Voice input" }).click();
        await expect(bar(page)).toBeVisible();
        await expect(box(page)).toHaveCount(0);
        await expect(bar(page).getByText("Listening…")).toBeVisible({ timeout: 30_000 });
        // The level line follows the voice every frame: the canvas holds bars, and they move between two looks 250 ms
        // apart (the old line stepped twelve times a second through renders).
        const line = bar(page).locator("canvas[data-level-line]");
        const drawn = () =>
          line.evaluate((canvas: HTMLCanvasElement) => {
            const pixels = canvas
              .getContext("2d")
              ?.getImageData(0, 0, canvas.width, canvas.height).data;
            let ink = 0;
            let sum = 0;
            for (let at = 3; at < (pixels?.length ?? 0); at += 4) {
              const alpha = pixels?.[at] ?? 0;
              if (alpha > 0) ink += 1;
              sum = (sum * 31 + alpha * at) % 1_000_000_007;
            }
            return { ink, sum };
          });
        await expect.poll(async () => (await drawn()).ink, { timeout: 10_000 }).toBeGreaterThan(0);
        const first = await drawn();
        await page.waitForTimeout(250);
        expect((await drawn()).sum).not.toBe(first.sum);
        await page.waitForTimeout(2_250);
        await bar(page).getByRole("button", { name: /^Done/ }).click();
        await expect(bar(page)).toHaveCount(0, { timeout: 60_000 });
        await expect(box(page)).toHaveValue(`Before: ${TEXT}`);
        expect(asr.calls()).toBe(1);
      } finally {
        await asr.close();
      }
    },
  );

  realTest(
    "Pause turns the microphone off and keeps the recording; Resume goes on in it, and Done puts both parts in the box",
    async ({ realApp }) => {
      const asr = await transcriber();
      try {
        const page = await realApp.open({ path: "/", context });
        await turnOn(page, asr.url);
        await startNewChat(page);
        await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await page.getByRole("button", { name: "Voice input" }).click();
        await expect(bar(page).getByText("Listening…")).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(2_500);
        await bar(page).getByRole("button", { name: "Pause" }).click();
        await expect(bar(page).getByText(/^Paused\. The microphone is off/)).toBeVisible();
        // What was said before Pause is written out while paused, and the clock holds still.
        await expect(bar(page).getByText(TEXT)).toBeVisible({ timeout: 60_000 });
        const clock = bar(page).locator("time");
        const held = await clock.textContent();
        await page.waitForTimeout(2_000);
        await expect(clock).toHaveText(held ?? "");
        expect(asr.calls()).toBe(1);

        await bar(page).getByRole("button", { name: "Resume" }).click();
        await expect(bar(page).getByRole("button", { name: "Pause" })).toBeVisible({
          timeout: 30_000,
        });
        await page.waitForTimeout(2_500);
        await bar(page).getByRole("button", { name: /^Done/ }).click();
        await expect(bar(page)).toHaveCount(0, { timeout: 60_000 });
        // One recording of two parts: the second joins the first.
        await expect(box(page)).toHaveValue(`${TEXT}${TEXT}`);
        expect(asr.calls()).toBe(2);
      } finally {
        await asr.close();
      }
    },
  );

  realTest(
    "a part the server could not transcribe stays with Retry, and Retry writes it out",
    async ({ realApp }) => {
      const asr = await transcriber();
      try {
        const page = await realApp.open({ path: "/", context });
        await turnOn(page, asr.url);
        await startNewChat(page);
        await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        asr.set(true);
        await page.getByRole("button", { name: "Voice input" }).click();
        await expect(bar(page).getByText("Listening…")).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(2_000);
        await bar(page).getByRole("button", { name: /^Done/ }).click();
        // Three tries, 2 s and 8 s apart, then the part shows as failed, the bar still up.
        await expect(bar(page).getByText(/Could not transcribe/)).toBeVisible({ timeout: 60_000 });
        await expect(bar(page).getByText(/Retry, or select Done/)).toBeVisible();
        asr.set(false);
        await bar(page).getByRole("button", { name: "Retry" }).click();
        await expect(bar(page).getByText(TEXT)).toBeVisible({ timeout: 60_000 });
        await bar(page).getByRole("button", { name: /^Done/ }).click();
        await expect(box(page)).toHaveValue(TEXT, { timeout: 60_000 });
      } finally {
        await asr.close();
      }
    },
  );

  realTest(
    "ended by the keyboard and still being written out, Esc gives the box back with the keys in it",
    async ({ realApp }) => {
      const asr = await transcriber();
      try {
        const page = await realApp.open({ path: "/", context });
        await turnOn(page, asr.url);
        await startNewChat(page);
        await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        // The server refuses every part for now, so writing it out goes on.
        asr.set(true);
        await page.getByRole("button", { name: "Voice input" }).click();
        await expect(bar(page).getByText("Listening…")).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(2_000);
        await page.keyboard.press("Enter");
        await expect(bar(page).getByRole("button", { name: /^Done/ })).toBeDisabled();
        await page.keyboard.press("Escape");
        await expect(bar(page)).toHaveCount(0);
        await expect(box(page)).toBeFocused();
      } finally {
        await asr.close();
      }
    },
  );

  realTest(
    "a reload in the middle of a recording keeps it: its text is in Recent recordings",
    async ({ realApp }) => {
      const asr = await transcriber();
      try {
        const page = await realApp.open({ path: "/", context });
        await turnOn(page, asr.url);
        await startNewChat(page);
        await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await page.getByRole("button", { name: "Voice input" }).click();
        await expect(bar(page).getByText("Listening…")).toBeVisible({ timeout: 30_000 });
        // The piece in the making is saved on the device every 5 s.
        await page.waitForTimeout(6_500);
        await page.reload();
        const notice = page.getByText(/A recording interrupted by a reload was saved/);
        await expect(notice).toBeVisible({ timeout: 120_000 });
        await page.getByRole("button", { name: "Open", exact: true }).click();
        const recent = page.getByRole("dialog", { name: "Recent recordings" });
        await expect(recent.getByText(TEXT)).toBeVisible({ timeout: 60_000 });
        await recent.getByRole("button", { name: "Insert" }).first().click();
        await expect(recent).toHaveCount(0);
        await expect(box(page)).toHaveValue(TEXT);
      } finally {
        await asr.close();
      }
    },
  );

  realTest(
    "a recording begun in Workbench pauses when its box goes; another box's microphone says where it is, and goes there or stops it",
    async ({ realApp }) => {
      const asr = await transcriber();
      try {
        const page = await realApp.open({ path: "/", context });
        await turnOn(page, asr.url);
        await startNewChat(page);
        const message = page.getByRole("textbox", { name: "Message", exact: true });
        await expect(message).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await message.fill("hello");
        await message.press("Enter");
        await expect(
          page.getByRole("region", { name: "Transcript" }).getByText("pong"),
        ).toBeVisible({ timeout: 90_000 });
        await page.getByRole("button", { name: "Workbench", exact: true }).click();
        const panel = page.getByRole("tabpanel", { name: "Workbench" });
        await panel.getByRole("button", { name: "New thread" }).click();
        await panel.getByRole("textbox", { name: "Title" }).fill("Spoken to");
        await panel.getByRole("button", { name: "Open thread" }).click();
        const thread = panel.getByRole("region", { name: "Thread: Spoken to" });
        await thread.getByRole("button", { name: "Voice input" }).click();
        await expect(bar(page).getByText("Listening…")).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(2_000);

        await thread.getByRole("button", { name: "Threads" }).click();
        await expect(bar(page)).toHaveCount(0);
        const mic = page.locator('[data-tour="voice-input"]');
        await mic.click();
        const elsewhere = page.getByRole("status", { name: "Recording in another place" });
        await expect(elsewhere).toContainText("A recording is paused in a Workbench thread.");
        await elsewhere.getByRole("button", { name: "Open" }).click();
        await expect(thread.getByRole("group", { name: "Voice input" })).toContainText("Paused");
        await thread.getByRole("button", { name: "Resume" }).click();
        await expect(thread.getByRole("button", { name: "Pause" })).toBeVisible();

        // From the chat's box again: stopped there, the microphone is free for this box.
        await mic.click();
        await expect(elsewhere).toContainText("You are recording in a Workbench thread.");
        await elsewhere.getByRole("button", { name: "Stop recording" }).click();
        await expect(bar(page)).toHaveCount(0);
        await mic.click();
        await expect(bar(page).getByText("Listening…")).toBeVisible({ timeout: 30_000 });
      } finally {
        await asr.close();
      }
    },
  );

  realTest(
    "opening the app a second time leaves a recording going on alone: it is not told as cut off, and none of it is lost",
    async ({ realApp }) => {
      const asr = await transcriber();
      try {
        const page = await realApp.open({ path: "/", context });
        await turnOn(page, asr.url);
        await startNewChat(page);
        await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await page.getByRole("button", { name: "Voice input" }).click();
        await expect(bar(page).getByText("Listening…")).toBeVisible({ timeout: 30_000 });
        // The piece in the making is on the device by now (every 5 s).
        await page.waitForTimeout(6_500);
        const second = await realApp.open({ path: "/", context });
        await expect(box(second)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await second.waitForTimeout(3_000);
        await expect(second.getByText(/A recording interrupted by a reload was saved/)).toHaveCount(
          0,
        );
        await second.close();
        await page.bringToFront();
        await bar(page).getByRole("button", { name: /^Done/ }).click();
        await expect(bar(page)).toHaveCount(0, { timeout: 60_000 });
        // As many parts as the recording was cut into, each of them said once.
        await expect(box(page)).toHaveValue(TEXT.repeat(asr.calls()));
      } finally {
        await asr.close();
      }
    },
  );

  realTest(
    "on a phone the mic and Send keep their places, empty box or not, and Send now, at the bar's end, is a thumb's size",
    async ({ realApp }) => {
      const asr = await transcriber();
      const phone = await browser.newContext({
        permissions: ["microphone"],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      try {
        const desk = await realApp.open({ path: "/", context });
        await turnOn(desk, asr.url);
        const page = await realApp.open({ path: "/", context: phone });
        // A phone opens on a new chat.
        await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        // Send is there on an empty box too, off until something is typed: no key moves as text comes and goes.
        const send = page.getByRole("button", { name: "Send" });
        await expect(send).toBeDisabled();
        const sendAt = await send.boundingBox();
        await page.getByRole("button", { name: "Voice input" }).tap();
        const done = bar(page).getByRole("button", { name: /^Done/ });
        const sendNow = bar(page).getByRole("button", { name: "Send now" });
        await expect(done).toBeVisible();
        const size = await sendNow.boundingBox();
        expect(size?.width ?? 0).toBeGreaterThanOrEqual(56);
        // Send now is the last button of the bar, Done just before it.
        expect(size?.x ?? 0).toBeGreaterThan(
          (await done.boundingBox())?.x ?? Number.POSITIVE_INFINITY,
        );
        await expect(bar(page).getByText("Listening…")).toBeVisible({ timeout: 30_000 });
        // While recording (Pause shown too), every control of the bar is on the screen, both whole.
        await expect(bar(page).getByRole("button", { name: "Pause" })).toBeVisible();
        await expect(done).toBeInViewport({ ratio: 1 });
        await expect(sendNow).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(
          0,
        );
        await page.waitForTimeout(2_000);
        await done.tap();
        await expect(box(page)).toHaveValue(TEXT, { timeout: 60_000 });
        await expect(send).toBeEnabled();
        expect(await send.boundingBox()).toEqual(sendAt);
        await expect(page.getByRole("button", { name: "Voice input" })).toBeVisible();
      } finally {
        await phone.close();
        await asr.close();
      }
    },
  );

  realTest(
    "on a phone the mic stays beside Stop while omp answers, and a message spoken then is queued",
    async ({ realApp }) => {
      const asr = await transcriber();
      const phone = await browser.newContext({
        permissions: ["microphone"],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      try {
        const desk = await realApp.open({ path: "/", context });
        await turnOn(desk, asr.url);
        const page = await realApp.open({ path: "/", context: phone });
        await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await box(page).fill("stream_held");
        await page.getByRole("button", { name: "Send" }).tap();
        const stop = page.getByRole("button", { name: "Stop" });
        await expect(stop).toBeVisible({ timeout: 60_000 });
        // Both keys, on the screen whole, while the reply runs.
        const mic = page.getByRole("button", { name: "Voice input" });
        await expect(mic).toBeInViewport({ ratio: 1 });
        await expect(stop).toBeInViewport({ ratio: 1 });
        await mic.tap();
        await expect(bar(page).getByText("Listening…")).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(2_500);
        await bar(page).getByRole("button", { name: "Send now" }).tap();
        await expect(bar(page)).toHaveCount(0, { timeout: 60_000 });
        // The reply goes on, and the spoken message waits behind it as a typed one would.
        await expect(stop).toBeVisible();
        const queued = page.getByRole("list", { name: "Queued messages" });
        await expect(queued.getByText(TEXT)).toBeVisible({ timeout: 30_000 });
      } finally {
        await phone.close();
        await asr.close();
      }
    },
  );
});
