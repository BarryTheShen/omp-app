/**
 * The phone's Agent access (`AccessTab.tsx`): a chat's request and its access, with Deny and End access; adding the phone
 * to a computer by its code; and allowing a request there with Face ID.
 */
import { afterAll, beforeEach, expect, mock, setSystemTime, test } from "bun:test";
import { createHash, createPublicKey, verify } from "node:crypto";
import type { AppClient } from "@omp-app/client";
import {
  type PhoneAllowance,
  phoneAddProof,
  phoneAllowText,
  phoneCode,
  type Sha256,
} from "@omp-app/contracts";
import { act, createElement, type ReactElement } from "react";
import "./fakeFiles";
import { keychain } from "./fakeKeychain";
import { launchedWith, sheets } from "./fakeReactNative";
import { views } from "./fakeViews";
import { openPage } from "./wholeList";

// A list of choices too long for iOS's own sheet, which none here is; its keyboard parts need the phone.
mock.module("../src/Sheet", () => ({ Sheet: views.View, SheetHead: () => null }));
const { AccessTab } = await import("../src/AccessTab");
const { useAccessQuestion } = await import("../src/AccessQuestion");

const page = openPage();
afterAll(() => {
  page.close();
  setSystemTime();
});

const LAPTOP = "am_AAAAAAAAAAAAAAAAAAAAAA";
type Work = { readonly asks: object[]; readonly jobs: object[]; readonly phones: object[] };
const soon = (minutes: number) => new Date(Date.now() + minutes * 60_000 - 1_000).toISOString();

const work: Work = {
  phones: [],
  asks: [
    {
      id: "ask-1",
      machineId: LAPTOP,
      alias: "laptop",
      threadId: "t-2",
      chat: "Other work",
      minutes: 60,
      folders: [{ path: "~/projects/omp", write: true }],
      sudoMinutes: 30,
      why: "Find out why it stops.",
      askedAt: "2027-01-01T10:00:00.000Z",
      question: null,
    },
  ],
  jobs: [
    {
      machineId: LAPTOP,
      threadId: "t-1",
      chat: "Scrolling",
      until: soon(42),
      sudoUntil: null,
      folders: [{ path: "/home/person/app", at: "/home/agent/app", write: false }],
    },
  ],
};
const LISTED = {
  id: LAPTOP,
  alias: "laptop",
  enrolledAt: "2027-01-01T10:00:00.000Z",
  lastSeenAt: null,
  state: { on: true, until: soon(50), sessions: 1, sudoUntil: null },
  reviewPending: false,
  reach: [],
};
const run = (threadId: string | null, seq: number, command: string) => ({
  threadId,
  verified: true,
  record: {
    machineId: LAPTOP,
    seq,
    command,
    startedAt: "2027-01-01T10:00:00.000Z",
    endedAt: null,
    exitCode: null,
    sudo: false,
  },
});

const wholeTab = (client: AppClient, opened: string[]): ReactElement =>
  createElement(AccessTab, { client, onOpenChat: (id) => void opened.push(id) });

/**
 * The tab, or what `draws` makes, over a server that knows jobs or is from before them, which says `now`; what it calls
 * is kept. `says`: other answers, in place of the usual ones.
 */
