import * as path from "node:path";

type Message = { role: string; content?: unknown };
type Request = {
  messages?: Message[];
  stream?: boolean;
  /** The tools the request offers (chat completions: `{ type, function: { name, description, parameters } }`). */
  tools?: readonly { function?: { name?: string }; name?: string }[];
};
/** One tool call an assistant message makes. */
type ToolCall = { tool: string; args: Record<string, unknown>; id?: string };
type Reply =
  | { text: string; thinking?: string; streamed?: boolean; begins?: number; streamFailure?: string }
  | (ToolCall & { thinking?: string })
  /**
   * `said`: words before the calls, in the same message. `streamed`: all of it in pieces, a little apart. `begins`: how
   * many ms the first piece comes after word that the message begins.
   */
  | {
      tools: readonly ToolCall[];
      thinking?: string;
      said?: string;
      streamed?: boolean;
      begins?: number;
    }
  | { failure: string }
  /** A retryable provider error for the retry-notice e2e. */
  | { retryableFailure: string }
  /** `auth_probe` makes the provider refuse the key with HTTP 401, as a real provider does for a bad key. */
  | { unauthorized: string }
  /** Refused in a provider's own words: what it answers with, headers and all. */
  | { refused: Refused };

/** `refuse_with <json>`: a refusal as a provider writes one, for what the app makes of it. */
interface Refused {
  readonly status: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body: unknown;
}

/** The calls a tool reply makes: one call, or several in one assistant message. */
function toolCallsOf(
  value: Exclude<
    Reply,
    | { text: string }
    | { failure: string }
    | { retryableFailure: string }
    | { unauthorized: string }
    | { refused: Refused }
  >,
): readonly ToolCall[] {
  return "tools" in value ? value.tools : [value];
}

/**
 * `long_loop` makes the model run this many bash steps in one turn before it answers, each taking `LOOP_STEP_SLEEP`
 * seconds: omp 18.18 runs sixty bare steps in about 2 s on the build server, too fast for a reader to scroll up while
 * they come in, which is what the scroll check of #2839 does.
 */
const LOOP_STEPS = 60;
const LOOP_STEP_SLEEP = 0.2;
/**
 * `like_real_work`: a turn that goes as a real model's do, each message with a thought, some words, its calls, or all
 * three, sent in pieces: a call alone, more calls with nothing said between them, two at once, one that prints much, one
 * that fails, one that prints and runs on. Each begins empty, for 10 ms the first and for 10 more each after it. What comes
 * and goes at the chat's end meanwhile is what a spec films.
 */
const REAL_WORK: readonly { thinking?: string; said?: string; commands: readonly string[] }[] = [
  {
    thinking: "The person wants the two files compared. I should look at what is there first.",
    said: "Let me look at the files first.",
    commands: ["ls /usr/bin | head -8; sleep 0.7"],
  },
  { thinking: "Now the second one.", commands: ["sleep 0.5; echo two"] },
  { commands: ["sleep 0.3; echo three"] },
  {
    said: "Both are there. The second one has a line too many, which I take out now; then I run the checks once more, as the first run stopped half way.",
    commands: ["sleep 0.9; seq 1 40"],
  },
  { thinking: "Two checks, side by side.", commands: ["sleep 0.5; echo a", "sleep 1.1; echo b"] },
  { said: "One check failed.", commands: ["sleep 0.3; echo no; exit 1"] },
  { thinking: "The path was wrong.", commands: ["sleep 0.6; echo mended"] },
  { said: "This one takes longer.", commands: ["echo started; sleep 2.8; seq 1 12"] },
  { said: "Once more, to be sure.", commands: ["sleep 0.4; echo good"] },
];
const REAL_WORK_ANSWER =
  "Both files are the same now.\n\n- The line too many is gone.\n- Every check passes.\n\nThe first run had stopped at a wrong path.";
const LONG_PROVIDER_ERROR = "The fake provider rejected this request. ".repeat(60);
/** `plan_propose`'s plan: its slug names the file (`local://fix-the-login-plan.md`) and is what it submits. */
const PLAN_SLUG = "fix-the-login";
const PLAN_TEXT = "# Fix the login\n\n1. Read the login form.\n2. Fix the password check.\n";

/** One question of an `ask` form: round marks (or tick boxes when `multi`), the option at `checked` ticked first. */
interface FormQuestion {
  readonly name: string;
  /** The fieldset's legend. */
  readonly title?: string;
  readonly question: string;
  readonly options: readonly string[];
  readonly multi?: boolean;
  readonly checked?: number;
}

/** omp's `ask` takes one HTML form (omp 18.18.3): a fieldset per question, each option's label its value. */
function askForm(questions: readonly FormQuestion[]): { readonly html: string } {
  const fieldset = (question: FormQuestion): string => {
    const type = question.multi === true ? "checkbox" : "radio";
    const options = question.options
      .map(
        (label, index) =>
          `<label><input type="${type}" name="${question.name}" value="${label}"${
            question.checked === index ? " checked" : ""
          }> ${label}</label>`,
      )
      .join("");
    const legend = question.title === undefined ? "" : `<legend>${question.title}</legend>`;
    return `<fieldset>${legend}<p>${question.question}</p>${options}</fieldset>`;
  };
  return { html: `<form>${questions.map(fieldset).join("")}</form>` };
}

/** What omp says between two messages when the day has changed: no order, and not the last thing the person wrote. */
const NEW_DAY =
  /^<system-reminder>\s*Today: [\d-]+; current working directory: [^\n]*\s*<\/system-reminder>$/;

function text(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) =>
      typeof part === "object" && part !== null && "text" in part
        ? String((part as { text: unknown }).text)
        : "",
    )
    .join("");
}

/** `spawn_steerable_subagent` starts a worker whose task says `nested_steer_child`. That worker keeps taking
 * one-second bash steps until a message that starts with `steer_probe:` reaches it, then yields. The task text
 * itself never contains `steer_probe:`, so a repeated task message cannot count as the steer. It gives up after
 * STEER_WAIT_STEPS steps on its own, so a run that never steers cannot hang the server: longer than the phone's check
 * takes on a slow runner from a worker's start to its Stop (over two minutes). */
const STEER_WAIT_STEPS = 300;

/** Whether omp offered this request its `yield` tool. A task subagent has none by default: `task.structured` is off
 * from omp 18.10.2 on (task/settings.ts:255-258, task/index.ts:781-782), so its final message is its result. */
function offersYield(request: Request): boolean {
  return (request.tools ?? []).some((tool) => (tool.function?.name ?? tool.name) === "yield");
}

/** A subagent's result: a `yield` call when the request offers the tool, else the final message as plain text. */
function finishSubagent(
  offers: boolean,
  summary: string,
  id: string | undefined,
  thinking: string,
): Reply {
  if (!offers) return { text: summary, thinking };
  return id === undefined
    ? { tool: "yield", args: { data: { summary } }, thinking }
    : { tool: "yield", args: { data: { summary } }, id, thinking };
}

function steerChildReply(messages: readonly Message[], offers: boolean): Reply | undefined {
  const start = messages.findIndex(
    (message) => message.role === "user" && text(message.content).includes("nested_steer_child"),
  );
  if (start < 0) return undefined;
  const after = messages.slice(start + 1);
  const steered = after.some(
    (message) => message.role === "user" && text(message.content).includes("steer_probe:"),
  );
  // Every yield gets an id of its own, as omp gives each call one. The default (`call_yield`) repeats, and a
  // transcript pairs a result with its call by id, so the later yields would read as unrecorded.
  if (steered)
    return finishSubagent(
      offers,
      "Steer received.",
      `call_yield_${messages.length}`,
      "The steer arrived, so I will submit.",
    );
  const steps = after.filter((message) => message.role === "tool").length;
  if (steps >= STEER_WAIT_STEPS)
    return finishSubagent(
      offers,
      "No steer arrived.",
      `call_yield_${messages.length}`,
      "No steer came in time.",
    );
  return {
    tool: "bash",
    args: { command: `sleep 1; echo steer-wait-${steps}` },
    id: `call_wait_${steps}`,
    thinking: "I am waiting for a steer.",
  };
}

/**
 * Whether a worker that waits for a steer got its last step back undone: a command refused (an agent's, with no wall and
 * nobody to ask) comes back at once, and 300 such steps were over in 19 seconds. The second it asked for passes here.
 */
function steerStepUndone(messages: readonly Message[] | undefined): boolean {
  const last = messages?.at(-1);
  return (
    last?.role === "tool" &&
    messages?.some(
      (message) => message.role === "user" && text(message.content).includes("nested_steer_child"),
    ) === true &&
    !text(last.content).includes("steer-wait-")
  );
}

/** `spawn_nested_probe` starts a worker whose task says `nested_parent_probe`. That worker starts one nested worker
 * (`nested_steer_child`, which keeps stepping until a steer arrives), then waits about 30 seconds in bash, so the
 * nested worker is still running while the probe steers or cancels it. */
