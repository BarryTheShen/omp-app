// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import type { AccessActivity, AccessMachine, AccessWork } from "@omp-app/contracts";
import { afterEach, expect, it } from "vitest";
import { forgetLastSeen } from "../../lastSeen";
import { testPage, typeInto } from "../../testPage";
import { AccessPanel } from "./AccessPanel";
import { alreadyShared, folderName, jobArgs, pointsOf } from "./points";
import { useRequestNotifications } from "./requestNotifications";

const LAPTOP = "aaaaaaaa-0000-4000-8000-000000000001";
const SERVER = "aaaaaaaa-0000-4000-8000-000000000002";
const inMinutes = (minutes: number): string =>
  new Date(Date.now() + minutes * 60_000 - 1_000).toISOString();

const machine = (id: string, alias: string, on = false): AccessMachine => ({
  id,
  alias,
  enrolledAt: "2027-01-01T10:00:00.000Z",
  lastSeenAt: "2027-01-01T10:00:00.000Z",
  state: on ? { on: true, until: inMinutes(50), sessions: 0, sudoUntil: null } : { on: false },
  reviewPending: false,
  reach: [],
});

const ask = (machineId: string, more: Partial<AccessWork["asks"][number]> = {}) => ({
  id: `ask-${machineId.slice(-1)}`,
  machineId,
  alias: machineId === SERVER ? "server" : "laptop",
  threadId: "t-1",
  chat: "Scrolling in the old app",
  minutes: 60,
  folders: [{ path: "~/projects/omp", write: true }],
  sudoMinutes: 30,
  why: "Find out why scrolling stops for a moment.",
  askedAt: "2027-01-01T10:00:00.000Z",
  question: null,
  ...more,
});

const job = (more: object = {}) => ({
  threadId: "t-1",
  chat: "Scrolling in the old app",
  until: inMinutes(42),
  sudoUntil: inMinutes(12),
  folders: [{ path: "/home/person/projects/omp", at: "/home/agent/projects/omp", write: true }],
  ...more,
});

/** A server with these computers, requests and jobs; what the page calls of it is kept. */
function server(
  machines: AccessMachine[],
  given: Omit<AccessWork, "phones"> & Partial<AccessWork>,
  runs: AccessActivity[] = [],
) {
  const work: AccessWork = { phones: [], ...given };
  const calls: [string, unknown][] = [];
  const listeners = new Map<string, (payload: unknown) => void>();
  const answers: Record<string, unknown> = {
    list: { machines },
    work,
    history: { activity: runs },
    listSessions: { sessions: [] },
    deny: { ...work, asks: [] },
    endJob: { sent: true },
  };
  const client = {
    harnesses: [],
    hasCapability: (key: string) => key === "host.access-jobs",
    noteEvent: () => undefined,
    onNewLink: () => () => undefined,
    onOutage: () => () => undefined,
    subscribe: async (_port: unknown, event: string, with_?: { onEvent: () => void }) => {
      if (with_ !== undefined) listeners.set(event, with_.onEvent);
      return {
        onEvent: (listener: (payload: unknown) => void) => {
          listeners.set(event, listener);
          return () => undefined;
        },
        unsubscribe: async () => undefined,
      };
    },
    port: () =>
      new Proxy(
        {},
        {
          get: (_target, method: string) => async (args: unknown) => {
            calls.push([method, args]);
            return answers[method];
          },
        },
      ),
  } as unknown as AppClient;
  return {
    client,
    calls,
    tell: (event: string, payload: unknown) => listeners.get(event)?.(payload),
  };
}

/** The desktop window on `laptop`, linked to this server; its agent says `status`. */
function desktopWindow(status: object, here = true) {
  const calls: [string, unknown][] = [];
  const now = {
    state: { on: false },
    review: { pending: false, changed: [] },
    folders: { asks: [], shared: [] },
    chats: { requests: [], granted: [] },
    jobs: [],
    home: "/home/person",
    ...status,
  };
  Object.assign(window, {
    __TAURI_INTERNALS__: {
      invoke: async (command: string, args?: unknown) => {
        if (command !== "access_events") calls.push([command, args]);
        if (command === "access_here")
          return {
            installed: true,
            setUp: true,
            linked: { server: "https://lab.example", alias: "laptop" },
            here,
            name: "laptop",
          };
        return command === "access_events" ? [] : now;
      },
    },
  });
  return { calls, asked: () => calls.filter(([command]) => !/here|status/.test(command)) };
}

