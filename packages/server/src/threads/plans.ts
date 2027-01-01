import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type ThreadId,
  type WorkThreadAnswer,
  WorkThreadId,
  type WorkThreadPlan,
  type WorkThreadPlans,
  type WorkThreadSummary,
} from "@omp-app/contracts";
import { z } from "zod";
import { readKeptEntries, writeFileAtomic } from "../modules/A1/fs";
import { askerOf } from "./shared";
import { WorkThreadRefused, type WorkThreadStore } from "./store";

/**
 * The person's yes before a feature is built that one chat asked another for: the chat that builds posts its plan in the
 * thread as a question (`thread_ask` with `plan`), and until they said yes the thread takes no steps, no commits and no
 * close. How it stands is read from the thread's own entries; which question was the plan is kept beside the threads, not in
 * their timelines, as the questions' types are.
 */
const FILE = "plans.json";

const Plan = z.object({ thread: WorkThreadId, ask: z.string(), question: z.string() });
type Plan = z.infer<typeof Plan>;
/** Since when threads wait for a yes: those from before the first start with this go on as they are. */
const Since = z.object({ since: z.number() });

/** The options of a plan, by how their words begin: those that let the chat build, and the two that do not. */
const OPTIONS = [
  { added: { label: "Build it" }, stands: "yes", begins: /^build it\b/i },
  {
    // The pick alone tells the chat nothing it could change.
    added: { label: "Change it", description: "Say what, in a note or a reply" },
    stands: "changes",
    begins: /^change it\b/i,
  },
  { added: { label: "Don't build it" }, stands: "no", begins: /^don['’]t build it\b/i },
] as const;
/** The entries after which a plan may stand otherwise. */
const MOVES: ReadonlySet<string> = new Set(["answer", "kind", "owner", "state"]);
const optionOf = (label: string) => OPTIONS.find(({ begins }) => begins.test(label.trim()));

/**
 * A plan's options as they are asked: those the chat gave, then the ones of the three it left out. One that is none of
 * them is refused: nobody could tell whether it lets the chat build.
 */
export function planOptions(given: readonly unknown[]): readonly unknown[] {
  const labels = given.map((option) => {
    const label = (option as { label?: unknown } | null)?.label;
    return typeof label === "string" ? label : "";
  });
  const other = labels.find((label) => optionOf(label) === undefined);
  if (other !== undefined)
    throw new WorkThreadRefused(
      `plan: each option begins with "Build it" (you may build then), "Change it" or "Don't build it"; "${other}" does not`,
    );
  const left = OPTIONS.filter(({ begins }) => !labels.some((label) => begins.test(label.trim())));
  return [...given, ...left.map(({ added }) => added)];
}

/** What an answer to a plan says; null for a skipped or withdrawn one, which is as no plan. */
function standsBy(answer: WorkThreadAnswer): WorkThreadPlan["stands"] | null {
  if (answer.skipped) return null;
  const [pick] = answer.picked;
  return pick === undefined ? "answered" : (optionOf(pick)?.stands ?? "changes");
}

/** What the chat that builds may do now that the person answered the plan, for the notice with the answer. */
export function nextAfter(answer: WorkThreadAnswer): string {
  switch (standsBy(answer)) {
    case "yes":
      return "The user said yes: build it.";
    case "changes":
      return "The user wants changes first: post the changed plan (thread_ask with plan: true), and build nothing before their yes.";
    case "no":
      return "The user said no: do not build it, and close the thread with why (thread_state).";
    case "answered":
      return "The user answered the plan in their own words: do what they say, and if they ask for something else than the plan, post it again (thread_ask with plan: true) before you build.";
    default:
      return "The user skipped the plan, which is neither a yes nor a no: build nothing of it, and go on with other work. Say in the thread that it rests, and post a plan again (thread_ask with plan: true) once there is something new to decide.";
  }
}

type Held = Pick<WorkThreadSummary, "id" | "kind" | "owner" | "createdAt">;

/**
 * Since when plans were asked for, by the oldest file set aside as unreadable; null when there is none. Counted
 * from the start that could not read it, every feature open then would be built without a yes.
 */
async function sinceBefore(folder: string): Promise<{ since: number; file: string } | null> {
  const aside = `${FILE}.unreadable-`;
  const times = (await readdir(folder))
    .filter((name) => name.startsWith(aside))
    .map((name) => Number(name.slice(aside.length)))
    .filter(Number.isSafeInteger)
    .toSorted((a, b) => a - b);
  const [oldest] = times;
  if (oldest === undefined) return null;
  const text = await readFile(join(folder, `${aside}${oldest}`), "utf8").catch(() => "");
  const since = Number(/"since":\s*(\d+)\s*\}/.exec(text)?.[1] ?? oldest);
  return { since, file: `${aside}${times.at(-1)}` };
}

export class ThreadPlans {
  readonly #store: WorkThreadStore;
  readonly #listeners = new Set<() => void>();
  readonly #stop: () => void;
  #since: number;
  #plans: readonly Plan[] = [];
  /** What this version cannot read of the file: written back as it was. */
  #unread: readonly unknown[] = [];
  #writing: Promise<unknown> = Promise.resolve();

  private constructor(store: WorkThreadStore, now: () => number) {
    this.#store = store;
    this.#since = now();
    this.#stop = store.subscribe(({ id }, entry) => {
      if (
        entry !== undefined &&
        MOVES.has(entry.type) &&
        this.#plans.some(({ thread }) => thread === id)
      )
        this.#changed();
    });
  }

  /** What is kept in the threads' folder; the first start with it keeps the moment. */
  /** `onProblem` hears of a file that could not be read: which plans had an answer is not known then. */
  static async open(
    store: WorkThreadStore,
    now: () => number = Date.now,
    onProblem?: (problem: string) => void,
  ): Promise<ThreadPlans> {
    const plans = new ThreadPlans(store, now);
    const kept = await readKeptEntries(join(store.folder, FILE), "list", z.union([Plan, Since]));
    const read = kept?.read.map(([, each]) => each) ?? [];
    plans.#plans = read.filter((each) => "thread" in each);
    plans.#unread = kept?.unread.map(([, each]) => each) ?? [];
    const since = read.find((each) => "since" in each);
    if (since !== undefined) plans.#since = since.since;
    else {
      const before = await sinceBefore(store.folder);
      if (before !== null) {
        plans.#since = before.since;
        onProblem?.(
          `${FILE} could not be read and lies beside it as ${before.file}: a thread whose plan was answered waits for one again`,
        );
      }
      await plans.#write().catch(() => undefined);
    }
    return plans;
  }

  close(): void {
    this.#stop();
    this.#listeners.clear();
  }

  /** `changed`: a thread's plan stands otherwise now. */
  subscribe(changed: () => void): () => void {
    this.#listeners.add(changed);
    return () => void this.#listeners.delete(changed);
  }

  isPlan(thread: WorkThreadId, ask: string, question: string): boolean {
    return this.#plans.some(
      (each) => each.thread === thread && each.ask === ask && each.question === question,
    );
  }

  /** The chat posted its plan: this question. */
  async said(thread: WorkThreadId, ask: string, question: string): Promise<void> {
    if (this.isPlan(thread, ask, question)) return;
    this.#plans = [...this.#plans, { thread, ask, question }];
    this.#changed();
    await this.#write();
  }

  /** Whether a thread waits for the person's yes to a plan: a feature that a chat asked another one for. */
  needsYes({ id, kind, owner, createdAt }: Held): boolean {
    if (kind !== "feature" || createdAt < this.#since) return false;
    const asker = this.#askerOf(id);
    return asker !== null && asker !== owner;
  }

  /** For the apps, by thread; a closed one waits for nothing. */
  all(): WorkThreadPlans {
    const all: WorkThreadPlans = {};
    for (const id of new Set(this.#plans.map(({ thread }) => thread))) {
      const summary = this.#store.read(id)?.summary;
      const plan = summary !== undefined && this.needsYes(summary) ? this.#newest(id) : null;
      if (plan !== null && (plan.stands !== "waits" || summary?.state === "open"))
        all[id] = { stands: plan.stands, at: plan.at };
    }
    return all;
  }

  /**
   * Why a thread takes no steps, commits or releases now, and what to do instead; null: it takes them. `closing`: whether
   * it may be closed, by this chat (null: by a job).
   */
  heldBack(thread: Held, closing?: { readonly by: ThreadId | null }): string | null {
    if (!this.needsYes(thread)) return null;
    const { id } = thread;
    const asker = this.#askerOf(id);
    if (closing !== undefined && closing.by === asker) return null;
    const plan = this.#newest(id);
    const nothing = "takes no steps, commits or close before the user's yes";
    const moot =
      closing === undefined
        ? ""
        : ` If there is nothing to build (the app has it already, or another thread does it), say so in the thread: chat ${asker}, which asked for it, may close it.`;
    switch (plan?.stands) {
      case undefined:
        return `Thread ${id} is a feature that one chat asked another for and ${nothing}: its plan comes first, as a question to them in it (thread_ask with plan: true).${moot}`;
      case "waits":
        return `Thread ${id} ${nothing} to the plan in it (ask ${plan.ask}): wait for their answer, which the chat that builds gets as a notice. If they answered it in words since, in this thread or in a chat, record that: thread_resolve with this ask, and \`quotes\` of what they said.${moot}`;
      case "changes":
        return `Thread ${id} ${nothing}, and they asked for changes to the plan: post the changed one in it (thread_ask with plan: true).${moot}`;
      case "no":
        return closing === undefined
          ? `The user said no to the plan in thread ${id}: do not build it, and close the thread with why (thread_state). If they want it after all, post the plan again (thread_ask with plan: true).`
          : null;
      default:
        return null;
    }
  }

  #askerOf(id: WorkThreadId): ThreadId | null {
    return askerOf(this.#store.read(id)?.entries[0]);
  }

  /** The plan that counts: the last one that was neither taken back nor skipped. */
  #newest(id: WorkThreadId): (WorkThreadPlan & Pick<Plan, "ask">) | null {
    const { entries = [] } = this.#store.read(id) ?? {};
    for (const { thread, ask, question } of this.#plans.toReversed()) {
      const asked = thread === id ? entries.find((entry) => entry.id === ask) : undefined;
      if (asked === undefined) continue;
      const said = entries.findLast(
        (entry) => entry.type === "answer" && entry.ask === ask && entry.questionId === question,
      );
      if (said?.type !== "answer") return { stands: "waits", at: asked.at, ask };
      const stands = standsBy(said.answer);
      if (stands !== null) return { stands, at: said.at, ask };
    }
    return null;
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  /** One write after another, each the newest state. */
  #write(): Promise<unknown> {
    this.#writing = this.#writing
      .catch(() => undefined)
      .then(() =>
        writeFileAtomic(
          join(this.#store.folder, FILE),
          `${JSON.stringify([{ since: this.#since }, ...this.#plans, ...this.#unread])}\n`,
        ),
      );
    return this.#writing;
  }
}