function nestedParentReply(messages: readonly Message[]): Reply | undefined {
  const start = messages.findIndex(
    (message) => message.role === "user" && text(message.content).includes("nested_parent_probe"),
  );
  if (start < 0) return undefined;
  const steps = messages.slice(start + 1).filter((message) => message.role === "tool").length;
  if (steps === 0)
    return {
      tool: "task",
      args: {
        name: "NestedChild",
        agent: "task",
        task: "nested_steer_child: keep taking steps until a steer arrives from the parent, then yield.",
        solutionSpace: "one tiny task: wait for a steer and return a short summary",
      },
      id: `call_nested_child_${messages.length}`,
      thinking: "I should start one nested worker that waits for a steer.",
    };
  if (steps === 1)
    return {
      tool: "bash",
      args: { command: "sleep 30; echo nested-parent-waited" },
      id: `call_nested_wait_${messages.length}`,
      thinking: "I will wait while the nested worker runs.",
    };
  return { text: "Nested parent finished." };
}

/** How many characters one streamed piece carries, for a reply that is streamed in pieces. */
const STREAMED_PIECE_CHARACTERS = 12;
/** How long the server waits between two streamed pieces, short enough for several to coalesce. */
const STREAMED_PIECE_DELAY_MS = 40;
/** A fenced TypeScript block, streamed in pieces for the code-view e2e so the block grows while it is watched. */
/**
 * A reply with one of each figure the app draws (`stream_figures`, the new UI's `v2-figures` checks): a Mermaid
 * flowchart, a table with numbers (its chart), an SVG with only a viewBox, a ui card with a slider, and a ui card whose
 * program never ends. Streamed in pieces, so the spec can watch that no figure's source shows while it comes.
 */
export const FIGURES_REPLY = [
  "Here is how the release runs.",
  "",
  "```mermaid flowchart TD",
  "A[Build] --> B{Tests pass?}",
  "B -->|yes| C[Package]",
  "B -->|no| D[Fix]",
  "D --> A",
  "```",
  "",
  "| Model | Speed |",
  "|---|---|",
  "| Alpha | 12 ms |",
  "| Beta | 30 ms |",
  "| Gamma | 21 ms |",
  "",
  '```svg caption="Two boxes"',
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 120"><rect x="10" y="20" width="80" height="40" rx="6" fill="#2a5fe0"/><rect x="200" y="20" width="80" height="40" rx="6" fill="#137348"/><path d="M90 40 L200 40" stroke="#999" stroke-width="2" fill="none"/></svg>',
  "```",
  "",
  "```ui",
  "const [n, setN] = useState(4);",
  '<Card title="Cost calculator">',
  '  <Slider label="Machines" value={n} min={1} max={10} onChange={setN} />',
  '  <Stat label="Per month" value={`$${n * 40}`} />',
  '  <Steps items={["Order", "Install", "Run"]} current={1} />',
  "</Card>",
  "```",
  "",
  "```ui",
  '<Card title="Loop">',
  "  <Text>{(() => { while (true) {} })()}</Text>",
  "</Card>",
  "```",
  "",
  "That is every figure.",
].join("\n");

const STREAMED_CODE_REPLY = [
  "Here is the streamed block:",
  "",
  "```typescript",
  "export function sum(values: number[]): number {",
  "  let total = 0;",
  "  for (const value of values) {",
  "    total += value;",
  "  }",
  "  return total;",
  "}",
  "",
  "export const answer = sum([1, 2, 3]);",
  "```",
].join("\n");
/**
 * A fenced TypeScript block longer than the code view's short-block limit (2,048 characters), so it is coloured in the
 * background as it grows.
 */
const STREAMED_LONG_CODE_REPLY = [
  "Here is the long streamed block:",
  "",
  "```typescript",
  ...Array.from(
    { length: 48 },
    (_, index) => `export const value${index}: number = ${index} * 2; // step ${index}`,
  ),
  "```",
].join("\n");

/**
 * A reply that streams for about a minute: 240 lines of about eighty-eight characters, sent in pieces. A spec that queues
 * messages during a reply needs the turn to stay open on a loaded machine, where the reply of `stream_long_code` is too
 * short for that.
 */
const STREAMED_STEADY_REPLY = Array.from(
  { length: 240 },
  (_, index) =>
    `Steady line ${index}: the reply keeps streaming while the queue waits, so the turn stays open.`,
).join("\n");

/**
 * A reply that links to files of the chat's folder as a model writes them, one leaving the folder, and a page
 * (`apps/web/e2e/v2-file-links.spec.ts`, #17).
 */
const FILE_LINKS_REPLY = [
  "Quantitative comparison complete",
  "",
  "[Full report](reports/report.md) · [Compact CSV](./reports/summary.csv#L2) · [Elsewhere](../outside.md) · [Example site](https://example.com/)",
].join("\n");

/**
 * A reply whose math needs more than glyphs: a boxed result inline, and a display equation with a brace under a sum
 * and a fraction (`apps/web/e2e/v2-math-checks.ts`).
 */
const MATH_SHAPES_REPLY = [
  "The result is $\\boxed{E = mc^2}$ in a box.",
  "",
  "$$\\underbrace{a + b + c}_{\\text{three terms}} = \\frac{n(n+1)}{2}$$",
  "",
  "That is all of the shapes.",
].join("\n");

/**
 * A reply with math in every form a model writes: `$...$`, `$$...$$`, `\(...\)` and `\[...\]`, two prices in prose
 * (which stay text), and a code block (which stays code).
 */
const STREAMED_MATH_REPLY = [
  "The total energy is $E = KE + V$, where $V$ is the potential energy.",
  "",
  "Inside the box the potential is zero, so $E_n = \\frac{n^2 h^2}{8 m L^2}$. The same idea in the other notation is \\(E_1 = \\frac{h^2}{8mL^2}\\).",
  "",
  "The wave function in display form:",
  "",
  "$$\\psi_n(x) = \\sqrt{\\tfrac{2}{L}}\\,\\sin\\!\\left(\\tfrac{n\\pi x}{L}\\right)$$",
  "",
  "The normalisation condition is:",
  "",
  "\\[\\int_0^L |\\psi_n|^2\\,dx = 1\\]",
  "",
  "which fixes the amplitude.",
  "",
  "It costs $5 and $10, which is plain text. Code stays code: `$x$`.",
  "",
  "```text",
  "$y = mx + b$",
  "```",
].join("\n");

/** The content of a reply, cut into pieces when the reply is streamed in pieces; otherwise one piece. */
function contentDeltas(content: string, inPieces: boolean): string[] {
  if (!inPieces) return [content];
  const pieces: string[] = [];
  for (let start = 0; start < content.length; start += STREAMED_PIECE_CHARACTERS) {
    pieces.push(content.slice(start, start + STREAMED_PIECE_CHARACTERS));
  }
  return pieces;
}

/** `count_reply` turns are counted across the whole fake server, so an answer given again is visibly new. */
let countedReplies = 0;

/** `usage_limit_after_job <tag>` (#2781): the tags whose job result's turn was refused once, as a usage limit does. */
const usageLimitRefused = new Set<string>();
/** `usage_limit_twice <tag>` (#2781): the refusals each tag has had, `start:<tag>` and `result:<tag>`. */
const usageTwiceRefused = new Set<string>();

/** How many background jobs a prompt starts: `run_background_pair` two, `run_background_job` one, else none. */
function backgroundJobCountOf(prompt: string): number {
  if (prompt.includes("run_background_pair")) return 2;
  if (prompt.includes("run_background_job")) return 1;
  return 0;
}

/**
 * A bash call that starts `command` in the background (`&`, omp 19.4.10 dropped bash's `async`). Its deadline makes it a
 * job that holds the chat's run, so its end wakes the chat; omp lists the job by `command`.
 */
function inBackground(command: string, seconds: number): Record<string, unknown> {
  return { command: `${command} &`, timeout: seconds };
}

/** One bash call per job, so each starts a background job that outlives the turn. */
function backgroundStarts(count: number): Reply {
  const tools: ToolCall[] = Array.from({ length: count }, (_, index) => ({
    tool: "bash",
    args: inBackground(`sleep 120 && echo job-${index}`, 600),
    id: `call_background_${index}`,
  }));
  return { tools };
}

/**
 * `run_stale_background` and `run_stale_then_wait` start three jobs: one ends after four seconds, one runs for fifteen
 * minutes, and one ends after 25 seconds. A wait returns at the first job to end. `run_stale_then_wait` puts that wait in
 * the same turn as the starts, so it begins before the first job ends and its card lists all three jobs. The long job
 * outlasts the wait for the third job's notice, even on a loaded machine.
 */
function staleBackgroundStarts(): Reply {
  return {
    tools: [
      {
        tool: "bash",
        args: inBackground("sleep 4 && echo short-done", 600),
        id: "call_stale_0",
      },
      {
        tool: "bash",
        args: inBackground("sleep 900 && echo long-job", 1200),
        id: "call_stale_1",
      },
      {
        tool: "bash",
        args: inBackground("sleep 25 && echo later-done", 600),
        id: "call_stale_2",
      },
    ],
  };
}

