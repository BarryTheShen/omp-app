/**
 * The screens the desktop app is held against the web app on, and how a person gets to each: one list for both, done in the
 * desktop app by `places*.test.ts` and in the web app by `../web/places.spec.ts` (where it runs as `zz-screens.ts`). Both
 * have the same accessible names, so a step names what it presses. It checks nothing itself (`compare.ts` does).
 */
export interface Where {
  /** Which part of the window: the chat list, the side panel, the buttons beside it, all between them, its message box. */
  readonly in?: "list" | "panel" | "rail" | "main" | "box";
  /** Of several, this one from the top (0 the first; -1 the last). */
  readonly at?: number;
  readonly within?: number;
}
type Name = string | RegExp;
export interface Hand {
  press(name: Name, where?: Where): Promise<void>;
  hover(name: Name, where?: Where): Promise<void>;
  sees(name: Name, where?: Where): Promise<void>;
  gone(name: Name, where?: Where): Promise<void>;
  there(name: Name, where?: Where): Promise<boolean>;
  /** Of the words on screen, what `pattern` finds. */
  read(pattern: RegExp): Promise<string>;
  key(...keys: string[]): Promise<void>;
  type(words: string): Promise<void>;
  /** A new chat in the window in front, ready to be written in. */
  newChat(): Promise<void>;
  /** Writes in the chat in front and sends it. */
  say(words: string): Promise<void>;
  rest(ms: number): Promise<void>;
  /** Scrolls the page in the middle of the window down by some 300 px. */
  down(): Promise<void>;
  /** Keeps what the window shows as the screen `name`. */
  tell(name: string): Promise<void>;
  missed(name: string, why: string): void;
}

export const FILES = {
  "README.md": "# Read me\n\nWords to read.\n",
  "src/main.ts": "export {};\n",
};
/** What the threads' and files' screens show beside those. */
export const MORE_FILES = {
  ...FILES,
  "docs/plan.md":
    "# The plan\n\nThe first step, with a **strong** word and `code`.\n\n- one\n- two\n\n## Next\n\n1. Build it\n2. Use it\n\n| Part | State |\n|---|---|\n| Tool | done |\n| Fixes | open |\n",
  "docs/notes.txt": "plain words\nin two lines\n",
  "src/server.ts":
    "import { serve } from \"bun\";\n\n// Answers everyone.\nexport const port = 4200;\nserve({ port, fetch: () => new Response(\"pong\") });\n",
};
export const THREAD = "A thread to read";
export const LONG_TURN = 120;

type Steps = (hand: Hand) => Promise<void>;
/** One screen: how to get there, and back. A step that fails is told, and the next screen is gone to. */
async function screen(hand: Hand, name: string, go: Steps, back?: Steps): Promise<void> {
  try {
    await go(hand);
    await hand.tell(name);
  } catch (failure) {
    hand.missed(name, String(failure).split("\n")[0] ?? "");
  }
  try {
    await back?.(hand);
  } catch (failure) {
    hand.missed(`${name} (back)`, String(failure).split("\n")[0] ?? "");
    await hand.key("Escape");
    await hand.key("Escape");
  }
}
const escape: Steps = (hand) => hand.key("Escape");

export const PANELS: readonly (readonly [string, RegExp])[] = [
  ["Usage", /Your accounts|This chat/],
  ["Agents", /agents? in this chat|Agents|Open a chat/],
  ["Progress", /Goal|Open a chat/],
  ["Jobs", /jobs|Open a chat/],
  ["Workbench", /thread|Open a chat/i],
  ["Questions", /question|Open a chat/i],
  ["Files", /README\.md/],
  ["Ports", /./],
  ["Browser", /./],
  ["Agent access", /./],
];
const panel = (name: string): RegExp => new RegExp(`^${name}(?:,|$)`);
async function panels(hand: Hand, name: (panel: string) => string): Promise<void> {
  for (const [each, words] of PANELS)
    await screen(
      hand,
      name(each),
      async () => {
        await hand.press(panel(each), { in: "rail" });
        await hand.sees(words, { in: "panel", within: 20_000 });
      },
      () => hand.press(panel(each), { in: "rail" }),
    );
}

