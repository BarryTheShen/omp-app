import { brand } from "@omp-app/contracts/brand";
import { appAddressOf, type EmbedToolResult, type HostTool } from "@omp-app/embed";
import { describe, expect, test } from "vitest";
import { Sites } from "./sites";
import {
  appOrigins,
  OFF_LIMITS,
  pageTools,
  READ_MAX_CHARS,
  scriptFailureText,
  type TabScope,
  type TabsApi,
  TRANSCRIPT_MAX_CHARS,
  tabOf,
  webAddress,
} from "./tools";

const BOUND = 7;
/** omp app's own origin, as the panel passes it. */
const APP = "https://omp.example.com";

/** The panel's tabs, with example.com in front; `answer` is what the person says to a question, which `asked` counts. */
function scopeOf(owned: number[] = [], answer = true) {
  const set = new Set(owned);
  const asked: string[] = [];
  const sites = new Sites(async (site) => {
    asked.push(site);
    return answer;
  });
  sites.wrote("https://example.com/docs");
  return { bound: BOUND, owned: set, own: (id: number) => void set.add(id), sites, asked };
}

interface Call {
  readonly tabId: number;
  readonly name: string;
  readonly args: unknown[];
}

/** A stand-in browser: it records what ran where, and answers as told. */
function standIn(answer: (call: Call) => unknown = () => ({ done: "ok" })) {
  const calls: Call[] = [];
  const opened: { url: string; opener: number }[] = [];
  const captured: number[] = [];
  const tabs = new Map<number, browser.tabs.Tab>([
    [
      BOUND,
      {
        id: BOUND,
        windowId: 1,
        active: true,
        status: "complete",
        title: "Docs",
        url: "https://example.com/docs",
      },
    ],
  ]);
  const api: TabsApi = {
    run: async (tabId, func, args) => {
      const call = { tabId, name: func.name, args };
      calls.push(call);
      return answer(call) as never;
    },
    get: async (tabId) => {
      const tab = tabs.get(tabId);
      if (tab === undefined) throw new Error("no such tab");
      return tab;
    },
    capture: async (tabId) => {
      captured.push(tabId);
      return "data:image/png;base64,AAAA";
    },
    navigate: async (tabId, url) => {
      const tab = {
        ...(tabs.get(tabId) as browser.tabs.Tab),
        url,
        title: "Next",
        status: "complete",
      };
      tabs.set(tabId, tab);
      return tab;
    },
    open: async (url, opener) => {
      opened.push({ url, opener });
      const tab = { id: 42, windowId: 1, active: false, url, status: "loading" };
      tabs.set(42, tab);
      return tab;
    },
    sleep: async () => undefined,
  };
  return { api, calls, opened, tabs, captured };
}

const toolOf = (tools: HostTool[], name: string): HostTool => {
  const tool = tools.find((each) => each.name === name);
  if (tool === undefined) throw new Error(`no tool ${name}`);
  return tool;
};
const never = new AbortController().signal;