/**
 * `stream_probe_child` takes one slow step, then streams one line of text and fails: its stream ends with an error
 * event, so omp's run fails and keeps the text it streamed. The step lets a wait card list the worker while it runs.
 */
function streamProbeReply(messages: readonly Message[]): Reply | undefined {
  const user = messages.findLastIndex((message) => message.role === "user");
  if (user < 0 || !text(messages[user]?.content).includes("stream_probe_child")) return undefined;
  const steps = messages.slice(user + 1).filter((message) => message.role === "tool").length;
  if (steps === 0)
    return {
      tool: "bash",
      args: { command: "sleep 15; echo warming-up" },
      thinking: "I should take one slow step first.",
    };
  return {
    text: "Partial answer before the stream failed.",
    streamed: true,
    streamFailure: "fake stream failure after the partial answer",
    thinking: "I will write one line, then the stream fails.",
  };
}

/**
 * `run_quick_background` starts one job that ends after two seconds, so its result is delivered while the chat is open.
 * `run_second_background` starts one long job with a call id of its own, for a second job in the same chat.
 * `usage_limit_after_job <tag>` starts a two-second job whose result's turn the provider refuses once (#2781).
 * `usage_limit_twice <tag>` starts a four-second job; the turn that started it is refused once with a wait of 61 s, then
 * the turn the job's result starts once with a wait of 5 s: a refusal after a refusal (#2781).
 * `usage_limit_job_running <tag>` starts a fifteen-minute job and a two-second one; the turn the short job's result
 * starts is refused once with a wait of 61 s while the long job runs on, so the session never settles (#2781, as the
 * chat that lost its continue on 2026-11-01 had a job running).
 */
function namedBackgroundStart(prompt: string): Reply | undefined {
  if (prompt.includes("run_quick_background"))
    return {
      tool: "bash",
      args: inBackground("sleep 2 && echo quick-done", 600),
      id: "call_quick_background",
    };
  if (prompt.includes("run_second_background"))
    return {
      tool: "bash",
      args: inBackground("sleep 120 && echo second-job", 600),
      id: "call_second_background",
    };
  const usageJob = /usage_limit_after_job (\w+)/.exec(prompt);
  if (usageJob?.[1] !== undefined)
    return {
      tool: "bash",
      args: inBackground(`sleep 2 && echo usage-limit-job-done-${usageJob[1]}`, 600),
      id: `call_usage_limit_${usageJob[1]}`,
    };
  const twiceJob = /usage_limit_twice (\w+)/.exec(prompt);
  if (twiceJob?.[1] !== undefined)
    return {
      tool: "bash",
      args: inBackground(`sleep 4 && echo usage-limit-twice-done-${twiceJob[1]}`, 600),
      id: `call_usage_twice_${twiceJob[1]}`,
    };
  const runningJob = /usage_limit_job_running (\w+)/.exec(prompt);
  if (runningJob?.[1] !== undefined)
    return {
      tools: [
        {
          tool: "bash",
          args: inBackground(`sleep 900 && echo long-job-${runningJob[1]}`, 1200),
          id: `call_usage_running_long_${runningJob[1]}`,
        },
        {
          tool: "bash",
          args: inBackground(`sleep 2 && echo usage-limit-running-done-${runningJob[1]}`, 600),
          id: `call_usage_running_short_${runningJob[1]}`,
        },
      ],
    };
  return undefined;
}

/**
 * `read_pasted_reference local://paste-N.md` makes the model read that reference with omp's own `read` tool, once, and
 * `read_attached_file` the first `local://` reference anywhere in the message (a text file attached in the composer is
 * cited on a line of its own, #2658). The reply after the read is plain text, so the read's result is what the chat
 * holds for the file.
 */
function readPastedReferenceStart(prompt: string): Reply | undefined {
  const reference =
    /read_pasted_reference (local:\/\/paste-\d+\.md)/.exec(prompt)?.[1] ??
    (prompt.includes("read_attached_file") ? /(local:\/\/[\w.-]+)/.exec(prompt)?.[1] : undefined);
  if (reference === undefined) return undefined;
  return { tool: "read", args: { path: reference }, id: "call_read_pasted_reference" };
}

