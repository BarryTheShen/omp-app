import type { AppClient } from "@omp-app/client";
import type { ChatHostMethod } from "@omp-app/contracts/chat-host";

/**
 * Which of the app's features a chat has. A chat runs on a harness: omp, or another program the server names
 * (`host.harnesses`). omp's chats have them all. Another program says which methods it answers, and one of them decides
 * each group of features here: what a chat lacks is not offered, nor asked for as it opens.
 */
const DECIDED_BY = {
  /** The thinking level: its menu and its key. */
  thinking: "set_thinking_level",
  /** Models by role: the Models dialog, the keys that switch the role, a role's rows in the model menu. */
  roles: "get_role_models",
  /** Questions as one card, with checkboxes and typed answers. */
  questions: "set_ask_dialog",
  /** The app's own tools for its agent: Workbench's, with which it writes in your threads, and those of a page around it. */
  appTools: "set_thread_tools",
  plan: "set_plan_mode",
  goal: "goal",
  /** Side questions (`/btw`). */
  asides: "btw",
  subagents: "get_subagents",
  /** A message to a subagent that has finished, which goes on with it. */
  wakesSubagents: "wake_subagent",
  jobs: "get_jobs",
  /** `!` in the message box. */
  shell: "bash",
  /** `$` in the message box. */
  python: "python",
  /** Edit on a message: the chat goes back to before it. */
  rewind: "navigate_tree",
  /** What `/` lists. */
  commands: "get_available_commands",
  /** What extensions offer for `@`, beside the folder's files. */
  mentions: "extension_completions",
  /** Its providers' accounts. */
  signIn: "login",
  searchEngines: "get_search_engines",
  /** What the chat spent and holds. */
  statistics: "get_session_stats",
} as const satisfies Record<string, ChatHostMethod>;

/**
 * What no method says, so that a program names it (`HarnessInfo.features`): its accounts' limits (a pause at a percentage,
 * a budget, a message for when the window resets); saved secrets, which it puts in the place of their names; a to-do
 * list in its chats' state; and more than one account of a provider at a time.
 */
const NAMED = ["limits", "secrets", "todos", "accounts"] as const;

export type ChatFeature = keyof typeof DECIDED_BY | (typeof NAMED)[number];
export type Lacks = ReadonlySet<ChatFeature>;

/** An omp chat's, and one whose harness nobody named: that is omp's too. */
export const LACKS_NOTHING: Lacks = new Set();

/** What a chat of another harness lacks, whose program answers `methods` and names `features`. */
export function lacksOf(methods: readonly string[], features: readonly string[] = []): Lacks {
  const answered = new Set(methods);
  const decided = Object.entries(DECIDED_BY) as [ChatFeature, string][];
  return new Set([
    ...NAMED.filter((feature) => !features.includes(feature)),
    ...decided.filter(([, method]) => !answered.has(method)).map(([feature]) => feature),
  ]);
}

/**
 * Asks for the harness of each chat in the answer, of a server that runs others' chats than omp's. Any other is asked as
 * before, and all its chats are omp's.
 */
export const naming = (client: Pick<AppClient, "harnesses">): { harnesses?: true } =>
  client.harnesses.some(({ id }) => id !== "omp") ? { harnesses: true } : {};

/** The chats that are not omp's, by id, as lists and opens named their harness: known from the first frame of a chat. */
const others = new Map<string, string>();

/** Keeps whose chats these are, from an answer that names it (`naming`): one without a harness is omp's. */
export function noteHarnesses(
  chats: Iterable<{ readonly id: string; readonly harness?: string | undefined }>,
): void {
  for (const { id, harness } of chats)
    if (harness === undefined) others.delete(id);
    else others.set(id, harness);
}

/**
 * Notes those of a list that name another program than omp's. The others keep what is known of them: a server that was
 * not asked, or cannot tell, names none.
 */
export function noteNamed(
  chats: Iterable<{ readonly threadId: string; readonly harness?: string | undefined }>,
): void {
  for (const { threadId, harness } of chats)
    if (harness !== undefined) others.set(threadId, harness);
}

/** The harness of chat `id`; undefined for omp's, and for a chat nothing was said of. */
export const harnessOf = (id: string | null): string | undefined =>
  id === null ? undefined : others.get(id);

/**
 * Whether chat `id`, which need not be open here, has a feature, as far as a list named its program; with no chat, or one
 * nothing was said of, as omp's.
 */
export function chatHas(
  client: Pick<AppClient, "harnesses">,
  id: string | null,
  feature: ChatFeature,
): boolean {
  const harness = harnessOf(id);
  if (harness === undefined) return true;
  const named = client.harnesses.find((each) => each.id === harness);
  return !lacksOf(named?.methods ?? [], named?.features).has(feature);
}