async function tab(
  knowsJobs: boolean,
  now: Work = work,
  says: Readonly<Record<string, (args: never) => unknown>> = {},
  draws = wholeTab,
) {
  const calls: [string, unknown][] = [];
  const answers: Record<string, unknown> = {
    list: {
      machines: [LISTED],
    },
    work: now,
    history: { activity: [run("t-1", 1, "sysprof-cli"), run(null, 2, "uptime")] },
    deny: { ...now, asks: [] },
    endJob: { sent: true },
  };
  const hear: { workChanged?: (payload: unknown) => void } = {};
  const client = {
    hasCapability: () => knowsJobs,
    onNewLink: () => () => undefined,
    onOutage: () => () => undefined,
    noteEvent: () => undefined,
    subscribe: async (_port: unknown, event: string) => ({
      onEvent: (told: (payload: unknown) => void) => {
        if (event === "workChanged") hear.workChanged = told;
        return () => undefined;
      },
      unsubscribe: async () => undefined,
    }),
    port: () =>
      new Proxy(
        {},
        {
          get: (_target, method: string) => async (args: unknown) => {
            calls.push([method, args]);
            return says[method]?.(args as never) ?? answers[method];
          },
        },
      ),
  } as unknown as AppClient;
  // @ts-expect-error react-dom carries no types here.
  const { createRoot } = await import("react-dom/client");
  const place = document.createElement("div");
  const root = createRoot(place);
  const opened: string[] = [];
  await act(async () => root.render(draws(client, opened)));
  const buttons = (): string[] =>
    [...place.querySelectorAll("button")].map((each) => each.getAttribute("aria-label") ?? "");
  return {
    place,
    calls,
    opened,
    buttons,
    /** The server tells what is asked for and runs now. */
    hears: (next: Work) => act(async () => hear.workChanged?.(next)),
    /** A card takes no tap in the first half second after it came: that passes first. */
    press: async (label: string, after = 600) => {
      setSystemTime(new Date(Date.now() + after));
      const button = [...place.querySelectorAll("button")].find(
        (each) => each.getAttribute("aria-label") === label,
      );
      if (button === undefined) throw new Error(`no ${label} among ${buttons().join(", ")}`);
      await act(async () => {
        button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        // The hashing and the Keychain answer a few turns later.
        for (let turn = 0; turn < 40; turn += 1) await Promise.resolve();
      });
    },
    end: () => act(async () => root.unmount()),
  };
}

test("a request is shown to read and can be denied; an access shows what runs and can be ended; nothing is allowed", async () => {
  const { place, calls, opened, buttons, press, end } = await tab(true);
  document.body.append(place);
  const text = place.textContent ?? "";
  expect(text).toContain("On, 50 min left");
  expect(text).toContain("Read and change ~/projects/omp");
  expect(text).toContain("Administrator rights (sudo) for 30 min");
  expect(text).toContain("To allow this request, open the app on laptop.");
  // A computer that takes no phones: nothing offers to add this one.
  expect(text).not.toContain("on this iPhone");
  expect(text).toContain("Commands, 42 min left · ~/app (read only)");
  expect(text).toContain("Now sysprof-cli");
  // A run of no chat is in the history alone.
  expect(text).not.toContain("uptime");
  expect(buttons().filter((each) => /allow|extend/i.test(each))).toEqual([]);
  await press("Open “Scrolling”");
  expect(opened).toEqual(["t-1"]);
  await press("End the access of “Scrolling”");
  expect(calls).toContainEqual(["endJob", { machineId: LAPTOP, threadId: "t-1" }]);
  await press("Deny “Other work”");
  expect(calls).toContainEqual(["deny", { id: "ask-1" }]);
  expect(place.textContent).not.toContain("Other work");
  await press("History of laptop");
  expect(place.textContent).toContain("uptime");
  place.remove();
  await end();
});

test("a server from before jobs is not asked for them", async () => {
  const { place, calls, end } = await tab(false);
  expect(calls.map(([method]) => method)).toEqual(["list"]);
  expect(place.textContent).toContain("laptop");
  await end();
});

const sha256: Sha256 = (bytes) => new Uint8Array(createHash("sha256").update(bytes).digest());
const SECRET = "s".repeat(43);
const NUMBER = "n".repeat(43);
beforeEach(() => {
  keychain.kept.clear();
  Object.assign(keychain, { face: "yes", usable: true, asked: 0 });
  launchedWith.scannedCode = phoneCode({ machineId: LAPTOP, name: "laptop", secret: SECRET });
  sheets.length = 0;
});

