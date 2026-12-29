/**
 * When somebody last signed in to a provider of pi's, written beside its chats: pi's own file of sign-ins has no time, and
 * is written again with each token that is renewed. A chat that stopped for want of a sign-in is tried again by it.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

type Times = Record<string, number>;

/** `root`: the folder of pi's chats. */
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
  const file = fileOf(root);
  const times = { ...(await signedInTimes(root)), [provider]: Date.now() };
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const unfinished = `${file}.${crypto.randomUUID()}.tmp`;
  await writeFile(unfinished, JSON.stringify(times), { mode: 0o600 });
  await rename(unfinished, file);
}

/** By which OpenAI tells one installation of a program from another: made up once, and kept beside the chats. */
export async function deviceId(root: string): Promise<string> {
  const file = join(dirname(root), "device-id");
  const id = await readFile(file, "utf8").catch(() => "");
  if (id !== "") return id;
  const made = crypto.randomUUID();
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, made, { mode: 0o600 });
  return made;
}
