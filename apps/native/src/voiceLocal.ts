/**
 * Recordings on the phone until the server has them: a small record each, and the sound in pieces, each a WAV file of
 * its own under its number. Only their names are read to know what is left; a piece is read when it is its turn to be
 * sent. They were base64 in JSON before and all read at once, 1.3 MB for half a minute, twice a second while the text
 * was waited for: with five minutes unsent the app stood still at ✓ and at the next start.
 */
import { Directory, File, Paths } from "expo-file-system";
import { fromBase64 } from "./utf8";

/** A piece on the phone. */
export interface KeptPiece {
  readonly index: number;
  /** Its file's name. */
  readonly name: string;
}
export interface KeptRecording {
  readonly id: string;
  readonly startedAt: number;
  /** How many pieces it has, once it is over. */
  readonly pieceCount?: number;
  readonly pieces: readonly KeptPiece[];
}
interface Listed {
  readonly id: string;
  readonly startedAt: number;
  /** The pieces cut so far, those the server has already among them. */
  readonly kept: number;
  readonly pieceCount?: number;
}

const folder = new Directory(Paths.document, "voice-recordings");
const RECORD = ".recording.json";
const keyOf = (id: string): string => encodeURIComponent(id);
const numbered = (index: number): string => String(index).padStart(5, "0");
const fileOf = (name: string): File => new File(folder, name);
const pieceName = (id: string, index: number): string =>
  `${keyOf(id)}.piece.${numbered(index)}.wav`;
/** The piece that is being spoken, written over every few seconds. */
const partialName = (id: string, index: number): string =>
  `${keyOf(id)}.partial.${numbered(index)}.wav`;
/** A WAV's head, and 0.3 s of sound: less is no word. */
const LEAST_BYTES = 44 + 32 * 300;

/** A piece as versions until 2026-12-23 kept it: a phone may still hold some that never got to the server. */
interface OldPiece {
  readonly index: number;
  readonly wav: string;
}
const oldPiece = async (name: string): Promise<OldPiece> =>
  JSON.parse(await fileOf(name).text()) as OldPiece;

const names = (): readonly string[] =>
  folder.exists ? folder.list().map((entry) => entry.name) : [];

function recordOf(id: string): Listed | null {
  const file = fileOf(`${keyOf(id)}${RECORD}`);
  try {
    return file.exists ? (JSON.parse(file.textSync()) as Listed) : null;
  } catch {
    return null;
  }
}
function keepRecord(record: Listed): void {
  if (!folder.exists) folder.create({ intermediates: true });
  fileOf(`${keyOf(record.id)}${RECORD}`).writeSync(JSON.stringify(record));
}
const records = (among: readonly string[]): readonly Listed[] =>
  among.flatMap((name) =>
    name.endsWith(RECORD)
      ? (recordOf(decodeURIComponent(name.slice(0, -RECORD.length))) ?? [])
      : [],
  );
function remove(among: readonly string[]): void {
  for (const name of among) {
    const file = fileOf(name);
    if (file.exists) file.delete();
  }
}

/** One step after the other: a write goes on after its call, and what is read next must not miss it. */
let last: Promise<unknown> = Promise.resolve();
function next<T>(step: () => T | Promise<T>): Promise<T> {
  const done = last.then(step);
  last = done.catch(() => undefined);
  return done;
}

export const voiceLocal = {
  begin: (id: string, startedAt: number): Promise<void> =>
    next(() => keepRecord({ id, startedAt, kept: 0 })),
  piece: (id: string, startedAt: number, index: number, wav: Uint8Array): Promise<void> =>
    next(async () => {
      const record = recordOf(id) ?? { id, startedAt, kept: 0 };
      await fileOf(pieceName(id, index)).write(wav);
      keepRecord({ ...record, kept: Math.max(record.kept, index + 1) });
      remove([partialName(id, index)]);
    }),
  partial: (id: string, index: number, wav: Uint8Array): Promise<void> =>
    next(() => fileOf(partialName(id, index)).write(wav)),
  end: (id: string, startedAt: number, pieceCount: number): Promise<void> =>
    next(() => {
      keepRecord({ ...(recordOf(id) ?? { id, startedAt, kept: 0 }), pieceCount });
      remove(names().filter((name) => name.startsWith(`${keyOf(id)}.partial.`)));
    }),
  /** Ends the recordings the app was closed on, with what was being spoken as their last piece. */
  recover: (): Promise<readonly string[]> =>
    next(async () => {
      const all = names();
      const recovered: string[] = [];
      for (const record of records(all)) {
        if (record.pieceCount !== undefined) continue;
        const { id } = record;
        let count = record.kept;
        const partials = all.filter((name) => name.startsWith(`${keyOf(id)}.partial.`));
        for (const name of partials) {
          const old = name.endsWith(".json") ? await oldPiece(name).catch(() => null) : null;
          const index = old?.index ?? Number(name.split(".").at(-2));
          const wav = old === null ? await fileOf(name).bytes() : fromBase64(old.wav);
          // (One whose piece was cut before the app was closed is that piece's.)
          if (index < count || wav.length < LEAST_BYTES) continue;
          await fileOf(pieceName(id, index)).write(wav);
          count = index + 1;
        }
        remove(partials);
        if (count === 0) {
          // Closed before a word was said.
          remove(all.filter((name) => name.startsWith(`${keyOf(id)}.`)));
          continue;
        }
        keepRecord({ ...record, kept: count, pieceCount: count });
        recovered.push(id);
      }
      return recovered;
    }),
  /** What the server does not have yet, by name. */
  pending: (): Promise<readonly KeptRecording[]> =>
    next(() => {
      const all = names();
      return records(all).map(({ id, startedAt, pieceCount }) => {
        const prefix = `${keyOf(id)}.piece.`;
        const pieces = all
          .filter((name) => name.startsWith(prefix))
          .map((name) => ({ name, index: Number(name.slice(prefix.length).split(".")[0]) }))
          .sort((a, b) => a.index - b.index);
        return { id, startedAt, pieces, ...(pieceCount === undefined ? {} : { pieceCount }) };
      });
    }),
  /** A piece's WAV; null when it is not there any more. */
  pieceBytes: ({ name }: KeptPiece): Promise<Uint8Array | null> =>
    next(async () => {
      if (!fileOf(name).exists) return null;
      if (name.endsWith(".json")) return fromBase64((await oldPiece(name)).wav);
      return await fileOf(name).bytes();
    }),
  removePiece: (id: string, index: number): Promise<void> =>
    next(() => remove([pieceName(id, index), `${keyOf(id)}.piece.${numbered(index)}.json`])),
  remove: (id: string): Promise<void> =>
    next(() => remove(names().filter((name) => name.startsWith(`${keyOf(id)}.`)))),
};