describe("another site than the one in front", () => {
  test("is asked about once, by its name; the page in front and its site never are", async () => {
    const scope = scopeOf();
    const { api, opened } = standIn();
    const tools = pageTools(scope, api, APP);
    await toolOf(tools, "scroll").run({ to: "top" }, never);
    await toolOf(tools, "open_tab").run({ url: "https://www.example.com/next" }, never);
    expect(scope.asked).toEqual([]);
    await toolOf(tools, "open_tab").run({ url: "https://mail.example.com/inbox" }, never);
    await toolOf(tools, "navigate").run({ url: "https://mail.example.com/new" }, never);
    expect(scope.asked).toEqual(["mail.example.com"]);
    expect(opened).toHaveLength(2);
  });

  test("a no opens nothing, and the site is not asked about again until the person writes", async () => {
    const scope = scopeOf([], false);
    const { api, opened, tabs } = standIn();
    const tools = pageTools(scope, api, APP);
    const go = () => toolOf(tools, "open_tab").run({ url: "https://mail.example.com" }, never);
    await expect(go()).rejects.toThrow("did not let this chat go to mail.example.com");
    await expect(go()).rejects.toThrow("mail.example.com");
    await expect(
      toolOf(tools, "navigate").run({ url: "https://mail.example.com" }, never),
    ).rejects.toThrow("mail.example.com");
    expect(scope.asked).toEqual(["mail.example.com"]);
    expect(opened).toEqual([]);
    expect(tabs.get(BOUND)?.url).toBe("https://example.com/docs");
    scope.sites.wrote("https://example.com/docs");
    await expect(go()).rejects.toThrow("mail.example.com");
    expect(scope.asked).toHaveLength(2);
  });

  test("a tab that went on to another site by itself is not read, pictured or typed into without a yes", async () => {
    const scope = scopeOf([], false);
    const { api, calls, tabs, captured } = standIn();
    const tools = pageTools(scope, api, APP);
    tabs.set(BOUND, { ...tabs.get(BOUND), url: "https://bank.example/home" } as browser.tabs.Tab);
    for (const [name, args] of [
      ["read_page", {}],
      ["video_transcript", {}],
      ["screenshot", {}],
      ["click", { text: "Pay" }],
      ["type", { text: "x" }],
      ["scroll", { to: "top" }],
      ["wait_for_text", { text: "Paid" }],
    ] as const)
      await expect(toolOf(tools, name).run(args, never)).rejects.toThrow("bank.example");
    expect(calls).toEqual([]);
    expect(captured).toEqual([]);
    expect(scope.asked).toEqual(["bank.example"]);
  });

  test("a link or a form that leads there is pressed only after the yes", async () => {
    const leads = ({ args }: Call) =>
      (args.at(-1) as string[]).includes("mail.example.com")
        ? { done: "Clicked." }
        : { leads: "https://mail.example.com/inbox" };
    for (const [name, args] of [
      ["click", { text: "Mail" }],
      ["type", { text: "x", submit: true }],
    ] as const) {
      const yes = scopeOf();
      const first = standIn(leads);
      expect(await toolOf(pageTools(yes, first.api, APP), name).run(args, never)).toBe("Clicked.");
      expect(yes.asked).toEqual(["mail.example.com"]);
      const no = scopeOf([], false);
      const second = standIn(leads);
      await expect(toolOf(pageTools(no, second.api, APP), name).run(args, never)).rejects.toThrow(
        "mail.example.com",
      );
      expect(second.calls).toHaveLength(1);
    }
  });

  test("two calls to one site at once wait for one answer; a yes ends with the chat it was given", async () => {
    let answer = (_yes: boolean): void => undefined;
    const asked: string[] = [];
    const kept: (readonly string[])[] = [];
    const sites = new Sites(
      (site) => {
        asked.push(site);
        return new Promise((done) => {
          answer = done;
        });
      },
      ["example.com"],
      (open) => kept.push(open),
    );
    const both = [
      sites.visit("https://a.example", never),
      sites.visit("https://a.example/2", never),
    ];
    answer(true);
    await Promise.all(both);
    expect(asked).toEqual(["a.example"]);
    expect(kept).toEqual([["example.com", "a.example"]]);
    sites.forget();
    expect(sites.open()).toEqual([]);
    // A new chat has its name only once its first message went: the page that message is about stays open to it.
    sites.wrote("https://example.com/docs");
    sites.forget();
    expect(sites.open()).toEqual(["example.com"]);
    sites.ended();
    sites.forget();
    expect(sites.open()).toEqual([]);
    // A page without a host is its own kind of site, and a port another one.
    sites.wrote("file:///home/me/a.html");
    await sites.visit("file:///home/me/b.html", never);
    sites.wrote("http://localhost:3000/");
    void sites.visit("http://localhost:4000/", never).catch(() => undefined);
    expect(asked).toEqual(["a.example", "localhost:4000"]);
  });
});

