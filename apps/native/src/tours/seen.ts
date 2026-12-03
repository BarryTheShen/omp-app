/**
 * What this phone has seen of What's new and the tours, kept on the phone (`whats-new.json`): the newest update shown,
 * whether the basics tour was offered, and the tours taken. What's new shows itself once when updates came since.
 */
import { File, Paths } from "expo-file-system";

export interface Seen {
  /** The newest update's id when What's new was last shown or put away; null on a phone that never had it. */
  readonly update: string | null;
  readonly basicsOffered: boolean;
  readonly toursDone: readonly string[];
}

const NONE: Seen = { update: null, basicsOffered: false, toursDone: [] };
const kept = () => new File(Paths.document, "whats-new.json");

export function readSeen(): Seen {
  try {
    const file = kept();
    if (!file.exists) return NONE;
    const value = JSON.parse(file.textSync()) as Partial<Seen>;
    return {
      update: typeof value.update === "string" ? value.update : null,
      basicsOffered: value.basicsOffered === true,
      toursDone: Array.isArray(value.toursDone)
        ? value.toursDone.filter((id) => typeof id === "string")
        : [],
    };
  } catch {
    return NONE;
  }
}

export function writeSeen(seen: Seen): void {
  try {
    kept().write(JSON.stringify(seen));
  } catch {
    // Not kept: What's new shows again at the next launch.
  }
}
