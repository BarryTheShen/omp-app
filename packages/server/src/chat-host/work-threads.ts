/**
 * Workbench's tools in every chat, with a page open or not: `thread_open`, `thread_read`, `thread_update`, `thread_ask`,
 * `thread_state` and `thread_link`. The threads are the server's; each tool passes the agent's call on as an
 * `app.threads` request, saying which tool and whether the chat's own agent or a subagent made it (subagents only read),
 * and gives the agent the server's answer.
 */
import type { TSchema } from "@oh-my-pi/pi-ai";
import type { ToolDefinition } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import type {
  ThreadToolSpec as ThreadToolSpecWire,
  WorkThreadTool,
} from "@omp-app/contracts/chat-host";
import { appToolDefinition, askServer } from "./tool-definition";
import type { HostRequests } from "./ui-context";

const ID = { type: "string", description: "The thread's id" } as const;
/** A thread's tags (#146), the whole set: what the user finds threads by in Workbench's search (`tag:ios`). */
const TAGS = {
  type: "array",
  items: { type: "string" },
  maxItems: 12,
  description:
    "The thread's tags, the whole set (an empty list takes them off): short lowercase words (letters and digits, then . - _), as the user would search for it, such as the area or the device (ios, workbench)",
} as const;
const PROGRESS = {
  type: "object",
  description:
    "How far the work is: done of total steps, with every step's name when you have them",
  properties: {
    done: { type: "integer", minimum: 0 },
    total: { type: "integer", minimum: 1 },
    steps: { type: "array", items: { type: "string" } },
  },
  required: ["done", "total"],
} as const;
const ETA = {
  type: "string",
  description:
    'When the user will have the result: "+90m", "+2h", "+3d", or an ISO time with its zone; "none" takes it off. Give one to every bug, feature and task that does not wait on the user, and a new one as soon as it moves: the app shows it on the thread in their own time zone, so they need not ask, and tells you when it passed',
} as const;

/** A reference to the user's own words under the agent's: it names where they stand, and the app looks them up (`authority/quotes.ts`). */
const quotes = (description: string) =>
  ({
    type: "array",
    maxItems: 5,
    description,
    items: {
      type: "object",
      properties: {
        thread: { type: "string" },
        entry: { type: "string", description: "The entry's id there (e12): one the user wrote" },
        chat: { type: "string", description: '"this", or another chat\'s id' },
        words: { type: "string", description: "A piece of their message there, word for word" },
      },
    },
  }) as const;
export const QUOTES = quotes(
  "Where the user said what you pass on or go by: { thread, entry } or { chat, words }. The app looks there and puts a small reference under your text, which shows their own words when pressed: do not copy them into your text. Your account of what they said counts as your word only, for another chat and for the user",
);
const QUOTES_TOO = quotes("References to the user's own words, as in thread_open");

interface ThreadToolSpec {
  readonly name: WorkThreadTool;
  readonly label: string;
  readonly description: string;
  readonly parameters: object;
  /** Only reads: a subagent may call it. */
  readonly reads?: true;
}