describe("the tab a call acts on", () => {
  test("the tab the chat is pointed at, or one it opened; any other is refused", () => {
    const scope = scopeOf([42]);
    expect(tabOf(scope, {})).toBe(BOUND);
    expect(tabOf(scope, { tab: BOUND })).toBe(BOUND);
    expect(tabOf(scope, { tab: 42 })).toBe(42);
    expect(() => tabOf(scope, { tab: 8 })).toThrow();
    expect(() => tabOf(scope, { tab: "42" })).toThrow();
  });

  test("a tab opened with open_tab becomes the panel's; other tools then act on it", async () => {
    const scope = scopeOf();
    const { api, calls, opened } = standIn();
    const tools = pageTools(scope, api, APP);
    const said = await toolOf(tools, "open_tab").run({ url: "https://example.com/next" }, never);
    expect(opened).toEqual([{ url: "https://example.com/next", opener: BOUND }]);
    expect(said).toContain('Pass "tab": 42');
    await toolOf(tools, "click").run({ tab: 42, text: "Next" }, never);
    expect(calls.at(-1)).toMatchObject({
      tabId: 42,
      name: "clickTarget",
      args: [[APP], null, "Next", ["example.com"]],
    });
    await expect(toolOf(tools, "click").run({ tab: 43, text: "Next" }, never)).rejects.toThrow();
  });

  test("while no reply the person began from the panel runs, every tool refuses, also on a tab it opened, and nothing runs", async () => {
    const refused = new Error("no reply holds a tab");
    const scope: TabScope = {
      get bound(): number {
        throw refused;
      },
      owned: new Set([42]),
      own: () => undefined,
      sites: scopeOf().sites,
    };
    const { api, calls, opened } = standIn();
    const tools = pageTools(scope, api, APP);
    for (const [name, args] of [
      ["read_page", {}],
      ["read_page", { tab: 42 }],
      ["video_transcript", {}],
      ["click", { tab: 42, text: "Next" }],
      ["screenshot", {}],
      ["open_tab", { url: "https://example.com/next" }],
    ] as const)
      await expect(toolOf(tools, name).run(args, never)).rejects.toBe(refused);
    expect(calls).toEqual([]);
    expect(opened).toEqual([]);
  });
});

describe("addresses", () => {
  test("the tools go to web addresses only", () => {
    expect(webAddress(" https://example.com/a b ")).toBe("https://example.com/a%20b");
    expect(webAddress("http://127.0.0.1:8080/")).toBe("http://127.0.0.1:8080/");
    for (const refused of [
      "javascript:alert(1)",
      "about:config",
      "file:///etc/passwd",
      "moz-extension://x/panel.html",
    ])
      expect(() => webAddress(refused)).toThrow("Only http and https");
    expect(() => webAddress("not an address")).toThrow("is not an address");
  });

  test("omp app's address: https, or a loopback address with its port; only its origin is kept", () => {
    expect(appAddressOf("https://computer.tailnet.ts.net/lite?x=1")).toEqual({
      address: "https://computer.tailnet.ts.net",
    });
    expect(appAddressOf("http://127.0.0.1:4317")).toEqual({ address: "http://127.0.0.1:4317" });
    expect(appAddressOf("http://computer.lan:4317")).toHaveProperty("problem");
    expect(appAddressOf("http://127.0.0.1")).toHaveProperty("problem");
    expect(appAddressOf("tailnet")).toHaveProperty("problem");
    expect(appAddressOf("  ")).toEqual({ problem: `Type ${brand.name}'s address.` });
  });
});

