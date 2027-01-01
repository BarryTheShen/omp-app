/**
 * The user's own words under what a chat or an agent posts. The one that quotes names only the place; the app looks there
 * and puts the words in itself, each time they are shown. What is no word of the user's, or carries no seal (`said.ts`),
 * is no quote: a chat cannot write "the user said" and be believed.
 */
import { join } from "node:path";
import {
  firstLetters,
  ThreadId,
  type WorkThreadAnswer,
  type WorkThreadEntry,
  WorkThreadId,
  type WorkThreadQuote,
} from "@omp-app/contracts";
import { z } from "zod";
import { readKept, writeKept } from "../modules/A1/fs";
import { type WorkThreadRead, WorkThreadRefused, type WorkThreadStore } from "../threads/store";
import { setIn, titled } from "../threads/words";
import { isUsersWords, type Said, type SaidIn, type UsersWords } from "./said";

const FILE = "quotes.json";
/** How many one post carries. */
export const QUOTES_MAX = 5;
/** A piece shorter than this may stand in many messages; a whole message may be as short as it is. */
const PIECE_MIN = 12;
/** A message up to this long is quoted whole; of a longer one, the whole paragraphs that hold the piece. */
const WHOLE = 1_500;
const MOST = 6_000;

/** Where the user said it, as a chat names it. */
export const QuotePlace = z.union([
  z.strictObject({ thread: WorkThreadId, entry: z.string().min(1).max(64) }),
  z.strictObject({ chat: z.string().min(1).max(200), words: z.string().min(1).max(WHOLE) }),
]);
export type QuotePlace = z.infer<typeof QuotePlace>;
export const QuotePlaces = z.array(QuotePlace).min(1).max(QUOTES_MAX);

/** The place as it is kept: which of a chat's messages it was. */
const KeptPlace = z.union([
  z.object({ thread: WorkThreadId, entry: z.string() }),
  z.object({ chat: ThreadId, words: z.string(), at: z.number() }),
]);
type KeptPlace = z.infer<typeof KeptPlace>;
const Kept = z.object({ thread: WorkThreadId, entry: z.string(), places: z.array(KeptPlace) });
type Kept = z.infer<typeof Kept>;

/** Quotes that were found: what to show, and what to keep with the entry they stand under. */
export interface Found {
  readonly quotes: readonly WorkThreadQuote[];
  readonly places: readonly KeptPlace[];
}

export interface QuotesOptions {
  readonly store: WorkThreadStore;
  readonly words: Pick<UsersWords, "holds" | "inChat">;
  readonly titleOf: (chat: ThreadId) => Promise<string | null>;
}

const folded = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Whether `piece` names this message: it stands in it, or is all of it. */
const names = (message: string, piece: string): boolean => {
  const sought = folded(piece);
  const said = folded(message);
  return said === sought || (sought.length >= PIECE_MIN && said.includes(sought));
};

/** A message as it is quoted: never a part of a paragraph, which could leave out a "not". */
export function quoted(message: string, piece: string): string {
  if (message.length <= WHOLE) return message;
  const paragraphs = message.split(/\n\s*\n/);
  const start = paragraphs.map(folded).join(" ").indexOf(folded(piece));
  const end = start + folded(piece).length;
  let at = 0;
  const held = paragraphs.map((paragraph) => {
    const from = at;
    at += folded(paragraph).length + 1;
    return from < end && at - 1 > start;
  });
  const first = held.indexOf(true);
  const last = held.lastIndexOf(true);
  return cut(
    [
      ...(first > 0 ? ["…"] : []),
      ...paragraphs.slice(first, last + 1),
      ...(last < paragraphs.length - 1 ? ["…"] : []),
    ].join("\n\n"),
  );
}

const cut = (text: string): string => (text.length <= MOST ? text : `${firstLetters(text, MOST)}…`);

/** What an answer says: the choices, the written answer, the note. */
function answerWords(answer: WorkThreadAnswer): string {
  const written = [answer.typed, answer.note].flatMap((text) => text?.trim() || []);
  return [...answer.picked, ...written].join("\n");
}

type Answer = Extract<WorkThreadEntry, { type: "answer" }>;
const sameQuestion = (entry: WorkThreadEntry, answer: Answer): entry is Answer =>
  entry.type === "answer" && entry.ask === answer.ask && entry.questionId === answer.questionId;

