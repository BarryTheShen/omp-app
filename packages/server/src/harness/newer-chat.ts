import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { AppFailure } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";

/**
 * A chat, or one to begin, of a harness that this server does not have: a newer version of the app has it, and the person
 * went back to this one. It is not gone. Its file stays where it is, and what waits for it waits until a server that knows
 * its harness runs again.
 */
export class NewerChat extends AppFailure {
  constructor(harness: string) {
    super({
      code: "unavailable",
      message: `This chat needs a newer version of ${brand.name}: this one cannot run chats of “${harness}”.`,
      retryable: false,
    });
  }
}

/** What lies in a folder: nothing when there is none, or a file in its place. */
const namesIn = (folder: string): Promise<string[]> =>
  readdir(folder).catch((failure: NodeJS.ErrnoException) => {
    if (failure.code === "ENOENT" || failure.code === "ENOTDIR") return [];
    throw failure;
  });

/** Whether any chat of a harness but omp is on this computer, whichever it is of. */
export async function hasOthersChats(chats: string): Promise<boolean> {
  for (const harness of await namesIn(chats)) {
    const sessions = join(chats, harness, "sessions");
    for (const folder of await namesIn(sessions))
      if ((await namesIn(join(sessions, folder))).some((name) => name.endsWith(".jsonl")))
        return true;
  }
  return false;
}

/**
 * The harness of a chat whose file lies among those of one this server does not have; null for every other chat. Each
 * harness but omp keeps its chats in a folder by its id (`<chats>/<harness>/sessions`), laid out as omp's.
 */
export async function newerHarness(
  chats: string,
  known: readonly string[],
  threadId: string,
): Promise<string | null> {
  for (const harness of await namesIn(chats)) {
    if (known.includes(harness)) continue;
    const sessions = join(chats, harness, "sessions");
    for (const folder of await namesIn(sessions)) {
      const files = await namesIn(join(sessions, folder));
      if (files.some((name) => name.endsWith(`_${threadId}.jsonl`))) return harness;
    }
  }
  return null;
}
