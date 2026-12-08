import {
  splitUi,
  UI_COMPONENTS,
  type UiCall,
  type UiReply,
  uiComponentsNamed,
} from "@omp-app/visuals";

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

/** The worker's runtime: hooks, `h`, the tree with handles, the effects a card may ask for. */
const RUNTIME = String.raw`
for (const name of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "indexedDB", "caches",
  "Worker", "SharedWorker", "BroadcastChannel", "WebTransport", "Request", "Response", "navigator"]) {
  try { delete self[name]; } catch {}
  try { Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false }); } catch {}
}
let program = null;
let hooks = [];
let at = 0;
let handles = [];
let pending = false;
const post = (message) => self.postMessage(message);
const Fragment = "Fragment";
function h(type, props, ...children) {
  const all = { ...(props || {}), children };
  if (typeof type === "function") return type(all);
  return { $el: true, type, props: props || {}, children };
}
function useState(initial) {
  const index = at++;
  if (!(index in hooks)) hooks[index] = typeof initial === "function" ? initial() : initial;
  const set = (value) => {
    const next = typeof value === "function" ? value(hooks[index]) : value;
    if (Object.is(next, hooks[index])) return;
    hooks[index] = next;
    schedule();
  };
  return [hooks[index], set];
}
function useMemo(make, deps) {
  const index = at++;
  const last = hooks[index];
  if (last && deps && last.deps && deps.length === last.deps.length && deps.every((d, i) => Object.is(d, last.deps[i]))) {
    return last.value;
  }
  const value = make();
  hooks[index] = { value, deps };
  return value;
}
const useCallback = (fn, deps) => useMemo(() => fn, deps);
function useRef(value) {
  const index = at++;
  if (!(index in hooks)) hooks[index] = { current: value };
  return hooks[index];
}
function useEffect() {}
function schedule() {
  if (pending) return;
  pending = true;
  Promise.resolve().then(() => { pending = false; draw(); });
}
function flat(list, out) {
  for (const item of list) {
    if (Array.isArray(item)) flat(item, out);
    else if (item !== null && item !== undefined && item !== false && item !== true && item !== "") out.push(item);
  }
  return out;
}
function tree(node) {
  if (typeof node === "string") return node;
  if (typeof node === "number") return Number.isFinite(node) ? String(node) : "";
  if (!node || !node.$el) return "";
  const props = {};
  for (const key of Object.keys(node.props)) {
    if (key === "children" || key === "key") continue;
    props[key] = prop(node.props[key]);
  }
  const children = flat(node.children, []).map(tree).filter((child) => child !== "");
  if (node.type === "Fragment") return { type: "Fragment", props: {}, children };
  return { type: String(node.type), props, children };
}
function prop(value) {
  if (typeof value === "function") { handles.push(value); return { $handle: handles.length - 1 }; }
  if (Array.isArray(value)) return value.map(prop);
  if (value && typeof value === "object") {
    if (value.$el) return tree(value);
    const out = {};
    for (const key of Object.keys(value)) out[key] = prop(value[key]);
    return out;
  }
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  return value === undefined ? null : value;
}
function draw() {
  at = 0;
  handles = [];
  try {
    post({ kind: "tree", tree: tree(program()) });
  } catch (error) {
    post({ kind: "error", message: String((error && error.message) || error) });
  }
}
const effect = (kind) => (value) => post({ kind: "effect", effect: kind, value: String(value) });
self.onmessage = (event) => {
  const message = event.data;
  if (message.kind === "start") {
    try {
      const names = message.names;
      const make = new Function("h", "Fragment", "useState", "useMemo", "useCallback", "useRef", "useEffect",
        "send", "copy", "open", ...names, message.code + "\nreturn Card$;");
      program = make(h, Fragment, useState, useMemo, useCallback, useRef, useEffect,
        effect("send"), effect("copy"), effect("open"), ...names);
    } catch (error) {
      post({ kind: "error", message: String((error && error.message) || error) });
      return;
    }
    draw();
  } else if (message.kind === "call") {
    const fn = handles[message.handle];
    try { if (fn) fn(...message.args); }
    catch (error) { post({ kind: "error", message: String((error && error.message) || error) }); }
    Promise.resolve().then(() => post({ kind: "idle" }));
  }
};
`;

/** The iframe's page: starts a worker per card and passes messages between it and the app. */
const BROKER = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>
const runtime = ${JSON.stringify(RUNTIME)};
const workers = new Map();
addEventListener("message", (event) => {
  if (event.source !== parent) return;
  const message = event.data;
  if (message.kind === "start") {
    let worker;
    try {
      worker = new Worker(URL.createObjectURL(new Blob([runtime], { type: "text/javascript" })));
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

let compiler: Promise<typeof import("sucrase")> | null = null;

/** The card's body as a program the worker runs: `function Card$() { statements; return (markup); }`, compiled. */
export async function compileCard(source: string): Promise<{ code: string; names: string[] }> {
  compiler ??= import("sucrase");
  const { transform } = await compiler;
  const { statements, markup } = splitUi(source);
  if (markup.trim() === "") throw new Error("The card has no markup");
  const text = `function Card$() {\n${statements}\nreturn (<>\n${markup}\n</>);\n}`;
  const { code } = transform(text, {
    transforms: ["jsx", "typescript"],
    jsxRuntime: "classic",
    jsxPragma: "h",
    jsxFragmentPragma: "Fragment",
    production: true,
  });
  // Every component a card names is a name the program can use: the closed list's, and unknown ones (drawn as a chip).
  const names = uiComponentsNamed(source).filter((name) => /^[A-Z][A-Za-z0-9]*$/.test(name));
  return { code, names: [...new Set([...Object.keys(UI_COMPONENTS), ...names])] };
}

/** A card's program, running: its replies go to `listen`; `call` sends a gesture; `stop` ends it. */
export interface CardRun {
  call(call: UiCall): void;
  stop(): void;
}

/** Starts a card's program. Its replies (trees, errors, effects) go to `listen`; one that stops answering is ended. */
export function runCard(
  code: string,
  names: readonly string[],
  listen: (reply: UiReply) => void,
): CardRun {
  const id = nextId++;
  let stopped = false;
  let watchdog: number | undefined;
  const expect = () => {
    window.clearTimeout(watchdog);
    watchdog = window.setTimeout(() => {
      run.stop();
      listen({ kind: "error", message: "The card stopped answering" });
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
