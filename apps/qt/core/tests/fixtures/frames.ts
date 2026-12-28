/**
 * Writes `frames.json`, the app protocol's frames that the desktop app's Rust types are held to (`tests/frames.rs`):
 * one of each kind, every one checked by the contracts' own schemas first, so a change to `core/envelope.ts` that the
 * Rust side does not follow fails its tests once this is run again.
 *
 *   bun apps/qt/core/tests/fixtures/frames.ts
 */
// By path: `apps/qt` is no workspace package of its own.
import { ClientFrame, ServerFrame } from "../../../../../packages/contracts/src/index";

const client = [
  { type: "hello", protocols: ["omp-app/1"], client: { name: "@omp-app/desktop", version: "0.0.3" } },
  { type: "call", id: "1", port: "A0.app", method: "serverInfo", args: {} },
  {
    type: "call",
    id: "2",
    port: "A1.sessionFileStore",
    method: "listSessions",
    args: { folder: "/srv/project", limit: 50 },
  },
  { type: "cancel", id: "2" },
  { type: "subscribe", id: "3", stream: "A0.chatSession/event/chat-1" },
  { type: "subscribe", id: "4", stream: "A0.chatSession/event/chat-1", afterSeq: 41 },
  { type: "unsubscribe", id: "5", stream: "A0.chatSession/event/chat-1" },
];

const server = [
  {
    type: "welcome",
    protocol: "omp-app/1",
    instanceId: "i-1",
    serverVersion: "0.3.1820",
    omp: { version: "18.12.6" },
    capabilities: {},
  },
  { type: "welcome", protocol: "omp-app/1", instanceId: "i-2", serverVersion: "0.3.1820", omp: null, capabilities: {} },
  { type: "result", id: "1", ok: true, value: { launchFolder: "/srv/project" } },
  { type: "result", id: "2", ok: true, value: null },
  {
    type: "result",
    id: "3",
    ok: false,
    error: { code: "not_found", message: "No such chat.", retryable: false, notFoundReason: "chat_gone" },
  },
  { type: "event", stream: "A0.chatSession/event/chat-1", seq: 42, payload: { kind: "turn_start" } },
  { type: "event", stream: "A0.chatSession/event/chat-1", seq: 50, from: 43, payload: { kind: "message_end" } },
];

for (const frame of client) ClientFrame.parse(frame);
for (const frame of server) ServerFrame.parse(frame);
await Bun.write(new URL("./frames.json", import.meta.url), `${JSON.stringify({ client, server }, null, 2)}\n`);
console.log(`frames.json: ${client.length} client and ${server.length} server frames, each checked by the contracts.`);
