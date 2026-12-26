/**
 * A message that survives a link lost before its answer (`host.send-once`): on a bad link the message can reach the
 * server and the link die before the answer comes back, and the app took that for a failed send, put the text back in
 * the box, and the person sent it again (the owner's iPhone, 2026-12-20: one message three times). Here the message
 * keeps one id; a lost answer sends it again with that id once the link is back, and the server takes it once. The same
 * holds for a Workbench post (`host.threads-send-once`): one was posted three times from China the same day.
 */
import { type AppClient } from "@omp-app/client";
import type { ChatHostMethod } from "@omp-app/contracts/chat-host";
/**
 * For how long after the press a lost answer sends the message again before the failure stands. Three minutes were not
 * enough: a link from China stalled for four and a half, the box said "Not sent" of a post the server had, and the person
 * posted it again (Dec 22). The server knows the last few hundred ids, so a late repeat is still taken once; and the box
 * is free meanwhile, so nobody waits for it.
 */
export declare const SEND_WITHIN_MS: number;
/** A link that is lost at once each time still ends it: far more tries than half an hour of drops needs. */
export declare const SEND_TRIES = 100;
/** A new message id (Hermes has no `crypto.randomUUID`). */
export declare function newSendId(): string;
/**
 * Sends with `send(sendId)` until an answer comes: again with the same id after a link lost before the answer (the call
 * waits for the link to be back), within `SEND_WITHIN_MS` and a few times after it (`Tries`). Any other failure stands at once.
 * A server that does not take these sends once (`capability`, a chat message's by default) gets one try without an id,
 * as before.
 */
export declare function sendOnce<T>(client: Pick<AppClient, "hasCapability">, send: (sendId: string | undefined) => Promise<T>, clock?: () => number, capability?: "host.send-once" | "host.threads-send-once", sendId?: string): Promise<T>;
/**
 * A Workbench post (a thread opened, a message in one) sent once (`host.threads-send-once`): `post` gets the id to spread
 * into its arguments, nothing on a server that does not take it. `sendId`: the id of one that was sent before.
 */
export declare function postOnce<T>(client: Pick<AppClient, "hasCapability">, post: (once: {
    sendId?: string;
}) => Promise<T>, sendId?: string): Promise<T>;
type Linked = Pick<AppClient, "hasCapability" | "instanceId" | "connectionState" | "onConnectionState">;
/**
 * Asks for what runs once until its answer comes, however long it runs: after a link lost before the answer, again with
 * the same id, and the server gives the first one's answer. A server that was replaced meanwhile knows no such id and
 * would run it a second time: that is left to the person.
 */
export declare function runOnce<T>(client: Linked, run: (sendId: string | undefined) => Promise<T>): Promise<T>;
/** A chat's request, made in the way its method can bear when the answer is lost with the link. */
export declare function askOnce<T>(client: Linked, method: ChatHostMethod, ask: (once: {
    sendId?: string;
}) => Promise<T>, sendId?: string): Promise<T>;
export {};