function reply(request: Request): Reply {
  const messages = request.messages ?? [];
  const steerChild = steerChildReply(messages, offersYield(request));
  if (steerChild !== undefined) return steerChild;
  const streamChild = streamProbeReply(messages);
  if (streamChild !== undefined) return streamChild;
  const nestedParent = nestedParentReply(messages);
  if (nestedParent !== undefined) return nestedParent;
  const last = messages.at(-1);
  const lastUser = messages.findLastIndex((message) => message.role === "user");
  // A summary asks with the whole chat in the message, whose words are no order here.
  if (lastUser >= 0 && text(messages[lastUser]?.content).includes("<conversation>"))
    return {
      text: "## Goal\nGo on with the fake chat.",
      ...(text(messages[lastUser]?.content).includes("slow_summary")
        ? { streamed: true, begins: 6_000 }
        : {}),
    };
  // What a chat writes for another that goes on from it (the server's `chat-program/go-on.ts`).
  if (lastUser >= 0 && text(messages[lastUser]?.content).includes("<summary-for-another-chat>"))
    return {
      text: "## Goal\nGo on with the fake chat.",
      ...(messages.some((message) => text(message.content).includes("slow_summary"))
        ? { streamed: true, begins: 6_000 }
        : {}),
    };
  // omp's handoff (19: a compaction mode) asks for a document and takes it only with a `## Goal` heading.
  if (
    lastUser >= 0 &&
    text(messages[lastUser]?.content).includes(
      "Write a handoff document for another instance of yourself.",
    )
  )
    return {
      text: "## Goal\nGo on with the fake chat.\n\n## State\nNothing is open.",
      // In a chat that says so, long enough for something to come in between.
      ...(messages.some((message) => text(message.content).includes("slow_summary"))
        ? { streamed: true, begins: 6_000 }
        : {}),
    };
  if (lastUser >= 0 && text(messages[lastUser]?.content).includes("long_loop")) {
    // One turn of many steps: a tool call per round, each with its own id, no thinking part.
    const done = messages.slice(lastUser + 1).filter((message) => message.role === "tool").length;
    if (done < LOOP_STEPS)
      return {
        tool: "bash",
        args: { command: `sleep ${LOOP_STEP_SLEEP}; echo loop-${done}` },
        id: `call_loop_${done}`,
      };
    return { text: "loop finished" };
  }
  if (lastUser >= 0 && text(messages[lastUser]?.content).includes("like_real_work")) {
    const round = messages.slice(lastUser + 1).filter((one) => one.role === "assistant").length;
    const work = REAL_WORK[round];
    const begins = 10 * (round + 1);
    if (work === undefined) return { text: REAL_WORK_ANSWER, streamed: true, begins };
    const { commands, ...words } = work;
    return {
      ...words,
      tools: commands.map((command, at) => ({
        tool: "bash",
        args: { command },
        id: `call_real_${round}_${at}`,
      })),
      streamed: true,
      begins,
    };
  }
  // `spawn_steps_subagent`'s child: one tool call of two seconds per round, so its progress moves while it runs. Here,
  // before the replies to a tool's result, as `long_loop`: those would end it after its first step.
  const stepsChild = /\bsteps_child\s+(\d+)\b/.exec(
    lastUser >= 0 ? text(messages[lastUser]?.content) : "",
  );
  if (stepsChild !== null) {
    const done = messages.slice(lastUser + 1).filter((message) => message.role === "tool").length;
    if (done < Number(stepsChild[1]))
      return {
        tool: "bash",
        args: { command: `sleep 2; echo step-${done}` },
        id: `call_step_${done}`,
      };
    return finishSubagent(offersYield(request), "Steps done.", undefined, "All steps ran.");
  }
  // `call_tools <name> <json> then <name> <json>`: two calls in one turn, the second after the first's result, then the
  // second's result said back, as `call_tool`'s "tool said" answer does. A spec changes something between them while the
  // turn runs (the Zen sidebar's tab in front, which the turn's calls must not follow). The first call's arguments are
  // one flat JSON object.
  const pair = /call_tools\s+(\S+)\s+(\{[^{}]*\})\s+then\s+(\S+)\s+(\{.*\})/.exec(
    lastUser >= 0 ? text(messages[lastUser]?.content) : "",
  );
  if (pair !== null) {
    const done = messages.slice(lastUser + 1).filter((message) => message.role === "tool").length;
    const [name, json] = done === 0 ? [pair[1], pair[2]] : [pair[3], pair[4]];
    if (done < 2 && name !== undefined && json !== undefined)
      return {
        tool: name,
        args: JSON.parse(json) as Record<string, unknown>,
        id: `call_pair_${done}_${messages.length}`,
      };
    return {
      text: `both calls done; tool said: ${last?.role === "tool" ? text(last.content) : ""}`,
    };
  }
  // Plan mode (#768): the model writes its plan to `local://<slug>-plan.md`, then submits the slug with the `propose`
  // command, a `bash` command while `bash` is on (omp 19.1, `tools/index.ts` `SPECIAL_TOOL_NAMES`; before it, a write
  // to `xd://propose`). The run on the approved plan starts with omp's synthetic developer message, not a user message,
  // so it is not this script's.
  if (
    lastUser >= 0 &&
    text(messages[lastUser]?.content).includes("plan_propose") &&
    (last?.role === "user" || last?.role === "tool")
  ) {
    const done = messages.slice(lastUser + 1).filter((message) => message.role === "tool").length;
    if (done === 0)
      return {
        tool: "write",
        args: { path: `local://${PLAN_SLUG}-plan.md`, content: PLAN_TEXT },
        id: "call_plan_write",
        thinking: "I should write the plan.",
      };
    if (done === 1)
      return {
        tool: "bash",
        args: { command: `propose ${PLAN_SLUG}` },
        id: "call_plan_propose",
        thinking: "The plan is ready, so I submit it.",
      };
    return { text: "The plan is ready for review." };
  }
  // A write outside the plan file while planning: omp's plan-mode guard refuses it, and the reply quotes the refusal.
  if (
    lastUser >= 0 &&
    text(messages[lastUser]?.content).includes("plan_write_outside") &&
    last?.role === "user"
  )
    return {
      tool: "write",
      args: { path: "outside-the-plan.txt", content: "not allowed while planning\n" },
      id: "call_plan_outside",
    };
  const named = namedBackgroundStart(text(messages[lastUser]?.content));
  if (named !== undefined) {
    const done = messages.slice(lastUser + 1).filter((message) => message.role === "tool").length;
    if (done === 0) return named;
    const twice = /usage_limit_twice (\w+)/.exec(text(messages[lastUser]?.content))?.[1];
    if (twice !== undefined && !usageTwiceRefused.has(`start:${twice}`)) {
      usageTwiceRefused.add(`start:${twice}`);
      return { failure: "The fake provider refused this request for now. retry-after-ms=61000" };
    }
    return { text: "background job started" };
  }
  // A worker the parent collects with `wait` (issue 2535): the task, then the wait that collects it, then a short answer.
  if (text(messages[lastUser]?.content).includes("spawn_wait_subagent")) {
    const done = messages.slice(lastUser + 1).filter((message) => message.role === "tool").length;
    if (done === 0)
      return {
        tool: "task",
        args: {
          name: "WaitProbe",
          agent: "task",
          task: "wait_probe_child: return a short result by calling yield.",
          solutionSpace: "one tiny task: return a short summary",
        },
        thinking: "I should start one child task and collect it with wait.",
      };
    if (done === 1) return { tool: "wait", args: {}, thinking: "I should collect the worker." };
    return { text: "The worker is collected." };
  }
  if (text(messages[lastUser]?.content).includes("run_stale_then_wait")) {
    const done = messages.slice(lastUser + 1).filter((message) => message.role === "tool").length;
    if (done === 0) return staleBackgroundStarts();
    // After the three starts, in the same turn: the wait covers all three jobs, not only those still running later.
    if (done === 3)
      return { tool: "wait", args: {}, thinking: "I should wait for the background jobs to end." };
    return { text: "background jobs started" };
  }
  if (text(messages[lastUser]?.content).includes("run_stale_background")) {
    const done = messages.slice(lastUser + 1).filter((message) => message.role === "tool").length;
    if (done === 0) return staleBackgroundStarts();
    return { text: "background jobs started" };
  }
  // Background jobs: each bash call returns at once (`async`), so the turn ends while each job keeps running.
  const backgroundCount = backgroundJobCountOf(text(messages[lastUser]?.content));
  if (backgroundCount > 0) {
    const done = messages.slice(lastUser + 1).filter((message) => message.role === "tool").length;
    if (done === 0) return backgroundStarts(backgroundCount);
    return { text: "background jobs started" };
  }
  const readReference = readPastedReferenceStart(text(messages[lastUser]?.content));
  if (readReference !== undefined) {
    const done = messages.slice(lastUser + 1).filter((message) => message.role === "tool").length;
    if (done === 0) return readReference;
    return { text: "reference read" };
  }
  // `work_through <n> [of <bytes>]`: a turn of many steps, each a short command that prints so much of what does not
  // pack: what a chat that works for an hour tells the pages that follow it.
  const [, through = "0", prints = "200"] =
    /work_through (\d+)(?: of (\d+))?/.exec(text(messages[lastUser]?.content)) ?? [];
  if (Number(through) > 0) {
    const done = messages.slice(lastUser + 1).filter((message) => message.role === "tool").length;
    if (done >= Number(through)) return { text: `worked through ${through} steps` };
    return {
      tool: "bash",
      args: { command: `echo ${done}; head -c ${prints} /dev/urandom | base64` },
      id: `call_step_${done}`,
      thinking: `Step ${done + 1} of ${through}.`,
    };
  }
  if (last?.role === "tool") return { text: `tool said: ${text(last.content)}` };
  const prompt = last?.role === "user" ? text(last.content) : "";
  // `count_images`: how many images came with the message that asks (a Workbench message's images, #119), as `images: N`.
  if (prompt.includes("count_images")) {
    const parts = Array.isArray(last?.content) ? (last.content as unknown[]) : [];
    const images = parts.filter(
      (part) =>
        typeof part === "object" &&
        part !== null &&
        ["image_url", "input_image", "image"].includes(String((part as { type?: unknown }).type)),
    ).length;
    return { text: `images: ${images}` };
  }
  // The app asks a chat that stays for the name it keeps (`chat-host/title.ts`), beside the conversation.
  if (prompt.includes("<title-request>")) return { text: "<title>Fake lasting name</title>" };
  // omp's title model, in the app's words: from the first message, as a `<user>` block, or from the conversation
  // (`renameTitle`: an old chat opened, #2798), as a `<chat>` block.
  if (prompt.startsWith("<user>")) return { text: "<title>Fake chat title marker</title>" };
  if (prompt.startsWith("<chat>")) return { text: "<title>Fake old chat title</title>" };
  // The app's setup interview (`apps/ui/src/setup/proposal.ts`): a proposal block at once, one setting it may change and
  // one it may not, as a model that answers without asking would. (With "omp": the page of the release before asks so.)
  if (/Help me fine-tune (?:your settings|omp) for how I work/.test(prompt))
    return {
      text: 'I propose that omp asks before changing files.\n\n```omp-app-setup\n[{"key": "tools.approvalMode", "value": "write", "why": "You review file changes"}, {"key": "no.such.setting", "value": 1}]\n```',
    };
  // `context_has <word>`: whether any earlier message the model was sent holds <word>. A `!!` run (#839) is kept out of the
  // model's context, so its command and output must not reach it; a plain `!` run does.
  const contextProbe = /context_has\s+(\S+)/.exec(prompt);
  if (contextProbe?.[1] !== undefined) {
    const word = contextProbe[1];
    const seen = messages.slice(0, -1).some((message) => text(message.content).includes(word));
    return { text: `context ${seen ? "has" : "lacks"} ${word}` };
  }
  // `tools_offered`: the names of the tools omp offers this request, sorted, as `tools: a, b, c` (omp's own beside the
  // ones a panel's host adds, such as VS Code's).
  if (/\btools_offered\b/.test(prompt)) {
    const names = (request.tools ?? [])
      .map((tool) => tool.function?.name ?? tool.name ?? "")
      .filter((name) => name !== "")
      .sort();
    return { text: `tools: ${names.join(", ")}` };
  }
  // `tool_has <name> <word>`: whether this request's definition of that tool (its description or parameters) holds the
  // word, as `<name> has|lacks|missing <word>` (#145: a running chat takes up a newer server's thread tools).
  const toolHas = /tool_has\s+(\S+)\s+(\S+)/.exec(prompt);
  if (toolHas?.[1] !== undefined && toolHas[2] !== undefined) {
    const [, name, word] = toolHas;
    const tool = (request.tools ?? []).find((one) => (one.function?.name ?? one.name) === name);
    const state =
      tool === undefined ? "missing" : JSON.stringify(tool).includes(word) ? "has" : "lacks";
    return { text: `${name} ${state} ${word}` };
  }
  // `system_has <words>`: whether omp's system prompt holds these words.
  const systemProbe = /system_has\s+(.+)/.exec(prompt);
  if (systemProbe?.[1] !== undefined) {
    const system = messages
      .filter((message) => message.role === "system" || message.role === "developer")
      .map((message) => text(message.content))
      .join("\n");
    return { text: `system ${system.includes(systemProbe[1].trim()) ? "has" : "lacks"} it` };
  }
  // `call_tool <name> <json arguments>`: one call of any tool the session offers (a host tool, `read` of a host URI),
  // then the usual "tool said" answer above. Each call gets an id of its own, as omp gives each call one.
  // One quoted in a notice (`{\"`) is what was said to another chat.
  const toolProbe = /call_tool\s+(\S+)\s+(\{(?!\\).*\})/.exec(prompt);
  if (toolProbe?.[1] !== undefined && toolProbe[2] !== undefined) {
    return {
      tool: toolProbe[1],
      args: JSON.parse(toolProbe[2]) as Record<string, unknown>,
      id: `call_${toolProbe[1]}_${messages.length}`,
    };
  }
  // The turn a `usage_limit_after_job` result starts (#2781) is refused once, with the provider's wait in the error, and
  // answered after. A plain 400, so omp does not retry it itself: what continues the chat is the app.
  const usageLimitResult = /usage-limit-job-done-(\w+)/.exec(prompt);
  if (usageLimitResult?.[1] !== undefined) {
    if (!usageLimitRefused.has(usageLimitResult[1])) {
      usageLimitRefused.add(usageLimitResult[1]);
      return { failure: "The fake provider refused this request for now. retry-after-ms=61000" };
    }
    return { text: "Answered after the usage limit reset." };
  }
  const twiceResult = /usage-limit-twice-done-(\w+)/.exec(prompt);
  if (twiceResult?.[1] !== undefined) {
    if (!usageTwiceRefused.has(`result:${twiceResult[1]}`)) {
      usageTwiceRefused.add(`result:${twiceResult[1]}`);
      return { failure: "The fake provider refused this request for now. retry-after-ms=5000" };
    }
    return { text: "Answered after the usage limit reset." };
  }
  const runningResult = /usage-limit-running-done-(\w+)/.exec(prompt);
  if (runningResult?.[1] !== undefined) {
    if (!usageLimitRefused.has(`running:${runningResult[1]}`)) {
      usageLimitRefused.add(`running:${runningResult[1]}`);
      return { failure: "The fake provider refused this request for now. retry-after-ms=61000" };
    }
    return { text: "Answered after the usage limit reset." };
  }
  if (prompt.includes("retry_failure_probe"))
    return { retryableFailure: "fake provider retry failure" };
  if (prompt.includes("spawn_nested_probe"))
    return {
      tool: "task",
      args: {
        name: "NestedParent",
        agent: "task",
        task: "nested_parent_probe: start one nested worker and keep running for a while.",
        solutionSpace: "one nested worker: start it and wait for it",
      },
      id: `call_nested_parent_${messages.length}`,
      thinking: "I should start a worker that starts a nested worker.",
    };
  if (prompt.includes("spawn_steerable_subagent"))
    return {
      tool: "task",
      args: {
        name: "SteerProbe",
        agent: "task",
        task: "nested_steer_child: keep taking steps until a steer arrives from the parent, then yield.",
        solutionSpace: "one tiny task: wait for a steer and return a short summary",
      },
      thinking: "I should start a worker that waits for a steer.",
    };
  // Two such workers at once; each ends on a steer of its own.
  if (prompt.includes("spawn_two_steerable"))
    return {
      tools: ["FirstProbe", "SecondProbe"].map((name) => ({
        tool: "task",
        args: {
          name,
          agent: "task",
          task: "nested_steer_child: keep taking steps until a steer arrives from the parent, then yield.",
          solutionSpace: "one tiny task: wait for a steer and return a short summary",
        },
        id: `call_${name}`,
      })),
    };
  if (prompt.includes("spawn_subagent"))
    return {
      tool: "task",
      args: {
        name: "NestedProbe",
        agent: "task",
        task: "nested_probe_child: return a short result by calling yield.",
        solutionSpace: "one tiny task: return a short summary",
      },
      thinking: "I should start one child task.",
    };
  if (prompt.includes("wait_probe_child")) return { text: "Wait probe completed." };
  if (prompt.includes("nested_probe_child"))
    return finishSubagent(
      offersYield(request),
      "Nested probe completed.",
      undefined,
      "I should submit the result.",
    );
  if (prompt.includes("spawn_failing_subagent"))
    return {
      tool: "task",
      args: {
        name: "FailProbe",
        agent: "task",
        task: "fail_probe_child: fail on purpose so the hub shows a failed worker.",
        solutionSpace: "one tiny task: fail",
      },
      thinking: "I should start one child task that fails.",
    };
  if (prompt.includes("runtime_failure_long"))
    return {
      text: "A partial answer arrived before the provider failed.",
      streamed: true,
      streamFailure: LONG_PROVIDER_ERROR,
    };
  if (prompt.includes("provider_failure_long")) return { failure: LONG_PROVIDER_ERROR };
  const refused = /refuse_with\s+(\{.*\})/.exec(prompt)?.[1];
  if (refused !== undefined) return { refused: JSON.parse(refused) as Refused };
  if (prompt.includes("auth_probe_long"))
    return {
      unauthorized: `Invalid API key. ${LONG_PROVIDER_ERROR}`,
    };
  if (prompt.includes("auth_probe")) return { unauthorized: "Invalid API key" };
  if (prompt.includes("fail_probe_child"))
    return { failure: "fake provider failure for the failing subagent" };
  if (prompt.includes("spawn_stream_failing_subagent"))
    return {
      tool: "task",
      args: {
        name: "StreamProbe",
        agent: "task",
        task: "stream_probe_child: write one line of text, then the stream fails.",
        solutionSpace: "one line of text, then a stream failure",
      },
      thinking: "I should start one child task whose stream fails after its text.",
    };
  if (prompt.includes("spawn_quiet_subagent"))
    return {
      tool: "task",
      args: {
        name: "QuietProbe",
        agent: "task",
        task: "quiet_probe_child: answer in plain text and never call yield.",
        solutionSpace: "one tiny task: answer in plain text",
      },
      thinking: "I should start one child task that answers without yielding.",
    };
  if (prompt.includes("quiet_probe_child")) return { text: "Quiet probe answered in plain text." };
  // A subagent of many steps, each a tool call of two seconds, so its progress (the Agent Hub's tool count) moves while
  // it runs: `spawn_steps_subagent 20` runs twenty.
  if (prompt.includes("spawn_steps_subagent")) {
    const steps = /\bspawn_steps_subagent\s+(\d+)\b/.exec(prompt)?.[1] ?? "10";
    return {
      tool: "task",
      args: {
        name: "StepsProbe",
        agent: "task",
        task: `steps_child ${steps}: run the steps one at a time.`,
        solutionSpace: "a few steps, one at a time",
      },
      thinking: "I should start one child task of many steps.",
    };
  }
  if (prompt.includes("spawn_long_subagent"))
    return {
      tool: "task",
      args: {
        name: "LongProbe",
        agent: "task",
        task: "long_probe_child: run one slow step.",
        solutionSpace: "one slow step",
      },
      thinking: "I should start one slow child task.",
    };
  if (prompt.includes("long_probe_child"))
    return {
      tool: "bash",
      args: { command: "sleep 60; echo long-probe-done" },
      thinking: "I should run the slow step.",
    };
  // A subagent whose one bash call has an intent, for the task card's row (#2341). The seconds after each keyword say how
  // long the call sleeps (six by default): long enough for a spec to look at the running row, and no longer.
  if (prompt.includes("spawn_intent_subagent")) {
    const seconds = /\bspawn_intent_subagent\s+(\d+)\b/.exec(prompt)?.[1] ?? "6";
    return {
      tool: "task",
      args: {
        name: "IntentProbe",
        agent: "task",
        task: `intent_child ${seconds}: run one step with an intent.`,
        solutionSpace: "one step with an intent",
      },
      thinking: "I should start one child task that runs a command with an intent.",
    };
  }
  // The same child as `spawn_intent_subagent`, run inline: `fgprobe` declares `blocking: true`, so the parent waits (#2341).
  if (prompt.includes("spawn_foreground_intent")) {
    const seconds = /\bspawn_foreground_intent\s+(\d+)\b/.exec(prompt)?.[1] ?? "6";
    return {
      tool: "task",
      args: {
        name: "IntentProbe",
        agent: "fgprobe",
        task: `intent_child ${seconds}: run one step with an intent.`,
        solutionSpace: "one step with an intent",
      },
      thinking: "I should start one blocking child task that runs a command with an intent.",
    };
  }
  if (prompt.includes("intent_child")) {
    const seconds = /\bintent_child\s+(\d+)\b/.exec(prompt)?.[1] ?? "6";
    return {
      tool: "bash",
      args: {
        command: `sleep ${seconds}; echo intent-child-done`,
        i: "Waiting for the subagent's fixture command",
      },
      thinking: "I should run the step with an intent.",
    };
  }
  // The held version of the slow worker, for the specs that steer it: its command runs until the spec writes
  // release-long-probe into the agent folder (at most four minutes), so the spec's steps, not a clock, end it.
  if (prompt.includes("spawn_held_subagent"))
    return {
      tool: "task",
      args: {
        name: "LongProbe",
        agent: "task",
        task: "held_probe_child: run one slow step.",
        solutionSpace: "one slow step",
      },
      thinking: "I should start one held child task.",
    };
  if (prompt.includes("held_probe_child"))
    return {
      tool: "bash",
      args: {
        command: `for i in $(seq 1 480); do [ -f "${agentDir}/release-long-probe" ] && break; sleep 0.5; done; echo long-probe-done`,
      },
      thinking: "I should run the held slow step.",
    };
  if (prompt.includes("make_it_big")) return { text: "a".repeat(1_100_000) };
  // Forty paragraphs: the chat runs well past one screen, so the reader sits at its bottom (issue 1295).
  if (prompt.includes("long_reply_probe")) {
    const paragraphs = Array.from(
      { length: 40 },
      (_, index) => `Paragraph ${index + 1} of a long reply.`,
    );
    return { text: paragraphs.join("\n\n") };
  }
  // One unbroken 306-character token, as a long URL or hash is: the reply must wrap it, not run past its box.
  if (prompt.includes("long_word_probe"))
    return { text: `Token: token-${"a1b2c3d4e5".repeat(30)} end of the token.` };
  if (prompt.includes("abort_slow")) return { text: "slow-stream", thinking: "working" };
  if (prompt.includes("stream_code")) return { text: STREAMED_CODE_REPLY, streamed: true };
  if (prompt.includes("stream_figures")) return { text: FIGURES_REPLY, streamed: true };
  // A reply the spec holds open: it streams only after the spec writes release-held-reply into the agent folder.
  if (prompt.includes("stream_held")) return { text: STREAMED_LONG_CODE_REPLY, streamed: true };
  if (prompt.includes("stream_long_code"))
    return { text: STREAMED_LONG_CODE_REPLY, streamed: true };
  // Reasoning that streams for about fourteen seconds before its answer (issue #1330). Each sentence has its own
  // number: omp takes a stream that repeats one cycle again and again for a stall, and retries it. The reasoning
  // comes in pieces too, so the group stays running while the spec checks what the transcript shows.
  if (prompt.includes("stream_reasoning")) {
    const topics = ["latency", "cost", "memory", "risk", "clarity", "scope", "timing"];
    const sentences = Array.from(
      { length: 140 },
      (_, index) => `Weighing option ${index + 1} on ${topics[index % topics.length]}. `,
    );
    return {
      text: "The answer after the reasoning.",
      thinking: `reasoning-marker-7f3a ${sentences.join("")}`,
      streamed: true,
    };
  }
  if (prompt.includes("stream_steady")) return { text: STREAMED_STEADY_REPLY, streamed: true };
  // Multi-select questions (issue #1157): one checkbox question, and a single plus a checkbox question in one ask.
  if (prompt.includes("checkbox_ask_two"))
    return {
      tool: "ask",
      args: askForm([
        { name: "db", question: "Which database?", options: ["Postgres", "SQLite"] },
        {
          name: "tools",
          question: "Which tools should run?",
          options: ["Read", "Grep", "Bash"],
          multi: true,
        },
      ]),
      thinking: "I need to ask two questions.",
    };
  if (prompt.includes("checkbox_ask_one"))
    return {
      tool: "ask",
      args: askForm([
        {
          name: "tools",
          question: "Which tools should run?",
          options: ["Read", "Grep", "Bash"],
          multi: true,
        },
      ]),
      thinking: "I need to ask which tools to run.",
    };
  if (prompt.includes("stream_math")) return { text: STREAMED_MATH_REPLY, streamed: true };
  if (prompt.includes("math_shapes")) return { text: MATH_SHAPES_REPLY };
  if (prompt.includes("file_links")) return { text: FILE_LINKS_REPLY };
  if (prompt.includes("ask_user"))
    return {
      tool: "ask",
      args: askForm([{ name: "db", question: "Which database?", options: ["Postgres", "SQLite"] }]),
      thinking: "I need to ask.",
    };
  if (prompt.includes("ask_recommended"))
    return {
      tool: "ask",
      args: askForm([
        { name: "db", question: "Which database?", options: ["Postgres", "SQLite"], checked: 1 },
      ]),
      thinking: "I need to ask, and SQLite is the one I recommend.",
    };
  // Three questions in one form, each under its own heading: one with several answers, one already ticked.
  if (prompt.includes("ask_three"))
    return {
      tool: "ask",
      args: askForm([
        {
          name: "db",
          title: "Database",
          question: "Which database?",
          options: ["Postgres", "SQLite"],
          checked: 1,
        },
        {
          name: "tools",
          title: "Tools",
          question: "Which tools should run?",
          options: ["Read", "Grep", "Bash"],
          multi: true,
        },
        {
          name: "name",
          title: "Name",
          question: "What should the file be called?",
          options: ["notes.md", "plan.md"],
        },
      ]),
      thinking: "I need to ask three questions.",
    };
  // Issue #2802: six questions, more than a short chat shows at once.
  if (prompt.includes("ask_six"))
    return {
      tool: "ask",
      args: askForm(
        [
          "Drop sections",
          "Different behavior",
          "SiYuan-only",
          "Plugins",
          "Day one bar",
          "Review order",
        ].map((title, index) => ({
          name: `q${index}`,
          title,
          question: `${title}: which way?`,
          options: ["This way", "That way"],
        })),
      ),
      thinking: "I need to ask six questions.",
    };
  // Issue #1327: one question whose text and one option label each hold a 100-character word with no spaces. The
  // form must wrap that word inside the card.
  if (prompt.includes("ask_long_word")) {
    const longWord =
      "some_very_long_snake_case_identifier_name_that_goes_on_and_on_and_on_for_quite_a_while_longer_or_not";
    return {
      tool: "ask",
      args: askForm([
        {
          name: "db",
          question: `Which ${longWord} should omp use?`,
          options: ["Postgres", `SQLite ${longWord}`],
        },
      ]),
      thinking: "I need to ask, and the long word is in the question and a label.",
    };
  }
  // omp's checks on a form: a required number between 1 and 8, and a required choice.
  if (prompt.includes("ask_checked"))
    return {
      tool: "ask",
      args: {
        html:
          '<form><label>Workers <input type="number" name="workers" min="1" max="8" required></label>' +
          '<p>Which database?</p><label><input type="radio" name="db" value="Postgres" required> Postgres</label>' +
          '<label><input type="radio" name="db" value="SQLite"> SQLite</label></form>',
      },
      thinking: "I need a number and a choice.",
    };
  // A form with what a page must never run: a script, handlers, a remote style sheet; and a picture as data.
  if (prompt.includes("ask_unsafe"))
    return {
      tool: "ask",
      args: {
        html:
          '<link rel="stylesheet" href="http://127.0.0.1:9/remote-style.css"><style>p { display: none }</style>' +
          "<script>window.formScriptRan = true;</script>" +
          '<form><p onclick="window.formClickRan = true">Which database?</p>' +
          '<img alt="A dot" onerror="window.formErrorRan = true" src="data:image/png;base64,' +
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=">' +
          '<label><input type="radio" name="db" value="Postgres"> Postgres</label>' +
          '<label><input type="radio" name="db" value="SQLite"> SQLite</label></form>',
      },
      thinking: "I need to ask.",
    };
  if (prompt.includes("make_todos"))
    return {
      tool: "todo",
      args: {
        op: "init",
        list: [{ phase: "Plan", items: ["Write the thing", "Test the thing"] }],
      },
      thinking: "I should track todos.",
    };
  // A plan as long as a real one: its current task's name is longer than a phone is wide.
  if (prompt.includes("make_long_todos"))
    return {
      tool: "todo",
      args: {
        op: "init",
        list: [
          {
            phase: "Now",
            items: [
              "Calibrate the phone checks to the measurements the phone itself reports, then run them again",
              "Check every report against its own probe before anything is filed",
            ],
          },
          {
            phase: "Next",
            items: ["Measure the empty space at the top and the bottom", "Ship the update"],
          },
        ],
      },
      thinking: "I should track a long plan.",
    };
  // A bash call, then a write, in one message: write is exclusive, so omp starts it only after the bash.
  if (prompt.includes("run_queued_pair"))
    return {
      tools: [
        { tool: "bash", args: { command: "sleep 20; echo first" }, id: "call_queued_bash" },
        {
          tool: "write",
          args: { path: "queued-pair.txt", content: "second\n" },
          id: "call_queued_write",
        },
      ],
      thinking: "I should run bash, then write.",
    };
  // A task call and a 10 s bash call in one message: the worker (a 7 s bash of its own, from the slow_tool branch)
  // reports its end while this turn is still running, after the task call has already returned.
  if (prompt.includes("spawn_slow_with_sleep"))
    return {
      tools: [
        {
          tool: "task",
          args: {
            name: "SlowProbe",
            agent: "task",
            task: "slow_tool: run one slow step, then report.",
            solutionSpace: "one slow step",
          },
          id: "call_task_slow",
        },
        { tool: "bash", args: { command: "sleep 10; echo parent-slept" }, id: "call_parent_sleep" },
      ],
      thinking: "I should start one slow worker and wait for it.",
    };
  // The wait tool blocks on the chat's running background jobs, so its card lists them with their Stop controls (#1262).
  if (prompt.includes("wait_for_jobs"))
    return { tool: "wait", args: {}, thinking: "I should wait for the background jobs to end." };
  // A bash call that exits non-zero (issue #1324): omp's result ends with its wall-time and exit-code notes.
  if (prompt.includes("run_failing_bash"))
    return {
      tool: "bash",
      args: { command: "ls /nonexistent-omp-fixture" },
      thinking: "I should run a command that fails.",
    };
  if (prompt.includes("run_git_stash"))
    return {
      tool: "bash",
      args: { command: "git stash" },
      thinking: "I should try the requested Git stash command.",
    };
  // A bash call the model gives an intent (the `i` argument, omp's INTENT_FIELD), for the tool card's intent line (#2332).
  // It sleeps for the seconds after the keyword (six by default): long enough for a spec to look at the running card.
  if (prompt.includes("intent_probe")) {
    const seconds = /\bintent_probe\s+(\d+)\b/.exec(prompt)?.[1] ?? "6";
    return {
      tool: "bash",
      args: {
        command: `sleep ${seconds}; echo intent-probe-done`,
        i: "Waiting for the fixture command to finish",
      },
      thinking: "I should run a command and say what it is for.",
    };
  }
  // A service a chat starts (#2788): a small web server in the background, for a minute at most (or as long as the prompt
  // says: `serve_probe 23456 for 40 s`), on the port the prompt names (a port someone picked), else on one the system
  // hands out. It sends no type, as many small services do.
  const serve = /serve_probe(?: (\d+))?(?: for (\d+) s)?/.exec(prompt);
  if (serve !== null)
    return {
      tool: "bash",
      args: inBackground(
        `timeout ${serve[2] ?? 60} bun -e "require('node:http').createServer((q, s) => s.end('served-by-chat')).listen(${serve[1] ?? 0}, '127.0.0.1')"`,
        120,
      ),
      thinking: "I should start a server.",
    };
  if (prompt.includes("run_bash"))
    return { tool: "bash", args: { command: "echo fixture-tool" }, thinking: "I should run bash." };
  // A tool that prints its whole output and ends 0.1 s later, and one that prints and runs on for 2 s: a live-output box
  // shows only for the second (v2-tool-output).
  if (prompt.includes("burst_output_tool"))
    return {
      tool: "bash",
      args: { command: "sleep 1; seq 1 20; sleep 0.1" },
      thinking: "I should run it.",
    };
  if (prompt.includes("streaming_output_tool"))
    return {
      tool: "bash",
      args: { command: "seq 1 5; sleep 3.5; echo stream-done" },
      thinking: "I should run it.",
    };
  if (prompt.includes("read_long_probe"))
    return { tool: "read", args: { path: "long.txt" }, thinking: "I should read the long file." };
  if (prompt.includes("read_image"))
    return { tool: "read", args: { path: "pixel.png" }, thinking: "I should read the image." };
  if (prompt.includes("slow_tool")) {
    const seconds = /\bslow_tool\s+(\d+)\b/.exec(prompt)?.[1] ?? "7";
    return {
      tool: "bash",
      args: { command: `sleep ${seconds}; echo slow-tool-done` },
      thinking: "I should run something slow.",
    };
  }
  if (prompt.includes("count_reply")) {
    countedReplies += 1;
    // The word after the keyword names the turn; omp's own preamble in the prompt is not echoed.
    const word = /count_reply\s+(\S+)/.exec(prompt)?.[1] ?? "";
    return { text: `count-${countedReplies} ${word}`, thinking: "I will count this turn." };
  }
  // A reply citing a line of a file of the project, for a panel whose host holds the project (#148).
  if (prompt.includes("file_ref_probe"))
    return { text: "The rule is in [the check](src/check.ts:12)." };
  // A reply with a markdown link and a bare URL, for the link-address spec (issue #825).
  if (prompt.includes("link_probe"))
    return {
      text: "A [link to example](https://example.com/page) and a bare https://example.org link. Check [example.com](https://evil.test/login) before you sign in.",
    };
  // A reply citing a SiYuan block, for the lite view's references (a chip the host app shows).
  if (prompt.includes("siyuan_ref_probe"))
    return {
      text: "The goal is in [the plan's first paragraph](siyuan://blocks/20261105162647-ghq0f0w).",
    };
  // A link to another host whose text is a host name of N characters, for the 390 px wrap spec (issue 944): where
  // the address starts on a 390 px line decides whether a line can break inside its scheme.
  if (prompt.includes("link_wrap_probe")) {
    const label = Number(/link_wrap_probe\s+(\d+)/.exec(prompt)?.[1] ?? 0);
    return {
      text: `Read this: [${"x".repeat(label)}.example.test](https://other.example.net/login/page/one) is the page to use.`,
    };
  }
  // Two tables (issue 2777): one with a column of short words beside a column of long sentences, as a decision table
  // is, and one with an address too long for any column, which makes the table wider than the chat.
  if (prompt.includes("table_probe"))
    return {
      text: [
        "| Area | Decision |",
        "| --- | --- |",
        "| Backups | Every hour, keeping 24 hourly, 14 daily and 8 weekly copies on the second disk, and later on the file server too; notes keep their own history every minute. |",
        "| Failover | You start the standby by hand and unlock it with a passphrase; a witness stops it from taking over while the main machine is still alive, and up to a minute of work may be lost. |",
        "| Security | A machine's access is never above the access of the machine that hosts it, so the host is guarded like the laptop is. |",
        "",
        "| Link | Note |",
        "| --- | --- |",
        `| https://example.com/${"a1b2c3d4e5".repeat(20)} | a long address |`,
      ].join("\n"),
    };
  // Two pictures of the chat's folder on lines of their own, and one at the address the prompt names.
  const elsewhere = /picture_probe (\S+)/.exec(prompt)?.[1];
  if (elsewhere !== undefined)
    return {
      text: [
        "Two pictures:",
        "",
        "![A small picture](shots/small.png)",
        "![A larger picture](shots/larger.png)",
        "",
        `One elsewhere: ![A map](${elsewhere})`,
      ].join("\n"),
    };
  return { text: "pong", thinking: "I will answer pong." };
}

