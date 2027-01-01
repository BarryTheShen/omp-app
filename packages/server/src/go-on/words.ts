/**
 * What two chats read when the person goes on with the one in the other (`runtime.ts`). The apps show the first line as a
 * heading and the summary under it (`describeNotice`); older ones show all of it.
 */
import type { WorkThreadSummary } from "@omp-app/contracts";
import type { LeaveNoticeParams, SummedUpForAnother } from "@omp-app/contracts/chat-host";
import { setIn, titled } from "../threads/words";

/** The source of the first message of the chat that goes on, and of the line in the one it goes on from. */
export const EARLIER_CHAT = "earlier-chat";
export const LATER_CHAT = "later-chat";

export interface NamedChat {
  readonly id: string;
  /** null: it has no name yet. */
  readonly title: string | null;
  /** The program that runs it, by its name. */
  readonly on: string;
}

/** What is the new chat's from now on. */
export interface GoesOver {
  readonly threads: readonly Pick<WorkThreadSummary, "id" | "title" | "kind">[];
  /** The feature requests for the app. */
  readonly requests: boolean;
  /** A line for each. */
  readonly wakeUps: readonly string[];
}

export interface Earlier extends GoesOver {
  readonly chat: NamedChat;
  readonly file: string;
  readonly written: SummedUpForAnother;
  /** What waited there and that chat had not taken up comes after this. */
  readonly more: boolean;
  /** What goes on in the other chat. */
  readonly stays: readonly string[];
}

const named = ({ title, id, on }: NamedChat): string =>
  `${titled(title ?? "Untitled chat")} (${id}), which runs on ${on}`;

const threadsNamed = (threads: GoesOver["threads"]): string =>
  threads.map(({ id, title, kind }) => `- ${id}: ${titled(title)} (${kind})`).join("\n");

/** The first message of the chat that goes on. Only the app's own lines begin at the margin. */
export function earlierWords(earlier: Earlier): string {
  const { chat, file, written, threads, requests, wakeUps, more, stays } = earlier;
  const { summary, problem, last } = written;
  const parts = [
    `The user goes on here with the work of the chat ${named(chat)}. You know nothing of it but what stands here.`,
  ];
  if (summary !== null) parts.push("# Its summary", setIn(summary));
  if (problem !== undefined)
    parts.push(
      "# What the summary lacks",
      `${summary === null ? "No summary of it could be written" : "It is an earlier one, as none could be written now"} (${problem}). Look into the chat's file for what you miss.`,
    );
  parts.push(
    "# Its last messages",
    `Word for word, the oldest first:\n\n${setIn(last)}`,
    "# Where all of it is",
    `${file}, one JSON object in a line. It may be long: search it for what you miss rather than reading it whole.`,
  );
  if (threads.length > 0)
    parts.push(
      "# Workbench threads",
      `These are this chat's from now on, in place of that one's (thread_read before you take one up):\n${threadsNamed(threads)}`,
    );
  if (requests)
    parts.push(
      "# Feature requests",
      "What the other chats ask of the app itself comes to this chat from now on, in place of that one: each in a Workbench thread.",
    );
  if (wakeUps.length > 0)
    parts.push(
      "# Wake-ups",
      `These wake this chat from now on, in place of that one (the wake_up tool changes them):\n${wakeUps.join("\n")}`,
    );
  if (stays.length > 0)
    parts.push("# Still at work in that chat, and reporting there", `${stays.join(", ")}.`);
  parts.push(
    "# Now",
    more
      ? "What waited there and that chat had not taken up yet follows as the next message here: do that."
      : "Begin nothing yet: say in two or three sentences what you take up and what would come next, and let the user say.",
  );
  return parts.join("\n\n");
}

/** What the chat it goes on from is told, for its next turn. */
export function laterWords(
  chat: NamedChat,
  { threads, requests, wakeUps }: GoesOver,
): Pick<LeaveNoticeParams, "source" | "text"> {
  const text = [
    `The user went on with this chat's work in a new one, ${named(chat)}. It has a summary of this chat and its last messages. Leave the work to it; what the user asks here is still for this chat.`,
    ...(threads.length === 0
      ? []
      : [`These Workbench threads are that chat's from now on:\n${threadsNamed(threads)}`]),
    ...(requests ? ["The feature requests for the app come to that chat from now on."] : []),
    ...(wakeUps.length === 0
      ? []
      : [`These wake-ups wake that chat from now on:\n${wakeUps.join("\n")}`]),
  ].join("\n\n");
  return { source: LATER_CHAT, text };
}
