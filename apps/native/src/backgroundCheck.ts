/**
 * The background check: now and then (iOS decides when, at the earliest every 15 minutes, often hours apart) iOS wakes
 * the app for a moment; it asks the server which chats run, and shows a notification for each chat that started
 * waiting for you or ended its turn since the last check, in the inbox's words, a tap opening that chat. A server that
 * sends its notifications through Bark already reaches the phone, so the check then shows nothing. Needs no push and
 * no entitlement: the notifications are the app's own (`modules/local-notify`).
 */
import { PushPort, type RunningChat, RunningChatsPort, type ThreadId } from "@omp-app/contracts";
import * as BackgroundTask from "expo-background-task";
import { File, Paths } from "expo-file-system";
import * as TaskManager from "expo-task-manager";
import { INBOX_SAID } from "../../ui/src/inbox/inbox";
import { LocalNotify } from "../modules/local-notify";
import { fetchBundleInBackground } from "./bundleUpdates";
import { chatCache } from "./chatCache";
import { chatLink } from "./chatLink";
import { refreshChats } from "./chatRefresh";
import { connect } from "./connection";
import { feedInbox, type Known, type News } from "./inboxFeed";
import { keptFolder } from "./keptFolder";
import { loadServer } from "./saved";

export const CHECK_TASK = "omp-app.chats-check";

/** What the last check saw: each running chat's state and title. */
const kept = () => new File(Paths.document, "background-check.json");

function readKnown(): Known | null {
  try {
    const file = kept();
    if (!file.exists) return null;
    const saved = JSON.parse(file.textSync()) as {
      chats: {
        threadId: string;
        state: RunningChat["state"];
        title: string;
        sessionFile: string;
      }[];
    };
    return new Map(
      saved.chats.map((chat) => [
        chat.threadId as ThreadId,
        {
          state: chat.state,
          chat: {
            threadId: chat.threadId as ThreadId,
            title: chat.title,
            sessionFile: chat.sessionFile as never,
          },
        },
      ]),
    );
  } catch {
    return null;
  }
}

function writeKnown(known: Known): void {
  const file = kept();
  if (!file.exists) file.create();
  file.write(
    JSON.stringify({
      chats: [...known.values()].map(({ state, chat }) => ({
        threadId: chat.threadId,
        state,
        title: chat.title,
        sessionFile: chat.sessionFile,
      })),
    }),
  );
}

/** The link opens, the server answers once, then the link closes; at most `ms`. */
async function askServer(
  ms: number,
): Promise<{ running: readonly RunningChat[]; bark: boolean } | null> {
  const server = await loadServer();
  if (server === null) return null;
  const client = connect(server, true);
  try {
    const answer = Promise.all([
      client.port(RunningChatsPort).list({}),
      client
        .port(PushPort)
        .bark({})
        .then((settings) => settings !== null)
        .catch(() => false),
    ]).then(([listed, bark]) => ({ running: listed.chats, bark }));
    const late = new Promise<null>((done) => setTimeout(() => done(null), ms));
    return await Promise.race([answer, late]);
  } finally {
    client.dispose();
  }
}

/** One check: the news since the last one, as notifications. */
export async function checkOnce(): Promise<void> {
  const answer = await askServer(20_000);
  if (answer === null) return;
  const was = readKnown();
  const news: News[] = [];
  const now = feedInbox(
    { setWaiting: () => {}, add: () => {} },
    was ?? new Map(),
    answer.running,
    null,
    (item) => news.push(item),
  );
  writeKnown(now);
  // The first check only learns what runs; a server with Bark has told the phone already.
  if (was === null || answer.bark) return;
  for (const item of news)
    await LocalNotify.notify(
      `chat-${item.chat.threadId}`,
      item.chat.title,
      INBOX_SAID[item.state],
      chatLink(item.chat.threadId),
    );
}

/**
 * The chats kept on the phone made current (`chatRefresh.ts`): the folder's list and its 4 newest or pinned chats that
 * changed, within the wake-up's time (iOS ends it after about 30 s).
 */
async function refreshKeptChats(ms: number): Promise<void> {
  const server = await loadServer();
  if (server === null) return;
  const cache = chatCache(server.origin);
  const folder = keptFolder() ?? cache.launch()?.folder ?? null;
  if (folder === null) return;
  const client = connect(server, true);
  try {
    const late = new Promise<void>((done) => setTimeout(done, ms));
    await Promise.race([
      refreshChats(client, cache, folder, { limit: 4, deadline: Date.now() + ms }),
      late,
    ]);
  } finally {
    client.dispose();
  }
}

TaskManager.defineTask(CHECK_TASK, async () => {
  // A waiting update downloads in the same wake-up (`bundleUpdates.ts`), and the chats kept on the phone are made
  // current; the chats' check decides the result.
  const [check] = await Promise.allSettled([
    checkOnce(),
    fetchBundleInBackground(),
    refreshKeptChats(20_000),
  ]);
  return check.status === "fulfilled"
    ? BackgroundTask.BackgroundTaskResult.Success
    : BackgroundTask.BackgroundTaskResult.Failed;
});

/** Asks to show notifications, then has iOS run the check now and then; nothing when iOS allows no background work. */
export async function startBackgroundCheck(): Promise<void> {
  if ((await BackgroundTask.getStatusAsync()) !== BackgroundTask.BackgroundTaskStatus.Available)
    return;
  await LocalNotify.requestPermission().catch(() => false);
  if (!(await TaskManager.isTaskRegisteredAsync(CHECK_TASK)))
    await BackgroundTask.registerTaskAsync(CHECK_TASK, { minimumInterval: 15 });
}
