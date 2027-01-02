import {
  CARD_COMPILE,
  CARD_RUNTIME,
  cardNames,
  cardProgram,
  type UiCall,
  type UiReply,
} from "@omp-app/visuals";
import { oncePerPage } from "../oncePerPage";

/**
 * Where a ` ```ui ` card's program runs: never in the page. One hidden iframe (`sandbox="allow-scripts"`, so its origin
 * is opaque: no cookies, storage or access to the app) with a Content-Security-Policy that allows no network at all
 * starts a Web Worker for each card; the program runs in that worker, with the network globals deleted as well. The
 * worker never draws: it answers with a description tree (`UiReply`), which the app draws with its own components. A
 * worker that does not answer within {@link ANSWER_MS} is ended (an endless loop) and the card says it could not be
 * drawn. The program is compiled here (JSX → JS, which only parses it) and runs only in the worker.
 */

/** How long a card's program may take to answer before it is ended. */
export const ANSWER_MS = 2000;

const POLICY =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; style-src 'unsafe-inline'; connect-src 'none'";

/** The worker: the shared runtime (`CARD_RUNTIME`), posting to the iframe, started and called by its messages. */
const RUNTIME = `globalThis.__post = (message) => self.postMessage(message);
${CARD_RUNTIME}
self.onmessage = (event) => {
  const message = event.data;
  if (message.kind === "start") __start(message.code, message.names);
  else if (message.kind === "call") __call(message.handle, message.args);
};
`;

/** The iframe's page: starts a worker per card and passes messages between it and the app. */
const BROKER = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>
const program = URL.createObjectURL(new Blob([${JSON.stringify(RUNTIME)}], { type: "text/javascript" }));
const workers = new Map();
addEventListener("message", (event) => {
  if (event.source !== parent) return;
  const message = event.data;
  if (message.kind === "start") {
    let worker;
    try {
      worker = new Worker(program);
    } catch (error) {
      parent.postMessage({ id: message.id, reply: { kind: "error", message: "This browser cannot run cards" } }, "*");
      return;
    }
    workers.set(message.id, worker);
    worker.onmessage = (answer) => parent.postMessage({ id: message.id, reply: answer.data }, "*");
    worker.onerror = (problem) => {
      problem.preventDefault();
      parent.postMessage({ id: message.id, reply: { kind: "error", message: problem.message || "error" } }, "*");
    };
    worker.postMessage({ kind: "start", code: message.code, names: message.names });
  } else if (message.kind === "call") {
    workers.get(message.id)?.postMessage({ kind: "call", handle: message.handle, args: message.args });
  } else if (message.kind === "stop") {
    workers.get(message.id)?.terminate();
    workers.delete(message.id);
  }
});
parent.postMessage({ ready: true }, "*");
</script>`;

type Listener = (reply: UiReply | { kind: "idle" }) => void;

let frame: HTMLIFrameElement | null = null;
let ready: Promise<Window> | null = null;
const listeners = new Map<number, Listener>();
let nextId = 1;

function sandbox(): Promise<Window> {
  if (ready) return ready;
  ready = new Promise((resolve) => {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("aria-hidden", "true");
    iframe.tabIndex = -1;
    iframe.style.cssText =
      "position:fixed;width:0;height:0;border:0;left:-10px;top:-10px;visibility:hidden";
    const onMessage = (event: MessageEvent) => {
      if (frame === null || event.source !== frame.contentWindow) return;
      const data = event.data as {
        ready?: boolean;
        id?: number;
        reply?: UiReply | { kind: "idle" };
      };
      if (data.ready) {
        resolve(frame.contentWindow as Window);
        return;
      }
      if (typeof data.id === "number" && data.reply) listeners.get(data.id)?.(data.reply);
    };
    window.addEventListener("message", onMessage);
    iframe.srcdoc = BROKER;
    frame = iframe;
    document.body.append(iframe);
  });
  return ready;
}

const compiler = oncePerPage("card-compiler", () => import("sucrase"));

/** The card's body as the program the worker runs (`cardProgram`), compiled, and the names it can use. */
export async function compileCard(source: string): Promise<{ code: string; names: string[] }> {
  const { transform } = await compiler();
  const { code } = transform(cardProgram(source), {
    ...CARD_COMPILE,
    transforms: [...CARD_COMPILE.transforms],
  });
  return { code, names: cardNames(source) };
}

/** A card's program, running: `call` sends a gesture; `hear` hands its replies to another listener; `stop` ends it. */
export interface CardRun {
  call(call: UiCall): void;
  hear(listen: (reply: UiReply) => void): void;
  stop(): void;
}

/** Starts a card's program. Its replies (trees, errors, effects) go to `listener`; one that stops answering is ended. */
export function runCard(
  code: string,
  names: readonly string[],
  listener: (reply: UiReply) => void,
): CardRun {
  const id = nextId++;
  let listen = listener;
  let stopped = false;
  let watchdog: number | undefined;
  const expect = () => {
    window.clearTimeout(watchdog);
    watchdog = window.setTimeout(() => {
      run.stop();
      listen({ kind: "error", message: "The card stopped responding" });
    }, ANSWER_MS);
  };
  listeners.set(id, (reply) => {
    if (stopped) return;
    window.clearTimeout(watchdog);
    if (reply.kind !== "idle") listen(reply);
  });
  const run: CardRun = {
    call(call) {
      if (stopped) return;
      void sandbox().then((target) => {
        expect();
        target.postMessage({ kind: "call", id, ...call }, "*");
      });
    },
    hear(next) {
      listen = next;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      window.clearTimeout(watchdog);
      listeners.delete(id);
      void sandbox().then((target) => target.postMessage({ kind: "stop", id }, "*"));
    },
  };
  void sandbox().then((target) => {
    if (stopped) return;
    expect();
    target.postMessage({ kind: "start", id, code, names: [...names] }, "*");
  });
  return run;
}