/** The phone is added to the laptop, which the tab then hears. */
async function added(now: Work = work) {
  const joined = await tab(
    true,
    { ...now, phones: [{ machineId: LAPTOP, phones: [] }] },
    {
      phoneAdd: () => ({ problem: null }),
      phoneNumber: () => ({ problem: null, number: NUMBER }),
    },
  );
  await joined.press("Add this iPhone to laptop");
  const add = joined.calls.find(([method]) => method === "phoneAdd")?.[1] as {
    readonly phone: string;
    readonly name: string;
    readonly key: string;
    readonly proof: string;
  };
  const phones = [{ machineId: LAPTOP, phones: [{ id: add.phone, name: add.name }] }];
  await joined.hears({ ...now, phones });
  return { ...joined, add, phones };
}

test("the phone scans the computer's code, proves that it can use the key, and is then offered to be removed", async () => {
  const { place, calls, add, buttons, press, hears, end } = await added();
  expect(add).toEqual({
    machineId: LAPTOP,
    phone: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/),
    name: "iPhone",
    key: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
    proof: await phoneAddProof(sha256, SECRET, { id: add.phone, name: "iPhone", key: add.key }),
  } as never);
  // Its own key, read back behind Face ID before anything was sent. Neither it nor the code's secret goes anywhere.
  expect(keychain.asked).toBe(1);
  const [locked] = [...keychain.kept.values()].filter((each) => each.locked);
  expect(JSON.stringify(calls)).not.toContain(SECRET);
  expect(JSON.stringify(calls)).not.toContain(locked?.value ?? "");
  expect(JSON.stringify([...keychain.kept.values()])).not.toContain(SECRET);
  expect(place.textContent).toContain("Requests on laptop can now be allowed on this iPhone.");
  expect(buttons()).toContain("Remove this iPhone from laptop");
  await press("Remove this iPhone from laptop");
  expect(calls.some(([method]) => method === "phoneRemove")).toBe(false);
  sheets[0]?.pick("Cancel");
  await hears({ ...work, phones: [{ machineId: LAPTOP, phones: [] }] });
  // The computer took it off: it can be added again, and no request can be allowed here.
  expect(buttons()).toContain("Add this iPhone to laptop");
  expect(buttons()).not.toContain("Allow “Other work”");
  await end();
});

test("a phone that cannot use Face ID, or whose person stops it, is not added and keeps no key", async () => {
  const now = { ...work, phones: [{ machineId: LAPTOP, phones: [] }] };
  const { place, calls, press, end } = await tab(true, now, {
    phoneAdd: () => ({ problem: null }),
  });
  keychain.usable = false;
  await press("Add this iPhone to laptop");
  expect(place.textContent).toContain(
    "Face ID is not set up, or this app is not allowed to use it.",
  );
  keychain.usable = true;
  keychain.face = "cancel";
  await press("Add this iPhone to laptop");
  expect(place.textContent).not.toContain("Face ID");
  keychain.face = "fails";
  await press("Add this iPhone to laptop");
  expect(place.textContent).toContain("Face ID did not succeed.");
  expect(calls.some(([method]) => method === "phoneAdd")).toBe(false);
  expect([...keychain.kept.values()].filter(({ locked }) => locked)).toEqual([]);
  // The code of another computer is not taken: the camera stays open.
  keychain.face = "yes";
  for (const other of [
    { machineId: "am_BBBBBBBBBBBBBBBBBBBBBB", name: "laptop" },
    { machineId: LAPTOP, name: "desk" },
  ]) {
    launchedWith.scannedCode = phoneCode({ ...other, secret: SECRET });
    await press("Add this iPhone to laptop");
    expect(place.textContent).toContain("This code is for something else.");
    await press("Cancel");
  }
  await end();
});

/** Whether the phone signed exactly this. */
function signedBy(key: string, sent: unknown, asked: Pick<PhoneAllowance, "threadId" | "chat">) {
  const {
    id: _,
    signature,
    ...parts
  } = sent as PhoneAllowance & {
    readonly id: string;
    readonly signature: string;
  };
  return verify(
    null,
    Buffer.from(phoneAllowText({ ...parts, ...asked })),
    createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: key }, format: "jwk" }),
    Buffer.from(signature, "base64url"),
  );
}

