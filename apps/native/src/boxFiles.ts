/**
 * The files picked for a chat's message box on their way into the chat's folder. Each shows in the box from the pick on,
 * whatever the line does; one that did not get there stays, with why, and a tap on it sends it again. They go one after
 * the other: a thin line brings the first one there sooner than all of them side by side. A file goes under its own name,
 * or `name (n).ext` when the folder holds that already, never over a file that is there.
 */
import type { AppClient } from "@omp-app/client";
import { type FolderPath, WorkspaceFilesPort, WorkspaceRelativePath } from "@omp-app/contracts";
import { File } from "expo-file-system";
import { keepBothName } from "../../ui/src/panels/files/names";
import type { PickedFile } from "./attachments";
import { type AttachedFile, attachedKey, boxAttachments } from "./boxAttachments";
import { failureText, sendFile } from "./fileTransfer";

/** The chat whose box they are in (`NativeChat`). */
export interface FilesChat {
  readonly box: string;
  localFolder(): Promise<FolderPath>;
}

export async function attachFiles(
  client: AppClient,
  chat: FilesChat,
  picked: readonly PickedFile[],
): Promise<void> {
  const items = picked.map(
    ({ uri, name, size }): AttachedFile => ({
      kind: "file",
      key: attachedKey(),
      uri,
      folder: null,
      name,
      size,
      sent: 0,
      done: false,
      failed: null,
    }),
  );
  boxAttachments.change(chat.box, (now) => [...now, ...items]);
  await sendEach(client, chat, items);
}

/** One after the other. */
export async function sendEach(
  client: AppClient,
  chat: FilesChat,
  items: readonly AttachedFile[],
): Promise<void> {
  for (const item of items) await sendAttached(client, chat, item);
}

/** The newest sending of each file: an earlier one, into the folder of a new chat opened before, says no more of it. */
const newest = new Map<string, symbol>();

/** Sends a file of the box, for the first time or again. */
export async function sendAttached(
  client: AppClient,
  chat: FilesChat,
  { key, uri, name, size }: AttachedFile,
): Promise<void> {
  const mine = Symbol(name);
  newest.set(key, mine);
  const say = (now: Partial<AttachedFile>) => {
    if (newest.get(key) === mine) boxAttachments.uploaded(key, now);
  };
  say({ failed: null, sent: 0 });
  try {
    if (!new File(uri).exists)
      throw new Error("The selected file is no longer on the phone. Add it again.");
    const folder = await chat.localFolder();
    say({ folder });
    const taken = new Set([
      ...(await client.port(WorkspaceFilesPort).list({ folder, showIgnored: true })).entries.map(
        (entry) => entry.name,
      ),
      // The box's other files, on their way there too.
      ...boxAttachments
        .of(chat.box)
        .flatMap((each) =>
          each.kind === "file" && each.key !== key && each.folder !== null ? [each.name] : [],
        ),
    ]);
    const there = taken.has(name) ? keepBothName(name, taken) : name;
    say({ name: there });
    const path = WorkspaceRelativePath.parse(there);
    const sent = await sendFile(client, folder, path, { uri, size }, null, (bytes) =>
      say({ sent: bytes }),
    );
    if (sent.kind === "conflict")
      throw new Error(`${there} was not uploaded because a file with this name already exists.`);
    say({ done: true });
  } catch (failure) {
    say({ failed: failureText(failure) });
  }
  if (newest.get(key) === mine) newest.delete(key);
}
