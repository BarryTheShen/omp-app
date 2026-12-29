/** Where pi's sign-ins are, and what is known of them beside. */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeFileAtomic } from "../../modules/A1/fs/atomic-file";
import { type FileWatcher, watchFile } from "../../modules/A1/fs/file-watcher";

type Times = Record<string, number>;

/** pi's own file of the person's sign-ins, its terminal program's too. */
export const signInsOf = (home: string): string => join(home, ".pi", "agent", "auth.json");

/**
 * When somebody last signed in to a provider, beside the chats (`root`: their folder): pi's own file has no time, and is
 * written again with each token that is renewed. A chat that stopped for want of a sign-in is tried again by it.
 */
const fileOf = (root: string): string => join(dirname(root), "signed-in.json");

export async function signedInTimes(root: string): Promise<Times> {
  try {
    return JSON.parse(await readFile(fileOf(root), "utf8")) as Times;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

export async function noteSignIn(root: string, provider: string): Promise<void> {
  const times = { ...(await signedInTimes(root)), [provider]: Date.now() };
  await writeFileAtomic(fileOf(root), JSON.stringify(times));
}

/** Hears each sign-in made in another chat, wherever its person sits. */
export const onSignIn = (root: string, listener: () => void): FileWatcher =>
  // One that is not heard shows with the next message: the chat looks again then.
  watchFile(fileOf(root), listener, { onError: () => undefined });

/** By which OpenAI tells one installation of a program from another: made up once, and kept beside the chats. */
export async function deviceId(root: string): Promise<string> {
  const file = join(dirname(root), "device-id");
  const id = await readFile(file, "utf8").catch(() => "");
  if (id !== "") return id;
  const made = crypto.randomUUID();
  await writeFileAtomic(file, made);
  return made;
}