test("a request is allowed with Face ID as it is chosen on the phone, signed, and without sudo", async () => {
  const { place, calls, add, phones, press, hears, end } = await added();
  keychain.asked = 0;
  expect(place.textContent).toContain("Administrator rights (sudo) can be allowed only on laptop.");
  expect(place.textContent).toContain(
    "Other chats with access, which can use the same folders: “Scrolling”.",
  );
  await press("Time: 1 h");
  expect(sheets[0]?.title).toBe("Time");
  await act(async () => sheets[0]?.pick("30 min"));
  await press("Access to ~/projects/omp: Change");
  await act(async () => sheets[1]?.pick("Read"));
  expect(calls.some(([method]) => method === "phoneNumber")).toBe(false);
  await press("Allow “Other work”");
  expect(keychain.asked).toBe(1);
  const sent = calls.find(([method]) => method === "phoneAllow")?.[1];
  expect(sent).toEqual({
    id: "ask-1",
    phone: add.phone,
    number: NUMBER,
    minutes: 30,
    folders: [{ path: "~/projects/omp", write: false }],
    shared: [{ path: "/home/person/app", write: false }],
    signature: expect.stringMatching(/^[A-Za-z0-9_-]{86}$/),
  });
  expect(signedBy(add.key, sent, { threadId: "t-2", chat: "Other work" })).toBe(true);
  expect(signedBy(add.key, sent, { threadId: "t-3", chat: "Other work" })).toBe(false);
  await hears({ ...work, asks: [], phones });
  expect(place.textContent).not.toContain("Other work");
  await end();
});

test("what the chat has there already and what others use is shown and signed; its access is not made shorter", async () => {
  const notes = { path: "/home/person/notes", write: true };
  const app = { path: "/home/person/app", at: "/home/agent/app", write: false };
  const now = {
    ...work,
    jobs: [
      { ...work.jobs[0], folders: [app, { ...app, path: "/home/person/notes/2027" }] },
      { ...work.jobs[0], threadId: "t-2", chat: "Other work", until: soon(100), folders: [app] },
    ],
  };
  const { place, calls, add, phones, press, hears, end } = await added(now);
  await hears({ ...now, phones: phones.map((each) => ({ ...each, shared: [notes] })) });
  expect(place.textContent).toContain("“Other work” requests access to laptop");
  expect(place.textContent).toContain("Read (already allowed)/home/person/app");
  // Once each, and what lies inside another with it.
  expect(place.textContent).toContain("use what agents already use on laptop: /home/person/notes.");
  await press("Time: 1 h 41 min");
  expect(sheets[0]?.options).toEqual(["✓ 1 h 41 min", "2 h", "4 h", "8 h", "Cancel"]);
  await act(async () => sheets[0]?.pick("Cancel"));
  await press("Allow “Other work”");
  const sent = calls.find(([method]) => method === "phoneAllow")?.[1];
  expect(sent).toMatchObject({
    minutes: 101,
    folders: [
      { path: "/home/person/app", write: false },
      { path: "~/projects/omp", write: true },
    ],
    shared: [notes],
  });
  expect(signedBy(add.key, sent, { threadId: "t-2", chat: "Other work" })).toBe(true);
  await end();
});

test("a tap right after the card came, or after something on it changed by itself, allows nothing", async () => {
  const { calls, phones, press, hears, end } = await added();
  const allowed = () => calls.filter(([method]) => method === "phoneAllow").length;
  await hears({ ...work, asks: [], phones });
  await hears({ ...work, phones });
  await press("Allow “Other work”", 0);
  expect(allowed()).toBe(0);
  await press("Time: 1 h");
  await act(async () => sheets[0]?.pick("30 min"));
  const shared = [{ path: "/home/person/taxes", write: true }];
  await hears({ ...work, phones: phones.map((each) => ({ ...each, shared })) });
  await press("Allow “Other work”", 0);
  expect(allowed()).toBe(0);
  await press("Allow “Other work”");
  expect(allowed()).toBe(1);
  await end();
});

