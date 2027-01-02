import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AccessJob,
  type AccessRecord,
  accessChallengeSigningText,
  accessRecordSigningText,
  DEVICE_ACCESS_PATHS,
} from "@omp-app/contracts";
import type { Locator, Page } from "@playwright/test";
import { expectInNotices } from "./notices";
import { codeToType, expect, realTest } from "./real-omp";

/**
 * Agent access (#20) on the real server: a computer enrolls with a one-time code from Settings → Devices and opens its
 * access link; the Agent access panel shows it, its switch as it says it, and what it runs, live, with a record whose
 * signature does not check out marked so; Turn off reaches the computer; Remove forgets it. A job allowed at the computer
 * with one step is told to its chat, and ends from any page. The computer here is the
 * test itself, speaking the link's frames with keys of its own, as `omp-app-device` does. The server's https address is
 * a stand-in: machines sign it into their answers, and nothing connects to it.
 */
const SERVER_ADDRESS = "https://omp.example.test";
realTest.use({ serverEnv: { OMP_APP_DEVICE_ACCESS: "1", OMP_APP_REMOTE_ORIGIN: SERVER_ADDRESS } });

const raw = (key: KeyObject): Buffer =>
  Buffer.from(String(key.export({ format: "jwk" }).x), "base64url");
const sshString = (bytes: Buffer): Buffer => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
};

/** A computer as the test plays it: enrolled, its link open, saying on, sending what it ran. */
interface Computer {
  readonly machineId: string;
  /** The frames the server sent it, by type. */
  readonly heard: string[];
  sendState(on: boolean): void;
  /** Says on, with the chats allowed to reach it: a computer that keeps chat grants. */
  sendGrants(threadIds: readonly string[]): void;
  /** Says on, with these jobs, or off without one: a computer whose version knows jobs (`knowsJobs`). */
  sendJobs(jobs: readonly AccessJob[]): void;
  sendRecord(record: Omit<AccessRecord, "machineId" | "signature">, forged?: boolean): void;
  /** Opens its link again, to a server that was started again. */
  relink(): Promise<void>;
  close(): void;
}