export const SETTINGS = [
  "Appearance",
  "Model",
  "Interaction",
  "Context",
  "Memory",
  "Files",
  "Shell",
  "Tools",
  "Tasks",
  "Providers",
] as const;
const openSettings: Steps = async (hand) => {
  await hand.press("Settings", { in: "list", at: -1 });
  await hand.sees(/^This server runs/, { within: 20_000 });
};
const settingsTab = (tab: string): Steps => (hand) => hand.press(panel(tab), { in: "main", at: 0 });

const TABS = ["Workbench", "Chats", "Tasks", "Usage", "Statistics", "Speed", "To do"] as const;
const openDashboard: Steps = async (hand) => {
  await hand.key("ctrl+shift+d");
  await hand.sees("Chats running", { within: 60_000 });
};
const dashboardTab = (tab: string): Steps => (hand) =>
  hand.press(new RegExp(`^${tab}`), { in: "main", at: 0 });
const closeWindow: Steps = (hand) => hand.key("ctrl+shift+w");

/** A chat with a thread, and what the update card says put away. */
async function furnish(hand: Hand): Promise<void> {
  await screen(hand, "first screen", (each) => each.rest(500));
  await hand.newChat();
  await screen(hand, "a new chat", (each) => each.rest(500));
  await hand.say("hello");
  await hand.sees("pong", { within: 60_000 });
  if (await hand.there("Later", { in: "list" })) await hand.press("Later", { in: "list" });
}
async function firstThread(hand: Hand): Promise<void> {
  await hand.press(panel("Workbench"), { in: "rail" });
  await hand.press("Message the Workbench", { in: "panel" });
  await hand.type(THREAD);
  await hand.key("Return");
  await hand.sees("Write in the thread", { in: "panel", within: 30_000 });
  await hand.rest(2_000);
}

