import type { AppClient } from "@omp-app/client";
import type { Draft, DraftChanged, ThreadId } from "@omp-app/contracts";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// This device's copy (IndexedDB in a browser): a map, emptied before each test.
const kept = vi.hoisted(() => new Map<string, string>());
/** Reading a copy takes as long as this: what it held as it was asked for comes then. */
const reading = vi.hoisted(() => ({ until: Promise.resolve() }));
vi.mock("idb-keyval", async () => ({
  ...(await import("./fakeKeeper")).fakeStore(kept, () => reading.until),
  get: async (key: string) => {
    const held = kept.get(key);
    await reading.until;
    return held;
  },
}));

const { ChatDraft } = await import("./drafts");

const threadId = "01a00000-0000-7000-8000-000000000001" as ThreadId;
const scope = { kind: "thread", threadId } as const;

/** The app's draft store as another window sees it: one copy, its revisions, and its `changed` events. */
function appCopy(text: string) {
  const listeners: ((changed: DraftChanged) => void)[] = [];
  const outages = new Set<() => void>();
  let count = 1;
  /** The app's copy cannot be reached (this device is offline). */
  let offline = false;
  /** What is saved gets there, and nothing comes back. */
  let answersLost = false;
  const reach = () => {
    if (offline) throw new Error("offline");
  };
  let current: Draft | null = draft(text, "r1");
  function draft(value: string, revision: string): Draft {
    return {
      scope,
      text: value,
      attachments: [],
      failedSends: [],
      revision,
      updatedAt: "2026-11-18T00:00:00.000Z",
    } as unknown as Draft;
  }
  const emit = () => {
    for (const listener of listeners) listener({ scope, draft: current } as DraftChanged);
  };
  const store = {
    get: async () => {
      reach();
      if (answersLost) throw new Error("the answer was lost");
      return { draft: current };
    },
    save: async (args: {
      draft: { text: string };
      expectedRevision?: string | null | undefined;
    }) => {
      reach();
      if (
        args.expectedRevision !== undefined &&
        args.expectedRevision !== (current?.revision ?? null)
      )
        throw new Error("the draft changed in another window");
      count += 1;
      current = draft(args.draft.text, `r${count}`);
      if (answersLost) throw new Error("the answer was lost");
      emit();
      return current;
    },
    clear: async (args?: { expectedRevision: string }) => {
      reach();
      if (args !== undefined && args.expectedRevision !== current?.revision)
        throw new Error("the draft changed in another window");
      current = null;
      emit();
      return { cleared: true, revision: null };
    },
  };
  const client = {
    port: () => store,
    subscribe: async () => ({
      stream: "draft",
      lastSeq: 0,
      onEvent: (listener: (changed: DraftChanged) => void) => {
        listeners.push(listener);
        return () => undefined;
      },
      unsubscribe: async () => undefined,
    }),
    onOutage: (listener: () => void) => {
      outages.add(listener);
      return () => outages.delete(listener);
    },
    callsWaiting: 0,
    quietMs: () => 0,
  } as unknown as AppClient;
  return {
    client,
    /** The link was down, another device did `meanwhile`, and the link is back: no event tells of it. */
    async away(meanwhile: () => void) {
      const heard = listeners.splice(0);
      meanwhile();
      listeners.push(...heard);
      for (const outage of outages) outage();
    },
    /** Another window saved `value`. */
    async theirs(value: string) {
      await store.save({ draft: { text: value } });
    },
    async theyCleared() {
      await store.clear();
    },
    offline(value: boolean) {
      offline = value;
    },
    losesAnswers(value: boolean) {
      answersLost = value;
    },
    /** The app says what its copy holds now, as it does when a dropped link comes back. */
    announce() {
      emit();
    },
    get text() {
      return current?.text ?? null;
    },
  };
}

