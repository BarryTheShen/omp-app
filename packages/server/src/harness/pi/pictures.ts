/**
 * The person's pictures as pi gives them to a model: a large one is made smaller, which takes a second or two each. pi does
 * it as a message is sent, and keeps it nowhere; a chat that goes on from its file, or goes back, needs all of them again.
 * So what came of each lies beside the chat's file, by the picture's hash, and goes when the chat is deleted.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ImageContent } from "@earendil-works/pi-ai";
import { formatDimensionNote, resizeImage } from "@earendil-works/pi-coding-agent";

/** What a model gets for a picture: another one with a word on it, the same one, or none, as none was small enough. */
type Made = { readonly data: string; readonly mimeType: string; readonly note?: string } | null;
/** As it is kept: a picture that was small enough is in the chat's own folder already. */
type Kept = Made | "same";

const NOTE = /^\[Image: original \d+x\d+, displayed at .*\]$/;

export class Pictures {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = folder;
  }

  async forModel({ data, mimeType }: ImageContent): Promise<Made> {
    const path = this.#pathOf(data);
    const kept = await readFile(path, "utf8").then(
      (text) => JSON.parse(text) as Kept,
      () => undefined,
    );
    if (kept !== undefined) return kept === "same" ? { data, mimeType } : kept;
    const small = await resizeImage(Buffer.from(data, "base64"), mimeType);
    const note = small === null ? undefined : formatDimensionNote(small);
    const made: Made = small && {
      data: small.data,
      mimeType: small.mimeType,
      ...(note === undefined ? {} : { note }),
    };
    await this.#keep(path, made?.data === data ? "same" : made);
    return made;
  }

  /** Keeps what pi has made of a message's pictures, `given`, which it says no more of than its words and them. */
  async wereMade(
    pictures: readonly ImageContent[],
    given: readonly { readonly type: string }[],
  ): Promise<void> {
    const made = given.filter((part): part is ImageContent => part.type === "image");
    // One was left out: which, pi does not say.
    if (made.length !== pictures.length) return;
    const other = made.filter(({ data }, at) => data !== pictures[at]?.data);
    const [words] = given as readonly { readonly text?: string }[];
    const notes = other.length === 0 ? [] : (words?.text ?? "").split("\n").slice(-other.length);
    if (notes.length !== other.length || !notes.every((note) => NOTE.test(note))) return;
    await Promise.all(
      pictures.map(({ data }, at) => {
        const one = made[at];
        const note = one === undefined ? undefined : notes[other.indexOf(one)];
        if (one === undefined || note === undefined) return this.#keep(this.#pathOf(data), "same");
        return this.#keep(this.#pathOf(data), { data: one.data, mimeType: one.mimeType, note });
      }),
    );
  }

  #pathOf(data: string): string {
    return join(this.#folder, new Bun.CryptoHasher("sha256").update(data).digest("hex"));
  }

  /** Without it the picture is made once more. */
  async #keep(path: string, kept: Kept): Promise<void> {
    try {
      await mkdir(this.#folder, { recursive: true, mode: 0o700 });
      await writeFile(path, JSON.stringify(kept), { mode: 0o600 });
    } catch {}
  }
}