function entryQuote({ summary, entries }: WorkThreadRead, entry: WorkThreadEntry): WorkThreadQuote {
  const place = { thread: summary.id, entry: entry.id, title: summary.title, at: entry.at };
  // Opened without a text, the title they gave it then is the message; a message without one is a picture.
  if (entry.type === "created") return { ...place, words: cut(entry.text.trim() || entry.title) };
  if (entry.type === "message") return { ...place, words: cut(entry.text.trim() || "(a picture)") };
  if (entry.type !== "answer") return { ...place, words: null };
  const ask = entries.find(({ id }) => id === entry.ask);
  const question =
    ask?.type === "question" ? ask.questions.find(({ id }) => id === entry.questionId) : undefined;
  const later = entries.findLast((each) => sameQuestion(each, entry));
  return {
    ...place,
    ...(question === undefined ? {} : { question: question.question }),
    ...(later === undefined || later.id === entry.id ? {} : { later: later.id }),
    words: cut(answerWords(entry.answer)),
  };
}

export class Quotes {
  readonly #options: QuotesOptions;
  readonly #path: string;
  #kept: readonly Kept[] = [];
  #writing: Promise<unknown> = Promise.resolve();

  private constructor(options: QuotesOptions) {
    this.#options = options;
    this.#path = join(options.store.folder, FILE);
  }