const agentDir = process.argv[2];
if (agentDir === undefined) throw new Error("usage: fake-openai-server.ts <agentDir>");
// Next to the agent folder, not in it: omp watches its agent folder for settings changes, and a growing log there is noise to it.
const requestLog = Bun.file(path.join(path.dirname(agentDir), "requests.jsonl")).writer();
const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
/**
 * The usage a reply reports. A latest user message holding `cache_warm` reads 800 tokens back from the prompt cache,
 * and one holding `cache_cold` writes 800 into it again. Both prompts are 1,100 tokens, so a cold turn reprocesses
 * 1,100: 300 new tokens and the 800 written (#1390).
 */
function usageOf(request: Request) {
  const messages = request.messages ?? [];
  const lastUser = messages.findLastIndex((message) => message.role === "user");
  const prompt = lastUser < 0 ? "" : text(messages[lastUser]?.content);
  if (prompt.includes("cache_cold"))
    return {
      prompt_tokens: 1_100,
      completion_tokens: 5,
      total_tokens: 1_105,
      prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 800 },
    };
  if (prompt.includes("cache_warm"))
    return {
      prompt_tokens: 1_100,
      completion_tokens: 5,
      total_tokens: 1_105,
      prompt_tokens_details: { cached_tokens: 800 },
    };
  return usage;
}
const PAGE = `<html><head><title>Trees</title></head><body><article><h1>Trees</h1>${"<p>A tree has leaves, and in autumn it loses them all again.</p>".repeat(20)}</article></body></html>`;
/** A held reply streams this many lines before it waits for the spec's release (see holdForRelease). */
const HELD_AFTER_LINES = 8;
/** The text of the latest user message, so a keyword in an earlier message cannot hold or steer a later reply. */
function lastUserText(messages: readonly Message[] | undefined): string {
  const user = messages?.filter((message) => message.role === "user").at(-1);
  return user === undefined ? "" : text(user.content);
}