/** Every panel, menu, page of the settings and part of the dashboard. */
export async function opened(hand: Hand): Promise<void> {
  await furnish(hand);
  await screen(
    hand,
    "a thread open",
    () => firstThread(hand),
    async () => {
      await hand.press("Threads", { in: "panel", at: 0 });
      await hand.press(panel("Workbench"), { in: "rail" });
    },
  );
  await screen(hand, "the chat", (each) => each.rest(500));
  await panels(hand, (name) => `${name} panel`);
  await screen(hand, "Model menu", (each) => each.press(/Fake Model/, { in: "box", at: 0 }), escape);
  await screen(hand, "Thinking menu", (each) => each.press(/^Thinking/, { in: "box" }), escape);
  for (const [name, mark, words] of [
    ["Commands menu (/)", "/", /^\/security/],
    ["Files menu (@)", "@", /README\.md/],
  ] as const)
    await screen(
      hand,
      name,
      async () => {
        await hand.press("Message", { in: "main", at: -1 });
        await hand.type(mark);
        await hand.sees(words, { in: "main", within: 20_000 });
      },
      () => hand.key("Escape", "BackSpace"),
    );
  await screen(hand, "Palette", (each) => each.key("ctrl+k"), escape);
  await screen(
    hand,
    "Palette, searched",
    async () => {
      await hand.key("ctrl+k");
      await hand.rest(300);
      await hand.type("set");
    },
    () => hand.key("Escape", "Escape"),
  );
  await screen(hand, "Folder menu", (each) => each.press(/^Folder: /, { in: "list" }), escape);
  await screen(hand, "Inbox", (each) => each.press(/^Inbox/, { in: "list" }), escape);
  await screen(hand, "What's new", (each) => each.press(/^What's new/, { in: "list", at: -1 }), escape);
  await screen(hand, "Settings", openSettings, escape);
  for (const tab of SETTINGS)
    await screen(
      hand,
      `Settings, ${tab}`,
      async () => {
        await openSettings(hand);
        await settingsTab(tab)(hand);
        await hand.rest(tab === "Providers" || tab === "Tools" ? 3_000 : 800);
      },
      escape,
    );
  await screen(
    hand,
    "Dashboard, Overview",
    async () => {
      await openDashboard(hand);
      // The first look has omp read every chat: its numbers are waited for where they stand.
      await dashboardTab("Statistics")(hand);
      await hand.sees("Read from the cache", { within: 60_000 });
      await dashboardTab("Overview")(hand);
    },
    closeWindow,
  );
  for (const tab of TABS)
    await screen(
      hand,
      `Dashboard tab, ${tab}`,
      async () => {
        await openDashboard(hand);
        await dashboardTab(tab)(hand);
        await hand.rest(2_500);
      },
      closeWindow,
    );
}

const row = (hand: Hand, name: Name): Promise<void> => hand.hover(name, { in: "list", at: -1 });
const menuOf = async (hand: Hand, name: Name): Promise<void> => {
  await row(hand, name);
  await hand.press("More", { in: "list" });
  await hand.sees("Rename");
};

/** The chat list's menus and dialogs, windows beside each other, and what the empty ones show. */
export async function lists(hand: Hand): Promise<void> {
  await furnish(hand);
  const chat = "Seeded chat 30";
  await screen(hand, "A chat's row menu", () => menuOf(hand, chat), escape);
  await screen(
    hand,
    "A chat being renamed",
    async () => {
      await menuOf(hand, chat);
      await hand.press("Rename");
    },
    escape,
  );
  await screen(
    hand,
    "Dialog, delete a chat",
    async () => {
      await menuOf(hand, chat);
      await hand.press("Delete…");
      await hand.sees("Delete this chat?");
    },
    (each) => each.press("Cancel"),
  );
  await screen(
    hand,
    "A pinned chat",
    async () => {
      await row(hand, chat);
      await hand.press("Pin", { in: "list" });
      await hand.sees("Pinned", { in: "list" });
    },
    async () => {
      await hand.hover(chat, { in: "list", at: 0 });
      await hand.press("Unpin", { in: "list" });
    },
  );
  for (const [name, words] of [
    ["Chats, searched", "Seeded chat 2"],
    ["Chats, searched for nothing", "no such chat"],
  ] as const)
    await screen(
      hand,
      name,
      async () => {
        await hand.press("Search chats", { in: "list" });
        await hand.type(words);
        await hand.rest(1_500);
      },
      () => hand.key("ctrl+a", "BackSpace"),
    );
  await screen(hand, "The keys", (each) => each.key("ctrl+slash"), escape);
  await screen(hand, "The chat list hidden", (each) => each.key("ctrl+b"), (each) => each.key("ctrl+b"));
  await screen(
    hand,
    "Dialog, open a folder",
    async () => {
      await hand.press(/^Folder: /, { in: "list" });
      await hand.press("Open a folder…");
    },
    escape,
  );
  await screen(
    hand,
    "Model menu, searched",
    async () => {
      await hand.press(/Fake Model/, { in: "box", at: 0 });
      await hand.rest(400);
      await hand.type("opus");
    },
    (each) => each.key("Escape", "Escape"),
  );
  await screen(
    hand,
    "Dialog, models",
    async () => {
      await hand.press(/Fake Model/, { in: "box", at: 0 });
      await hand.press("Roles and models…");
      await hand.rest(2_000);
    },
    escape,
  );
  await screen(
    hand,
    "Dialog, set a goal",
    async () => {
      await hand.press(panel("Progress"), { in: "rail" });
      await hand.press("Set a goal…", { in: "panel" });
    },
    async () => {
      await hand.key("Escape");
      await hand.press(panel("Progress"), { in: "rail" });
    },
  );
  await screen(
    hand,
    "Settings, searched",
    async () => {
      await openSettings(hand);
      await hand.press("Search settings");
      await hand.type("thinking");
      await hand.rest(800);
    },
    (each) => each.key("Escape", "Escape"),
  );
  await screen(
    hand,
    "Settings, this folder",
    async () => {
      await openSettings(hand);
      await settingsTab("Interaction")(hand);
      await hand.press("This folder");
      await hand.rest(800);
    },
    escape,
  );
  for (const [name, tab, press, sees] of [
    ["Dialog, set up", null, /^Set up$/, null],
    ["Dialog, an MCP server", "Tools", "Add a server", null],
    ["Dialog, a secret", "Providers", "Add a secret", null],
    ["Dialog, search engines", "Providers", "Search engines…", null],
  ] as const)
    await screen(
      hand,
      name,
      async () => {
        await openSettings(hand);
        if (tab !== null) {
          await settingsTab(tab)(hand);
          await hand.rest(2_000);
        }
        await hand.press(press, { at: -1 });
        if (sees !== null) await hand.sees(sees);
        await hand.rest(800);
      },
      async () => {
        await hand.key("Escape");
        await hand.rest(300);
        await hand.key("Escape");
      },
    );
  await screen(
    hand,
    "Dashboard, a to-do",
    async () => {
      await openDashboard(hand);
      await dashboardTab("To do")(hand);
      await hand.press("New to-do");
      await hand.type("Buy the tickets");
      await hand.key("Return");
      await hand.sees("Done: Buy the tickets");
    },
    closeWindow,
  );
  await screen(
    hand,
    "Dashboard, a to-do being edited",
    async () => {
      await openDashboard(hand);
      await dashboardTab("To do")(hand);
      await hand.hover("Buy the tickets", { in: "main" });
      await hand.press("Edit Buy the tickets");
    },
    async () => {
      await hand.press("Cancel", { in: "main", at: 0 });
      await closeWindow(hand);
    },
  );
  await screen(
    hand,
    "Dashboard, a new task",
    async () => {
      await openDashboard(hand);
      await dashboardTab("Tasks")(hand);
      await hand.press("New task", { in: "main", at: 0 });
    },
    async () => {
      await hand.press("Cancel", { in: "main", at: 0 });
      await closeWindow(hand);
    },
  );
  await screen(hand, "Dashboard, a task for a time", async () => {
    await openDashboard(hand);
    await dashboardTab("Tasks")(hand);
    await hand.press("New task", { in: "main", at: 0 });
    // The form has room for more of it once its part of the page is at the top.
    await dashboardTab("Tasks")(hand);
    await hand.press("Message", { in: "main", at: 0 });
    await hand.type("Tidy the desk");
    await hand.press("At a time", { in: "main" });
    await hand.rest(300);
  });
  await screen(
    hand,
    "Dashboard, a task that waits",
    async () => {
      await hand.down();
      await hand.press("Queue it");
      await hand.rest(300);
      await dashboardTab("Tasks")(hand);
      await hand.sees("Send now");
      await hand.rest(500);
    },
    async () => {
      await hand.press("Remove task");
      await hand.gone("Send now");
      await closeWindow(hand);
    },
  );
  await screen(
    hand,
    "Two windows, one empty",
    async () => {
      await hand.key("ctrl+shift+o");
      await hand.sees(/^Start a new chat, or open one/);
    },
  );
  await screen(hand, "Two chats side by side", async () => {
    await hand.press(chat, { in: "list", at: -1 });
    await hand.sees(chat, { in: "main" });
    await hand.rest(1_500);
  });
  await screen(
    hand,
    "Two chats and a panel",
    async () => {
      await hand.press(panel("Usage"), { in: "rail" });
      await hand.rest(800);
    },
    async () => {
      await hand.press(panel("Usage"), { in: "rail" });
      await closeWindow(hand);
    },
  );
  await screen(hand, "An empty workspace", async () => {
    await hand.key("ctrl+t");
    await hand.sees(/^Start a new chat, or open one/);
  });
  await panels(hand, (name) => `Nothing open, ${name} panel`);
  await hand.newChat();
  await panels(hand, (name) => `A new chat, ${name} panel`);
}

/** What a chat can look like: replies of every kind, and what omp does or waits for. */
export async function chats(hand: Hand): Promise<void> {
  await furnish(hand);
  await screen(hand, "A long chat", async () => {
    await hand.press("Run the long job", { in: "list", at: -1 });
    await hand.sees(/steps are done/, { within: 40_000 });
    await hand.sees("Fake Model", { within: 20_000 });
    await hand.rest(1_000);
  });
  for (const reply of [
    "table_probe",
    "stream_code",
    "math_shapes",
    "stream_math",
    "file_links",
    "visual_answers",
    "run_bash",
    "run_failing_bash",
    "make_todos",
    "ask_user",
    "provider_failure_long",
    "auth_probe",
    "plan_propose",
  ]) {
    await hand.newChat();
    await screen(hand, `Reply, ${reply}`, async () => {
      await hand.say(reply);
      await hand.rest(8_000);
    });
  }
  await hand.newChat();
  await screen(hand, "A message pointed at", async () => {
    await hand.say("words of my own");
    await hand.sees("pong", { within: 40_000, in: "main" });
    await hand.hover("words of my own", { in: "main" });
  });
  await screen(
    hand,
    "A step opened",
    async () => {
      await hand.newChat();
      await hand.say("run_bash");
      await hand.sees(/^tool said/, { within: 40_000 });
      await hand.rest(500);
      await hand.key("alt+o");
    },
    (each) => each.key("alt+o"),
  );
  await screen(hand, "To-dos opened", async () => {
    await hand.newChat();
    await hand.say("make_todos");
    await hand.sees(/^0\/2/, { within: 40_000 });
    await hand.rest(1_500);
    await hand.press(/^0\/2|^To-dos|^Todos/, { in: "main", at: -1 });
  }, escape);
  await screen(hand, "A goal", async () => {
    await hand.newChat();
    await hand.say("/goal reach the end");
    await hand.rest(6_000);
  });
  await screen(hand, "omp at work", async () => {
    await hand.newChat();
    await hand.say("stream_steady");
    await hand.sees("Stop", { within: 40_000 });
    await hand.say("words for later");
    await hand.rest(1_000);
  });
  await screen(hand, "A paused chat", async () => {
    await hand.say("/pause ");
    await hand.sees("Resume", { within: 20_000 });
  }, async () => {
    await hand.press("Resume", { at: -1 });
    await hand.press("Stop", { at: -1 });
    await hand.gone("Stop", { within: 60_000 });
    await hand.press("Message", { in: "main", at: -1 });
    await hand.key("ctrl+a", "BackSpace");
  });
  await screen(
    hand,
    "Questions panel, asked",
    async () => {
      await hand.newChat();
      await hand.say("hello");
      await hand.sees("pong", { within: 40_000 });
      await hand.say("/btw what is this for");
      await hand.sees("pong", { in: "panel", within: 40_000 });
      await hand.rest(1_000);
    },
    (each) => each.press(panel("Questions"), { in: "rail" }),
  );
  await screen(
    hand,
    "Agents panel, one done",
    async () => {
      await hand.newChat();
      await hand.say("spawn_subagent");
      await hand.rest(10_000);
      await hand.press(panel("Agents"), { in: "rail" });
      await hand.rest(1_000);
    },
    (each) => each.press(panel("Agents"), { in: "rail" }),
  );
  await screen(
    hand,
    "Jobs panel, one running",
    async () => {
      await hand.newChat();
      await hand.say("run_background_job");
      await hand.rest(6_000);
      await hand.press(panel("Jobs"), { in: "rail" });
      await hand.rest(1_000);
    },
    (each) => each.press(panel("Jobs"), { in: "rail" }),
  );
}

const lines = (count: number, of: string): string =>
  Array.from({ length: count }, (_, at) => `Line ${at + 1} of ${of}.`).join("\n\n");
const REPORT = [
  "What was found, with a **strong** word, `code` and a [page](https://example.com/).",
  "",
  "## Causes",
  "",
  "- the first cause\n- the second one, whose words go on for so long that they do not fit on one line of the panel",
  "",
  "| Part | Before | After |\n|---|---|---|\n| Start | 4 s | 1 s |\n| List | 2 s | 0.2 s |",
  "",
  "```ts\nexport const answer = 42;\n```",
].join("\n");

/** Threads and files. */
export async function threads(hand: Hand): Promise<void> {
  await furnish(hand);
  let calls = 0;
  const tool = async (name: string, args: object): Promise<void> => {
    calls += 1;
    await hand.say(`call_tool ${name} ${JSON.stringify(args)}`);
    await hand.rest(6_000);
  };
  const open = async (title: string, kind: string, text: string): Promise<string> => {
    await hand.newChat();
    await tool("thread_open", { title, kind, text });
    return hand.read(/Opened thread ([a-z0-9]+)/);
  };
  const list: Steps = async () => {
    if (await hand.there("Threads", { in: "panel" })) await hand.press("Threads", { in: "panel", at: 0 });
    await hand.sees("Message the Workbench", { in: "panel" });
  };
  let asking = "";
  await screen(
    hand,
    "Workbench panel, a thread waits",
    async () => {
      asking = await open("Slow new chat", "bug", REPORT);
      await tool("thread_ask", {
        id: asking,
        questions: [
          {
            id: "order",
            type: "decide",
            header: "Order",
            question: "Build it before or after?",
            context: "It is **half built**: the other half takes a day.",
            options: [
              { label: "Before", description: "It comes with the next release" },
              { label: "After" },
            ],
            recommended: 1,
          },
          { id: "change", type: "tell", question: "Anything to change?" },
        ],
      });
      await hand.press(panel("Workbench"), { in: "rail" });
      await hand.sees(/^Slow new chat/, { in: "panel" });
    },
  );
  await screen(hand, "A thread that asks", async () => {
    await hand.press(/^Slow new chat/, { in: "panel", at: 0 });
    await hand.sees("Write in the thread", { in: "panel" });
    await hand.rest(1_000);
  }, list);
  await screen(hand, "A new thread's form", (each) => each.press("New thread", { in: "panel", at: 0 }), (each) => each.press("Cancel", { in: "panel" }));
  await screen(hand, "Threads' filter", (each) => each.press("Filter", { in: "panel" }), escape);
  await screen(hand, "A thread's kinds", async () => {
    await hand.hover(/^Slow new chat/, { in: "panel", at: 0 });
    await hand.press(/^Kind of Slow new chat|^Kind: /, { in: "panel" });
  }, escape);
  await screen(hand, "A long thread", async () => {
    await tool("thread_update", { id: asking, text: lines(30, "what to know") });
    await tool("thread_update", { id: asking, text: REPORT });
    await hand.press(/^Slow new chat/, { in: "panel", at: 0 });
    await hand.sees("Write in the thread", { in: "panel" });
    await hand.rest(2_000);
  });
  await list(hand).catch(() => undefined);
  await hand.press(panel("Workbench"), { in: "rail" });
  for (const tab of ["Overview", "Workbench"])
    await screen(
      hand,
      `Dashboard, ${tab} with a question`,
      async () => {
        await openDashboard(hand);
        if (tab !== "Overview") await dashboardTab(tab)(hand);
        await hand.rest(2_000);
      },
      closeWindow,
    );

  await hand.press(panel("Files"), { in: "rail" });
  await screen(hand, "Files panel, a folder open", async () => {
    await hand.press("docs", { in: "panel" });
    await hand.sees("plan.md", { in: "panel" });
  });
  await screen(hand, "A file's menu", async () => {
    await hand.hover("plan.md", { in: "panel" });
    await hand.press("More for plan.md", { in: "panel" });
  }, escape);
  await screen(hand, "A new file's name", (each) => each.press("New file", { in: "panel", at: 0 }), escape);
  await screen(hand, "A file open", async () => {
    await hand.press("plan.md", { in: "panel" });
    await hand.sees(/^The first step/, { in: "panel" });
  });
  await screen(hand, "A file's source", (each) => each.press("Source", { in: "panel" }));
  await screen(hand, "A file being edited", async () => {
    await hand.press("Edit", { in: "panel" });
    await hand.rest(1_000);
  }, async () => {
    await hand.press("Close the file", { in: "panel" });
  });
  await screen(hand, "A code file open", async () => {
    await hand.press("src", { in: "panel" });
    await hand.press("server.ts", { in: "panel" });
    await hand.rest(1_500);
  });
  await screen(hand, "A file's window", async () => {
    await hand.press("Open as tab", { in: "panel" });
    await hand.rest(2_000);
  });
}
