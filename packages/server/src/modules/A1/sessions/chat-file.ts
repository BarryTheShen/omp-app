import { constants } from "node:fs";
import { type FileHandle, open } from "node:fs/promises";

/**
 * Opens a chat's file for reading. An agent writes in its own folder of chats as it likes: a pipe laid in a file's place
 * there was waited for without end, each time by one of the few threads that read for the whole server.
 */
export async function openChatFile(path: string): Promise<FileHandle> {
  // Windows knows no such flag, and has no such pipes.
  const handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  if ((await handle.stat()).isFile()) return handle;
  await handle.close();
  throw new Error(`${path} is not a file.`);
}
