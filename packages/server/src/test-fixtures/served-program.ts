import type { ChatEvent, ChatHostHello, ChatHostMethod } from "@omp-app/contracts/chat-host";
import { ChatFrame, type ChatMethods } from "../chat-program/frame";

/** Who the program says it is. */
export const WHO = {
  ompVersion: "1.0.0",
  features: ["send_once"],
  session: { id: "s1", file: null, cwd: "/work" },
} satisfies Partial<ChatHostHello>;

type Written = { kind: string; id?: string; ok?: boolean; [field: string]: unknown };

/** A chat's program served over lines the test sends; `written` is all it wrote to the server. */
export function servedProgram(
  methods: (frame: ChatFrame) => ChatMethods,
  outsideTheOrder: readonly ChatHostMethod[] = [],
  close: (answered: Promise<void>) => Promise<void> = (answered) => answered,
) {
  const written: Written[] = [];
  const log: string[] = [];
  const waiting: string[] = [];
  let wake: () => void = () => undefined;
  let ended = false;
  let attach: () => void = () => undefined;
  const lines = async function* (): AsyncGenerator<string> {
    for (;;) {
      const line = waiting.shift();
      if (line !== undefined) yield line;
      else if (ended) return;
      else
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
    }
  };
  const end = (): void => {
    ended = true;
    wake();
  };
  const frame = new ChatFrame({
    lines: lines(),
    writer: { write: (line) => void written.push(JSON.parse(line)), flush: async () => undefined },
    log: (message) => void log.push(message),
    stopInput: end,
    onServerAttached: (listener) => {
      attach = listener;
      return () => {
        attach = () => undefined;
      };
    },
  });
  frame.introduce(methods(frame), () => WHO);
  const served = frame.serve({ outsideTheOrder: new Set(outsideTheOrder), close });
  const say = async (...said: readonly object[]): Promise<void> => {
    waiting.push(...said.map((each) => JSON.stringify(each)));
    wake();
    await Bun.sleep(1);
  };
  const ask = (id: string, method: string, params: object = {}): Promise<void> =>
    say({ kind: "request", id, method, params });
  const answers = (): (string | undefined)[] =>
    written.filter(({ kind }) => kind === "response").map(({ id }) => id);
  const answerTo = (id: string): Written | undefined =>
    written.find((each) => each.kind === "response" && each.id === id);
  const events = (): ChatEvent[] =>
    written.filter(({ kind }) => kind === "event").map(({ event }) => event as ChatEvent);
  return {
    frame,
    written,
    log,
    say,
    ask,
    answers,
    answerTo,
    events,
    end,
    served,
    attach: () => attach(),
  };
}

/** Work the test lets finish. */
export function held() {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { wait: promise, finish: resolve };
}