/** Keeps a held reply open with SSE comments until `file` exists, for at most four minutes. */
async function holdForRelease(
  controller: ReadableStreamDefaultController<string>,
  file: string,
): Promise<void> {
  for (let waited = 0; waited < 240_000 && !(await Bun.file(file).exists()); waited += 1000) {
    controller.enqueue(": held\n\n");
    await Bun.sleep(1000);
  }
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.endsWith("/models"))
      return Response.json({
        object: "list",
        data: [{ id: "fake-model", object: "model", owned_by: "fake" }],
      });
    // The web, for a chat whose program searches it by itself.
    if (url.pathname === "/page")
      return new Response(PAGE, { headers: { "content-type": "text/html" } });
    if (url.pathname === "/search")
      return Response.json({
        results: [
          { title: "Trees", url: "https://example.com/trees", highlights: ["A tree has leaves."] },
          { title: "Birds", url: "https://example.org/birds", highlights: ["A bird has wings."] },
        ],
      });
    // A provider's accounts, for a chat that signs in by itself: any code will do, and no old sign-in is renewed.
    if (url.pathname === "/token")
      return url.searchParams.has("code")
        ? Response.json({ access: "token", refresh: "renew", expires: Date.now() + 86_400_000 })
        : Response.json({ error: "invalid_grant" }, { status: 400 });
    if (!url.pathname.endsWith("/chat/completions"))
      return new Response("not found", { status: 404 });
    const body = (await request.json()) as Request;
    await requestLog.write(`${JSON.stringify(body)}\n`);
    await requestLog.flush();
    body.messages = body.messages?.filter(
      (message) => message.role !== "user" || !NEW_DAY.test(text(message.content).trim()),
    );
    if (steerStepUndone(body.messages)) await Bun.sleep(1_000);
    const value = reply(body);
    if ("refused" in value) {
      const { status, headers = {}, body } = value.refused;
      return Response.json(body, { status, headers });
    }
    if ("unauthorized" in value)
      return Response.json(
        {
          error: {
            message: value.unauthorized,
            type: "invalid_request_error",
            code: "invalid_api_key",
          },
        },
        { status: 401 },
      );
    if ("retryableFailure" in value)
      return Response.json(
        {
          error: {
            message: value.retryableFailure,
            type: "server_error",
            code: "service_unavailable",
          },
        },
        { status: 503 },
      );
    if ("failure" in value)
      return Response.json(
        { error: { message: value.failure, type: "invalid_request_error" } },
        { status: 400 },
      );
    if (!body.stream)
      return Response.json({
        id: "chatcmpl-fake",
        object: "chat.completion",
        created: 0,
        model: "fake-model",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: "text" in value ? value.text : null },
            finish_reason: "text" in value ? "stop" : "tool_calls",
          },
        ],
        usage: usageOf(body),
      });
    const base = {
      id: "chatcmpl-fake",
      object: "chat.completion.chunk",
      created: 0,
      model: "fake-model",
    };
    // A reply flagged `streamed` (the `stream_code` and `stream_reasoning` keywords) is sent in pieces, its reasoning
    // too, a little apart.
    const streamFailure = "text" in value ? value.streamFailure : undefined;
    const inPieces =
      ("streamed" in value && value.streamed === true) || streamFailure !== undefined;
    /** A call's own pieces: its name first, then what it is called with. */
    const callDeltas = (call: ToolCall, index: number): readonly object[] => {
      const id = call.id ?? `call_${call.tool}`;
      const args = JSON.stringify(call.args);
      const named = { index, id, type: "function" };
      if (!inPieces) return [{ ...named, function: { name: call.tool, arguments: args } }];
      return [
        { ...named, function: { name: call.tool, arguments: "" } },
        ...contentDeltas(args, true).map((piece) => ({ index, function: { arguments: piece } })),
      ];
    };
    const said = "text" in value ? value.text : "said" in value ? value.said : undefined;
    const chunks = [
      ...(value.thinking === undefined
        ? []
        : contentDeltas(value.thinking, inPieces).map((reasoning) => ({
            ...base,
            choices: [{ index: 0, delta: { reasoning_content: reasoning }, finish_reason: null }],
          }))),
      ...(said === undefined
        ? []
        : contentDeltas(said, inPieces).map((content) => ({
            ...base,
            choices: [{ index: 0, delta: { content }, finish_reason: null }],
          }))),
      ...("text" in value
        ? []
        : toolCallsOf(value).flatMap((call, index) =>
            callDeltas(call, index).map((delta) => ({
              ...base,
              choices: [{ index: 0, delta: { tool_calls: [delta] }, finish_reason: null }],
            })),
          )),
      {
        ...base,
        choices: [{ index: 0, delta: {}, finish_reason: "text" in value ? "stop" : "tool_calls" }],
      },
      { ...base, choices: [], usage: usageOf(body) },
    ];
    // A reply that fails after its text ends its stream with an error event, in place of the finish and the usage.
    const lines =
      streamFailure === undefined
        ? chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
        : [
            ...chunks.slice(0, -2).map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`),
            `data: ${JSON.stringify({ error: { message: streamFailure, type: "invalid_request_error" } })}\n\n`,
          ];
    const stream =
      inPieces ||
      body.messages?.some(
        (message) => message.role === "user" && text(message.content).includes("abort_slow"),
      ) === true;
    if (stream) {
      const holdUntilReleased = lastUserText(body.messages).includes("stream_held");
      const bodyStream = new ReadableStream({
        async start(controller) {
          if ("begins" in value && value.begins !== undefined) {
            controller.enqueue(": it begins\n\n");
            await Bun.sleep(value.begins);
          }
          for (const [index, line] of lines.entries()) {
            // A held reply streams its first lines, then waits for the spec's release before the rest.
            if (holdUntilReleased && index === HELD_AFTER_LINES) {
              await holdForRelease(controller, path.join(agentDir, "release-held-reply"));
            }
            controller.enqueue(line);
            await Bun.sleep(inPieces ? STREAMED_PIECE_DELAY_MS : 100);
          }
          if (streamFailure === undefined) controller.enqueue("data: [DONE]\n\n");
          controller.close();
        },
      });
      return new Response(bodyStream, { headers: { "content-type": "text/event-stream" } });
    }
    const payload = `${lines.join("")}data: [DONE]\n\n`;
    return new Response(payload, { headers: { "content-type": "text/event-stream" } });
  },
});
const disabledProviders =
  process.env.FAKE_OPENAI_ENABLE_RULES === "1"
    ? ["agents-md", "agents", "claude", "codex", "gemini", "github", "opencode"]
    : ["agents-md", "agents", "native", "claude", "codex", "gemini", "github", "opencode"];
/**
 * A long catalog when a test asks for one (`FAKE_EXTRA_MODELS`, through the harness's `serverEnv`): a provider of that
 * many more models, as a real provider such as OpenRouter lists hundreds.
 */
const extraModels = Number(process.env.FAKE_EXTRA_MODELS ?? "0");
const manyModels: string[] = [];
if (extraModels > 0) {
  manyModels.push(
    "  many:",
    `    baseUrl: http://127.0.0.1:${server.port}/v1`,
    "    auth: none",
    "    api: openai-completions",
    "    models:",
  );
  for (let index = 1; index <= extraModels; index += 1)
    manyModels.push(
      `      - id: many-model-${index}`,
      `        name: Many Model ${index}`,
      "        contextWindow: 128000",
    );
  manyModels.push("");
}
await Bun.write(
  path.join(agentDir, "config.yml"),
  [
    "disabledProviders:",
    ...disabledProviders.map((provider) => `  - ${provider}`),
    "",
    "retry:",
    "  maxRetries: 3",
    "  baseDelayMs: 50",
    "",
  ].join("\n"),
);
/** What the first model costs, in dollars for a million words either way, when a test asks for a price. */
const price = process.env.FAKE_OPENAI_PRICE;
await Bun.write(
  path.join(agentDir, "models.yml"),
  [
    "providers:",
    "  fake:",
    `    baseUrl: http://127.0.0.1:${server.port}/v1`,
    "    auth: none",
    "    api: openai-completions",
    "    models:",
    "      - id: fake-model",
    "        name: Fake Model",
    "        reasoning: true",
    ...(price === undefined
      ? []
      : [`        cost: { input: ${price}, output: ${price}, cacheRead: 0, cacheWrite: 0 }`]),
    // More models, one with a very long name and id, so layout tests see a list like a real one.
    "      - id: claude-3-5-sonnet-20240620",
    "        name: Claude Sonnet 3.5",
    "        contextWindow: 200000",
    "      - id: claude-3-haiku-20240307",
    "        name: Claude Haiku 3",
    // Said outright: omp 18.22 fills an unset field from its catalog, which marks this id as reasoning.
    "        reasoning: false",
    "        contextWindow: 200000",
    "      - id: claude-fable-5",
    "        name: Claude Fable 5",
    "        reasoning: true",
    "        contextWindow: 1000000",
    "      - id: a-model-with-a-deliberately-long-identifier-for-layout-checks-20261007",
    "        name: A model with a deliberately long display name to check that rows are cut with an ellipsis, not clipped",
    "        reasoning: true",
    "        contextWindow: 128000",
    "      - id: fake-vision",
    "        name: Fake Vision",
    "        reasoning: true",
    "        input: [text, image]",
    "        contextWindow: 128000",
    "",
    ...manyModels,
  ].join("\n"),
);
console.log(`READY ${server.port}`);
for await (const _ of Bun.stdin.stream()) {
}
await requestLog.end();
server.stop(true);
