/**
 * A chat as a process of its own, for every harness but omp: its link to the server, its file, its turns and its end. The
 * server starts it in the chat's folder with the folder of its harness's chats, and for one that goes on with its file.
 *
 * It ends once the server closes the link or hands it a signal: what runs is stopped then, and stands in the chat's file
 * as far as it came.
 */
import type { ChatHostHello } from "@omp-app/contracts/chat-host";
import { ChatFile } from "./chat-file";
import { ChatFrame, type ChatMethods } from "./frame";
import { openLink } from "./link";
import { Turns, type TurnsOptions } from "./turns";

/** What a harness brings to its chats. */
export interface HarnessedChat extends Pick<TurnsOptions, "answer" | "state"> {
  /** What it answers beside its turns: its models, and what more it has. */
  readonly methods: ChatMethods;
}

/** The chat, as its harness has it. */
export interface OpenChat {
  readonly frame: ChatFrame;
  /** Its file; another's once the chat began anew. */
  readonly file: () => ChatFile;
}

export async function runProgram(
  who: Required<Pick<ChatHostHello, "harness" | "version">>,
  harnessed: (chat: OpenChat) => HarnessedChat,
): Promise<never> {
  const opened = await openLink(process.argv.slice(2), () => process.exit(1));
  if (opened === null) return process.exit(1);
  const { link, rest } = opened;
  try {
    const [root, saved] = rest;
    if (root === undefined) throw new Error("The folder of the chats is missing.");
    const frame = new ChatFrame(link);
    const failed = (error: Error): void =>
      frame.emit({
        type: "notice",
        level: "error",
        message: `The chat could not be saved: ${error.message}`,
      });
    const begin = (): ChatFile => ChatFile.begin(root, process.cwd(), failed);
    const file = saved === undefined ? begin() : ChatFile.open(saved, failed);
    const { answer, state, methods } = harnessed({ frame, file: () => turns.file });
    const turns = new Turns({ frame, file, another: begin, answer, state });
    frame.introduce({ ...turns.methods, ...methods }, () => ({
      ...who,
      session: { id: turns.file.id, file: turns.file.path, cwd: turns.file.folder },
    }));
    const stopHandback = link.handBackWhenAlone(() => turns.idle);
    for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, link.stopInput);
    await frame.serve({
      // A page or a server that joins is shown what is live at once, whatever else is being answered.
      outsideTheOrder: new Set(["replay_live", "live_events"]),
      close: () => turns.close(),
    });
    stopHandback();
  } catch (error) {
    link.log(`Error: ${error instanceof Error ? error.message : String(error)}`);
    return process.exit(1);
  }
  return process.exit((await link.close()) ? 0 : 1);
}