const button = (within: ParentNode, name: string): HTMLButtonElement => {
  const found = [...within.querySelectorAll("button")].find(
    (each) => (each.getAttribute("aria-label") ?? each.textContent?.trim()) === name,
  );
  if (found === undefined) throw new Error(`No button "${name}" in: ${within.textContent}`);
  return found;
};
const labelled = (page: ParentNode, label: string): HTMLElement => {
  const found = page.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (found === null) throw new Error(`Nothing is labelled "${label}"`);
  return found;
};

const shown = async (client: AppClient) => {
  const drawn = await testPage(
    <AccessPanel client={client} folder={"/work" as never} current={"t-9" as never} />,
  );
  await drawn.now(() => undefined);
  return drawn;
};

afterEach(() => {
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  document.body.replaceChildren();
  forgetLastSeen();
});

it("one request with a folder and sudo is allowed with one step, which carries all of it", async () => {
  const { client } = server([machine(LAPTOP, "laptop")], { asks: [ask(LAPTOP)], jobs: [] });
  const desktop = desktopWindow({});
  const { page, now } = await shown(client);
  const card = labelled(page, "Request from Scrolling in the old app");
  expect(card.textContent).toContain("Run commands as the agent account");
  expect(card.textContent).toContain("~/projects/omp");
  expect(card.textContent).toContain("Administrator rights (sudo)");
  await now(() => button(card, "Allow…").click());
  expect(desktop.asked()).toEqual([
    [
      "access_job",
      {
        threadId: "t-1",
        chat: "Scrolling in the old app",
        minutes: 60,
        folders: [{ path: "~/projects/omp", write: true }],
        sudoMinutes: 30,
      },
    ],
  ]);
});

it("a point that is not selected is not asked for; Deny goes to the server alone", async () => {
  const { client, calls } = server([machine(LAPTOP, "laptop")], { asks: [ask(LAPTOP)], jobs: [] });
  const desktop = desktopWindow({});
  const { page, now } = await shown(client);
  const card = labelled(page, "Request from Scrolling in the old app");
  const [commands, folder, sudo] = [...card.querySelectorAll<HTMLElement>('[role="checkbox"]')];
  expect(commands?.getAttribute("aria-disabled")).toBe("true");
  await now(() => folder?.click());
  await now(() => sudo?.click());
  await now(() => button(card, "Allow…").click());
  expect(desktop.asked()).toEqual([
    ["access_job", expect.objectContaining({ minutes: 60, folders: [], sudoMinutes: null })],
  ]);
  await now(() => button(card, "Deny").click());
  expect(calls).toContainEqual(["deny", { id: "ask-1" }]);
  expect(desktop.asked()).toHaveLength(1);
  expect(page.textContent).not.toContain("Find out why");
});

it("nothing is allowed until the changes of the last access are ticked as reviewed, and one password confirms it", async () => {
  const { client } = server([machine(LAPTOP, "laptop")], { asks: [ask(LAPTOP)], jobs: [] });
  const desktop = desktopWindow({ review: { pending: true, changed: ["/etc/hosts"] } });
  const { page, now } = await shown(client);
  const card = labelled(page, "Request from Scrolling in the old app");
  expect(button(card, "Allow…").disabled).toBe(true);
  expect(button(card, "Deny").disabled).toBe(false);
  expect(() => button(page, "Mark as reviewed")).toThrow();
  const tick = [...page.querySelectorAll("label")].find(
    ({ textContent }) => textContent === "I have reviewed this computer",
  );
  await now(() => tick?.click());
  await now(() => button(card, "Allow…").click());
  expect(desktop.asked()).toEqual([
    ["access_job", expect.objectContaining({ threadId: "t-1", reviewed: true })],
  ]);
});

