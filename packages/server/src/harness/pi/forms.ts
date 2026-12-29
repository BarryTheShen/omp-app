/**
 * pi's tools by the names and arguments the app's cards read, as they are told and stand in the chat's file, and back: a
 * model that goes on is to find its calls as it made them.
 */
import type { ChatMessage, ToolCallContent } from "@omp-app/contracts/chat";

type Args = Readonly<Record<string, unknown>>;

/** What a changed call or result keeps of pi's. */
interface AsMade {
  readonly name: string;
  readonly arguments?: Args;
}

const FORMS: Readonly<
  Record<string, (args: Args) => { readonly name: string; readonly args: Args }>
> = {
  // The app's file finder has its folder and its pattern in one.
  find: ({ pattern, path, ...rest }) => ({
    name: "glob",
    args: {
      ...rest,
      path: [path, pattern].filter((part) => typeof part === "string" && part !== "").join("/"),
    },
  }),
  // The app's `read` lists a folder.
  ls: ({ path, ...rest }) => ({ name: "read", args: { ...rest, path: path ?? "." } }),
  grep: ({ ignoreCase, ...rest }) => ({
    name: "grep",
    args: ignoreCase === true ? { ...rest, i: true } : rest,
  }),
};

/** A call's name and arguments for the app. */
export function shownCall(
  name: string,
  args: unknown,
): { readonly name: string; readonly args: unknown } {
  const form = FORMS[name];
  return form === undefined ? { name, args } : form((args ?? {}) as Args);
}

/** A reply or a tool's result for the app; the same one when nothing of it differs. */
export function shown<Message extends ChatMessage>(message: Message): Message {
  if (message.role === "toolResult") {
    const { name } = shownCall(message.toolName, {});
    if (name === message.toolName) return message;
    const harness: AsMade = { name: message.toolName };
    return { ...message, toolName: name, harness };
  }
  if (message.role !== "assistant") return message;
  if (!message.content.some((part) => part.type === "toolCall" && part.name in FORMS))
    return message;
  const content = message.content.map((part) => {
    if (part.type !== "toolCall" || !(part.name in FORMS)) return part;
    const { name, args } = shownCall(part.name, part.arguments);
    const harness: AsMade = { name: part.name, arguments: part.arguments };
    return { ...part, name, arguments: args as ToolCallContent["arguments"], harness };
  });
  return { ...message, content };
}

/** A message of the file as pi made it. */
export function asCalled(message: ChatMessage): ChatMessage {
  if (message.role === "toolResult") {
    const { harness, ...rest } = message as typeof message & { harness?: AsMade };
    return harness === undefined ? message : { ...rest, toolName: harness.name };
  }
  if (message.role !== "assistant") return message;
  if (!message.content.some((part) => part.type === "toolCall" && "harness" in part))
    return message;
  const content = message.content.map((part) => {
    if (part.type !== "toolCall") return part;
    const { harness, ...rest } = part as ToolCallContent & { harness?: AsMade };
    if (harness === undefined) return part;
    return { ...rest, name: harness.name, arguments: { ...harness.arguments } };
  });
  return { ...message, content };
}