describe("the tools", () => {
  test("read_page reads the panel's tab within the limits, and says what it read", async () => {
    const reading = {
      title: "Docs",
      url: "https://example.com/docs",
      selection: "the words",
      text: "Hello",
      truncated: true,
      links: [{ text: "Next", href: "https://example.com/next" }],
    };
    const { api, calls } = standIn(() => reading);
    const read = toolOf(pageTools(scopeOf(), api, APP), "read_page");
    const said = await read.run({ max_chars: 5 }, never);
    expect(calls[0]).toMatchObject({
      tabId: BOUND,
      name: "readPage",
      args: [[APP], 1_000, 100],
    });
    expect(said).toContain("Title: Docs");
    expect(said).toContain("Selected: the words");
    expect(said).toContain("- Next: https://example.com/next");
    expect(said).toContain("The page has more text");
    await read.run({ max_chars: 10_000_000 }, never);
    expect(calls[1]?.args[1]).toBe(READ_MAX_CHARS);
  });

  test("video_transcript reads the stretch asked for, says where it came from, and says so when there is none", async () => {
    const reading = {
      title: "A talk",
      url: "https://example.com/talk",
      duration: 3_725,
      at: 65,
      source: "YouTube's transcript",
      lines: ["[1:02] We begin.", "[1:10] Then the middle."],
      total: 120,
      truncated: true,
    };
    const { api, calls } = standIn(() => reading);
    const transcript = toolOf(pageTools(scopeOf(), api, APP), "video_transcript");
    const said = await transcript.run({ from_seconds: 60, to_seconds: 90 }, never);
    expect(calls[0]).toMatchObject({
      tabId: BOUND,
      name: "videoTranscript",
      args: [[APP], 60, 90, 30_000],
    });
    expect(said).toContain("(video 1:02:05 long, the person at 1:05)");
    expect(said).toContain(
      "Transcript (YouTube's transcript), 2 of 120 lines:\n[1:02] We begin.\n[1:10] Then the middle.",
    );
    expect(said).toContain("The range has more");
    await transcript.run({ max_chars: 10_000_000 }, never);
    expect(calls[1]?.args).toEqual([[APP], null, null, TRANSCRIPT_MAX_CHARS]);

    const none = standIn(() => ({ ...reading, source: "", lines: [], total: 0, truncated: false }));
    expect(
      await toolOf(pageTools(scopeOf(), none.api, APP), "video_transcript").run({}, never),
    ).toContain("No transcript could be read here");
    const outside = standIn(() => ({ ...reading, lines: [], truncated: false }));
    expect(
      await toolOf(pageTools(scopeOf(), outside.api, APP), "video_transcript").run(
        { from_seconds: 9_000 },
        never,
      ),
    ).toContain("has none in that range");
  });

  test("what the page refuses comes back as the call's error", async () => {
    const { api } = standIn(() => ({ error: 'Nothing on the page matches "#go".' }));
    await expect(
      toolOf(pageTools(scopeOf(), api, APP), "click").run({ selector: "#go" }, never),
    ).rejects.toThrow('Nothing on the page matches "#go".');
  });

  test("screenshot photographs the tab itself, by its id, when it is in front, and refuses one that is not", async () => {
    const { api, tabs, captured } = standIn();
    const shot = (await toolOf(pageTools(scopeOf([42]), api, APP), "screenshot").run(
      {},
      never,
    )) as EmbedToolResult;
    expect(shot.content).toEqual([{ type: "image", data: "AAAA", mimeType: "image/png" }]);
    expect(captured).toEqual([BOUND]);
    tabs.set(42, { id: 42, windowId: 1, active: false });
    await expect(
      toolOf(pageTools(scopeOf([42]), api, APP), "screenshot").run({ tab: 42 }, never),
    ).rejects.toThrow("not in front");
    expect(captured).toEqual([BOUND]);
  });

  test("screenshot refuses a page that says it is omp app's, at any address; one extensions cannot enter is photographed", async () => {
    const marked = standIn((call) => {
      if (call.name === "refuseApp") throw new Error(OFF_LIMITS);
      return { done: "ok" };
    });
    await expect(
      toolOf(pageTools(scopeOf(), marked.api, APP), "screenshot").run({}, never),
    ).rejects.toThrow(OFF_LIMITS);
    expect(marked.captured).toEqual([]);
    expect(marked.calls.at(-1)).toMatchObject({ tabId: BOUND, name: "refuseApp", args: [[APP]] });

    const closed = standIn(() => {
      throw new Error(
        "This browser does not let extensions into this page (its own pages and its add-ons store).",
      );
    });
    await toolOf(pageTools(scopeOf(), closed.api, APP), "screenshot").run({}, never);
    expect(closed.captured).toEqual([BOUND]);
  });

  test("navigate goes to web addresses only, and says what loaded", async () => {
    const { api } = standIn();
    const navigate = toolOf(pageTools(scopeOf(), api, APP), "navigate");
    await expect(navigate.run({ url: "javascript:alert(1)" }, never)).rejects.toThrow(
      "Only http and https",
    );
    expect(await navigate.run({ url: "https://example.com/next" }, never)).toBe(
      "Loaded “Next” at https://example.com/next.",
    );
  });

  test("wait_for_text waits until the page shows the text, and gives up at its limit", async () => {
    let checks = 0;
    const shows = standIn(() => ++checks >= 3);
    expect(
      await toolOf(pageTools(scopeOf(), shows.api, APP), "wait_for_text").run(
        { text: "Done" },
        never,
      ),
    ).toBe("The page shows “Done”.");
    expect(checks).toBe(3);
    const never_shows = standIn(() => false);
    await expect(
      toolOf(pageTools(scopeOf(), never_shows.api, APP), "wait_for_text").run(
        { text: "Done", timeout_ms: 1_000 },
        never,
      ),
    ).rejects.toThrow("did not show “Done” within 1 second.");
  });

  test("omp app's own pages: the tools neither go there nor photograph a tab showing one", async () => {
    const { api, opened, tabs } = standIn();
    const tools = pageTools(scopeOf(), api, APP);
    await expect(
      toolOf(tools, "navigate").run({ url: `${APP}/chat/1?approve=1` }, never),
    ).rejects.toThrow(OFF_LIMITS);
    await expect(toolOf(tools, "open_tab").run({ url: `${APP}/` }, never)).rejects.toThrow(
      OFF_LIMITS,
    );
    expect(opened).toEqual([]);
    // Another port is another site.
    expect(
      await toolOf(tools, "navigate").run({ url: "https://omp.example.com:8443/" }, never),
    ).toBe("Loaded “Next” at https://omp.example.com:8443/.");
    tabs.set(BOUND, {
      id: BOUND,
      windowId: 1,
      active: true,
      status: "complete",
      url: `${APP}/settings`,
    });
    await expect(toolOf(tools, "screenshot").run({}, never)).rejects.toThrow(OFF_LIMITS);
  });

  test("an app on this computer is off limits at each of its loopback names; another port is another site", async () => {
    const local = "http://127.0.0.1:4317";
    expect(appOrigins(local)).toEqual([
      "http://localhost:4317",
      "http://127.0.0.1:4317",
      "http://[::1]:4317",
    ]);
    expect(appOrigins(`${APP}/settings`)).toEqual([APP]);
    const { api, opened, calls, tabs } = standIn();
    const tools = pageTools(scopeOf(), api, local);
    for (const url of ["http://localhost:4317/", "http://[::1]:4317/chat/1"])
      await expect(toolOf(tools, "open_tab").run({ url }, never)).rejects.toThrow(OFF_LIMITS);
    expect(opened).toEqual([]);
    expect(await toolOf(tools, "navigate").run({ url: "http://localhost:5173/" }, never)).toBe(
      "Loaded “Next” at http://localhost:5173/.",
    );
    // The page itself refuses at each name, a tab that went there a moment before too.
    await toolOf(tools, "scroll").run({ to: "top" }, never);
    expect(calls.at(-1)?.args[0]).toEqual(appOrigins(local));
    tabs.set(BOUND, {
      id: BOUND,
      windowId: 1,
      active: true,
      status: "complete",
      url: "http://localhost:4317/settings",
    });
    await expect(toolOf(tools, "screenshot").run({}, never)).rejects.toThrow(OFF_LIMITS);
  });

  test("a page's refusal comes back in its own words, as Firefox clones it", () => {
    expect(scriptFailureText(new Error(OFF_LIMITS))).toBe(OFF_LIMITS);
    expect(scriptFailureText({ message: `Error: ${OFF_LIMITS}` })).toBe(OFF_LIMITS);
    expect(scriptFailureText(new Error("Missing host permission for the tab"))).toContain(
      "This browser does not let extensions into this page",
    );
    expect(scriptFailureText({ message: "the tab closed" })).toBe(
      "The page could not be reached: the tab closed",
    );
  });
});
