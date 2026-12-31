/** The chats' own folders on the server, where the files of a message go: the app's port of them over a map. */
import { AppFailure, WorkspaceFilesPort } from "@omp-app/contracts";
import type { Registration } from "../lists/parts";

interface Upload {
  readonly path: string;
  readonly isNew: boolean;
  bytes: Buffer;
}
const HASH = "a".repeat(64);
const refused = (code: "not_found" | "conflict", message: string) =>
  new AppFailure({ code, message, retryable: false } as never);

export class Folders {
  /** Each file by its path, with what it holds. */
  readonly files = new Map<string, Buffer>();
  readonly trash = new Set<string>();
  #uploads = new Map<string, Upload>();
  #made = 0;

  /** A server started anew knows no upload of the one before. */
  forgets(): void {
    this.#uploads = new Map();
  }

  get registration(): Registration {
    const { files } = this;
    const pathOf = ({ folder, path }: never): string => `${folder}/${path}`;
    const handlers: Record<string, (args: never) => unknown> = {
      list: ({ folder }: { folder: string }) => {
        const inIt = [...files].filter(([path]) => path.startsWith(`${folder}/`));
        const entries = inIt.map(([path, { length: size }]) => ({
          name: path.slice(folder.length + 1),
          kind: "file",
          size,
          modifiedMs: 1,
          ignored: false,
        }));
        return { entries, truncated: false, total: entries.length };
      },
      stat: (args) => {
        const bytes = files.get(pathOf(args));
        if (bytes === undefined) throw refused("not_found", "No such file.");
        const { length: size } = bytes;
        return { kind: "file", size, modifiedMs: 1, hash: HASH, mediaType: "text/plain" };
      },
      beginWrite: (args: { expectedHash?: string | null }) => {
        this.#made += 1;
        const uploadId = `upload-${this.#made}-aaaaaaaaaaaaaaaa`;
        const isNew = args.expectedHash === null;
        this.#uploads.set(uploadId, {
          path: pathOf(args as never),
          isNew,
          bytes: Buffer.alloc(0),
        });
        return { uploadId };
      },
      writeChunk: ({ uploadId, bytes }: { uploadId: string; bytes: string }) => {
        const upload = this.#upload(uploadId);
        upload.bytes = Buffer.from(bytes, "base64");
        return { received: upload.bytes.length };
      },
      commit: ({ uploadId }: { uploadId: string }) => {
        const upload = this.#upload(uploadId);
        if (upload.isNew && files.has(upload.path)) throw refused("conflict", "It is there.");
        files.set(upload.path, upload.bytes);
        this.#uploads.delete(uploadId);
        return { hash: HASH };
      },
      trash: (args) => {
        const path = pathOf(args);
        if (!files.delete(path)) throw refused("not_found", "No such file.");
        this.trash.add(path);
        this.#made += 1;
        return { trashId: `trash-${this.#made}-aaaaaaaaaaaaaaaaa` };
      },
    };
    return {
      port: WorkspaceFilesPort,
      handlers: Object.fromEntries(
        Object.keys(WorkspaceFilesPort.methods).map((name) => [
          name,
          async (args: unknown) => {
            const answers = handlers[name];
            if (answers === undefined) throw refused("not_found", name);
            return answers(args as never);
          },
        ]),
      ),
    };
  }

  #upload(id: string): Upload {
    const upload = this.#uploads.get(id);
    if (upload === undefined) throw refused("not_found", "No such upload.");
    return upload;
  }
}
