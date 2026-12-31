/**
 * Each running chat's state as it was last known on this phone, for the background check's news: from the check before,
 * and from the app itself while it is in front. From the checks alone, a chat the person watched end was told as done
 * hours later.
 */
import type { RunningChat, ThreadId } from "@omp-app/contracts";
import { File, Paths } from "expo-file-system";
import type { Known } from "./inboxFeed";

const kept = () => new File(Paths.document, "background-check.json");

export function readKnownChats(): Known | null {
  try {
    const file = kept();
    if (!file.exists) return null;
    const saved = JSON.parse(file.textSync()) as {
      chats: {
        threadId: string;
        state: RunningChat["state"];
        title: string;
        sessionFile: string;
      }[];
    };
    return new Map(
      saved.chats.map((chat) => [
        chat.threadId as ThreadId,
        {
          state: chat.state,
          chat: {
            threadId: chat.threadId as ThreadId,
            title: chat.title,
            sessionFile: chat.sessionFile as never,
          },
        },
      ]),
    );
  } catch {
    return null;
  }
}

/** What was written last this launch: most lists change nothing of it. */
let written = "";
export function keepKnownChats(known: Known): void {
  const now = JSON.stringify({
    chats: [...known.values()].map(({ state, chat }) => ({
      threadId: chat.threadId,
      state,
      title: chat.title,
      sessionFile: chat.sessionFile,
    })),
  });
  if (now === written) return;
  written = now;
  try {
    kept().writeSync(now);
  } catch {
    // The next background check compares with what was kept before.
  }
}

/**
 * Whether the server's own pushes reach this phone (`isPad`: this iPad): through Bark, or through the web app on its Home
 * Screen, which the server lists by the device's name. Each of its chats was told of there at once, and the check told of
 * it again hours later, read or not.
 */
export const isToldByPush = (
  bark: boolean,
  devices: readonly { readonly device: string }[],
  isPad: boolean,
): boolean => bark || devices.some(({ device }) => device === (isPad ? "iPad" : "iPhone"));
