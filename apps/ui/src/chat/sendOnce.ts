/**
 * A message that survives a link lost before its answer (`host.send-once`): on a bad link the message can reach the
 * server and the link die before the answer comes back, and the app took that for a failed send, put the text back in
 * the box, and the person sent it again (the owner's iPhone, 2026-12-20: one message three times). Here the message
 * keeps one id; a lost answer sends it again with that id once the link is back, and the server takes it once. The same
 * holds for a Workbench post (`host.threads-send-once`): one was posted three times over a cross-border link the same
 * day.
 */
import { type AppClient, LinkLost, Tries } from "@omp-app/client";
import type { ChatHostMethod } from "@omp-app/contracts/chat-host";

/**
 * For how long after the press a lost answer sends the message again before the failure stands. Three minutes were not
 * enough: a cross-border link stalled for four and a half, the box said "Not sent" of a post the server had, and the
 * person posted it again (Dec 22). The server knows the last few hundred ids, so a late repeat is still taken once; and
 * the box is free meanwhile, so nobody waits for it.
 */
export const SEND_WITHIN_MS = 30 * 60_000;
/** A link that is lost at once each time still ends it: far more tries than half an hour of drops needs. */
export const SEND_TRIES = 100;

/**
 * What a chat asks omp that goes with an id of its own, so a lost answer is asked for again (`sendOnce`): a message; and
 * what takes a message out of the chat and hands it back in its answer (Edit, a queued message taken back), which was
 * nowhere any more when the link dropped before that answer.
 */
const SENT_ONCE: ReadonlySet<ChatHostMethod> = new Set<ChatHostMethod>([
  "prompt",
  "navigate_tree",
  "remove_queued_message",
]);

/**
 * What a chat runs for its person and answers only once it is over: a command, a side question, a sign-in. The line drops
 * in that time more often than not, and each came back as failed while it went on. And a message to a subagent, which
 * the agent would read twice.
 */
const RUN_ONCE: ReadonlySet<ChatHostMethod> = new Set<ChatHostMethod>([
  "bash",
  "python",
  "btw",
  "login",
  "mcp_reauth",
  "steer_subagent",
  "wake_subagent",
]);

/** A new message id (Hermes has no `crypto.randomUUID`). */
export function newSendId(): string {
  return `send-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Sends with `send(sendId)` until an answer comes: again with the same id after a link lost before the answer (the call
 * waits for the link to be back), within `SEND_WITHIN_MS` and a few times after it (`Tries`). Any other failure stands at once.
 * A server that does not take these sends once (`capability`, a chat message's by default) gets one try without an id,
 * as before.
 */
export async function sendOnce<T>(
  client: Pick<AppClient, "hasCapability">,
  send: (sendId: string | undefined) => Promise<T>,
  clock: () => number = Date.now,
  capability: "host.send-once" | "host.threads-send-once" | "host.broadcasts" = "host.send-once",
  sendId: string = newSendId(),
): Promise<T> {
  if (!client.hasCapability(capability)) return send(undefined);
  const tries = new Tries(SEND_TRIES, SEND_WITHIN_MS, clock);
  for (;;) {
    const last = tries.begin();
    try {
      return await send(sendId);
    } catch (failure) {
      // The message may have arrived.
      if (!(failure instanceof LinkLost) || last) throw failure;
    }
  }
}

/**
 * A Workbench post (a thread opened, a message in one) sent once (`host.threads-send-once`): `post` gets the id to spread
 * into its arguments, nothing on a server that does not take it. `sendId`: the id of one that was sent before.
 */
export function postOnce<T>(
  client: Pick<AppClient, "hasCapability">,
  post: (once: { sendId?: string }) => Promise<T>,
  sendId?: string,
): Promise<T> {
  return sendOnce(
    client,
    (sendId) => post(sendId === undefined ? {} : { sendId }),
    Date.now,
    "host.threads-send-once",
    sendId,
  );
}

type Linked = Pick<
  AppClient,
  "hasCapability" | "instanceId" | "connectionState" | "onConnectionState"
>;

/** Once the link is open; false when it will not be again. */
function opened(client: Linked): Promise<boolean> {
  const { connectionState: now } = client;
  if (now === "open" || now === "closed") return Promise.resolve(now === "open");
  return new Promise((resolve) => {
    const stop = client.onConnectionState(({ state }) => {
      if (state !== "open" && state !== "closed") return;
      stop();
      resolve(state === "open");
    });
  });
}

/**
 * Asks for what runs once until its answer comes, however long it runs: after a link lost before the answer, again with
 * the same id, and the server gives the first one's answer. A server that was replaced meanwhile knows no such id and
 * would run it a second time: that is left to the person.
 */
export async function runOnce<T>(
  client: Linked,
  run: (sendId: string | undefined) => Promise<T>,
): Promise<T> {
  if (!client.hasCapability("host.send-once")) return run(undefined);
  const sendId = newSendId();
  for (;;) {
    try {
      return await run(sendId);
    } catch (failure) {
      if (!(failure instanceof LinkLost)) throw failure;
      const server = client.instanceId;
      if (!(await opened(client))) throw failure;
      if (client.instanceId !== server)
        throw new Error(
          "The app's server was replaced before it answered. Look in the chat whether this still runs.",
        );
    }
  }
}

/** A chat's request, made in the way its method can bear when the answer is lost with the link. */
export function askOnce<T>(
  client: Linked,
  method: ChatHostMethod,
  ask: (once: { sendId?: string }) => Promise<T>,
  sendId?: string,
): Promise<T> {
  const withId = (id: string | undefined) => ask(id === undefined ? {} : { sendId: id });
  if (RUN_ONCE.has(method)) return runOnce(client, withId);
  if (!SENT_ONCE.has(method)) return ask({});
  return sendOnce(client, withId, Date.now, "host.send-once", sendId);
}
