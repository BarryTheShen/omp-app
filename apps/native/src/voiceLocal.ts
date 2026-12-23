import { Directory, File, Paths } from "expo-file-system";
import { encodeWav } from "../../ui/src/voice/wav";
import { fromBase64, toBase64 } from "./utf8";

interface LocalPiece {
  readonly index: number;
  readonly wav: string;
}
interface LocalRecording {
  readonly id: string;
  readonly startedAt: number;
  readonly kept: number;
  readonly pieceCount?: number;
}

const folder = new Directory(Paths.document, "voice-recordings");
const keyOf = (id: string): string => encodeURIComponent(id);
const recordFile = (id: string): File => new File(folder, `${keyOf(id)}.recording.json`);
const partialFile = (id: string): File => new File(folder, `${keyOf(id)}.partial.json`);
const pieceFile = (id: string, index: number): File =>
  new File(folder, `${keyOf(id)}.piece.${String(index).padStart(5, "0")}.json`);

function load(id: string): LocalRecording | null {
  const file = recordFile(id);
  if (!file.exists) return null;
  try {
    return JSON.parse(file.textSync()) as LocalRecording;
  } catch {
    return null;
  }
}
function save(recording: LocalRecording): void {
  if (!folder.exists) folder.create({ intermediates: true });
  recordFile(recording.id).write(JSON.stringify(recording));
}
function loadPiece(file: File): LocalPiece | null {
  try {
    return JSON.parse(file.textSync()) as LocalPiece;
  } catch {
    return null;
  }
}

export const voiceLocal = {
  begin(id: string, startedAt: number): void {
    save({ id, startedAt, kept: 0 });
  },
  piece(id: string, startedAt: number, index: number, samples: Int16Array): void {
    const current = load(id) ?? { id, startedAt, kept: 0 };
    const piece: LocalPiece = { index, wav: toBase64(encodeWav(samples)) };
    pieceFile(id, index).write(JSON.stringify(piece));
    const partial = partialFile(id);
    if (partial.exists) partial.delete();
    save({ ...current, kept: Math.max(current.kept, index + 1) });
  },
  partial(id: string, startedAt: number, index: number, samples: Int16Array): void {
    const current = load(id) ?? { id, startedAt, kept: 0 };
    const file = partialFile(id);
    if (samples.length === 0) {
      if (file.exists) file.delete();
      return;
    }
    file.write(JSON.stringify({ index, wav: toBase64(encodeWav(samples)) } satisfies LocalPiece));
    if (current.kept < index) save({ ...current, kept: index });
  },
  end(id: string, startedAt: number, pieceCount: number): void {
    const current = load(id) ?? { id, startedAt, kept: 0 };
    const partial = partialFile(id);
    if (partial.exists) partial.delete();
    save({ ...current, pieceCount });
  },
  recover(): readonly string[] {
    if (!folder.exists) return [];
    const recovered: string[] = [];
    for (const entry of folder.list()) {
      if (!(entry instanceof File) || !entry.name.endsWith(".recording.json")) continue;
      const id = decodeURIComponent(entry.name.slice(0, -".recording.json".length));
      const current = load(id);
      if (current === null || current.pieceCount !== undefined) continue;
      const partial = partialFile(id);
      const saved = partial.exists ? loadPiece(partial) : null;
      let count = current.kept;
      if (saved !== null && fromBase64(saved.wav).length > 44 + 32 * 300) {
        pieceFile(id, saved.index).write(JSON.stringify(saved));
        count = Math.max(count, saved.index + 1);
      }
      if (partial.exists) partial.delete();
      save({ ...current, kept: count, pieceCount: count });
      recovered.push(id);
    }
    return recovered;
  },
  pending(): readonly {
    id: string;
    startedAt: number;
    pieceCount?: number;
    pieces: readonly LocalPiece[];
  }[] {
    if (!folder.exists) return [];
    return folder.list().flatMap((entry) => {
      if (!(entry instanceof File) || !entry.name.endsWith(".recording.json")) return [];
      const id = decodeURIComponent(entry.name.slice(0, -".recording.json".length));
      const record = load(id);
      if (record === null) return [];
      const prefix = `${keyOf(id)}.piece.`;
      const pieces = folder
        .list()
        .flatMap((pieceFileEntry) => {
          if (!(pieceFileEntry instanceof File) || !pieceFileEntry.name.startsWith(prefix))
            return [];
          const piece = loadPiece(pieceFileEntry);
          return piece === null ? [] : [piece];
        })
        .sort((a, b) => a.index - b.index);
      if (record.pieceCount !== undefined) {
        const partial = partialFile(id);
        const saved = partial.exists ? loadPiece(partial) : null;
        if (saved !== null) pieces.push(saved);
      }
      return [
        { id: record.id, startedAt: record.startedAt, pieceCount: record.pieceCount, pieces },
      ];
    });
  },
  pieceBytes(piece: LocalPiece): Uint8Array {
    return fromBase64(piece.wav);
  },
  removePiece(id: string, index: number): void {
    const file = pieceFile(id, index);
    if (file.exists) file.delete();
  },
  remove(id: string): void {
    const prefix = `${keyOf(id)}.`;
    for (const entry of folder.list()) {
      if (entry instanceof File && entry.name.startsWith(prefix)) entry.delete();
    }
  },
};