async function enrollComputer(page: Page, alias: string, knowsJobs = false): Promise<Computer> {
  const code = await codeToType(page);
  await page.keyboard.press("Escape");

  const identity = generateKeyPairSync("ed25519");
  const host = generateKeyPairSync("ed25519");
  const hostKey = `ssh-ed25519 ${Buffer.concat([sshString(Buffer.from("ssh-ed25519")), sshString(raw(host.publicKey))]).toString("base64")}`;
  const origin = new URL(page.url()).origin;
  const answer = await fetch(`${origin}${DEVICE_ACCESS_PATHS.enroll}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      code,
      alias,
      identityKey: raw(identity.publicKey).toString("base64url"),
      hostKey,
    }),
  });
  const enrolled = (await answer.json()) as { status: string; machineId?: string };
  expect(enrolled.status).toBe("enrolled");
  const machineId = enrolled.machineId ?? "";
  const signed = (text: string) =>
    sign(null, Buffer.from(text), identity.privateKey).toString("base64url");

  const heard: string[] = [];
  let link: WebSocket;
  const openLink = () =>
    new WebSocket(
      `${origin.replace(/^http/, "ws")}${DEVICE_ACCESS_PATHS.link}${knowsJobs ? "?knows=jobs" : ""}`,
    );
  const send = (frame: object) => link.send(JSON.stringify(frame));
  let on = false;
  let grants: readonly string[] | undefined = knowsJobs ? [] : undefined;
  let jobs: readonly AccessJob[] = [];
  const stateFrame = () => ({
    type: "state",
    state: on
      ? {
          on: true,
          until: new Date(Date.now() + 3_600_000).toISOString(),
          sessions: 0,
          sudoUntil: jobs[0]?.sudoUntil ?? null,
        }
      : { on: false },
    reviewPending: false,
    ...(knowsJobs ? { jobs } : {}),
    ...(on ? { reach: ["the internet (via eth0)", "192.168.1.0/24, 3 machines (via eth0)"] } : {}),
    ...(grants === undefined ? {} : { grants }),
  });
  const relink = () =>
    new Promise<void>((done, failed) => {
      link = openLink();
      link.addEventListener("error", () => failed(new Error("the access link failed")));
      link.addEventListener("message", (event) => {
        const frame = JSON.parse(String(event.data)) as {
          type: string;
          nonce?: string;
          n?: number;
          threadId?: string;
        };
        heard.push(frame.type);
        if (frame.type === "challenge") {
          send({
            type: "auth",
            machineId,
            signature: signed(
              accessChallengeSigningText(machineId, frame.nonce ?? "", SERVER_ADDRESS),
            ),
          });
          send(stateFrame());
          done();
        } else if (frame.type === "ping") send({ type: "pong", n: frame.n ?? 0 });
        // The computer obeys an off from any page.
        else if (frame.type === "off") {
          on = false;
          send(stateFrame());
        } else if (frame.type === "end-job") {
          jobs = jobs.filter((each) => each.threadId !== frame.threadId);
          on = jobs.length > 0;
          send(stateFrame());
        }
      });
    });
  await relink();
  return {
    machineId,
    heard,
    sendState(next) {
      on = next;
      send(stateFrame());
    },
    sendGrants(threadIds) {
      on = true;
      grants = threadIds;
      send(stateFrame());
    },
    sendJobs(next) {
      jobs = next;
      on = next.length > 0;
      send(stateFrame());
    },
    sendRecord(fields, forged = false) {
      const record = { machineId, ...fields };
      const text = accessRecordSigningText(record);
      send({
        type: "record",
        record: { ...record, signature: signed(forged ? `${text} changed` : text) },
      });
    },
    relink,
    close: () => link.close(),
  };
}

const ran = (seq: number, command: string, ended: boolean) => {
  const startedAt = new Date(Date.now() - 2_000).toISOString();
  return {
    seq,
    stream: 1,
    kind: "command" as const,
    command,
    folder: "/home/omp-agent",
    startedAt,
    endedAt: ended ? new Date().toISOString() : null,
    exitCode: ended ? 0 : null,
    sudo: false,
  };
};

realTest.describe("new UI: agent access to your computers (#20)", () => {
  realTest.setTimeout(240_000);

  realTest(
    "an enrolled computer shows with its switch; what it runs shows live; an unverified record says so; Turn off reaches it; Remove forgets it",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await page.getByRole("button", { name: "Agent access", exact: true }).click();
      const panel = page
        .getByRole("complementary", { name: "Side panel" })
        .getByRole("tabpanel", { name: "Agent access" });
      await expect(panel.getByText("No computers are linked.", { exact: false })).toBeVisible();

      const computer = await enrollComputer(page, "laptop");
      try {
        const laptop = panel
          .getByRole("list", { name: "Computers" })
          .getByRole("listitem", { name: "laptop" });
        await expect(laptop.getByText("Off", { exact: true })).toBeVisible({ timeout: 30_000 });
        // On: no button turns it on in a page; Turn off is offered.
        computer.sendState(true);
        await expect(laptop.getByText(/^On, (59 min|1 h) left$/)).toBeVisible();
        await expect(panel.getByRole("button", { name: /turn on|allow/i })).toHaveCount(0);
        // What access opens, as the computer reads it.
        await expect(
          laptop.getByText(
            "Reachable from this computer: the internet (via eth0), 192.168.1.0/24, 3 machines (via eth0)",
          ),
        ).toBeVisible();

        // What it runs, live in its history: the start, then the same record finished.
        const openHistory = panel.getByRole("button", { name: "History of laptop" });
        await openHistory.click();
        computer.sendRecord(ran(1, "ls -la", false));
        const feed = panel.getByRole("list", { name: "What ran on laptop" });
        await expect(feed.getByText("ls -la", { exact: true })).toBeVisible();
        await expect(feed.getByText(/· running · not from a chat$/)).toBeVisible();
        computer.sendRecord(ran(1, "ls -la", true));
        await expect(feed.getByText(/· exit code 0 · 2 s · not from a chat$/)).toBeVisible();
        await expect(feed.getByRole("listitem")).toHaveCount(1);
        // A record whose signature does not check out is shown, marked.
        computer.sendRecord(ran(2, "cat /etc/hostname", true), true);
        await expect(
          feed
            .getByRole("listitem")
            .filter({ hasText: "cat /etc/hostname" })
            .getByText("The computer's signature could not be verified", { exact: false }),
        ).toBeVisible();
        await expect(
          feed
            .getByRole("listitem")
            .filter({ hasText: "ls -la" })
            .getByText(/could not be verified/),
        ).toHaveCount(0);

        // Its history, kept by the server.
        await openHistory.click();
        await expect(feed).toHaveCount(0);
        await openHistory.click();
        await expect(feed.getByText("ls -la", { exact: true })).toBeVisible();
        await page.screenshot({ path: realTest.info().outputPath("agent-access-history.png") });

        // Turn off: the server tells the computer, which turns off.
        await panel.getByRole("button", { name: "Turn off access to laptop" }).click();
        await expect.poll(() => computer.heard.includes("off")).toBe(true);
        await expect(laptop.getByText(/^Last connected /)).toBeVisible();

        // Remove is in the computer's menu and asks in a row of its own.
        const remove = async () => {
          await panel.getByRole("button", { name: "Options for laptop" }).click();
          await page.getByRole("menuitem", { name: "Remove computer…" }).click();
        };
        await remove();
        await panel.getByRole("button", { name: "Cancel" }).click();
        await expect(panel.getByRole("group", { name: "Remove laptop?" })).toBeHidden();
        await expect(laptop).toBeVisible();
        await remove();
        await panel.getByRole("button", { name: "Remove laptop" }).click();
        await expect(
          panel.getByText("laptop was removed from this server. Its keys no longer work."),
        ).toBeVisible();
        await expect(panel.getByText("No computers are linked.", { exact: false })).toBeVisible();
      } finally {
        computer.close();
      }
    },
  );

  realTest(
    "on a phone the panel is a tab of the chat's details: it fits the width and its buttons are full-size targets",
    async ({ realApp, browser }) => {
      // Enrolled from a desktop page (Settings → Devices), looked at on the phone.
      const desktop = await realApp.open({ path: "/" });
      const computer = await enrollComputer(desktop, "build-server");
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
      });
      const page = await realApp.open({ path: "/", context });
      await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible({
        timeout: 120_000,
      });
      try {
        computer.sendState(true);
        await page.getByRole("button", { name: "Details" }).click();
        await page.getByRole("button", { name: "More" }).click();
        await page.getByRole("menuitem", { name: "Agent access" }).click();
        const panel: Locator = page.getByRole("tabpanel", { name: "Agent access" });
        const turnOff = panel.getByRole("button", { name: "Turn off access to build-server" });
        await expect(turnOff).toBeVisible({ timeout: 30_000 });
        expect((await turnOff.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
        // The history shows what runs while the panel is open.
        await panel.getByRole("button", { name: "History of build-server" }).click();
        computer.sendRecord(
          ran(
            1,
            "cargo build --release --target x86_64-unknown-linux-gnu --features with-a-long-list-of-features",
            true,
          ),
        );
        await expect(panel.getByText("cargo build", { exact: false })).toBeVisible();
        // Nothing wider than the phone: a long command wraps.
        const sizes = await panel.evaluate((element) => [element.scrollWidth, element.clientWidth]);
        expect(sizes[0]).toBeLessThanOrEqual(sizes[1] ?? 0);
        await page.screenshot({ path: realTest.info().outputPath("agent-access-phone.png") });
      } finally {
        computer.close();
        await context.close();
      }
    },
  );

  realTest.describe("a chat's job on the computer this window runs on", () => {
    realTest.use({ seedLongTurn: 2 });
    const CHAT = "01a11111-0000-7000-8000-000000000001";

    /** The window on that computer: its commands answered as its agent and guard do, the password given each time. */
    function ownWindow() {
      /** What the window asked its computer for: each is one password. */
      const asked: [string, Record<string, unknown>][] = [];
      let computer: Computer | undefined;
      let jobs: (AccessJob & { chat: string })[] = [];
      const ends = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
      const invoke = (command: string, args: Record<string, unknown>) => {
        if (command === "access_here")
          return {
            installed: true,
            setUp: true,
            linked: { server: SERVER_ADDRESS, alias: "laptop" },
            here: true,
            name: "laptop",
          };
        if (command === "access_events") return [];
        if (command === "access_job") {
          asked.push([command, args]);
          const folders = args.folders as { path: string; write: boolean }[];
          jobs = [
            {
              threadId: String(args.threadId),
              chat: String(args.chat),
              until: ends(Number(args.minutes)),
              sudoUntil: args.sudoMinutes === null ? null : ends(Number(args.sudoMinutes)),
              folders: folders.map(({ path, write }) => ({
                path: path.replace("~", "/home/person"),
                at: path.replace("~", "/home/omp-agent"),
                write,
              })),
            },
          ];
          computer?.sendJobs(jobs.map(({ chat: _, ...job }) => job));
        } else if (command === "access_requests") {
          notified.push((args.requests as { threadId: string }[]).map(({ threadId }) => threadId));
          return null;
        } else if (command !== "access_status") return null;
        const [job] = jobs;
        return {
          state:
            job === undefined
              ? { on: false }
              : { on: true, until: job.until, sessions: 0, sudoUntil: job.sudoUntil },
          review: { pending: false, changed: [] },
          folders: { asks: [], shared: [] },
          chats: { requests: [], granted: [] },
          jobs,
          home: "/home/person",
        };
      };
      /** The requests handed over for a notification, each time. */
      const notified: string[][] = [];
      return {
        asked,
        notified,
        playedBy(next: Computer) {
          computer = next;
        },
        /** The computer ended the jobs. */
        ended() {
          jobs = [];
        },
        beforeLoad: async (target: Page) => {
          await target.exposeFunction("windowCommand", invoke);
          await target.addInitScript(() => {
            const own = window as unknown as {
              windowCommand: (command: string, args: unknown) => Promise<unknown>;
            };
            Object.assign(window, {
              __TAURI_INTERNALS__: {
                invoke: (command: string, args?: unknown) => own.windowCommand(command, args ?? {}),
              },
            });
          });
        },
      };
    }

    const openChat = async (page: Page): Promise<Locator> => {
      await page
        .getByRole("navigation", { name: "Chats" })
        .getByRole("button", { name: /^Run the long job/ })
        .click();
      const transcript = page.getByRole("region", { name: "Transcript" });
      await expect(transcript.getByText("All 2 steps are done.")).toBeVisible({ timeout: 60_000 });
      return transcript;
    };
    const panelOf = (page: Page): Locator =>
      page
        .getByRole("complementary", { name: "Side panel" })
        .getByRole("tabpanel", { name: "Agent access" });

    realTest(
      "one request with a folder and sudo is one card and one password; the chat is told, and its end from a phone takes all of it away",
      async ({ realApp, browser }) => {
        const desktop = ownWindow();
        const first = await realApp.open({ path: "/" });
        const computer = await enrollComputer(first, "laptop", true);
        desktop.playedBy(computer);
        try {
          // The chat's request, as `omp-app access ask` left it: a test's server has no systemd to tell a chat's command
          // by. The server is started again, and keeps it.
          await first.close();
          writeFileSync(
            join(realApp.appDataDir, "device-access", "asks.json"),
            JSON.stringify({
              version: 1,
              asks: [
                {
                  id: "ask-1",
                  machineId: computer.machineId,
                  threadId: CHAT,
                  chat: "Run the long job",
                  minutes: 60,
                  folders: [{ path: "~/projects/app", write: true }],
                  sudoMinutes: 30,
                  why: "Find out why scrolling stops for a moment.",
                  askedAt: new Date().toISOString(),
                  question: null,
                },
              ],
              jobs: [],
            }),
          );
          await realApp.restartServer();
          await computer.relink();

          const page = await realApp.open({ path: "/", beforeLoad: desktop.beforeLoad });
          const transcript = await openChat(page);
          // The window is handed the request for its notification, with the panel closed.
          await expect.poll(() => desktop.notified.at(-1)).toEqual([CHAT]);
          await page.getByRole("button", { name: "Agent access", exact: true }).click();
          const own = panelOf(page).getByRole("region", { name: "This computer" });
          const request = own.getByRole("listitem", { name: "Request from Run the long job" });
          await expect(request).toContainText("Find out why scrolling stops for a moment.");
          for (const point of [
            "Run commands as the agent account",
            "Read and change ~/projects/app",
            "Administrator rights (sudo)",
          ])
            await expect(request.getByRole("checkbox", { name: point })).toBeChecked();
          await page.screenshot({ path: realTest.info().outputPath("job-request.png") });
          // A phone's page: the request to read and to deny, never to allow.
          const context = await browser.newContext({
            viewport: { width: 390, height: 844 },
            hasTouch: true,
          });
          const phone = await realApp.open({ path: "/", context });
          await phone.getByRole("button", { name: "Details" }).click({ timeout: 120_000 });
          await phone.getByRole("button", { name: "More" }).click();
          await phone.getByRole("menuitem", { name: "Agent access" }).click();
          const laptop = phone
            .getByRole("tabpanel", { name: "Agent access" })
            .getByRole("list", { name: "Computers" })
            .getByRole("listitem", { name: "laptop" });
          const asks = laptop.getByRole("listitem", { name: "Request from Run the long job" });
          await expect(asks).toContainText("To allow this request, open the app on laptop.");
          await expect(asks.getByRole("button")).toHaveText(["Deny"]);
          await phone.screenshot({ path: realTest.info().outputPath("job-request-phone.png") });

          await request.getByRole("button", { name: "Allow…" }).click();

          const card = own.getByRole("listitem", { name: "Access of Run the long job" });
          await expect(card).toContainText(
            "Commands, 1 h left · ~/projects/app · sudo, 30 min left",
          );
          await expect(request).toHaveCount(0);
          await expectInNotices(
            transcript,
            "laptop's owner allowed this chat to use that computer until",
            90_000,
          );
          // One step for all of it: the window asked its computer once.
          expect(desktop.asked).toEqual([
            [
              "access_job",
              {
                threadId: CHAT,
                chat: "Run the long job",
                minutes: 60,
                folders: [{ path: "~/projects/app", write: true }],
                sudoMinutes: 30,
              },
            ],
          ]);
          await expect.poll(() => desktop.notified.at(-1)).toEqual([]);
          await page.screenshot({ path: realTest.info().outputPath("job-runs.png") });

          const running = laptop.getByRole("listitem", { name: "Access of Run the long job" });
          await expect(running).toContainText("~/projects/app");
          await expect(asks).toHaveCount(0);
          await expect(laptop.getByRole("button", { name: /allow|extend/i })).toHaveCount(0);
          await phone.screenshot({ path: realTest.info().outputPath("job-runs-phone.png") });
          desktop.ended();
          await running.getByRole("button", { name: "End access" }).click();
          await expect.poll(() => computer.heard.includes("end-job")).toBe(true);
          await expect(running).toHaveCount(0);
          await expect(laptop.getByText("Off", { exact: true })).toBeVisible();
          await context.close();
        } catch (failure) {
          writeFileSync(realTest.info().outputPath("server.log"), realApp.log());
          throw failure;
        } finally {
          computer.close();
        }
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "a chat is allowed before it asks: its time, a folder and sudo in one step",
      async ({ realApp }) => {
        const desktop = ownWindow();
        const page = await realApp.open({ path: "/", beforeLoad: desktop.beforeLoad });
        const computer = await enrollComputer(page, "laptop", true);
        desktop.playedBy(computer);
        try {
          await openChat(page);
          await page.getByRole("button", { name: "Agent access", exact: true }).click();
          const own = panelOf(page).getByRole("region", { name: "This computer" });
          await own.getByRole("button", { name: "Allow access…" }).click();
          const form = own.getByRole("region", { name: "Allow a chat" });
          await expect(form.getByRole("combobox", { name: "Chat to allow" })).toContainText(
            "This chat: Run the long job",
          );
          await form.getByRole("form", { name: "Add a folder" }).getByRole("textbox").fill("~/app");
          await form.getByRole("button", { name: "Add folder" }).click();
          await form.getByRole("checkbox", { name: "Administrator rights (sudo)" }).click();
          await form.getByRole("combobox", { name: "Time", exact: true }).click();
          await page.getByRole("option", { name: "2 h", exact: true }).click();
          await page.screenshot({ path: realTest.info().outputPath("allow-a-chat.png") });
          await form.getByRole("button", { name: "Allow…" }).click();
          await expect(
            own.getByRole("listitem", { name: "Access of Run the long job" }),
          ).toContainText("Commands, 2 h left · ~/app (read only) · sudo, 15 min left");
          expect(desktop.asked).toEqual([
            [
              "access_job",
              {
                threadId: CHAT,
                chat: "Run the long job",
                minutes: 120,
                folders: [{ path: "~/app", write: false }],
                sudoMinutes: 15,
              },
            ],
          ]);
        } finally {
          computer.close();
        }
        expect(realApp.problems).toEqual([]);
      },
    );
  });

  realTest.describe("a chat waiting on the computer's owner", () => {
    realTest.use({ seedLongTurn: 2 });

    realTest(
      "the owner's answer reaches the chat as an Agent access notice, not as the person's message",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        const computer = await enrollComputer(page, "laptop");
        try {
          // The chats allowed when the link opens are no news; then the owner allows the seeded chat.
          computer.sendGrants([]);
          await page
            .getByRole("navigation", { name: "Chats" })
            .getByRole("button", { name: /^Run the long job/ })
            .click();
          const transcript = page.getByRole("region", { name: "Transcript" });
          await expect(transcript.getByText("All 2 steps are done.")).toBeVisible({
            timeout: 60_000,
          });
          computer.sendGrants(["01a11111-0000-7000-8000-000000000001"]);
          await expectInNotices(
            transcript,
            "laptop's owner allowed this chat to reach that computer",
            90_000,
          );
          await expect(transcript.getByText("Agent access", { exact: true })).toBeVisible();
          // A notice, never a message bubble of the person's.
          await expect(
            transcript.locator(".tr-row--user", { hasText: "laptop's owner" }),
          ).toHaveCount(0);
          await page.screenshot({ path: realTest.info().outputPath("access-notice.png") });
        } catch (failure) {
          // One run in six on a busy machine never showed the notice: what the server did with it says where it went.
          writeFileSync(realTest.info().outputPath("server.log"), realApp.log());
          throw failure;
        } finally {
          computer.close();
        }
        expect(realApp.problems).toEqual([]);
      },
    );
  });
});