it("a computer whose version knows no jobs shows the request to read, and its steps one by one", async () => {
  const { client } = server([machine(LAPTOP, "laptop")], { asks: [ask(LAPTOP)], jobs: [] });
  const desktop = desktopWindow({
    jobs: null,
    review: { pending: true, changed: ["/etc/hosts"] },
  });
  const { page, now } = await shown(client);
  await now(() => button(page, "Mark as reviewed").click());
  expect(desktop.asked()).toEqual([["access_acknowledge", undefined]]);
  const card = labelled(page, "Request from Scrolling in the old app");
  expect([...card.querySelectorAll("button")].map((each) => each.textContent)).toEqual(["Deny"]);
  expect(card.textContent).toContain("allow each part separately below");
  labelled(page, "Turn on for");
  expect(() => button(page, "Allow access…")).toThrow();
  expect(page.textContent).not.toContain("I have reviewed this computer");
});

it("a running job shows what it may do and what runs, is extended from what is left, and ends", async () => {
  const run = (seq: number, command: string, ended: boolean, threadId = "t-1") => ({
    threadId,
    verified: true,
    record: {
      machineId: LAPTOP,
      seq,
      stream: 1,
      kind: "command",
      command,
      folder: "/home/agent",
      startedAt: "2027-01-01T10:00:00.000Z",
      endedAt: ended ? "2027-01-01T10:00:02.100Z" : null,
      exitCode: ended ? 0 : null,
      sudo: false,
      signature: "s",
    },
  });
  const { client, tell } = server(
    [machine(LAPTOP, "laptop", true)],
    { asks: [], jobs: [{ ...job(), machineId: LAPTOP }] },
    [run(1, "sysprof-cli", false), run(2, "ls", true, "t-2")] as never,
  );
  const desktop = desktopWindow({
    state: { on: true, until: inMinutes(42), sessions: 1, sudoUntil: inMinutes(12) },
    jobs: [job()],
  });
  const { page, now } = await shown(client);
  const card = labelled(page, "Access of Scrolling in the old app");
  expect(card.textContent).toContain("Commands, 42 min left · ~/projects/omp · sudo, 12 min left");
  const commands = labelled(card, "Commands of Scrolling in the old app");
  expect(commands.textContent).toBe("Nowsysprof-cli");
  // What ends while the panel is open.
  await now(() => tell("activity", run(1, "sysprof-cli", true)));
  expect(commands.textContent).toContain("2.1 s");

  await now(() => button(card, "Extend…").click());
  await now(() => button(card, "Allow…").click());
  await now(() => button(card, "End access").click());
  expect(desktop.asked()).toEqual([
    [
      "access_job",
      expect.objectContaining({ threadId: "t-1", minutes: 102, folders: [], sudoMinutes: null }),
    ],
    ["access_end_job", { threadId: "t-1" }],
  ]);
});

it("while a chat asks for more, its job is not extended beside the request", async () => {
  const { client } = server([machine(LAPTOP, "laptop", true)], { asks: [ask(LAPTOP)], jobs: [] });
  desktopWindow({ jobs: [job()] });
  const { page } = await shown(client);
  const card = labelled(page, "Access of Scrolling in the old app");
  expect(() => button(card, "Extend…")).toThrow();
  button(card, "End access");
});

it("another computer's request cannot be allowed here, and its job can only be ended", async () => {
  const { client, calls } = server([machine(SERVER, "server", true)], {
    asks: [ask(SERVER, { threadId: "t-2", chat: "Other" })],
    jobs: [{ ...job(), machineId: SERVER }],
  });
  const { page, now } = await shown(client);
  const request = labelled(page, "Request from Other");
  expect([...request.querySelectorAll("button")].map((each) => each.textContent)).toEqual(["Deny"]);
  expect(request.textContent).toContain("To allow this request, open the app on server.");
  expect(request.textContent).toContain("Administrator rights (sudo) for 30 min");
  const card = labelled(page, "Access of Scrolling in the old app");
  expect([...card.querySelectorAll("button")].map((each) => each.textContent)).toEqual([
    "End access",
  ]);
  await now(() => button(card, "End access").click());
  expect(calls).toContainEqual(["endJob", { machineId: SERVER, threadId: "t-1" }]);
});