  static async open(options: QuotesOptions): Promise<Quotes> {
    const quotes = new Quotes(options);
    quotes.#kept = await readKept(quotes.#path, [], (saved) => z.array(Kept).parse(saved)).catch(
      () => [],
    );
    return quotes;
  }

  /**
   * What stands at each place, for the chat `by` that quotes it (`"this"` is its own); refused, with what to do instead,
   * when one of them is no word of the user's that the app can vouch for. `own`: an agent's chat, which looks into these
   * threads and into no other chat.
   */
  async find(
    places: readonly QuotePlace[],
    by: ThreadId,
    own?: (thread: WorkThreadRead["summary"]) => boolean,
  ): Promise<Found> {
    const quotes: WorkThreadQuote[] = [];
    const kept: KeptPlace[] = [];
    for (const place of places) {
      if ("thread" in place) quotes.push(await this.#inThread(place, own ?? (() => true)));
      else {
        const chat = ThreadId.parse(place.chat === "this" ? by : place.chat);
        if (own !== undefined && chat !== by)
          throw new WorkThreadRefused('quotes: an agent quotes from its own chat ("this") only.');
        const said = (await this.#options.words.inChat(chat)).newest(({ words }) =>
          names(words, place.words),
        );
        if (said === undefined)
          throw new WorkThreadRefused(
            `quotes: the user wrote no message with “${titled(cut(place.words)).slice(1, -1)}” in chat ${chat} that the app can vouch for. Give a piece of it word for word (12 letters or more, or all of it); what was written before the app kept this, or not on one of the user's devices, cannot be quoted: ask the user (thread_ask).`,
          );
        quotes.push(await this.#ofChat(chat, said, place.words));
        kept.push({ chat, words: place.words, at: said.at });
        continue;
      }
      kept.push(place);
    }
    return { quotes, places: kept };
  }

  /** Quotes that were found stand under this entry from now on. */
  keep(thread: WorkThreadId, entry: string, { places }: Found): Promise<unknown> {
    // A call that is made again after the server was replaced posted this entry already.
    const others = this.#kept.filter((each) => each.thread !== thread || each.entry !== entry);
    this.#kept = [...others, { thread, entry, places: [...places] }];
    // One that failed (a full disk) is that call's own: the next writes all of them.
    this.#writing = this.#writing
      .catch(() => undefined)
      .then(() => writeKept(this.#path, this.#kept));
    return this.#writing;
  }

  /** The quotes of a thread, by the entry they stand under; looked up anew, so what is shown is always the user's. */
  async of(thread: WorkThreadId): Promise<Record<string, WorkThreadQuote[]>> {
    const chats = new Map<ThreadId, Promise<SaidIn>>();
    const saidIn = (chat: ThreadId): Promise<SaidIn> => {
      const said = chats.get(chat) ?? this.#options.words.inChat(chat);
      chats.set(chat, said);
      return said;
    };
    const under: Record<string, WorkThreadQuote[]> = {};
    for (const each of this.#kept) {
      if (each.thread !== thread) continue;
      const quotes: WorkThreadQuote[] = [];
      for (const place of each.places) {
        if ("thread" in place) {
          quotes.push(
            await this.#inThread(place).catch(() => ({
              ...place,
              title: null,
              at: null,
              words: null,
            })),
          );
          continue;
        }
        const said = (await saidIn(place.chat)).newest(
          ({ at, words }) => at === place.at && names(words, place.words),
        );
        quotes.push(
          said === undefined
            ? { chat: place.chat, title: null, at: place.at, words: null }
            : await this.#ofChat(place.chat, said, place.words),
        );
      }
      under[each.entry] = [...(under[each.entry] ?? []), ...quotes];
    }
    return under;
  }

  async #inThread(
    { thread, entry: id }: { readonly thread: WorkThreadId; readonly entry: string },
    sees?: (thread: WorkThreadRead["summary"]) => boolean,
  ): Promise<WorkThreadQuote> {
    const read = this.#options.store.read(thread);
    if (read === null || sees?.(read.summary) === false)
      throw new WorkThreadRefused(`quotes: there is no thread ${thread}; thread_read lists them.`);
    const entry = read.entries.find((each) => each.id === id);
    if (entry === undefined || !isUsersWords(entry))
      throw new WorkThreadRefused(
        `quotes: ${id} of thread ${thread} is ${entry === undefined ? "no entry" : "not the user's"}: name one they wrote or answered (thread_read shows who wrote each), or ask them (thread_ask).`,
      );
    if (!(await this.#options.words.holds(thread, entry)))
      throw new WorkThreadRefused(
        `quotes: the app cannot vouch that the user wrote ${id} of thread ${thread}: it did not come from one of their devices, or was changed. Ask them (thread_ask).`,
      );
    const quote = entryQuote(read, entry);
    // Only as it is quoted: an answer that was changed after stands under an older entry as what it was.
    if (sees !== undefined && quote.later !== undefined)
      throw new WorkThreadRefused(
        `quotes: the user changed the answer ${id} of thread ${thread}: name ${quote.later}, what they say now.`,
      );
    return quote;
  }

  async #ofChat(chat: ThreadId, { at, words }: Said, piece: string): Promise<WorkThreadQuote> {
    return { chat, title: await this.#options.titleOf(chat), at, words: quoted(words, piece) };
  }
}

/**
 * What a call quotes (its `quotes`), looked up before the call does anything: one that does not hold refuses it. Null: it
 * quotes nothing.
 */
export async function quotesAsked(
  quotes: Pick<Quotes, "find"> | undefined,
  places: unknown,
  by: ThreadId,
  own?: (thread: WorkThreadRead["summary"]) => boolean,
): Promise<Found | null> {
  if (places === undefined || (Array.isArray(places) && places.length === 0)) return null;
  if (quotes === undefined) throw new WorkThreadRefused("quotes: this server keeps none");
  const parsed = QuotePlaces.safeParse(places);
  if (!parsed.success)
    throw new WorkThreadRefused(
      `quotes: at most ${QUOTES_MAX}, each { thread, entry } or { chat, words }`,
    );
  return quotes.find(parsed.data, by, own);
}

/** Quotes as a chat reads them, under the words of the one that quotes: the first line and the places are the app's. */
export function quoteLines(quotes: readonly WorkThreadQuote[]): string[] {
  if (quotes.length === 0) return [];
  return [
    "The user's own words, put here by the app:",
    ...quotes.flatMap(({ thread, entry, chat, title, at, question, later, words }) => {
      const when = at === null ? "" : `${new Date(at).toISOString().slice(0, 16)}Z, `;
      const where =
        thread === undefined
          ? `in chat ${chat}${title === null ? "" : ` ${titled(title)}`}`
          : `in thread ${thread}${title === null ? "" : ` ${titled(title)}`}, ${entry}`;
      const answering = question === undefined ? "" : `, answering ${titled(question)}`;
      const since = later === undefined ? "" : ` (changed since: ${later})`;
      return [`- ${when}${where}${answering}${since}:`, setIn(setIn(words ?? "(no longer kept)"))];
    }),
  ];
}
