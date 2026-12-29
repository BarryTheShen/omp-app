/** A whole server with pi as a harness beside no omp, as an app has it. */
import {
  ChatSessionPort,
  FolderPath,
  type OpenThreadArgs,
  type SessionFilePath,
  SessionFileStore,
  type ThreadId,
} from "@omp-app/contracts";
import type { ChatEvent, ChatHostMethod, ChatHostMethodMap } from "@omp-app/contracts/chat-host";
import { piHarness } from "../../src/harness/pi/harness";
import { endServers, type RunningServer, setup, until } from "../e2e/whole-server";
import { type Asked, type Reply, startModel } from "./model";
import { TOLD, type Told } from "./pi";
import { COMMAND } from "./rig";

export const TEST_MS = 60_000;
const models: ReturnType<typeof startModel>[] = [];
/** Ends what the tests of a file started: call it after each. */
export async function endAll(): Promise<void> {
  await endServers();
  for (const model of models.splice(0)) await model.stop();
}

/** A computer with pi and without omp. */
export async function computer(
  answer: (asked: Asked) => Reply | Promise<Reply>,
  {
    name,
    command = COMMAND,
    ...more
  }: Partial<Told> & { readonly name?: string; readonly command?: readonly string[] } = {},
) {
  const model = startModel(answer, name);
  models.push(model);
  const told: Told = {
    url: model.url,
    window: 100_000,
    ...more,
    settings: { retry: { baseDelayMs: 1 }, ...more.settings },
  };
  const pc = await setup(
    "60000",
    {},
    {
      harnesses: (at) => [
        piHarness({
          ...at,
          command,
          env: { [TOLD]: JSON.stringify(told) },
        }),
      ],
      omp: false,
    },
  );
  return { ...pc, model };
}

export function appOn({ client }: RunningServer, at: string) {
  const folder = FolderPath.parse(at);
  const chats = client.port(ChatSessionPort);
  const store = client.port(SessionFileStore);
  const request = <M extends ChatHostMethod>(
    threadId: ThreadId,
    method: M,
    params: ChatHostMethodMap[M]["params"],
  ) => chats.request({ threadId, method, params }) as Promise<ChatHostMethodMap[M]["result"]>;
  const settled = (threadId: ThreadId) =>
    until(async () => (await request(threadId, "get_state", {})).isSettled, 10_000);
  return {
    chats,
    request,
    settled,
    open: (args: OpenThreadArgs) => chats.open({ ...args, harnesses: true }),
    openNew: (folderPath = folder) =>
      chats.open({ folderPath, start: "new", harness: "pi", harnesses: true }),
    say: async (threadId: ThreadId, text: string): Promise<void> => {
      await request(threadId, "prompt", { text });
      await settled(threadId);
    },
    delete: (sessionFile: SessionFilePath) => store.deleteSession({ folder, sessionFile }),
    listed: async () => (await store.listSessions({ folder, harnesses: true })).sessions,
    hear: async (threadId: ThreadId): Promise<ChatEvent[]> => {
      const heard: ChatEvent[] = [];
      const events = await client.subscribe(ChatSessionPort, "event", { scope: threadId });
      events.onEvent((payload) => {
        if (payload.kind === "event") heard.push(payload.event);
      });
      return heard;
    },
  };
}