it("a request that comes while the panel is open shows, and the history takes what runs meanwhile", async () => {
  const { client, tell } = server([machine(SERVER, "server")], { asks: [], jobs: [] });
  const { page, now } = await shown(client);
  expect(page.textContent).not.toContain("Scrolling");
  await now(() => tell("workChanged", { asks: [ask(SERVER)], jobs: [], phones: [] }));
  labelled(page, "Request from Scrolling in the old app");
  await now(() => button(page, "History of server").click());
  expect(labelled(page, "What ran on server").textContent).toContain("No commands have run");
  await now(() =>
    tell("activity", {
      threadId: null,
      verified: false,
      record: {
        machineId: SERVER,
        seq: 1,
        command: "uptime",
        startedAt: "2027-01-01T10:00:00.000Z",
        endedAt: null,
        exitCode: null,
        sudo: false,
      },
    }),
  );
  expect(labelled(page, "What ran on server").textContent).toContain("uptime");
  expect(labelled(page, "What ran on server").textContent).toContain("could not be verified");
});

it("access given before a chat asks is one step too, with the folders and sudo chosen", async () => {
  const { client } = server([machine(LAPTOP, "laptop")], { asks: [], jobs: [] });
  const desktop = desktopWindow({});
  const { page, now } = await shown(client);
  await now(() => button(page, "Allow access…").click());
  const form = labelled(page, "Allow a chat");
  const field = form.querySelector('[aria-label="Add a folder"] input') as HTMLInputElement;
  await now(() => typeInto(field, "projects/omp"));
  expect(button(form, "Add folder").disabled).toBe(true);
  await now(() => typeInto(field, "~/projects/omp/"));
  await now(() => button(form, "Add folder").click());
  const sudo = [...form.querySelectorAll<HTMLElement>('[role="checkbox"]')].at(-1);
  await now(() => sudo?.click());
  await now(() => button(form, "Allow…").click());
  expect(desktop.asked()).toEqual([
    [
      "access_job",
      {
        threadId: "t-9",
        chat: "This chat",
        minutes: 60,
        folders: [{ path: "~/projects/omp", write: false }],
        sudoMinutes: 15,
      },
    ],
  ]);
});

it("an iPhone is added with a code that the page never sees, listed, and removed; a job says where it was allowed", async () => {
  const { client } = server([machine(LAPTOP, "laptop")], { asks: [], jobs: [] });
  const phone = { id: "phone-1", name: "iPhone", addedAt: "2027-01-01T10:00:00.000Z" };
  const desktop = desktopWindow({ phones: [phone], jobs: [job({ phone: "iPhone" })] });
  const { page, now } = await shown(client);
  expect(labelled(page, "Access of Scrolling in the old app").textContent).toContain(
    "allowed on iPhone",
  );
  await now(() => button(page, "Allow access…").click());
  const phones = labelled(page, "Allow requests on an iPhone or iPad");
  expect(labelled(phones, "iPhones and iPads").textContent).toContain("iPhone");
  await now(() => button(phones, "Add iPhone or iPad…").click());
  await now(() => button(phones, "Remove iPhone").click());
  expect(desktop.asked()).toEqual([
    ["access_phone_code", undefined],
    ["access_remove_phone", { phone: "phone-1" }],
  ]);
});

it("a computer whose version takes no iPhones offers to add none, nor does one linked to another server", async () => {
  const { client } = server([machine(LAPTOP, "laptop")], { asks: [], jobs: [] });
  desktopWindow({ phones: null });
  const first = await shown(client);
  await first.now(() => button(first.page, "Allow access…").click());
  expect(first.page.textContent).not.toContain("iPhone");
  desktopWindow({ phones: [] }, false);
  const second = await shown(client);
  await second.now(() => button(second.page, "Allow access…").click());
  expect(labelled(second.page, "This computer").textContent).not.toContain("iPhone");
});

