/**
 * An in-memory `expo-file-system` for tests of what the phone keeps in its documents. Bun's module mocks reach every
 * test file of a run and the last one registered wins, so every test file that needs it imports this one.
 */
import { mock } from "bun:test";

export const files = new Map<string, string>();
/** `writesLater`: a write is done a moment after its call, as iOS does it. */
export const phone = { writesLater: false };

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
  list(): FakeFile[] {
    return [...files.keys()]
      .filter((key) => key.startsWith(`${this.key}/`))
      .map((key) => new FakeFile(this, key.slice(this.key.length + 1)));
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
  /** Its text's bytes, read from `offset` on. */
  open() {
    const bytes = this.bytesSync();
    return {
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
    files.set(
      this.key,
      typeof content === "string" ? content : Buffer.from(content).toString("latin1"),
    );
  }
  async write(content: string | Uint8Array): Promise<void> {
    if (phone.writesLater) await Promise.resolve();
    this.writeSync(content);
  }
  delete(): void {
    files.delete(this.key);
  }
}

mock.module("expo-file-system", () => ({
  Directory: FakeDirectory,
  File: FakeFile,
  Paths: { document: "documents", cache: "caches" },
}));
