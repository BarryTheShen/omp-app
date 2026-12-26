/**
 * What this phone keeps of a server once it is paired with none: nothing of its chats, threads, files and numbers. What
 * was typed or spoken here and has not reached the server stays, for the same person pairing the same server again, until
 * they press Forget or pair with another one: that one would be sent it otherwise, and so would whoever finds the phone.
 */
import { Directory, File, Paths } from "expo-file-system";
import { keepLastSeenIn } from "../../ui/src/lastSeen";
import { forgetLoadedChatCache } from "./chatCache";
import { forgetLoadedHistory } from "./chatHistory";
import { forgetReports } from "./diagnostics";
import { forgetLoadedModelCache } from "./modelCache";
import { forgetLoadedStatus } from "./statusKeep";
import { forgetLoadedUsage } from "./usageCache";

const LEFT = "left-server.json";
/** In the app's documents: what waits to be sent, and whose it is. */
const WAITING = new Set([
  LEFT,
  "drafts",
  "draft-attachments",
  "file-edits",
  "flight-recorder.json",
  "question-cards.json",
  "voice-recordings",
]);
/** In the app's documents: how the app looks and works on this phone, with any server. */
const OWN = new Set([
  "box-jumps.json",
  "details-tab.json",
  "folded-sections.json",
  "keyboard-height.json",
  "layout.json",
  "look-prefs.json",
  "panel-tabs.json",
  "round-asks-to-do.json",
  "stay-connected.json",
  "update-prefs.json",
  "whats-new.json",
]);
/** The app's own folders among iOS's in its caches. */
const CACHES = ["chat-history", "pictures", "previews", "voice-heard"];

const left = () => new File(Paths.document, LEFT);

function remove(each: File | Directory): void {
  try {
    if (each.exists) each.delete();
  } catch {
    // In use this moment: the next time a server is left takes it.
  }
}

/** Removes what is of the server just left, `origin`; `everything`: also what waits to be sent to it. */
export function leaveServer(origin: string, everything: boolean): void {
  // First: an answer that comes late would write its numbers after the files went (`connect` names the next place).
  keepLastSeenIn(null);
  for (const each of new Directory(Paths.document).list())
    if (!OWN.has(each.name) && (everything || !WAITING.has(each.name))) remove(each);
  for (const name of CACHES) remove(new Directory(Paths.cache, name));
  forgetLoadedChatCache();
  forgetLoadedHistory();
  forgetLoadedModelCache();
  forgetLoadedStatus();
  forgetLoadedUsage();
  if (everything) forgetReports();
  else left().writeSync(JSON.stringify({ origin }));
}

/** Before the app connects to the server it was paired with: what still waits for another one goes. */
export function enterServer(origin: string): void {
  const kept = left();
  if (!kept.exists) return;
  let last: unknown = null;
  try {
    last = (JSON.parse(kept.textSync()) as { readonly origin?: unknown }).origin;
  } catch {
    // Not readable: whose it is cannot be told, so it goes.
  }
  if (last !== origin) leaveServer(origin, true);
  remove(kept);
}