/** The tools as the agent sees them; the server checks every field. */
export const WORK_THREAD_TOOL_SPECS: readonly ThreadToolSpec[] = [
  {
    name: "thread_open",
    label: "Open a Workbench thread",
    description: [
      "Workbench (the app's place for the user's work, one thread per bug, feature or task) keeps what you do for the user where they follow it.",
      "Open a thread for each request that is real work, then post your updates, questions and results in it (thread_update, thread_ask, thread_state, thread_link); the chat gets one line with the thread's id.",
      "Keep Workbench tidy: read the list first (thread_read) and post in the thread that already holds the same work rather than opening a second; one thread per piece of work, so a message asking for several things gets a thread for each; close it (thread_state closed) once it is done.",
      'Pick the kind that fits: "bug", "feature" or "task" for real work, "question" for a quick question or a short answer. Leave a question thread open once you answered it: it closes by itself 15 minutes after your last entry, unless the user wrote since or something in it waits on them, so they can read the answer and follow up first. A thread the user opens from Workbench\'s box has no kind yet ("new") and the start of their message as its title: the first thing you do when you take it up, before your answer, is give it both, the fitting kind and a short name for what it is about as the user would say it (thread_update with kind and title), and rename it later if the work turns out to be something else. A name the user gave a thread themselves stays.',
      "Answers and messages the user writes in a thread reach you as a notice from the thread. Returns the id.",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description: "A few words: the bug or feature, as the user would name it",
        },
        kind: {
          type: "string",
          enum: ["bug", "feature", "task", "question"],
          description:
            "bug, feature, task: real work, open until done. question: a quick question or short answer; leave it open once answered, it closes by itself 15 minutes after your last entry unless the user wrote since",
        },
        text: {
          type: "string",
          description: "What it is about and what done looks like, in Markdown",
        },
        parent: {
          type: "string",
          description:
            "The thread this one is a sub-thread of (a piece of a bundled request); thread_split opens several at once",
        },
        eta: ETA,
        tags: TAGS,
        quotes: QUOTES,
        chat: {
          type: "string",
          description:
            "Another chat's id, to open the thread for that chat's agent (thread_read lists the chats): it owns the thread and is told at once; it stands in both chats' Workbench, and its updates, questions and close reach this chat as notices. Leave out for this chat's own work. A persistent agent names another persistent agent here, and a normal chat only once the user has named that chat to it with @ in the last seven days: it would wake one the user may have left long ago",
        },
        share_with: {
          type: "string",
          description:
            "Another chat's id, for work you do together: the thread is this chat's and stands in that chat's Workbench too; that chat is told at once, both of you post, ask and tick steps in it, and each hears what the other and the user write there. A persistent agent shares with other persistent agents, and with a normal chat only once the user has named it with @",
        },
        agent: {
          type: "string",
          description:
            "One of the user's agents (thread_read lists them), to give it this as a job: a fresh chat of the agent's does it in this thread, knowing nothing but the text; its updates, questions and close reach this chat as notices",
        },
        request: {
          type: "boolean",
          description:
            "True when omp-app itself lacks what the user wants (look in its guide first: omp-app guide <words>) or does it wrong: the thread goes to the chat that builds the app, and you are told once it is done. Something the app cannot do yet is a feature, which that chat builds only after the user's yes; a fault in what it has is a bug (kind bug), which needs no yes. Put what the user said in quotes, and in text what you checked and what done looks like",
        },
        same: {
          type: "string",
          description:
            "With request: the id of an open thread that asks for the same (thread_read), to join it with your text instead of opening another",
        },
      },
      required: ["title", "kind", "text"],
    },
  },
  {
    name: "thread_read",
    label: "Read Workbench threads",
    description:
      "Without an id: the threads, newest activity first, with their state (open or closed), owner and unanswered questions. With an id: that thread's whole timeline. Read a thread before you take it up.",
    parameters: {
      type: "object",
      properties: {
        id: ID,
        state: { type: "string", enum: ["open", "closed"] },
      },
    },
    reads: true,
  },
  {
    name: "thread_update",
    label: "Post a Workbench update",
    description:
      "Posts a progress update to a thread: what was done, what was found, what is next, in Markdown; with progress, the thread's bar moves. Post when a step is done, a check passes or fails, or something ships. When the work is finished, post the result and close the thread (thread_state). With kind, the thread becomes that kind, and with title it gets that name: a thread the user opened from the box has no kind yet (\"new\") and the start of their message as its title until you give it both, first thing, alone (without text) or with your first update. A long job (a build, tests, a release) can do this itself when it ends: on the app's computer, add `omp-app thread <id> --step <step name or number> [--text <words>] [--close]` to its command (`build.sh && omp-app thread <id> --step Build`), and the step is ticked or the thread closed as the job finishes, without you coming back. Something you need from the user never goes only into an update: ask it with thread_ask, or it does not show as waiting on them.",
    parameters: {
      type: "object",
      properties: {
        id: ID,
        text: { type: "string" },
        quotes: QUOTES_TOO,
        progress: PROGRESS,
        kind: {
          type: "string",
          enum: ["bug", "feature", "task", "question"],
          description:
            "What the thread is about, when it has no kind yet or the one it has does not fit",
        },
        title: {
          type: "string",
          description:
            "The thread's name: a few words for what it is about, as the user would say it (a name the user gave stays)",
        },
        eta: ETA,
        tags: TAGS,
        share_with: {
          type: "string",
          description: "Another chat's id: that chat works in the thread too (see thread_open)",
        },
        unshare: {
          type: "string",
          description:
            "A chat's id to take off a shared thread; this chat's own once it has no more part in it",
        },
      },
      required: ["id"],
    },
  },
  {
    name: "thread_ask",
    label: "Ask in a Workbench thread",
    description: [
      "Everything you need from the user is asked with this tool, in the thread of that work: an answer, a decision, an approval, or something only they can do (a test on their phone, a sign-in, a file from their computer). Only an ask shows as waiting on them and is counted; a need written in an update or in the chat is missed.",
      "Asks the user questions in a thread without waiting: they answer when they have time, and the answers reach this chat together as one notice from the thread (that to a question they put off, or have to do something for first, comes later by itself).",
      "Give options for multiple choice (the user can always write their own answer), or none for a written answer; put in context why you ask, what each choice changes and your pick.",
      'Say with each question\'s type what it needs of them: the app asks "decide" and "tell" one after another wherever they are, and keeps "do" in a list of its own for when they can do it. What you can do or look up yourself is no question.',
      'A feature that another chat asked this one for is built only after the user\'s yes to its plan: post the plan as one question of type "decide" with plan: true, alone in its ask, in context what they get, when they have it, what it does not do, and your pick. Until they said yes the thread takes no steps, commits or close; you are told what they said.',
      "Only the chat that owns the thread, or one that shares it, asks in it.",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        id: ID,
        quotes: QUOTES_TOO,
        questions: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Your id for the question, unique in this ask" },
              type: {
                type: "string",
                enum: ["decide", "tell", "do"],
                description:
                  'What it needs of the user. "decide": a choice, an opinion, an approval or a yes or no they can give from what you wrote. "tell": something only they know, which they can say at once. "do": they have to do something before they can answer (run a command, test on a device, sign in, plug something in, ask someone, look something up). A thing to do and a choice are two questions',
              },
              question: { type: "string" },
              header: { type: "string", description: "A short label" },
              context: {
                type: "string",
                description: "Markdown: why you ask, what each choice changes, your pick",
              },
              options: {
                type: "array",
                items: {
                  type: "object",
                  properties: { label: { type: "string" }, description: { type: "string" } },
                  required: ["label"],
                },
              },
              plan: {
                type: "boolean",
                description:
                  'This question is the plan of a feature another chat asked for. An option that lets you build begins with "Build it" (there may be several, with what sets each apart after it), the others with "Change it" or "Don\'t build it"; the app adds those of the three you leave out',
              },
              multi: { type: "boolean", description: "Several options may be picked" },
              recommended: {
                type: "number",
                description: "0-based index of the option you recommend",
              },
              after: {
                type: "string",
                description:
                  'For a choice that can be taken back and that the work should not stand still for: when it goes ahead with your recommended option if the user has not answered ("24h", "2d"; "1h" at least). The user sees the time and may have it wait for them; you are told when it goes ahead. Never for what cannot be undone, or touches money, accounts, their data or other people',
              },
              undo: {
                type: "string",
                description:
                  "With after, always: how the option is taken back once done, in a line",
              },
            },
            required: ["id", "type", "question"],
          },
        },
      },
      required: ["id", "questions"],
    },
  },
  {
    name: "thread_state",
    label: "Open or close a Workbench thread",
    description: [
      'A thread is "open" while there is work on it and "closed" once it is done or dropped, as a repository\'s issues.',
      "Close a thread as soon as its work is finished, dropped, or merged into another thread; reopen it if the work starts again. When the work ends with a job (a build, a release), let the job close it: `omp-app thread <id> --close` at the end of its command. A question thread is not closed when answered: it closes by itself 15 minutes after your last entry, unless the user wrote since.",
      "Leave only live work open: the user reads the open list as what is still going on. What waits on the user shows by itself from unanswered questions (thread_ask); there is no state for it.",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        id: ID,
        state: { type: "string", enum: ["open", "closed"] },
      },
      required: ["id", "state"],
    },
  },
  {
    name: "thread_resolve",
    label: "Resolve a Workbench thread's questions",
    description: [
      "Settles a thread's unanswered questions whose answer came from somewhere else: give the user's answer in their words, wherever they gave it (this chat, another chat or thread, or by doing it).",
      "With withdraw, takes back questions that no longer need an answer (a later step made them moot, the plan changed), with the reason as text; they show as withdrawn, not as answered by the user.",
      "Either way they stop waiting on the user. Answers they already gave in the thread but that were not sent yet come back in the result.",
      "Do it the moment it happens, and before you end a turn check your threads (thread_read) for questions already settled; never answer for them what they did not say.",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        id: ID,
        ask: {
          type: "string",
          description:
            "The ask's id (thread_ask returns it, thread_read shows it); without it, every ask of the thread with questions still open",
        },
        text: {
          type: "string",
          description:
            "The user's answer as they gave it, for every question it resolves; with withdraw, why the questions no longer need one",
        },
        quotes: QUOTES_TOO,
        withdraw: {
          type: "boolean",
          description: "Take the questions back instead of recording an answer",
        },
      },
      required: ["id", "text"],
    },
  },
  {
    name: "thread_link",
    label: "Link to a Workbench thread",
    description:
      "Links what a thread's work made or touched: a commit (sha), a GitHub issue or any page (url), a release (version), another chat (chat: its id), or another Workbench thread (thread: its id; it opens in that thread's Workbench). A thread's id written in a reply or a thread's text shows there as the thread's name and opens it too.",
    parameters: {
      type: "object",
      properties: {
        id: ID,
        kind: { type: "string", enum: ["commit", "issue", "release", "url", "chat", "thread"] },
        sha: { type: "string" },
        repo: { type: "string" },
        url: { type: "string" },
        title: { type: "string" },
        version: { type: "string" },
        chat: { type: "string" },
        thread: { type: "string" },
      },
      required: ["id", "kind"],
    },
  },
  {
    name: "thread_split",
    label: "Split a Workbench thread",
    description: [
      "Splits a thread that bundles several pieces of work into sub-threads under it, as a repository's sub-issues: one per piece, each with its own title and kind; the thread stays as their parent and says it was split.",
      "Use it when a thread (often one the user opened from Workbench's box) asks for several things; work and post in each sub-thread after. A sub-thread is split under its own parent (one level). Returns the sub-threads' ids.",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        id: ID,
        pieces: {
          type: "array",
          minItems: 2,
          maxItems: 8,
          items: {
            type: "object",
            properties: {
              title: {
                type: "string",
                description: "A few words: the piece, as the user would name it",
              },
              kind: { type: "string", enum: ["bug", "feature", "task", "question"] },
              text: {
                type: "string",
                description: "What this piece is, and what done looks like, in Markdown",
              },
              quotes: QUOTES_TOO,
            },
            required: ["title", "kind", "text"],
          },
        },
      },
      required: ["id", "pieces"],
    },
  },
];