test("a server that calls the computer by another name cannot have anything allowed there", async () => {
  const { phones, end: left } = await added();
  await left();
  const asks = work.asks.map((each) => ({ ...each, alias: "spare" }));
  const { place, calls, buttons, end } = await tab(
    true,
    { ...work, asks, phones },
    {
      list: () => ({ machines: [{ ...LISTED, alias: "spare" }] }),
    },
  );
  expect(place.textContent).toContain("To allow this request, open the app on spare");
  expect(buttons()).not.toContain("Allow “Other work”");
  expect(calls.some(([method]) => method === "phoneAllow")).toBe(false);
  await end();
});

test("a request that the computer refuses, and one stopped at Face ID, stay with their points; a changed face asks for the phone again", async () => {
  let problem: string | null = "its screen is locked. Unlock it and try again";
  const first = await added();
  await first.end();
  const { place, calls, buttons, press, end } = await tab(
    true,
    { ...work, phones: first.phones },
    {
      phoneNumber: () => ({ problem: null, number: NUMBER }),
      phoneAllow: () => ({ problem }),
    },
  );
  await press("Read and change ~/projects/omp");
  await press("Allow “Other work”");
  expect(place.textContent).toContain(
    "laptop did not allow this request: its screen is locked. Unlock it and try again.",
  );
  expect(calls.find(([method]) => method === "phoneAllow")?.[1]).toMatchObject({ folders: [] });
  // Chosen once is enough: the folder stays left out.
  keychain.face = "cancel";
  await press("Allow “Other work”");
  expect(place.textContent).not.toContain("did not allow");
  expect(calls.filter(([method]) => method === "phoneAllow")).toHaveLength(1);
  keychain.face = "yes";
  problem = null;
  keychain.addFace();
  await press("Allow “Other work”");
  expect(place.textContent).toContain("or add this iPhone below.");
  expect(buttons()).toContain("Add this iPhone to laptop");
  expect(calls.filter(([method]) => method === "phoneAllow")).toHaveLength(1);
  await end();
});

/** A question of a thread, as its two pages draw it: the request in its place, or what it says. */
function Asked({ client, ask, id }: { client: AppClient; ask: string; id: string }) {
  const says = (words: string | null) => void did.push(words);
  return useAccessQuestion(client, { thread: "mx1", ask, question: { id } }, says) ?? "As written";
}
/** What the question was told was done with it, one after the other. */
const did: (string | null)[] = [];
const asked =
  (ask: string, id = "access") =>
  (client: AppClient): ReactElement =>
    createElement(Asked, { client, ask, id });

test("a request that the app asks for in a thread is allowed there, on a phone that can; any other question stays as written", async () => {
  const { phones, end: left } = await added();
  await left();
  const now = {
    ...work,
    asks: work.asks.map((each) => ({ ...each, question: { thread: "mx1", ask: "e4" } })),
    phones,
  };
  let problem: string | null = "its screen is locked. Unlock it and try again";
  const says = {
    phoneNumber: () => ({ problem: null, number: NUMBER }),
    phoneAllow: () => ({ problem }),
  };
  const here = await tab(true, now, says, asked("e4"));
  expect(here.place.textContent).toContain("Read and change");
  await here.press("Allow “Other work”");
  expect(did).toEqual(["Allowed", null]);
  problem = null;
  await here.press("Allow “Other work”");
  expect(did).toEqual(["Allowed", null, "Allowed"]);
  expect(here.calls.find(([method]) => method === "phoneAllow")?.[1]).toMatchObject({
    id: "ask-1",
    minutes: 60,
  });
  await here.hears({ ...now, asks: [] });
  expect(here.place.textContent).toBe("As written");
  await here.end();
  const notAdded = { ...now, phones: [{ machineId: LAPTOP, phones: [] }] };
  const denied = await tab(true, now, { ...says, deny: () => now }, asked("e4"));
  await denied.press("Deny “Other work”");
  expect(did.at(-1)).toBe("Denied");
  await denied.end();
  for (const [then, draws] of [
    [now, asked("e5")],
    [now, asked("e4", "place")],
    [notAdded, asked("e4")],
  ] as const) {
    const other = await tab(true, then, says, draws);
    expect(other.place.textContent).toBe("As written");
    await other.end();
  }
});
