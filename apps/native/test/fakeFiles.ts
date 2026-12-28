/**
 * An in-memory `expo-file-system` for tests of what the phone keeps in its documents. Bun's module mocks reach every
 * test file of a run and the last one registered wins, so every test file that needs it imports this one.
 */
import { mock } from "bun:test";

export const files = new Map<string, string>();
/** When each was written: a count, as a file's time here. */
const written = new Map<string, number>();
let writes = 0;
/** `writesLater`: a write is done a moment after its call, as iOS does it. */
export const phone = {
  writesLater: false,
  /** What a request for `url` with these headers brings; it throws as iOS does. */
  download: async (_url: string, _headers: Record<string, string>): Promise<Uint8Array> => {
    throw new Error("no network");
  },
};

const pathOf = (parent: unknown): string =>
  parent instanceof FakeDirectory ? parent.key : String(parent);

export class FakeDirectory {
  readonly key: string;
  readonly name: string;
  constructor(parent: unknown, ...names: string[]) {
    this.name = names.at(-1) ?? "";
    this.key = [pathOf(parent), ...names].join("/");
  }
  get exists(): boolean {
    return [...files.keys()].some((key) => key.startsWith(`${this.key}/`));
  }
  create(): void {}
  delete(): void {
    for (const key of [...files.keys()]) if (key.startsWith(`${this.key}/`)) files.delete(key);
  }
  /** What lies in it: files, and folders with what lies in them. */
  list(): (FakeFile | FakeDirectory)[] {
    const names = [...files.keys()]
      .filter((key) => key.startsWith(`${this.key}/`))
      .map((key) => key.slice(this.key.length + 1).split("/")[0] ?? "");
    return [...new Set(names)].map((name) =>
      files.has(`${this.key}/${name}`) ? new FakeFile(this, name) : new FakeDirectory(this, name),
    );
  }
}

export class FakeFile {
  readonly key: string;
  readonly name: string;
  /** In a directory by its name, or by its `uri` alone. */
  constructor(parent: unknown, name?: string) {
    const key =
      name === undefined ? pathOf(parent).slice("file:///".length) : `${pathOf(parent)}/${name}`;
    this.name = key.slice(key.lastIndexOf("/") + 1);
    this.key = key;
  }
  static async downloadFileAsync(
    url: string,
    to: FakeFile,
    options: { headers?: Record<string, string> },
  ): Promise<FakeFile> {
    to.writeSync(await phone.download(url, options.headers ?? {}));
    return to;
  }
  /** Its text's bytes, read and written from `offset` on. */
  open() {
    const bytes = this.bytesSync();
    const write = (content: Uint8Array, offset: number) => {
      const now = this.bytesSync();
      const all = new Uint8Array(Math.max(now.length, offset + content.length));
      all.set(now);
      all.set(content, offset);
      this.writeSync(all);
    };
    return {
      async writeBytes(content: Uint8Array) {
        write(content, this.offset);
      },
      offset: 0,
      size: bytes.length,
      async readBytes(length: number) {
        return bytes.slice(this.offset, this.offset + length);
      },
      close: () => undefined,
    };
  }
  get exists(): boolean {
    return files.has(this.key);
  }
  /** As Expo has it: none for a file that is not there. */
  get size(): number {
    return this.textSync().length;
  }
  get lastModified(): number | null {
    return written.get(this.key) ?? null;
  }
  get uri(): string {
    return `file:///${this.key}`;
  }
  create(): void {
    files.set(this.key, "");
  }
  textSync(): string {
    return files.get(this.key) ?? "";
  }
  async text(): Promise<string> {
    return this.textSync();
  }
  /** As written: a picture's base64 text comes back as it went in. */
  base64Sync(): string {
    return this.textSync();
  }
  /** Bytes are kept as a text of one character each. */
  bytesSync(): Uint8Array {
    return Uint8Array.from(Buffer.from(this.textSync(), "latin1"));
  }
  async bytes(): Promise<Uint8Array> {
    return this.bytesSync();
  }
  writeSync(content: string | Uint8Array): void {
    written.set(this.key, ++writes);
    files.set(
      this.key,
      typeof content === "string" ? content : Buffer.from(content).toString("latin1"),
    );
  }
  async write(
    content: string | Uint8Array,
    options: { append?: boolean; encoding?: "utf8" | "base64" } = {},
  ): Promise<void> {
    if (phone.writesLater) await Bun.sleep(1);
    if (options.append !== true) {
      this.writeSync(content);
      return;
    }
    if (!this.exists) throw new Error(`no file ${this.key}`);
    // Base64 is decoded as iOS does it: what is appended piece by piece is one file's bytes.
    const bytes =
      typeof content === "string" ? Buffer.from(content, options.encoding ?? "utf8") : content;
    files.set(this.key, this.textSync() + Buffer.from(bytes).toString("latin1"));
  }
  async copy(to: FakeFile): Promise<void> {
    files.set(to.key, this.textSync());
  }
  async move(to: FakeFile): Promise<void> {
    files.set(to.key, this.textSync());
    written.set(to.key, this.lastModified ?? 0);
    files.delete(this.key);
  }
  delete(): void {
    files.delete(this.key);
  }
}

mock.module("expo-file-system", () => ({
  Directory: FakeDirectory,
  File: FakeFile,
  FileMode: { ReadWrite: "rw" },
  Paths: { document: "documents", cache: "caches" },
}));