/** A tool's spec as `set_thread_tools` carries it (#145): what the agent sees of the tool. */
export const threadToolWire = (spec: ThreadToolSpec): ThreadToolSpecWire => ({
  name: spec.name,
  label: spec.label,
  description: spec.description,
  parameters: spec.parameters as Record<string, unknown>,
});

/**
 * The tools, made before the session that holds them (omp's `customTools`); the chat's loop gives them the host's
 * requests to the server once there.
 */
export class WorkThreadTools {
  #requests: HostRequests | undefined;

  attach(requests: HostRequests): void {
    this.#requests = requests;
  }

  /**
   * Gives each tool the server's label, description and parameters for its name (#145), so a chat that runs on through
   * a server update takes up the update's thread options without a restart: omp reads a marked tool's fields at each
   * model call. `parameters` becomes a new object, never this one changed, as omp keeps a tool's wire schema by its
   * object. A tool this host does not have waits for its restart. Answers the names that changed.
   */
  apply(specs: readonly ThreadToolSpecWire[]): string[] {
    const changed: string[] = [];
    for (const spec of specs) {
      const tool = this.definitions.find((one) => one.name === spec.name);
      if (tool === undefined) continue;
      const same = JSON.stringify(spec.parameters) === JSON.stringify(tool.parameters);
      if (same && tool.label === spec.label && tool.description === spec.description) continue;
      Object.assign(tool, {
        label: spec.label,
        description: spec.description,
        parameters: same
          ? tool.parameters
          : (structuredClone(spec.parameters) as unknown as TSchema),
      });
      changed.push(spec.name);
    }
    return changed;
  }

  /** Typed as omp's `customTools` takes them, marked so omp calls them with the calling agent (`tool-definition.ts`). */
  readonly definitions: readonly ToolDefinition[] = WORK_THREAD_TOOL_SPECS.map((spec) =>
    appToolDefinition({
      name: spec.name,
      label: spec.label,
      description: spec.description,
      parameters: spec.parameters as unknown as TSchema,
      // They change the app's threads, never the computer: an approval would ask about nothing on the machine.
      approval: "read",
      // Shown to the agent with its own tools, not behind a tool search.
      loadMode: "essential",
      strict: false,
      execute: (_toolCallId, params, signal, _onUpdate, ctx) => {
        const agent = ctx.agent?.kind === "sub" ? "sub" : "main";
        const call = { tool: spec.name, agent, params } as const;
        return askServer(this.#requests, "app.threads", call, signal);
      },
    }),
  );
}
