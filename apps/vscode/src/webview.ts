/**
 * The panel's page, in VS Code's webview: it frames omp app's lite view with `@omp-app/embed` and hands everything
 * that needs VS Code to the extension (`panel.ts`) as messages: the key, the chat to reopen, and the tools' calls.
 * The extension sends back answers and the person's open file.
 */
import { brand } from "@omp-app/contracts/brand";
import { type EmbedEditPage, type HostContext, type HostTool, openPanel } from "@omp-app/embed";
import { TOOLS } from "./tools";
import type { FromExtension, PanelConfig, Question, ToExtension } from "./webview-messages";

declare function acquireVsCodeApi(): { postMessage(message: ToExtension): void };

const vscode = acquireVsCodeApi();
const config = JSON.parse(
  document.getElementById("omp-app-config")?.textContent ?? "{}",
) as PanelConfig;
const into = document.getElementById("panel");
const note = document.getElementById("note");
if (into === null || note === null)
  throw new Error("The panel's page has no place for the frame or for its note.");

/** The app's page has said it listens (`onAnswer`): a note that comes after that is about a page that opened. */
let answered = false;
/** The chat the panel shows, as its last `onReady` named it: a reply's edits are that chat's. */
let shownChat: string | null = null;

/**
 * Says why the app's page has not opened yet, with Try again and Set the address, over the frame: the frame keeps
 * loading under it, hidden, and its page answering takes the note away (`onAnswer`). `proxy`: VS Code's proxy can't reach
 * the app, so Connect without the proxy comes first.
 */
function showNote(text: string, proxy: boolean): void {
  if (answered || into === null || note === null) return;
  const said = document.createElement("p");
  said.textContent = text;
  const actions: readonly (readonly [string, ToExtension])[] = [
    ...(proxy ? [["Connect without the proxy", { type: "connect-directly" }] as const] : []),
    ["Try again", { type: "retry" }],
    ["Set the address", { type: "settings" }],
  ];
  const buttons = actions.map(([label, message]) => {
    const button = document.createElement("button");
    button.textContent = label;
    button.addEventListener("click", () => vscode.postMessage(message));
    return button;
  });
  note.replaceChildren(said, ...buttons);
  note.hidden = false;
  into.style.visibility = "hidden";
}

function hideNote(): void {
  if (into === null || note === null) return;
  note.hidden = true;
  note.replaceChildren();
  into.style.visibility = "";
}

let nextId = 1;
const waiting = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>();

/** Asks the extension, and waits for its answer; `signal` tells it to give up. */
function ask(question: Question, signal?: AbortSignal): Promise<unknown> {
  const id = nextId++;
  const answer = new Promise<unknown>((resolve, reject) => waiting.set(id, { resolve, reject }));
  vscode.postMessage({ type: "ask", id, ...question } as ToExtension);
  signal?.addEventListener("abort", () => vscode.postMessage({ type: "give-up", id }), {
    once: true,
  });
  return answer;
}

const tools: HostTool[] =
  config.files === null
    ? []
    : TOOLS.map((tool) => ({
        ...tool,
        run: async (args, signal) =>
          (await ask({ what: "tool", name: tool.name, args }, signal)) as string,
      }));

const panel = openPanel({
  app: config.app,
  into,
  host: "vscode",
  title: brand.name,
  ...(config.files === null ? {} : { files: config.files }),
  ...(config.chat === null ? {} : { chat: config.chat }),
  context: config.context,
  tools,
  keys: {
    get: async () => (await ask({ what: "key" })) as string | null,
    set: async (key) => {
      await ask({ what: "keep-key", key });
    },
  },
  onAnswer: () => {
    answered = true;
    hideNote();
  },
  onReady: ({ chat }) => {
    shownChat = chat;
    void ask({ what: "chat", chat });
  },
  // A reply ended: what its edits changed in the project shows in the panel, with Show edits (#148).
  onTurn: (working) => {
    const chat = shownChat;
    if (working || chat === null) return;
    void ask({ what: "edits" })
      .then((pages) => panel.setEdits(chat, pages as EmbedEditPage[]))
      .catch(() => undefined);
  },
  onNoAnswer: () => vscode.postMessage({ type: "no-answer" }),
  // VS Code's frames open no window or other app's link: the extension has VS Code open it.
  onOpen: async (url) => (await ask({ what: "open", url })) === true,
  // VS Code lets only its own webview pages write the clipboard, not the app's page framed in this one: the extension
  // has VS Code write it.
  onCopy: async (text) => (await ask({ what: "copy", text })) === true,
  // A reply's reference to a file of the project opens in the editor, at its line (#148).
  onReveal: async (uri) => (await ask({ what: "reveal", uri })) === true,
});

window.addEventListener("message", (event: MessageEvent) => {
  // The app's frame speaks to the library; only VS Code's own messages come here. They come from this page's own origin:
  // a drawing in a chat, a frame inside the app's, can write to this window too, from an origin that is nobody's.
  if (event.source === panel.frame.contentWindow || event.origin !== window.origin) return;
  const message = event.data as FromExtension | null;
  if (message === null || typeof message !== "object" || message.ompAppExtension !== 1) return;
  if (message.type === "answer") {
    const found = waiting.get(message.id);
    if (found === undefined) return;
    waiting.delete(message.id);
    if (message.error === undefined) found.resolve(message.value);
    else found.reject(new Error(message.error));
  } else if (message.type === "context") {
    panel.setContext(message.context as HostContext | null);
  } else if (message.type === "note") {
    showNote(message.text, message.proxy === true);
  }
});