it("where another computer has an iPhone added, its requests say that they can be allowed there too", async () => {
  const { client } = server([machine(SERVER, "server")], {
    asks: [ask(SERVER)],
    jobs: [],
    phones: [{ machineId: SERVER, phones: [{ id: "phone-1", name: "iPhone" }], shared: [] }],
  });
  const { page } = await shown(client);
  expect(labelled(page, "Requests for server").textContent).toContain(
    "To allow this request, open the app on server, or on an iPhone or iPad that was added there.",
  );
});

it("what is already shared counts neither the chat's own folders nor one inside another", () => {
  const own = pointsOf(ask(LAPTOP));
  const others = {
    folders: [] as string[],
    sudoUntil: null as string | null,
    home: "/home/person",
  };
  expect(alreadyShared(own, others)).toBeNull();
  expect(
    alreadyShared(own, {
      ...others,
      folders: [
        "/home/person/projects/omp/src",
        "/home/person/notes",
        "/home/person/notes/a",
        "/srv",
      ],
    }),
  ).toEqual({ folders: 2, sudoUntil: null });
  // Sudo that ends before this chat's own adds nothing; one that lasts longer does.
  expect(alreadyShared(own, { ...others, sudoUntil: inMinutes(20) })).toBeNull();
  const longer = inMinutes(31);
  expect(alreadyShared(own, { ...others, sudoUntil: longer })).toEqual({
    folders: 0,
    sudoUntil: longer,
  });
  // The request's folder left out: what others share of it is told.
  const without = { ...own, folders: own.folders.map((each) => ({ ...each, on: false })) };
  expect(
    alreadyShared(without, { ...others, folders: ["/home/person/projects/omp"] })?.folders,
  ).toBe(1);
  expect(jobArgs(without).folders).toEqual([]);
});

it("a folder inside the home is named with ~/, another by its whole path", () => {
  const at = (path: string, there: string) => folderName({ path, at: there, write: false });
  expect(at("/home/person/projects/omp", "/home/agent/projects/omp")).toBe("~/projects/omp");
  expect(at("/srv/data", "/srv/data")).toBe("/srv/data");
});

it("the window is handed the requests for its own computer, and told once they are answered", async () => {
  const { client, calls, tell } = server([machine(LAPTOP, "laptop"), machine(SERVER, "server")], {
    asks: [ask(LAPTOP), ask(SERVER)],
    jobs: [],
  });
  const desktop = desktopWindow({});
  function App() {
    useRequestNotifications(client);
    return null;
  }
  const page = await testPage(<App />);
  await page.now(() => undefined);
  const handed = () => desktop.calls.filter(([command]) => command === "access_requests");
  expect(handed()).toEqual([
    [
      "access_requests",
      {
        requests: [
          {
            threadId: "t-1",
            chat: "Scrolling in the old app",
            minutes: 60,
            folders: [{ path: "~/projects/omp", write: true }],
            sudoMinutes: 30,
            why: "Find out why scrolling stops for a moment.",
          },
        ],
      },
    ],
  ]);
  // Deny on a notification: of this computer's request alone.
  const deny = (detail: string) =>
    page.now(() => void window.dispatchEvent(new CustomEvent("omp-app:deny-access", { detail })));
  await deny("t-other");
  expect(calls.filter(([method]) => method === "deny")).toEqual([]);
  await deny("t-1");
  expect(calls.filter(([method]) => method === "deny")).toEqual([["deny", { id: "ask-1" }]]);
  await page.now(() => tell("workChanged", { asks: [], jobs: [], phones: [] }));
  await page.now(() => undefined);
  expect(handed().at(-1)).toEqual(["access_requests", { requests: [] }]);
});

it("a window on another server hands over nothing", async () => {
  const { client } = server([machine(LAPTOP, "laptop")], { asks: [ask(LAPTOP)], jobs: [] });
  const desktop = desktopWindow({}, false);
  function App() {
    useRequestNotifications(client);
    return null;
  }
  const page = await testPage(<App />);
  await page.now(() => undefined);
  expect(desktop.calls.map(([command]) => command)).toEqual(["access_here"]);
});
