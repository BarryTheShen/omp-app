import { AGENT_NOTE_MAX, AGENT_NOTES_MAX, AgentNote, type WorkThreadId } from "@omp-app/contracts";
import { AgentNotesRequest, type ToolCallAnswer } from "@omp-app/contracts/chat-host";
import { z } from "zod";
import { readKept, writeKept } from "../modules/A1/fs";
import { AgentRefused } from "./refused";
import { notesText } from "./words";

/** `call`: the tool call that wrote it, so that one asked again after a restart of the server writes no second line. */
const KeptNote = AgentNote.extend({ call: z.string() });
/** `last`: the number of the last line there was; a line's number is never given again. */
const KeptNotes = z.object({ last: z.int().nonnegative(), notes: z.array(KeptNote) });
type KeptNotes = z.infer<typeof KeptNotes>;

/** Whose change it is: the job's thread, and the tool call. */
export interface NoteFrom {
  readonly thread: WorkThreadId | null;
  readonly call: string;
}

const long = ({ text }: { readonly text: string }): number => text.length;
const digits = (count: number): string => count.toLocaleString("en-US");

/**
 * What an agent's jobs leave for its next one: lines the app keeps, a page at most. Each is changed by its id, one change
 * after the other, so that two jobs at once spoil none of each other's.
 */
export class NotesPage {
  readonly #file: string;
  readonly #now: () => number;
  readonly #onUnreadable: (reason: string) => void;
  #kept: KeptNotes | null = null;
  #changing: Promise<unknown> = Promise.resolve();

  constructor(file: string, now: () => number, onUnreadable: (reason: string) => void) {
    this.#file = file;
    this.#now = now;
    this.#onUnreadable = onUnreadable;
  }

  /** The lines, the first written first. */
  async lines(): Promise<readonly AgentNote[]> {
    return (await this.#read()).notes.map(({ id, text, at, thread }) => ({ id, text, at, thread }));
  }

  /** Makes a change and says what the page is then; refuses, with why, one that cannot be made. */
  change({ action, id, text }: AgentNotesRequest, from: NoteFrom): Promise<string> {
    const done = this.#changing.then(async () => {
      const { last, notes } = await this.#read();
      if (action === "add") {
        const again = notes.find(({ call }) => call === from.call);
        if (again !== undefined) return this.#said(`Kept as ${again.id}.`);
        const note = {
          id: `n${last + 1}`,
          text: this.#fits(text, notes),
          at: this.#now(),
          ...from,
        };
        await this.#write({ last: last + 1, notes: [...notes, note] });
        return this.#said(`Kept as ${note.id}.`);
      }
      if (id === undefined) throw new AgentRefused(`"${action}" needs the line's id.`);
      const others = notes.filter((note) => note.id !== id);
      if (others.length === notes.length)
        throw new AgentRefused(`There is no line ${id}.\n\n${notesText(notes)}`);
      if (action === "drop") {
        await this.#write({ last, notes: others });
        return this.#said(`${id} is gone.`);
      }
      const changed = { id, text: this.#fits(text, others), at: this.#now(), ...from };
      await this.#write({ last, notes: notes.map((note) => (note.id === id ? changed : note)) });
      return this.#said(`${id} is changed.`);
    });
    this.#changing = done.catch(() => undefined);
    return done;
  }

  /** A line's words as they are kept: one paragraph, that has room beside the others. */
  #fits(text: string | undefined, others: readonly AgentNote[]): string {
    const words = (text ?? "").trim().replace(/\s*\n\s*/g, " ");
    if (words === "") throw new AgentRefused("Say what the line should hold (text).");
    if (words.length > AGENT_NOTE_MAX)
      throw new AgentRefused(
        `A line has at most ${AGENT_NOTE_MAX} characters; this one has ${digits(words.length)}.`,
      );
    const over = others.reduce((sum, note) => sum + long(note), words.length) - AGENT_NOTES_MAX;
    if (over > 0)
      throw new AgentRefused(
        `The page is full: ${digits(over)} characters too many. Drop or shorten other lines first.\n\n${notesText(others)}`,
      );
    return words;
  }

  #said(what: string): string {
    const notes = this.#kept?.notes ?? [];
    return notes.length === 0
      ? `${what} There are no notes now.`
      : `${what} The page now:\n\n${notesText(notes)}`;
  }

  async #read(): Promise<KeptNotes> {
    this.#kept ??= await readKept(this.#file, { last: 0, notes: [] }, (saved) =>
      KeptNotes.parse(saved),
    ).catch((error: unknown) => {
      this.#onUnreadable(String(error));
      return { last: 0, notes: [] };
    });
    return this.#kept;
  }

  async #write(kept: KeptNotes): Promise<void> {
    await writeKept(this.#file, kept);
    this.#kept = kept;
  }
}

/** Answers an agent's `agent_notes` call. */
export async function answerNotesCall(
  page: NotesPage,
  raw: unknown,
  from: NoteFrom,
): Promise<ToolCallAnswer> {
  const call = AgentNotesRequest.safeParse(raw);
  if (!call.success) return refusal("The call was not understood.");
  try {
    return { content: [{ type: "text", text: await page.change(call.data, from) }] };
  } catch (error) {
    if (error instanceof AgentRefused) return refusal(error.message);
    throw error;
  }
}

export const refusal = (text: string): ToolCallAnswer => ({
  content: [{ type: "text", text }],
  isError: true,
});