describe("a chat's draft follows what other windows write", () => {
  beforeEach(() => {
    kept.clear();
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("a text another window saved or cleared reaches this window, with the text it held before", async () => {
    const copy = appCopy("alpha");
    const draft = new ChatDraft(copy.client, threadId);
    expect(await draft.load()).toBe("alpha");
    const heard: [string, string][] = [];
    draft.follow((before, next) => heard.push([before, next]));
    await vi.runAllTimersAsync();

    await copy.theyCleared();
    await copy.theirs("a plan");
    expect(heard).toEqual([
      ["alpha", ""],
      ["", "a plan"],
    ]);
  });

  test("a text finished on another device while its chat was not shown here leaves this box when it is sent there", async () => {
    const copy = appCopy("half a text");
    const draft = new ChatDraft(copy.client, threadId);
    await draft.load();
    draft.follow(() => undefined)();
    await copy.theirs("half a text, finished");
    expect(await draft.load()).toBe("half a text, finished");
    const heard: [string, string][] = [];
    draft.follow((before, next) => heard.push([before, next]));
    await vi.runAllTimersAsync();
    await copy.theyCleared();
    expect(heard).toEqual([["half a text, finished", ""]]);
  });

  test("a text finished and sent on the phone while this computer slept leaves the box when the link is back", async () => {
    const copy = appCopy("half a text");
    const draft = new ChatDraft(copy.client, threadId);
    await draft.load();
    const heard: [string, string][] = [];
    const stop = draft.follow((before, next) => heard.push([before, next]));
    await vi.runAllTimersAsync();
    await copy.away(() => void copy.theyCleared());
    await vi.runAllTimersAsync();
    expect(heard).toEqual([["half a text", ""]]);

    // Typed here before the answer came: it stays.
    const typed = copy.away(() => void copy.theirs("from the phone"));
    draft.change("typed here");
    await typed;
    await vi.runAllTimersAsync();
    expect(heard).toHaveLength(1);
    expect(copy.text).toBe("typed here");
    stop();
  });

  test("typing here wins: another window's text is not taken while this window's waits to be written", async () => {
    const copy = appCopy("");
    const draft = new ChatDraft(copy.client, threadId);
    await draft.load();
    const heard: [string, string][] = [];
    draft.follow((before, next) => heard.push([before, next]));
    await vi.runAllTimersAsync();

    draft.change("mine");
    await copy.theirs("theirs");
    expect(heard).toEqual([]);
    // Its own write, once made, is not news either.
    await vi.runAllTimersAsync();
    expect(heard).toEqual([]);
  });

  test("a stopped follow hears nothing", async () => {
    const copy = appCopy("alpha");
    const draft = new ChatDraft(copy.client, threadId);
    await draft.load();
    const heard: [string, string][] = [];
    const stop = draft.follow((before, next) => heard.push([before, next]));
    await vi.runAllTimersAsync();
    stop();
    await copy.theirs("later");
    expect(heard).toEqual([]);
  });
});

describe("a mention's link", () => {
  const link = "@[Birthday menu](siyuan:20261118234433-s84elov)";
  beforeEach(() => {
    kept.clear();
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("is kept with the text, and the box that gets the text back shows its label and still sends the link", async () => {
    const app = appCopy("");
    const typed = new ChatDraft(app.client, threadId);
    await typed.load();
    typed.links.set("@Birthday menu", link);
    typed.change("plan the @Birthday menu for Sunday");
    await vi.runAllTimersAsync();
    expect(app.text).toBe(`plan the ${link} for Sunday`);
    typed.dispose();

    // After a reload, or on another device.
    const later = new ChatDraft(app.client, threadId);
    const early: string[] = [];
    expect(await later.load((text) => early.push(text))).toBe("plan the @Birthday menu for Sunday");
    expect(early).toEqual(["plan the @Birthday menu for Sunday"]);
    expect([...later.links]).toEqual([["@Birthday menu", link]]);
  });

  test("another window's text with one reaches this box as its label, against what the box shows", async () => {
    const app = appCopy(`see ${link}`);
    const here = new ChatDraft(app.client, threadId);
    expect(await here.load()).toBe("see @Birthday menu");
    const heard: (readonly [string, string])[] = [];
    here.follow((before, next) => heard.push([before, next]));
    await vi.runAllTimersAsync();
    await app.theirs(`see ${link} and @[Guests](siyuan:2)`);
    await vi.runAllTimersAsync();
    expect(heard).toEqual([["see @Birthday menu", "see @Birthday menu and @Guests"]]);
    expect(here.links.get("@Guests")).toBe("@[Guests](siyuan:2)");
  });
});

describe("this device's copy of a draft", () => {
  beforeEach(() => {
    kept.clear();
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("a page loaded again has the box's text before it has read anything, and that box's alone", async () => {
    const held = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => held.get(key) ?? null,
      setItem: (key: string, text: string) => void held.set(key, text),
      removeItem: (key: string) => void held.delete(key),
    });
    try {
      const { client } = appCopy("");
      const before = new ChatDraft(client, threadId);
      before.change("half a sentence");
      before.noteLeft();
      // The page's next load reads its modules anew.
      const again = async () => {
        vi.resetModules();
        return (await import("./drafts")).ChatDraft;
      };
      const Next = await again();
      expect(new Next(client, "another chat" as ThreadId).shown).toBe("");
      expect(new Next(client, threadId).shown).toBe("half a sentence");
      // Told once: a chat opened later has what its copies say.
      expect(new Next(client, threadId).shown).toBe("");
      expect(new (await again())(client, threadId).shown).toBe("");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("a text typed here and sent from another device does not come back in this device's box", async () => {
    const copy = appCopy("");
    const here = new ChatDraft(copy.client, threadId);
    await here.load();
    here.change("in threads on both mobile and on desktop");
    await vi.runAllTimersAsync();
    here.dispose();
    // The other device finished the text and sent it: its box cleared the app's copy.
    await copy.theirs("in threads on both mobile and on desktop, and more");
    await copy.theyCleared();
    expect(await new ChatDraft(copy.client, threadId).load()).toBe("");
  });

  test("a text sent while the link is down is cleared from the app's copy once it is back, and does not come back in the box", async () => {
    const copy = appCopy("");
    const here = new ChatDraft(copy.client, threadId);
    await here.load();
    const heard: [string, string][] = [];
    here.follow((before, next) => heard.push([before, next]));
    here.change("sent on a bad link");
    await vi.runAllTimersAsync();
    // Sent: the box empties while neither the clear nor a read of the app's copy gets through.
    copy.offline(true);
    here.change("");
    await vi.advanceTimersByTimeAsync(1_000);
    copy.offline(false);
    await vi.advanceTimersByTimeAsync(60_000);
    copy.announce();
    expect(copy.text).toBeNull();
    expect(heard).toEqual([]);
    expect(await new ChatDraft(copy.client, threadId).load()).toBe("");
  });

  test("a text sent as the link went leaves what another device wrote in the box since", async () => {
    const copy = appCopy("");
    const here = new ChatDraft(copy.client, threadId);
    await here.load();
    const heard: string[] = [];
    here.follow((_before, next) => heard.push(next));
    here.change("sent on a bad link");
    await vi.runAllTimersAsync();
    copy.offline(true);
    here.change("");
    await vi.advanceTimersByTimeAsync(1_000);
    copy.offline(false);
    await copy.away(() => void copy.theirs("written at the desk"));
    await vi.runAllTimersAsync();
    expect(copy.text).toBe("written at the desk");
    expect(heard).toEqual(["written at the desk"]);
  });

  test("a text that was saved though its answer was lost is cleared once it is sent", async () => {
    const copy = appCopy("");
    const here = new ChatDraft(copy.client, threadId);
    await here.load();
    here.change("first words");
    await vi.runAllTimersAsync();
    copy.losesAnswers(true);
    here.change("first words, then sent");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(copy.text).toBe("first words, then sent");
    here.change("");
    copy.losesAnswers(false);
    await vi.runAllTimersAsync();
    expect(copy.text).toBeNull();
  });

  test("a text finished on another device stands also where only the answer to its beginning was lost", async () => {
    const finished = "begun on the phone, finished at the desk";
    for (const isLeft of [true, false]) {
      kept.clear();
      const copy = appCopy("");
      await copy.theyCleared();
      const here = new ChatDraft(copy.client, threadId);
      await here.load();
      const heard: string[] = [];
      here.follow((_before, next) => heard.push(next));
      copy.losesAnswers(true);
      here.change("begun on the phone");
      await vi.advanceTimersByTimeAsync(1_000);
      copy.losesAnswers(false);
      if (isLeft) here.dispose();
      await copy.away(() => void copy.theirs(finished));
      if (isLeft) expect(await new ChatDraft(copy.client, threadId).load()).toBe(finished);
      await vi.runAllTimersAsync();
      expect(copy.text).toBe(finished);
      expect(heard).toEqual(isLeft ? [] : [finished]);
    }
  });

  test("words taken out while offline stay out", async () => {
    const copy = appCopy("first, second");
    const here = new ChatDraft(copy.client, threadId);
    await here.load();
    copy.offline(true);
    here.change("first");
    here.dispose();
    await vi.advanceTimersByTimeAsync(1_000);
    copy.offline(false);
    expect(await new ChatDraft(copy.client, threadId).load()).toBe("first");
    await vi.runAllTimersAsync();
    expect(copy.text).toBe("first");
  });

  test("a box shown again as its text was on its way takes what another device wrote after that", async () => {
    const copy = appCopy("");
    await copy.theyCleared();
    const first = new ChatDraft(copy.client, threadId);
    await first.load();
    first.change("written here");
    const store = copy.client.port(undefined as never) as unknown as {
      get: () => Promise<unknown>;
    };
    const { get } = store;
    store.get = async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      return get();
    };
    // It is drawn before the one before it is let go of, which writes only then.
    const again = new ChatDraft(copy.client, threadId);
    const loading = again.load();
    first.dispose();
    await vi.advanceTimersByTimeAsync(100);
    await copy.theirs("written there");
    await vi.runAllTimersAsync();
    expect(await loading).toBe("written there");
    expect(copy.text).toBe("written there");
  });

  test("a chat opened with text typed here that the app's copy lacks writes it there", async () => {
    const copy = appCopy("older words");
    const here = new ChatDraft(copy.client, threadId);
    await here.load();
    copy.offline(true);
    here.change("typed while offline");
    await vi.advanceTimersByTimeAsync(1_000);
    here.dispose();
    copy.offline(false);
    expect(await new ChatDraft(copy.client, threadId).load()).toBe("typed while offline");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(copy.text).toBe("typed while offline");
  });

  test("a text typed here that the app's copy does not have yet wins over it", async () => {
    const copy = appCopy("older words");
    const here = new ChatDraft(copy.client, threadId);
    await here.load();
    copy.offline(true);
    here.change("typed while offline");
    await vi.runAllTimersAsync();
    copy.offline(false);
    expect(await new ChatDraft(copy.client, threadId).load()).toBe("typed while offline");
  });

  test("a text typed here wins over an older one also when the app's copy could not be read at first", async () => {
    const copy = appCopy("older words");
    const before = new ChatDraft(copy.client, threadId);
    await before.load();
    copy.offline(true);
    before.change("typed while offline");
    await vi.advanceTimersByTimeAsync(1_000);
    before.dispose();
    // The page is opened again with the line still down, and hears the app's older copy once it is back.
    const here = new ChatDraft(copy.client, threadId);
    expect(await here.load()).toBe("typed while offline");
    const heard: [string, string][] = [];
    here.follow((held, next) => heard.push([held, next]));
    copy.offline(false);
    copy.announce();
    await vi.runAllTimersAsync();
    expect(heard).toEqual([]);
    expect(copy.text).toBe("typed while offline");
  });

  test("a copy kept as bare text by an older version gives way to the app's copy, and stands in while it is out of reach", async () => {
    kept.set(threadId, "stale words");
    const copy = appCopy("fresh words");
    copy.offline(true);
    expect(await new ChatDraft(copy.client, threadId).load()).toBe("stale words");
    copy.offline(false);
    expect(await new ChatDraft(copy.client, threadId).load()).toBe("fresh words");
  });

  test.each(["typed before it went", "told of as it went"])(
    "a box shown again at once and sent stays empty: what it wrote as it went is still on its way (%s)",
    async (when) => {
      const copy = appCopy("");
      await copy.theyCleared();
      const store = copy.client.port(undefined as never) as unknown as {
        save: (args: unknown) => Promise<unknown>;
      };
      const save = store.save;
      store.save = async (args) => {
        await new Promise((resolve) => setTimeout(resolve, 200));
        return save(args);
      };
      const first = new ChatDraft(copy.client, threadId);
      await first.load();
      if (when === "typed before it went") first.change("a message");
      first.dispose();
      if (when === "told of as it went") first.change("a message");
      const again = new ChatDraft(copy.client, threadId);
      const early = vi.fn();
      const loading = again.load(early);
      await vi.advanceTimersByTimeAsync(50);
      expect(early).toHaveBeenCalledWith("a message");
      again.change("");
      again.dispose();
      await vi.runAllTimersAsync();
      await loading;
      expect(copy.text).toBeNull();
      expect(await new ChatDraft(copy.client, threadId).load()).toBe("");
    },
  );

  test("a message sent before the app's copy was read is in neither copy, and not in the box again", async () => {
    const copy = appCopy("a message");
    const store = copy.client.port(undefined as never) as unknown as {
      get: () => Promise<unknown>;
    };
    const get = store.get;
    store.get = async () => {
      const found = await get();
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      return found;
    };
    // As it stood here, and as a text typed here that the app's copy lacks.
    for (const unsent of [false, true]) {
      await copy.theirs("a message");
      kept.set(threadId, JSON.stringify({ v: 2, text: "a message", unsent }));
      const here = new ChatDraft(copy.client, threadId);
      const loading = here.load(() => undefined);
      await vi.advanceTimersByTimeAsync(50);
      here.change("");
      await vi.runAllTimersAsync();
      expect(await loading).toBe("");
      expect(copy.text).toBeNull();
      here.dispose();
    }
  });

  test("a box left before the app's copy was read, its message sent, leaves no text there", async () => {
    const copy = appCopy("a message");
    const here = new ChatDraft(copy.client, threadId);
    here.change("");
    here.dispose();
    await vi.runAllTimersAsync();
    expect(copy.text).toBeNull();
  });

  test("on a slow link, text typed while a write waits for its answer is written after it, without a conflict", async () => {
    // The app's copy as the server keeps it: a write must name the revision it replaces, and each answer is held.
    let revision = "r1";
    let text = "";
    const held: (() => void)[] = [];
    const saves: string[] = [];
    let reads = 0;
    const store = {
      get: async () => {
        reads += 1;
        return { draft: { scope, text, revision, attachments: [], failedSends: [] } };
      },
      save: (args: { draft: { text: string }; expectedRevision: string | null }) => {
        saves.push(args.draft.text);
        if (args.expectedRevision !== revision)
          return Promise.reject(new Error("the draft changed in another window"));
        revision = `r${saves.length + 1}`;
        text = args.draft.text;
        const saved = { scope, text, revision, attachments: [], failedSends: [] };
        return new Promise((resolve) => held.push(() => resolve(saved)));
      },
    };
    const client = { port: () => store } as unknown as AppClient;
    const here = new ChatDraft(client, threadId);
    await here.load();
    reads = 0;
    here.change("plane");
    await vi.runAllTimersAsync();
    expect(saves).toEqual(["plane"]);
    // Typed on while the first write's answer is still on its way.
    here.change("plane wifi");
    await vi.runAllTimersAsync();
    expect(saves).toEqual(["plane"]);
    held.shift()?.();
    await vi.runAllTimersAsync();
    held.shift()?.();
    await vi.runAllTimersAsync();
    expect(saves).toEqual(["plane", "plane wifi"]);
    expect(text).toBe("plane wifi");
    expect(reads).toBe(0);
  });

  test("a new chat that has sent leaves its pane's key: the next new chat under that key starts empty", async () => {
    const copy = appCopy("");
    const first = ChatDraft.forNewChat(copy.client, "phone");
    await first.load();
    first.change("hello");
    first.keepFor(threadId);
    // Before the send, a relaunch finds the text under the pane's key.
    expect(await ChatDraft.forNewChat(copy.client, "phone").load()).toBe("hello");
    first.leaveNewChatKey();
    first.change("left in this chat's box");
    await vi.runAllTimersAsync();
    expect(await ChatDraft.forNewChat(copy.client, "phone").load()).toBe("");
    // The chat keeps it under its id.
    expect(kept.get(threadId)).toContain("left in this chat's box");
  });

  test("the words typed next in a chat begun here are in its box after another chat was looked at", async () => {
    const copy = appCopy("");
    const draft = ChatDraft.forNewChat(copy.client, "pane");
    await draft.load();
    draft.keepFor(threadId);
    draft.leaveNewChatKey();
    draft.change("and one more");
    await vi.runAllTimersAsync();
    // The page keeps the chat, and with it this draft; its box is made anew.
    expect(await draft.load()).toBe("and one more");
  });

  test("a chat begun here that goes on under another id has the words typed next in its box as well", async () => {
    const texts = new Map<string, string>();
    type Asked = { scope: { threadId: string } };
    const store = {
      get: async ({ scope }: Asked) => {
        const text = texts.get(scope.threadId);
        return { draft: text === undefined ? null : { scope, text, revision: text } };
      },
      save: async ({ scope, draft: { text } }: Asked & { draft: { text: string } }) => {
        texts.set(scope.threadId, text);
        return { scope, text, revision: text };
      },
      clear: async ({ scope }: Asked) => {
        texts.delete(scope.threadId);
        return { cleared: true, revision: null };
      },
    };
    const client = { ...appCopy("").client, port: () => store } as unknown as AppClient;
    const draft = ChatDraft.forNewChat(client, "pane");
    await draft.load();
    draft.keepFor(threadId);
    draft.leaveNewChatKey();
    draft.change("before it");
    await vi.runAllTimersAsync();
    // omp goes on in another file (`moved`).
    draft.keepFor("another-id" as ThreadId);
    draft.change("and one more");
    await vi.runAllTimersAsync();
    expect(texts.get("another-id")).toBe("and one more");
    expect(await draft.load()).toBe("and one more");
  });

  test("a new chat opened again by its id has what was typed in it, and not what was sent from it", async () => {
    const copy = appCopy("");
    const before = ChatDraft.forNewChat(copy.client, "phone");
    before.keepFor(threadId);
    before.change("hello");
    await vi.runAllTimersAsync();
    expect(await ChatDraft.forNewChat(copy.client, "phone", threadId).load()).toBe("hello");
    // Sent as the app ended, and the server has not heard of that.
    before.change("");
    expect(await ChatDraft.forNewChat(copy.client, "phone", threadId).load()).toBe("");
  });

  test("a new chat's words stand in the next one under its name after a relaunch", async () => {
    const first = ChatDraft.forNewChat(appCopy("").client, "phone");
    await first.load();
    first.keepFor("another-id" as ThreadId);
    first.change("not sent yet");
    await vi.runAllTimersAsync();
    first.dispose();
    // The next new chat has them, and its own app's copy never did.
    const relaunched = appCopy("");
    await relaunched.theyCleared();
    expect(await ChatDraft.forNewChat(relaunched.client, "phone", threadId).load()).toBe(
      "not sent yet",
    );
    await vi.runAllTimersAsync();
    expect(relaunched.text).toBe("not sent yet");
  });

  test("a new chat opened again takes its words along when its message shows before they were read", async () => {
    const copy = appCopy("");
    const before = ChatDraft.forNewChat(copy.client, "phone");
    before.keepFor(threadId);
    before.change("and one more");
    const again = ChatDraft.forNewChat(copy.client, "phone", threadId);
    again.leaveNewChatKey();
    expect(await again.load()).toBe("and one more");
    expect(await ChatDraft.forNewChat(copy.client, "phone").load()).toBe("");
  });

  test.each([
    { when: "before the app's copy was read", reads: false },
    { when: "after that", reads: true },
  ])(
    "what was typed in a new chat opened again goes along as its first message shows, $when",
    async ({ reads }) => {
      const copy = appCopy("");
      const before = ChatDraft.forNewChat(copy.client, "phone");
      before.keepFor(threadId);
      before.change("the first message");
      before.change("");
      const again = ChatDraft.forNewChat(copy.client, "phone", threadId);
      await again.rewriteHere(() => "typed since");
      if (reads) await again.load();
      again.leaveNewChatKey();
      again.dispose();
      expect(await new ChatDraft(copy.client, threadId).load()).toBe("typed since");
      expect(await ChatDraft.forNewChat(copy.client, "phone").load()).toBe("");
    },
  );

  test("a new chat's words are kept again once its tab is shown, after another tab sent what stood in the same box", async () => {
    const copy = appCopy("");
    const here = ChatDraft.forNewChat(copy.client, "new");
    const other = ChatDraft.forNewChat(copy.client, "new");
    here.change("still being written");
    other.change("sent from the other tab");
    other.change("");
    other.keepAgain();
    here.keepAgain();
    expect(await ChatDraft.forNewChat(copy.client, "new").load()).toBe("still being written");
  });

  test("a new chat that had its id before its words were read keeps them once a quick prompt begins it", async () => {
    const copy = appCopy("");
    await copy.theyCleared();
    ChatDraft.forNewChat(copy.client, "phone").change("typed the day before");
    const { promise, resolve } = Promise.withResolvers<void>();
    reading.until = promise;
    const draft = ChatDraft.forNewChat(copy.client, "phone");
    const read = draft.load();
    draft.keepFor(threadId);
    resolve();
    expect(await read).toBe("typed the day before");
    draft.leaveNewChatKey();
    draft.dispose();
    await vi.runAllTimersAsync();
    expect(copy.text).toBe("typed the day before");
    expect(await new ChatDraft(copy.client, threadId).load()).toBe("typed the day before");
    expect(await ChatDraft.forNewChat(copy.client, "phone").load()).toBe("");
  });

  test("a message sent just as its copy here is marked written comes back in no box", async () => {
    const copy = appCopy("");
    const draft = ChatDraft.forNewChat(copy.client, "phone");
    await draft.load();
    draft.change("hello");
    draft.keepFor(threadId);
    const { promise, resolve } = Promise.withResolvers<void>();
    reading.until = promise;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(copy.text).toBe("hello");
    draft.leaveNewChatKey();
    draft.change("");
    resolve();
    await vi.runAllTimersAsync();
    expect(kept.has("new-chat:phone")).toBe(false);
    expect(kept.get(threadId)).not.toContain("hello");
  });

  test("words put back in a box stand beside what another device wrote there meanwhile", async () => {
    const copy = appCopy("");
    await copy.theyCleared();
    const draft = new ChatDraft(copy.client, threadId);
    await draft.load();
    let box = "";
    draft.follow((before, next) => {
      if (box === before) box = next;
    });
    await vi.runAllTimersAsync();
    const back = (held: string) => (held === "" ? "did not go" : `did not go\n\n${held}`);
    box = back("");
    draft.put(back, box);
    await copy.theirs("typed on the phone");
    await vi.runAllTimersAsync();
    expect(copy.text).toBe("did not go\n\ntyped on the phone");
    expect(box).toBe("did not go\n\ntyped on the phone");
    // What is typed stands as it is.
    draft.change("typed here");
    await copy.theirs("and there");
    await vi.runAllTimersAsync();
    expect(copy.text).toBe("typed here");
  });

  test("words put back while a box reads what this device alone has stand with that", async () => {
    const copy = appCopy("");
    await copy.theyCleared();
    copy.offline(true);
    const typed = new ChatDraft(copy.client, threadId);
    typed.change("half a message");
    typed.dispose();
    await vi.advanceTimersByTimeAsync(100);
    copy.offline(false);

    const box = new ChatDraft(copy.client, threadId);
    const away = new ChatDraft(copy.client, threadId);
    const read = box.load();
    await away.rewrite((held) => `did not go\n\n${held}`);
    await read;
    await vi.runAllTimersAsync();
    expect(copy.text).toBe("did not go\n\nhalf a message");
  });

  test("a sent message leaves the app's copy at once, as its page may go just then", async () => {
    const copy = appCopy("hello");
    const draft = new ChatDraft(copy.client, threadId);
    await draft.load();
    draft.change("");
    await vi.advanceTimersByTimeAsync(1);
    expect(copy.text).toBe(null);
  });

  test("the same words put back on two devices are written once, and do not come back after they were sent", async () => {
    const copy = appCopy("");
    await copy.theyCleared();
    const draft = new ChatDraft(copy.client, threadId);
    await draft.load();
    draft.follow(() => undefined);
    await vi.runAllTimersAsync();
    draft.put(() => "half an answer", "half an answer");
    await copy.theirs("half an answer");
    await copy.theyCleared();
    await vi.runAllTimersAsync();
    expect(copy.text).toBe(null);
    expect(draft.shown).toBe("");
  });

  test("a message sent here shows what another device wrote in the box meanwhile", async () => {
    const copy = appCopy("");
    await copy.theyCleared();
    const draft = new ChatDraft(copy.client, threadId);
    await draft.load();
    let box = "";
    draft.follow((before, next) => {
      if (box === before) box = next;
    });
    await vi.runAllTimersAsync();
    draft.change("sent here");
    await copy.theirs("written there");
    draft.change("");
    await vi.runAllTimersAsync();
    expect(box).toBe("written there");
    expect(copy.text).toBe("written there");
  });

  test("a box left before it was read, or offline, does not bring back what was sent from it after", async () => {
    const copy = appCopy("");
    await copy.theyCleared();
    copy.offline(true);
    const typed = new ChatDraft(copy.client, threadId);
    typed.change("hello");
    typed.dispose();
    await vi.advanceTimersByTimeAsync(100);
    copy.offline(false);

    const left = new ChatDraft(copy.client, threadId);
    const read = left.load();
    left.dispose();
    const shown = new ChatDraft(copy.client, threadId);
    shown.change("hello, all of it");
    shown.change("");
    await read;
    await vi.runAllTimersAsync();
    expect(copy.text).toBe(null);
  });

  test("what was written offline in a box that was left still reaches the app's copy", async () => {
    const copy = appCopy("");
    await copy.theyCleared();
    copy.offline(true);
    const typed = new ChatDraft(copy.client, threadId);
    typed.change("hello");
    typed.dispose();
    await vi.advanceTimersByTimeAsync(100);
    copy.offline(false);
    await vi.runAllTimersAsync();
    expect(copy.text).toBe("hello");
  });
});
