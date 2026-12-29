import { brand } from "@omp-app/contracts/brand";
import type { KEYS } from "../keys/table";
import { OMP } from "../ompName";

export type KeyId = keyof typeof KEYS;

/** What moves a tour on from a step. */
export type TourAction =
  /** The popover's Next button. */
  | { readonly kind: "next" }
  /** A click on the highlighted element. */
  | { readonly kind: "click" }
  /** A key of that binding (any of its alternatives). */
  | { readonly kind: "keys"; readonly key: KeyId }
  /** An element matching the selector exists. */
  | { readonly kind: "appears"; readonly selector: string }
  /** No element matches the selector. */
  | { readonly kind: "disappears"; readonly selector: string };

export interface TourStep {
  /** A CSS selector; null is a centred popover. */
  readonly target: string | null;
  readonly title: string;
  /** `{keyId}` becomes a keycap; `<b>` is allowed, no other markup. */
  readonly text: string;
  readonly action: TourAction;
  /**
   * The popover sits in the middle of the window instead of beside the target: for a target as big as the chat's room
   * there is no room beside it, and driver.js would put the popover at the bottom, over the message box.
   */
  readonly centred?: true;
  /** Only when the desktop window's bridge exists. */
  readonly desktopOnly?: true;
  /** Only on a phone's layout (`isPhone`). */
  readonly phoneOnly?: true;
  /** Not on a phone's layout: a step that points at a part a phone does not have (the side panel's rail). */
  readonly notOnPhone?: true;
  /** Only on a tablet (`isTablet`): a touch screen wider than a phone. */
  readonly tabletOnly?: true;
}

export interface Tour {
  readonly id: string;
  readonly title: string;
  readonly minutes: number;
  /** Shows a new chat of its own first, with an empty box, so nothing the tour has you try touches your chats. */
  readonly sandbox: boolean;
  readonly steps: readonly TourStep[];
}

const part = (name: string): string => `[data-tour="${name}"]`;
const next: TourAction = { kind: "next" };
const keys = (key: KeyId): TourAction => ({ kind: "keys", key });

const CHAT_LIST = part("chat-list");
const SEARCH_CHATS = part("search-chats");
const NEW_CHAT_BUTTON = part("new-chat");
const MIDDLE = part("middle");
const MESSAGE_BOX = part("message-box");
const TRANSCRIPT = part("transcript");
const MENU = part("composer-menu");
const PALETTE = part("palette");
const KEY_LIST = part("keys");
const SETTINGS_SHEET = part("settings-sheet");
const DASHBOARD = part("dashboard");

const YOUR_CHATS: Tour = {
  id: "workspace-2026-10-30",
  title: "Your chats",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: CHAT_LIST,
      title: "Your chats",
      text: "The chats in this folder, newest first, the pinned ones above. In each part a chat waiting for an approval or an answer comes first, then those at work. Click one to show it.",
      action: next,
    },
    {
      target: SEARCH_CHATS,
      title: "Find a chat",
      text: "Type here to narrow the list.",
      action: next,
    },
    {
      target: NEW_CHAT_BUTTON,
      title: "A new chat",
      text: "<b>＋</b> starts one in this folder, and so does {newChat}.",
      action: next,
      notOnPhone: true,
    },
    {
      target: null,
      title: "More windows",
      text: "In the desktop window, {newWindow} opens another app window on the same server. Closing one leaves the others open.",
      action: next,
      desktopOnly: true,
    },
    {
      target: part("theme"),
      title: "Light or dark",
      text: "Match the system, or always light or dark.",
      action: next,
    },
  ],
};

/**
 * On a phone the box's settings, photos and files are behind ＋ (#2837): a tour that points at one taps ＋ first. The
 * sheet stays open while the tour goes on inside it.
 */
const PLUS_SHEET = part("plus-sheet");
const PLUS_STEP: TourStep = {
  target: part("plus"),
  title: "＋",
  text: "On a phone the box's settings, photos and files are behind <b>＋</b>. Tap it.",
  action: { kind: "appears", selector: PLUS_SHEET },
  phoneOnly: true,
};

const MESSAGE_BOX_TOUR: Tour = {
  id: "message-box-2026-10-30",
  title: "The message box",
  minutes: 3,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Write here",
      text: "{send} sends. While the chat works, {send} steers it, {followUp} queues a follow-up and the Stop button stops it. {newline} starts a new line.",
      action: next,
    },
    {
      target: MESSAGE_BOX,
      title: "Commands",
      text: "Type <b>/</b> to see the commands.",
      action: { kind: "appears", selector: MENU },
    },
    {
      target: MESSAGE_BOX,
      title: "Mention a file",
      text: "Delete the /, then type <b>@</b> and part of a file name.",
      action: { kind: "appears", selector: `${MENU}[data-kind="file"]` },
    },
    {
      target: MESSAGE_BOX,
      title: "Run a command",
      text: "Clear the box and type <b>!</b>: it becomes a shell command that runs without the model; <b>$</b> runs Python. Clear it again afterwards.",
      action: { kind: "appears", selector: part("shell-mode") },
    },
    PLUS_STEP,
    {
      target: part("model"),
      title: "The model",
      text: "{model} opens the models (or click here). Try it, then Esc to close the list.",
      action: keys("model"),
    },
    {
      target: part("thinking"),
      title: "Thinking",
      text: "{thinkingLevel} steps to the next thinking level; a click on the level lists them all to pick one. Try the key.",
      action: keys("thinkingLevel"),
    },
    {
      // On a computer the bar shows Plan only while it is on (2026-11-26): the key's step points at the box.
      target: MESSAGE_BOX,
      title: "Plan mode",
      text: "{planMode} turns plan mode on: the chat plans first and you approve the plan before it changes anything. Its button shows in the bar while it is on. Try it.",
      action: keys("planMode"),
    },
    {
      target: part("plan"),
      title: "Plan mode off",
      text: "Press {planMode} again to turn it off.",
      action: keys("planMode"),
    },
    {
      target: MESSAGE_BOX,
      title: "Pictures and drafts",
      text: "Paste or drop pictures here. What you type is kept, even across reloads, and you can type before a chat is ready.",
      action: next,
    },
  ],
};

const INSIDE_A_CHAT: Tour = {
  id: "inside-a-chat-2026-10-30",
  title: "Inside a chat",
  minutes: 2,
  sandbox: false,
  steps: [
    {
      target: MIDDLE,
      centred: true,
      title: "Tool cards",
      text: "{foldTools} opens or folds every tool card. Try it.",
      action: keys("foldTools"),
    },
    {
      target: MIDDLE,
      centred: true,
      title: "Fold them back",
      text: "Press {foldTools} again.",
      action: keys("foldTools"),
    },
    {
      target: MIDDLE,
      centred: true,
      title: "Thinking",
      text: "{foldThinking} shows or hides the thinking. Try it.",
      action: keys("foldThinking"),
    },
    {
      target: MIDDLE,
      centred: true,
      title: "Switch it back",
      text: "Press {foldThinking} again.",
      action: keys("foldThinking"),
    },
    {
      target: MESSAGE_BOX,
      title: "Subagents",
      text: "While the chat has subagents, {helper} shows the one that works in the chat's place: what it does as it does it, Stop, and a box to write to it. {helper} or Esc goes back.",
      action: next,
    },
    {
      target: part("todos"),
      title: "Todos",
      text: "When the chat keeps a todo list, this pill shows how far it got; click it for the checklist.",
      action: next,
    },
    {
      target: MESSAGE_BOX,
      title: "Goals",
      text: "In the palette ({palette}), “Set a goal for this chat…” gives it an objective and a token budget. The goal chip then offers Pause, Resume and Drop.",
      action: next,
    },
    {
      target: MESSAGE_BOX,
      title: "When the chat asks",
      text: "Approvals and questions appear above the box: {followUp} approves, {deny} denies, and questions mark the recommended answer.",
      action: next,
    },
    {
      target: MIDDLE,
      centred: true,
      title: "Fixing a turn",
      text: "A failed request offers Retry ({retry}) and Switch model. Hover your own message for Edit: it sends again from there.",
      action: next,
    },
  ],
};

const PALETTE_AND_SETTINGS: Tour = {
  id: "palette-settings-2026-10-30",
  title: "Palette, keys and settings",
  minutes: 2,
  sandbox: false,
  steps: [
    {
      target: MIDDLE,
      centred: true,
      title: "The palette",
      text: "{palette} opens the palette: commands, files, chats and models. Try it.",
      action: { kind: "appears", selector: PALETTE },
    },
    {
      target: PALETTE,
      title: "Narrow it",
      text: "The tabs at the top narrow it to one kind; type to search. Esc closes it.",
      action: { kind: "disappears", selector: PALETTE },
    },
    {
      target: MIDDLE,
      centred: true,
      title: "Every key",
      text: "{shortcuts} lists every key in the app. Try it.",
      action: { kind: "appears", selector: KEY_LIST },
    },
    {
      target: KEY_LIST,
      title: "Close the list",
      text: "Esc closes it.",
      action: { kind: "disappears", selector: KEY_LIST },
    },
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings: the app's own, then those of your chats, with search. Changed ones get a dot and Reset. Try it.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: SETTINGS_SHEET,
      title: "Your servers",
      text: "In the desktop window, App → Server switches between your servers.",
      action: next,
      desktopOnly: true,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

const FOLDER = part("folder");
const FOLDER_MENU = part("folder-menu");

const FOLDERS: Tour = {
  id: "folders-2026-10-30",
  title: "Folders",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: FOLDER,
      title: "Your folder",
      text: "A chat works in a folder, and the list shows that folder's chats. New chat starts one here.",
      action: next,
    },
    {
      target: FOLDER,
      title: "Switch folders",
      text: "Click here: it lists the folders that have chats, and <b>Open a folder…</b> takes any path.",
      action: { kind: "appears", selector: FOLDER_MENU },
    },
    {
      target: FOLDER_MENU,
      title: "Pick one",
      text: "Pick a folder to see its chats, or press Esc to stay here. The app remembers the folder you pick.",
      action: { kind: "disappears", selector: FOLDER_MENU },
    },
  ],
};

const MODELS_AND_ROLES: Tour = {
  id: "models-roles-2026-10-30",
  title: "Models and roles",
  minutes: 1,
  sandbox: true,
  steps: [
    PLUS_STEP,
    {
      target: part("model"),
      title: "Roles",
      text: "{nextRole} switches this chat to the next role's model: roles such as smol, default and slow. Try it.",
      action: keys("nextRole"),
    },
    {
      target: part("model"),
      title: "And back",
      text: "The roles showed above the box for a moment, the one in use filled; the chip names it. {previousRole} goes back.",
      action: keys("previousRole"),
    },
    {
      target: part("model"),
      title: "Any model",
      text: "{model} picks any model for this chat only (or click here). {modelHub} sets which model each role uses.",
      action: next,
    },
  ],
};

const MODEL_MENU = part("model-menu");

/**
 * The model menu's own steps act inside the menu (a click on the tour's Next lands outside it and closes it), so the
 * only Next is the last step's.
 */
const MODEL_MENU_TOUR: Tour = {
  id: "model-menu-2026-10-30",
  title: "Your model menu",
  minutes: 1,
  sandbox: true,
  steps: [
    PLUS_STEP,
    {
      target: part("model"),
      title: "The model menu",
      text: "Click the model, or press {model}.",
      action: { kind: "appears", selector: MODEL_MENU },
    },
    {
      target: part("model-star"),
      title: "Star a model",
      text: "Starred models come first, under <b>Favorites</b>, on every device you use. Click the star (or press {starModel}) to star or unstar the highlighted model.",
      action: { kind: "click" },
    },
    {
      target: MODEL_MENU,
      title: "Favorites, Recent, then the rest",
      text: "After your stars come the models used last, then each provider's models, newest first. The eye beside a model hides it ({hideModel}): hidden models wait folded at the bottom, and the search still finds them.",
      action: next,
    },
  ],
};

const BTW_PANEL = part("btw-panel");
const SIDE_PANEL_RAIL = part("side-panel-rail");
const SIDE_PANEL = part("side-panel");

const SIDE_QUESTIONS: Tour = {
  id: "side-questions-2026-10-30",
  title: "Side questions",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Ask on the side",
      text: "Type <b>/btw</b>, take it from the menu with Enter, and press Enter again: the side panel opens on <b>Questions</b>, on its <b>Side questions</b> tab, where this chat's side questions are kept.",
      action: { kind: "appears", selector: BTW_PANEL },
    },
    {
      target: BTW_PANEL,
      title: "Your side questions",
      text: "<b>/btw</b> with a question asks about this chat on the side, also while it works: the answer comes here, beside the chat, and stays out of it. <b>Follow up</b> asks more, <b>Copy answer</b> copies it. Put the panel away and an answer still coming goes on; the chat says when it is ready.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Find it again",
      text: "<b>/btw</b> opens it again, as do its button on this rail and {palette}.",
      action: next,
    },
  ],
};

/** Questions omp asks without waiting, answered in the Questions panel. */
const ASYNC_QUESTIONS_TOUR: Tour = {
  id: "async-questions-2026-11-07",
  title: "Questions that do not stop the chat",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Questions for you",
      text: "A chat can ask you something it does not need at once, and keep working. The question waits in the <b>Questions</b> panel, under <b>Questions for you</b>, with what the chat wants you to know; its button on this rail counts the questions waiting in the chat you are in. Pick a choice or write your own, add a note if you like, and <b>Send answer</b>: it goes into the chat as your message, between its steps. <b>Skip</b> leaves it unanswered: nothing goes to the chat for it.",
      action: next,
    },
  ],
};

/** The side panel's BTW history became Questions. */
const QUESTIONS_PANEL_TOUR: Tour = {
  id: "questions-panel-2026-11-07",
  title: "The Questions panel",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Questions",
      text: "The side panel's <b>BTW history</b> is now <b>Questions</b>: the questions the chat asks you, under <b>Questions for you</b>, and your <b>/btw</b> side questions, under <b>Side questions</b>. Its button on this rail counts the questions waiting for you, and <b>/btw</b> opens it on your side questions, also while questions wait.",
      action: next,
    },
  ],
};

/** The answers to omp's questions go to omp together. */
const ANSWERS_TOGETHER_TOUR: Tour = {
  id: "answers-together-2026-11-07",
  title: "Answers go together",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Answers go together",
      text: "Your answers to a chat's questions wait in <b>Questions</b> under <b>Ready to send</b>, where <b>Change</b> still changes them. They go to the chat together, as one message, once every open question has an answer or a skip; <b>Send answers</b> sends the ready ones sooner.",
      action: next,
    },
  ],
};

/** Enter in a question's written answer moves on; only the button or Ctrl+Enter sends (2026-11-11). */
const ENTER_MOVES_ON_TOUR: Tour = {
  id: "questions-enter-2026-11-11",
  title: "Enter moves to the next question",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Enter moves on",
      text: "In the <b>Questions</b> panel, Enter in an answer you write (your own answer, or a box to write in) finishes it and moves to the next question, then to the button that sends: it never sends the card by itself, so the questions after it are still yours to answer. The button sends, and so does Ctrl+Enter (⌘+Enter on a Mac) from anywhere in the card. Shift+Enter starts a new line.",
      action: next,
    },
  ],
};

/** Answers to separate asks wait for each other too (2026-11-07). */
const ANSWERS_ACROSS_ASKS_TOUR: Tour = {
  id: "answers-across-asks-2026-11-07",
  title: "Answers to separate asks",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Answers to separate asks",
      text: "When a chat asks you questions at different times, your answers now wait for each other in <b>Questions</b>, under <b>Ready to send</b>. <b>Send answers</b> sends the ones you have answered, as one message; the questions you have not answered stay open. Once every open question has an answer or a skip, they go by themselves.",
      action: next,
    },
  ],
};

/** Settings search on a phone (2026-11-09): the field stays, the results show under it. */
const SETTINGS_SEARCH_TOUR: Tour = {
  id: "settings-search-2026-11-09",
  title: "Search the settings",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: `${SETTINGS_SHEET} [aria-label="Search settings"]`,
      title: "Search",
      text: "Type what you look for: each letter narrows the settings. On a phone the results show under the field as you type, with where a change is saved above them; empty the field to see the sections again.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** The dashboard as a page of its own (2026-11-09, D7). */
const DASHBOARD_PAGE_TOUR: Tour = {
  id: "dashboard-page-2026-11-09",
  title: "The dashboard is a page",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("dashboard-button"),
      title: "The dashboard",
      text: "The dashboard is a page of its own: {dashboard} or this button opens it in the middle of the window, and pressed again gives back what was there. Open it.",
      action: { kind: "appears", selector: DASHBOARD },
    },
    {
      target: `${DASHBOARD} [aria-label="Dashboard parts"]`,
      title: "Its parts",
      text: "This bar goes to each part.",
      action: next,
    },
  ],
};

/** The dashboard's questions, to-do list, statistics and SiYuan copy (2026-11-09, D7). */
const DASHBOARD_PARTS_TOUR: Tour = {
  id: "dashboard-parts-2026-11-09",
  title: "Questions and the to-do list",
  minutes: 2,
  sandbox: false,
  steps: [
    {
      target: part("dashboard-button"),
      title: "The dashboard",
      text: "{dashboard} opens the dashboard. Open it.",
      action: { kind: "appears", selector: DASHBOARD },
    },
    {
      target: `${DASHBOARD} [aria-label="Questions"]`,
      title: "Every chat's questions",
      text: "What any chat's agent asked without waiting shows here, under the chat's name. Answer as in the chat: an answer waits for its chat's other questions, then they all go to the chat as your message, and the question leaves the list.",
      action: next,
    },
    {
      target: `${DASHBOARD} [aria-label="To-do list"]`,
      title: "One to-do list",
      text: "One list for you and your chats' agents, kept across chats. Add, tick, start, edit and order items; each change says who made it, and <b>Undo</b> takes it back. Agents have it as their tool <b>shared_todos</b>: they read and add, start and finish items, and drop rather than delete.",
      action: next,
    },
    {
      target: `${DASHBOARD} [aria-label="Copy in SiYuan"]`,
      title: "A copy in SiYuan",
      text: "Keep a copy at the end of a SiYuan page: it is rewritten after each change, and an item ticked there is done here too.",
      action: next,
    },
    {
      target: `${DASHBOARD} [aria-label="Statistics"]`,
      title: "Statistics in brief",
      text: "The statistics for 24 hours, 7 days or 30 days: requests, cost, tokens, the cache, failures, the cost of each hour or day, and the models that cost the most. The full page is one click away.",
      action: next,
    },
  ],
};

/** What waits on the dashboard's button, and the new ways to add to the to-do list (2026-11-09, D7h). */
const DASHBOARD_EXTRAS_TOUR: Tour = {
  id: "dashboard-extras-2026-11-09",
  title: "What waits for you",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("dashboard-button"),
      title: "What waits",
      text: "This button counts what waits for you: every chat's questions with no answer yet, and the to-dos due today or before. A chat's menu has <b>Add to the to-do list</b>, the palette has <b>Add a to-do</b>, and the list copies as Markdown.",
      action: next,
    },
  ],
};

/** Skip means no answer (2026-11-09). */
const SKIP_TOUR: Tour = {
  id: "skip-2026-11-09",
  title: "Skip means no answer",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Skip",
      text: "In <b>Questions</b>, <b>Skip</b> now means no answer: nothing goes to the chat for a question you skip. Your answers to the other questions still go to it together, as one message; when every question that goes is a skip, no message goes at all.",
      action: next,
    },
  ],
};

/** The lite view finds a chat and opens it in the desktop app (2026-11-09). */
const LITE_FIND_TOUR: Tour = {
  id: "lite-find-2026-11-09",
  title: "The panel: find a chat, open it in the desktop app",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "In a panel",
      text: "In another app's panel, a click on the chat's name lists the folder's recent chats, and <b>Find a chat</b> there finds any of its chats by its title. The arrow beside it opens the chat in the full app: <b>Open in the desktop app</b>, in the menu beside the arrow, opens it in the desktop app's window instead, and the panel keeps that choice. The desktop app takes such links from this update's package on.",
      action: next,
    },
  ],
};

/** omp app in VS Code: its extension, for the folder open there (2026-11-09). */
const VSCODE_TOUR: Tour = {
  id: "vscode-2026-11-09",
  title: `${brand.name} in VS Code`,
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "VS Code",
      text: "In VS Code, install <b>omp-app-vscode</b> from this release's files (Extensions → ⋯ → Install from VSIX) and give it this app's address. Its chat sits in VS Code's right-hand side bar, beside the other chat panels (Ctrl+Alt+B shows it), and works on the folder open there, on that computer: each change shows as a diff to accept or reject, and each command asks first.",
      action: next,
    },
  ],
};

/** VS Code's panel on the right, and what it says when it cannot show the app (2026-11-09). */
const VSCODE_RIGHT_TOUR: Tour = {
  id: "vscode-right-2026-11-09",
  title: "VS Code's panel on the right",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "VS Code's panel",
      text: `With this release's <b>omp-app-vscode</b>, VS Code shows ${brand.name} in its right-hand side bar, beside its other chat panels (Ctrl+Alt+B shows it). When the panel cannot show the app, it says why instead of staying blank: the address cannot be reached, or the app is older than the extension. Click <b>Try again</b> in the panel once that is fixed.`,
      action: next,
    },
  ],
};

/** Panels need no switch: pairing is the lock (2026-11-12). */
const INTEGRATIONS_GONE_TOUR: Tour = {
  id: "integrations-gone-2026-11-12",
  title: "Panels need no switch",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Panels need no switch",
      text: `Settings → App → Integrations is gone. Browser extensions (Firefox, Zen, Chrome) and VS Code may always show ${brand.name} in a panel, and each panel still pairs once before it is signed in, so pairing is the lock.`,
      action: next,
    },
  ],
};

/** A long message from another agent starts folded in the chat (2026-11-12). */
const NOTE_FOLD_TOUR: Tour = {
  id: "note-fold-2026-11-12",
  title: "Long agent messages start folded",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Long agent messages start folded",
      text: "A long message from another agent (a subagent's report) shows who wrote it and the start of its first line; click it to read all of it, and again to fold it. A short one still shows whole.",
      action: next,
    },
  ],
};

/** The Firefox and Zen sidebar stays open with one chat, pointed at the tab in front (2026-11-12). */
const ZEN_ONE_CHAT_TOUR: Tour = {
  id: "zen-one-chat-2026-11-12",
  title: "The sidebar stays open, with one chat",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "The sidebar stays open, with one chat",
      text: "The Firefox and Zen sidebar is one panel for the window: it stays open and loaded while you go from tab to tab, with one chat, which comes back when you open the sidebar again. The chat is pointed at the tab in front: the chip above the box names it, and your next message carries it. The reply your message begins acts on that tab until it ends, never on one you turn to while it runs; a reply begun anywhere else acts on no tab. <b>New chat</b> starts a fresh one. It needs this release's <b>omp-app-zen</b>.",
      action: next,
    },
  ],
};

/** Settings → App → omp: the omp the chats run on, and its automatic updates (2026-11-13). */
const OMP_UPDATES_TOUR: Tour = {
  id: "omp-updates-2026-11-13",
  title: `${OMP} in Settings`,
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: `${OMP} is under <b>App</b>, this app's own settings. Click it.`,
      action: { kind: "click" },
    },
    {
      target: part("omp-updates"),
      title: OMP,
      text: `The ${OMP} release your chats run on. Where ${OMP} is updated automatically at night, a switch here turns that on or off, a line says what the last run came to, and another names a new ${OMP} that is ready to move to.`,
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** A paused chat stays paused when its omp starts again (2026-11-12). */
const PAUSE_KEPT_TOUR: Tour = {
  id: "pause-kept-2026-11-12",
  title: "A paused chat stays paused",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "A paused chat stays paused",
      text: "When a paused chat's program starts again, after a crash or when the app moves the chat to a new version, it is paused too: a message you send waits in the chat until you resume it.",
      action: next,
    },
  ],
};

/** A chat opens faster in Safari and the desktop app, and What's new opens at once (2026-11-12). */
const WEBKIT_OPEN_TOUR: Tour = {
  id: "webkit-open-2026-11-12",
  title: "Chats open faster on an iPhone",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Chats open faster on an iPhone",
      text: "On an iPhone, an iPad and in the desktop app, a chat that ran since the app started opens without redrawing it for each thing it did: the app draws its history once. What's new lays out the updates you scroll to only.",
      action: next,
    },
  ],
};

/** Sending in a long chat does less: the What's new list is no longer rebuilt behind the scenes (2026-11-12). */
const LIGHTER_SEND_TOUR: Tour = {
  id: "lighter-send-2026-11-12",
  title: "Sending does less work",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Sending does less work",
      text: "Each message from the server (your sends, replies, the chat list) had the app rebuild this What's new list out of sight, every update in it, about a third of the work of a send in a long chat. It is built only while you look at it now.",
      action: next,
    },
  ],
};

/** Settings, the dashboard and the first file open at once the first time too (2026-11-12). */
const FIRST_OPEN_TOUR: Tour = {
  id: "first-open-2026-11-12",
  title: "Settings, the dashboard and files open at once, the first time too",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("settings"),
      title: "Settings at once",
      text: "{settings} or this gear opens settings: now at once from the first time, where the first open of each session took about a third of a second. Try it.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings. The dashboard's first open is as quick, and so is the first file you open from the Files panel.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** The pairing page in a panel says which app it is inside (2026-11-12). */
const PAIRING_NOTICE_TOUR: Tour = {
  id: "pairing-notice-2026-11-12",
  title: "The pairing page names the app around it",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "The pairing page names the app around it",
      text: "The pairing page inside another app's panel (a browser extension, VS Code) now says which app it is inside and that pairing gives that app this device's key, before you ask or type a code. The notification of a pairing request says the same as the prompt.",
      action: next,
    },
  ],
};

/** Settings, the dashboard and the palette open at once (2026-11-12). */
const OPENS_AT_ONCE_TOUR: Tour = {
  id: "opens-at-once-2026-11-12",
  title: "Settings and the palette open at once",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Settings and the palette open at once",
      text: "Settings and the dashboard open at once: their code and the settings load in the background a moment after the app is up, instead of when you first open them, which took about half a second, again after every update. The palette (Ctrl+K) draws far fewer rows: before you type it shows the app's commands and the first chats and models, and says how to find a theme, a tour or one of a chat's commands; a search shows the first 30 matches of each kind.",
      action: next,
    },
  ],
};

/** A setting's switch or choice moves when it is clicked (2026-11-12). */
const SETTINGS_AT_ONCE_TOUR: Tour = {
  id: "settings-at-once-2026-11-12",
  title: "Settings move when clicked",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Settings move when clicked",
      text: "In Settings, a switch, a choice or a menu shows its new value as soon as you click it, instead of after the server has written it to the settings file. If the server cannot save it, the setting goes back and its row says why. Scrolling up a long chat after it was renamed no longer waits while the server reads the whole chat again.",
      action: next,
    },
  ],
};

/** A pairing request from a panel inside another app says so, and which app (2026-11-12). */
const PAIRING_ORIGIN_TOUR: Tour = {
  id: "pairing-origin-2026-11-12",
  title: "Panels say which app they are inside",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Panels say which app they are inside",
      text: "When a panel inside another app (a browser extension, VS Code) asks to pair, the prompt now says <b>In a panel inside</b> that app and that the panel will hold the device's key, and whether that app paired before and as which device. Settings → App → Devices shows the same under a request and under a device that paired from a panel. A one-time code in an address (<b>#pair=</b>, what a QR code opens) is used only by a page of its own, never inside another app's frame.",
      action: next,
    },
  ],
};

/** omp's statistics answer at once (2026-11-12). */
const STATS_AT_ONCE_TOUR: Tour = {
  id: "stats-at-once-2026-11-12",
  title: "Statistics answer at once",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Statistics answer at once",
      text: "The dashboard's overview and Statistics, and Usage → This chat, no longer wait while the statistics page reads the chats: the page now keeps reading them as they change, so the numbers are current when they are asked for. When a long reading still runs after ten seconds, they show the numbers of the reading before it instead of waiting on, and after the app restarts its statistics page starts by itself a little later, before the dashboard opens.",
      action: next,
    },
  ],
};

/** A device that pairs is named for what it is and the computer it is on (2026-11-12). */
const DEVICE_NAMES_TOUR: Tour = {
  id: "device-names-2026-11-12",
  title: "Devices named for where they are",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Devices named for where they are",
      text: 'A device you pair is now named for what it is and the computer it is on, as "Zen sidebar on my-laptop", "VS Code on my-laptop", "Firefox on my-laptop" or "Home Screen app on my-phone", instead of "Linux · Firefox". The computer\'s name is the one Tailscale knows it by, or the system\'s (Linux, iPhone) when the app cannot tell. You can still change the name while pairing and in Settings → App → Devices.',
      action: next,
    },
  ],
};

/** Lists answer at once after a long chat changes (2026-11-12). */
const LONG_CHATS_TOUR: Tour = {
  id: "long-chats-2026-11-12",
  title: "Lists answer at once",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Lists answer at once",
      text: "The running chats, the chat list and a chat's name no longer wait while the server reads a long chat again after it was renamed: the list shows it as it was, the server reads it once in the background, and the list updates when that is done.",
      action: next,
    },
  ],
};

/** The Firefox and Zen sidebar binds the tab in front by itself, and a chat never written in stops soon (2026-11-12). */
const ZEN_ALWAYS_ON_TOUR: Tour = {
  id: "zen-always-on-2026-11-12",
  title: "The sidebar is always on",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "The sidebar is always on",
      text: "The Firefox and Zen sidebar no longer asks. The tab in front gets its chat as soon as the sidebar shows it: the chat you had there before when there was one, else a new one. A chat you never wrote in stops on the server 30 seconds after you leave its tab, unless something of yours waits in it (an unsent draft, a queued message, a usage budget), so passing through tabs keeps nothing running. A selection goes with a message when it follows your own pointer or keys, the chip shows the selected words when you point at it, and <b>Don't send this</b> holds for the same site until you go to another. It needs this release's <b>omp-app-zen</b>.",
      action: next,
    },
  ],
};

/** A panel's key goes in its connection's handshake, and the sidebar's tools know the app by each of its names (2026-11-12). */
const PANEL_KEY_TOUR: Tour = {
  id: "panel-key-2026-11-12",
  title: "Panel keys stay out of addresses",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Panel keys stay out of addresses",
      text: `The Firefox and Zen sidebar and VS Code's panel now sign in with their key in the connection's handshake, not in its address, which a proxy in between may write to its log. Nothing changes for you: a panel open during the update keeps working, and signs in the new way the next time it loads. The sidebar's tools also stay off ${brand.name}'s pages under any of its names on the same computer (localhost or 127.0.0.1).`,
      action: next,
    },
  ],
};

/** The Firefox and Zen sidebar's safety fixes, after a security review (2026-11-11). */
const ZEN_SAFETY_TOUR: Tour = {
  id: "zen-safety-2026-11-11",
  title: "A safer browser panel",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "The browser panel is safer",
      text: `In the Firefox and Zen sidebar, the chat's tools never act on ${brand.name}'s own pages, so a chat cannot answer its own approval; clicking a field no longer says what it holds; the tab's address goes with your messages without its query and fragment; and the browser's key goes only to the address it paired with. It needs this release's <b>omp-app-zen</b>.`,
      action: next,
    },
  ],
};

/** Copying in VS Code's panel, through VS Code (2026-11-11). */
const VSCODE_COPY_TOUR: Tour = {
  id: "vscode-copy-2026-11-11",
  title: "Copy in VS Code's panel",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Copy works in VS Code",
      text: "In VS Code's panel, a code block's <b>Copy</b>, a message's and the other Copy buttons now put the text in your clipboard: VS Code lets only its own pages write the clipboard, so the panel hands the text to VS Code. It needs this release's <b>omp-app-vscode</b>.",
      action: next,
    },
  ],
};

/** Another server, in Settings → App → Server; the banner's Change server and the desktop's page lead there (2026-11-09). */
const CHANGE_SERVER_TOUR: Tour = {
  id: "change-server-2026-11-09",
  title: "Change the server",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "Click <b>App</b>.",
      action: { kind: "click" },
    },
    {
      target: part("server"),
      title: "The server",
      text: "The server this app is connected to, and another one by its address; in the desktop app, the servers it opened before are a click away too. While the connection is lost, the banner's <b>Change server</b> opens this. In the desktop app, the page for a server that does not answer has <b>Try again</b>, those servers and a field for another address.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** The message box's row in a narrow window (2026-11-09). */
const ONE_ROW_TOUR: Tour = {
  id: "one-row-2026-11-09",
  title: "The message box in a narrow window",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "One row, whatever the width",
      text: "On a computer, the model, the thinking level, Plan and Send stay on one row under the message box. In a narrow window, such as another app's side panel, the model's name shortens and the thinking level and Plan show only their icons; Send stays at the end of the row.",
      action: next,
    },
  ],
};

/** omp's questions as one card, on omp 18.18.5 (2026-11-10). */
const OMP_FORM_TOUR: Tour = {
  id: "omp-form-2026-11-10",
  title: "A chat's questions in one card",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Every question in one card",
      text: "When a chat asks, its questions come above the message box as one card, in the order asked, each under its heading: round marks, tick boxes, lists, boxes to write in and pictures. What it ticked for you is already ticked, <b>Other…</b> takes your own answer, and its checks show under a question. <b>Submit</b> or Enter sends them all; <b>Skip</b> or Esc leaves them unanswered; <b>Hide</b> folds the card to one line.",
      action: next,
    },
  ],
};

/** The Questions panel holds all a chat waits on you for: cards per ask, Read all, plans, omp's questions (2026-11-10). */
const EVERYTHING_THAT_WAITS_TOUR: Tour = {
  id: "everything-that-waits-2026-11-10",
  title: "Everything that waits for you",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("chat-details-button"),
      title: "Questions: everything that waits",
      text: "On a phone, a chat's <b>Questions</b> are in its details: tap ⓘ in the top bar (or the counts in its place).",
      action: { kind: "click" },
      phoneOnly: true,
    },
    {
      target: SIDE_PANEL,
      title: "All a chat waits on you for",
      text: "The <b>Questions</b> tab holds all the chat waits on you for, and its count shows on the tab: a plan the chat proposes in plan mode, with <b>Approve</b> and <b>Keep planning</b>; the questions that stop the chat; and the questions it asks without waiting, one card per ask, with the recommended answers already picked, <b>Skip</b> on each and one button at the foot. A long question or plan shows its start and <b>Read all</b>, which opens it on the whole screen. Answer here or in the chat: the chat's own card closes with it.",
      action: next,
      phoneOnly: true,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Questions: everything that waits",
      text: "<b>Questions</b> now holds all a chat waits on you for, and its button counts it: a plan the chat proposes in plan mode, with <b>Approve</b> and <b>Keep planning</b>; the questions that stop the chat; and the questions it asks without waiting, one card per ask, with the recommended answers already picked, <b>Skip</b> on each and one button at the foot. A long question or plan shows its start and <b>Read all</b>, which opens it wide over the app. Answer in either place: the chat's own card closes with it. The dashboard lists these questions too.",
      action: next,
      notOnPhone: true,
    },
  ],
};

/** A long chat's earlier messages: read before the top, shown under way, and where the chat began (2026-11-10). */
const EARLIER_MESSAGES_TOUR: Tour = {
  id: "earlier-messages-2026-11-10",
  title: "Earlier messages in a long chat",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Scroll up to the beginning",
      text: "In a long chat, scroll up: its earlier messages are read about two screens before you reach the top, and the top says <b>Loading earlier messages…</b> while they are. If a read fails, it says so with <b>Try again</b>, and reads them again by itself once the connection is back. Once the chat's first message shows, the top says <b>Beginning of the chat</b>, with the day it began.",
      action: next,
    },
  ],
};

/** Secrets the AI is shown only as placeholders (omp's Hide Secrets), from the message box (2026-11-11). */
const SECRETS_TOUR: Tour = {
  id: "secrets-2026-11-11",
  title: "Secrets as placeholders",
  minutes: 1,
  sandbox: false,
  steps: [
    PLUS_STEP,
    {
      target: part("add-secret"),
      title: "Add a secret",
      text: "Paste a key or a password here, with a name. The AI is shown its placeholder, not the value: your message gets the placeholder, shown as a lock and the name, and the value is put into a command that uses it. When the AI saves a value for you, a notice offers <b>Copy</b>. Your secrets are in Settings → Providers → <b>Secrets</b>.",
      action: next,
    },
  ],
};

/** Secrets kept from the AI more thoroughly, after a review of Hide Secrets (2026-11-11). */
const SECRETS_GUARD_TOUR: Tour = {
  id: "secrets-guard-2026-11-11",
  title: "Secrets, guarded more closely",
  minutes: 1,
  sandbox: false,
  steps: [
    PLUS_STEP,
    {
      target: part("add-secret"),
      title: "Where a secret stays hidden",
      text: "A saved secret is now hidden in everything the AI is sent: the notes about commands that finished in the background, its own instructions, its summaries. A secret you remove stops working at once, also in chats already running. And a picture in the AI's reply is a link you choose to open, so nothing in a reply is fetched by itself.",
      action: next,
    },
  ],
};

/** A secret goes only into commands, and a running chat takes a new one in with no restart (2026-11-11). */
const SECRETS_COMMANDS_TOUR: Tour = {
  id: "secrets-commands-2026-11-11",
  title: "Secrets go only into commands",
  minutes: 1,
  sandbox: false,
  steps: [
    PLUS_STEP,
    {
      target: part("add-secret"),
      title: "Only commands get a secret",
      text: "A saved secret is filled in only for commands (bash, eval), whose text you read in full in the card. Any other tool the AI calls with a secret's placeholder, such as writing a file, fetching a page or an MCP tool, is refused, so a secret cannot slip into a web request or a file unseen. A secret you save while a chat runs works in it at once, with no restart, and the chat keeps the command with the placeholder.",
      action: next,
    },
  ],
};

/** On an iPhone or an iPad, a swipe up stops at the top of what is loaded (2026-11-11). */
const SWIPE_STOPS_TOUR: Tour = {
  id: "swipe-stops-2026-11-11",
  title: "A swipe up a long chat on an iPhone",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "It stops at what is loaded",
      text: "On an iPhone or an iPad, a swipe up a long chat stops at the top of the messages loaded, where the top says <b>Loading earlier messages…</b>. They go in as soon as the scroll rests, with your place kept, and the next swipe goes on.",
      action: next,
    },
  ],
};

/** A side panel in a narrow window: the chat list steps aside so the chat keeps its room (2026-11-10). */
const LIST_STEPS_ASIDE_TOUR: Tour = {
  id: "list-steps-aside-2026-11-10",
  title: "Room for the chat beside a side panel",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "The chat list steps aside",
      text: "In a narrow window, a side panel no longer squeezes the chat: the chat list and the panel take turns. While the panel is open, the list steps aside, and it comes back when the panel closes. The button before the tabs or {chatList} brings the list back and closes the panel.",
      action: next,
      notOnPhone: true,
    },
  ],
};

/** Save debug log, in Settings → App and the palette (2026-11-08). */
const DEBUG_LOG_TOUR: Tour = {
  id: "debug-log-2026-11-08",
  title: "Save the debug log",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The debug log is under <b>App</b>, this app's own settings. Click it.",
      action: { kind: "click" },
    },
    {
      target: part("debug-log"),
      title: "Debug log",
      text: "When something goes wrong, <b>Save debug log</b> downloads what the app did as one file: its versions, the last lines of its log and the page's errors. Attach it to an issue. The palette has it too: {palette}, then <b>debug</b>.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

const SIDE_PANEL_TOUR: Tour = {
  id: "side-panel-2026-10-30",
  title: "Side panel and usage",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Side panel",
      text: "This rail at the right edge opens the side panel beside your chats, on the panel you click; {sidePanel} shows and hides it too. Click <b>Usage</b>, the first one.",
      action: { kind: "appears", selector: SIDE_PANEL },
    },
    {
      target: SIDE_PANEL,
      title: "Usage",
      text: "The chat you are in: how full its context is, and its messages, tokens and cost, as <b>/session</b> counts them, read again after every reply. Below, your accounts' limits and when they reset.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Hide it",
      text: "Click the panel's button again, or {sidePanel}; the palette has it too. It stays as you leave it.",
      action: { kind: "disappears", selector: SIDE_PANEL },
    },
  ],
};

const MODEL_HUB = part("model-hub");

const MODEL_HUB_TOUR: Tour = {
  id: "model-hub-2026-10-30",
  title: "A model for each role",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Models",
      text: "{modelHub} opens Models: which model each role uses. Try it.",
      action: { kind: "appears", selector: MODEL_HUB },
    },
    {
      target: MODEL_HUB,
      title: "Each role's model",
      text: "The roles are on the left, each with its model (<b>auto</b> is the automatic choice). Choosing a model on the right gives it to the role: <b>Default</b> also switches this chat; the others serve {nextRole} and the chat's own work (subagents, commit messages, …). The chips set the role's thinking, <b>Clear role</b> puts it back on automatic. Esc closes it; the palette has it too.",
      action: { kind: "disappears", selector: MODEL_HUB },
    },
  ],
};

/** #2838 part 3: presets and roles of one's own in omp's Models. */
const PRESETS_TOUR: Tour = {
  id: "model-presets-2026-11-06",
  title: "Presets and roles of your own",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Models",
      text: "{modelHub} opens Models. Try it.",
      action: { kind: "appears", selector: MODEL_HUB },
    },
    {
      target: `${MODEL_HUB} [data-tour="model-presets"]`,
      title: "Presets",
      text: "A preset keeps every role's model and the default thinking level under a name. <b>Save as…</b> keeps them as they are; picking a preset puts them back and moves this chat to its default model. Under the roles, <b>New role…</b> names a role of your own: the first model you give it creates it. Esc closes Models.",
      action: { kind: "disappears", selector: MODEL_HUB },
    },
  ],
};

/** #2838 part 2: a role's fallbacks in omp's Models. */
const FALLBACKS_TOUR: Tour = {
  id: "role-fallbacks-2026-11-06",
  title: "Fallbacks for a role",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Models",
      text: "{modelHub} opens Models. Try it.",
      action: { kind: "appears", selector: MODEL_HUB },
    },
    {
      target: `${MODEL_HUB} [data-tour="role-fallbacks"]`,
      title: "Fallbacks",
      text: `When the picked role's model fails (an outage, a usage limit), these models are tried instead, in order. <b>Add a fallback…</b> adds one of the models the role takes; the arrows change the order and × removes one. They are kept in the settings, so ${OMP}'s terminal uses them too. Esc closes Models.`,
      action: { kind: "disappears", selector: MODEL_HUB },
    },
  ],
};

/** omp's web search engines, their keys and the order a search tries them, in Models → Web search (#11, #12). */
const SEARCH_ENGINES_TOUR: Tour = {
  id: "search-engines-2026-11-10",
  title: "Web search engines and their keys",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Models",
      text: "{modelHub} opens Models. Try it.",
      action: { kind: "appears", selector: MODEL_HUB },
    },
    {
      target: `${MODEL_HUB} [data-role="web"]`,
      title: "Web search",
      text: "The web search is a role with engines instead of models. Pick <b>Web search</b>.",
      action: { kind: "click" },
    },
    {
      target: `${MODEL_HUB} [data-tour="search-order"]`,
      title: "The order",
      text: "What a web search tries, in order: the first engine, then the next whenever one fails. Without fallbacks of your own, the default list follows the first. The arrows move an engine, × takes it out, and <b>Back to the default fallbacks</b> drops your list.",
      action: next,
    },
    {
      target: `${MODEL_HUB} [data-tour="search-engines"]`,
      title: "Every engine, with its key",
      text: "Every search engine there is, by whether it can search now; each says where its key comes from. Open one for its key: typed hidden, kept on the server and checked with a real search, with <b>Replace key</b> and <b>Remove key</b> once saved. <b>Test search</b> runs one search with it alone; <b>Search with this first</b> and <b>Add as a fallback</b> put it in the order. Esc closes Models.",
      action: { kind: "disappears", selector: MODEL_HUB },
    },
  ],
};

/** #2838 part 4: a model's compaction limit in omp's Models. */
const COMPACTION_LIMIT_TOUR: Tour = {
  id: "compaction-limit-2026-11-06",
  title: "When a model's chats compact",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Models",
      text: "{modelHub} opens Models. Try it.",
      action: { kind: "appears", selector: MODEL_HUB },
    },
    {
      target: `${MODEL_HUB} [data-tour="compaction-limit"]`,
      title: "Compaction limit",
      text: "This line says when chats on the picked role's model compact, and what decides it. <b>Compaction limit…</b> (or K on the role) sets the model's own limit: a token base the policy scales (400k), a fixed point (f400k) or a share of the window (80%); a line says where that compacts as you type, and empty goes back to the compaction setting. A limit that opens the model's larger window asks first. Esc closes Models.",
      action: { kind: "disappears", selector: MODEL_HUB },
    },
  ],
};

/** #2838 part 5: omp's Models view in the app's Models. */
const MODELS_VIEW_TOUR: Tour = {
  id: "models-view-2026-11-06",
  title: "Every model, by provider and kind",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Models",
      text: "{modelHub} opens Models. Try it.",
      action: { kind: "appears", selector: MODEL_HUB },
    },
    {
      target: `${MODEL_HUB} [aria-label="View"]`,
      title: "Roles or models",
      text: "<b>Models</b> lists every model there is: Recent, All models and each provider with its count, then the providers not signed in, with how to sign in (Sign in, for one with a sign-in page). Kind tabs and the search narrow the list. Pick a model, then a role under the list to give it that role; a lit role clears it. Esc closes Models.",
      action: { kind: "disappears", selector: MODEL_HUB },
    },
  ],
};

/**
 * #2838: omp's roles in the model menu, and its model panel from there. Like the model menu's tour, the steps inside
 * the menu act there (a click on the tour's Next lands outside the menu and closes it).
 */
const ROLES_MENU_TOUR: Tour = {
  id: "roles-menu-2026-11-06",
  title: "Roles in the model menu",
  minutes: 1,
  sandbox: true,
  steps: [
    PLUS_STEP,
    {
      target: part("model"),
      title: "The model menu",
      text: "Click or tap the model. With two roles or more, the roles {nextRole} switches between (smol, default, slow, …) are at the top of the menu: a pick switches this chat to the role's model and the thinking level it names. In the list below, a model a role uses carries the role's name.",
      action: { kind: "appears", selector: MODEL_MENU },
    },
    {
      target: part("model-roles-link"),
      title: "Roles and models",
      text: "<b>Roles and models…</b> opens the model panel at this chat's role: which model and thinking level each role uses, for this project or everywhere. Settings → Model has it too, and on a computer {modelHub}. Click or tap it.",
      action: { kind: "appears", selector: MODEL_HUB },
    },
    {
      target: MODEL_HUB,
      title: "The model panel",
      text: "The roles are on the left, the picked role's models on the right: choosing one gives it to the role. Close the panel when you're done.",
      action: { kind: "disappears", selector: MODEL_HUB },
    },
  ],
};

const AGENTS_PROGRESS_TOUR: Tour = {
  id: "agents-progress-2026-10-30",
  title: "Subagents and progress",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "The side panel",
      text: "This rail at the right edge, or {sidePanel}, shows the side panel. Try it.",
      action: { kind: "appears", selector: SIDE_PANEL },
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Four panels",
      text: "<b>Usage</b>; <b>Subagents</b>: those of the chat (a click shows one in the chat's place); <b>Progress</b>: its goal, its todo list and plan mode; and <b>Questions</b>: its side questions, and what it asks you. They follow the chat you are in.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Hide it",
      text: "Click the panel's button again, or {sidePanel}.",
      action: { kind: "disappears", selector: SIDE_PANEL },
    },
  ],
};

const NOTES_TOUR: Tour = {
  id: "notes-2026-10-30",
  title: "Notes above the box",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Short notes",
      text: "Short notes now show just above the message box for a few seconds, then fade, as in Tern: a side answer ready, only one role model, an action that failed. What a command prints, and why a chat could not open, still stay in the chat. Windows and menus now open with Tern's short pop.",
      action: next,
    },
  ],
};

const INBOX_BUTTON = part("inbox-button");
const INBOX = part("inbox");

const INBOX_TOUR: Tour = {
  id: "inbox-2026-10-30",
  title: "Your inbox",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: INBOX_BUTTON,
      title: "The inbox",
      text: "Chats waiting for you, and turns that end while you are in another chat, gather behind this bell, as in Tern; the number counts them. Open it.",
      action: { kind: "appears", selector: INBOX },
    },
    {
      target: INBOX,
      title: "Back to a chat",
      text: "A row takes you to its chat, and looking at a chat clears what it finished with. <b>Clear</b> empties the finished rows; a chat waiting for your answer stays until you answer it.",
      action: next,
    },
  ],
};

const SIDE_RAIL_TOUR: Tour = {
  id: "side-rail-2026-10-30",
  title: "The side panel on the right",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "One button per panel",
      text: "The side panel's buttons are on this rail at the right edge, where the panel opens: <b>Usage</b>, <b>Subagents</b>, <b>Progress</b> and <b>Questions</b>, among others. A button opens the panel on its panel; the same button again puts it away. Click <b>Questions</b>, the one with the question mark.",
      action: { kind: "appears", selector: BTW_PANEL },
    },
    {
      target: BTW_PANEL,
      title: "Side questions beside the chat",
      text: "<b>/btw</b> no longer covers the screen: its questions and answers stay here, next to the chat, which you can keep reading and using.",
      action: next,
    },
  ],
};

const JOBS_PANEL = part("jobs-panel");

const JOBS_TOUR: Tour = {
  id: "jobs-2026-10-31",
  title: "Background jobs",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "A Jobs panel",
      text: "Click <b>Jobs</b> on this rail: the side panel opens on this chat's background jobs.",
      action: { kind: "appears", selector: JOBS_PANEL },
    },
    {
      target: JOBS_PANEL,
      title: "What runs in the background",
      text: "The commands and subagents the chat sends to the background, while they run and for a few minutes after. Click a command for its output; <b>Cancel job</b> there stops one of this chat's own. A subagent opens in the chat's place.",
      action: next,
    },
  ],
};

const FILES_PANEL = part("files-panel");

/** #2782: the chat folder's files in the side panel. */
const FILES_TOUR: Tour = {
  id: "files-2026-11-01",
  title: "Files",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "A Files panel",
      text: "Click <b>Files</b> on this rail: the side panel opens on the chat folder's files, from any device.",
      action: { kind: "appears", selector: FILES_PANEL },
    },
    {
      target: FILES_PANEL,
      title: "See, change and hand over files",
      text: "Click a file to see it below the list; text has <b>Edit</b> and <b>Save</b>, and a file changed on disk since you opened it is never overwritten without asking. Drop files here to upload them. A row's menu makes, renames, deletes (with Undo), downloads, and puts a file's name in your chat.",
      action: next,
    },
  ],
};

const PAUSED_ROW = part("paused");

const PAUSE_TOUR: Tour = {
  id: "pause-2026-10-31",
  title: "Pause a chat",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Pause a chat",
      text: "Type <b>/pause</b> here and send it. Every agent of this chat (the main one, its subagents and the advisor) holds at its next step; a reply or tool already under way finishes. While the chat works, <b>Pause</b> sits at the end of the line above the box.",
      action: { kind: "appears", selector: PAUSED_ROW },
    },
    {
      target: PAUSED_ROW,
      title: "Paused",
      text: "The clock counts how long. Messages you send now wait. Click <b>Resume</b>, or press Esc, Enter or Space in the empty box, to go on.",
      action: { kind: "disappears", selector: PAUSED_ROW },
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Every chat at once",
      text: "<b>Pause all chats</b> is at the top of the side panel's <b>Jobs</b>, and in the palette ({palette}), with <b>Resume all chats</b>.",
      action: next,
    },
  ],
};

const PAUSE_LIST_TOUR: Tour = {
  id: "pause-list-2026-10-31",
  title: "Paused chats in the list",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: CHAT_LIST,
      title: "Paused chats",
      text: "A paused chat has a pause mark before its title here, in every window that shows the list, also when the chat is open somewhere else. Pause a chat with <b>/pause</b>, or <b>Pause</b> at the end of the working line above the box.",
      action: next,
    },
  ],
};

const WHATS_NEW_BUTTON = part("whats-new-button");
const WHATS_NEW_LIST = part("whats-new-list");

const WHATS_NEW_TOUR: Tour = {
  id: "whats-new-2026-10-30",
  title: "Updates and their tours",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: WHATS_NEW_BUTTON,
      title: "Every update in one place",
      text: "This button lists each update of the app, newest first, with the tours it brought. Open it.",
      action: { kind: "appears", selector: WHATS_NEW_LIST },
    },
    {
      target: WHATS_NEW_LIST,
      title: "Take any tour again",
      text: "Each update has its date, a line on what it added, and its tours; a tour you took says <b>Taken</b>. After an update, a card at the foot of your chat list names its new tours, and <b>Take the tours</b> shows them one after another.",
      action: next,
    },
  ],
};

const IPHONE_TOUR: Tour = {
  id: "iphone-2026-10-30",
  title: `${brand.name} on your iPhone`,
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MIDDLE,
      centred: true,
      title: "On your Home Screen",
      text: "On an iPhone, open the app's address in Safari, tap <b>Share</b>, then <b>Add to Home Screen</b>. The app then opens from its icon, full screen, and keeps clear of the notch and the home bar. The first time it opens, pair it: allow it on a device that is already paired, or enter a one-time code.",
      action: next,
    },
    {
      target: MESSAGE_BOX,
      title: "Typing on a phone",
      text: "The message box stays above the keyboard while you type, and the page no longer zooms in when you tap a field.",
      action: next,
    },
  ],
};

const PHONE_TOUR: Tour = {
  id: "phone-2026-10-31",
  title: "Your phone's controls",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("quick-prompts-key"),
      title: "Your quick prompts",
      text: "Beside Send, <b>⚡</b> puts your quick prompts in the keyboard's place, and <b>⌨</b> brings the keyboard back. Tap <b>⚡</b>.",
      action: { kind: "appears", selector: part("quick-panel") },
    },
    {
      target: part("quick-panel"),
      title: "One tap answers",
      text: "Tap a prompt to send it as it is, or hold it to put it in the box and change it first. <b>Sent</b> lists what you sent in this chat; a tap puts one back in the box.",
      action: next,
    },
    {
      target: part("plus"),
      title: "＋ for the rest",
      text: "<b>＋</b> holds a photo or file, the quick prompts, and this chat's model, thinking level, plan mode and goal. The empty box names the model and its level.",
      action: next,
    },
    {
      target: part("phone-top-bar"),
      title: "Your chats",
      text: "The app opens on a new chat. <b>Chats</b> opens the list, and the pencil starts another chat. In the list, hold a chat to pin, rename or delete it.",
      action: next,
    },
  ],
};

/** #2837: on a phone, ＋ holds what the box does besides typing. */
const PHONE_PLUS_TOUR: Tour = {
  id: "phone-plus-2026-11-06",
  title: "＋ on the phone",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("plus"),
      title: "＋ beside the box",
      text: "On a phone, <b>＋</b> holds a photo or file, the quick prompts, and this chat's model, thinking level, plan mode and goal. Tap it.",
      action: { kind: "appears", selector: PLUS_SHEET },
      phoneOnly: true,
    },
    {
      target: PLUS_SHEET,
      title: "One sheet",
      text: "Pick what you need: the model and the thinking level open their own lists over it. Tap above the sheet to close it.",
      action: { kind: "disappears", selector: PLUS_SHEET },
      phoneOnly: true,
    },
  ],
};

/** #2837: on a phone, ⚡ sits beside Send. */
const PHONE_QUICK_KEY_TOUR: Tour = {
  id: "phone-quick-key-2026-11-06",
  title: "⚡ beside Send",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("quick-prompts-key"),
      title: "Your quick prompts",
      text: "On a phone, <b>⚡</b> sits beside Send. Tap it: your quick prompts take the keyboard's place.",
      action: { kind: "appears", selector: part("quick-panel") },
      phoneOnly: true,
    },
    {
      target: part("quick-panel"),
      title: "One tap answers",
      text: "Tap a prompt to send it as it is, or hold it to put it in the box and change it first. <b>⌨</b> beside Send brings the keyboard back.",
      action: next,
      phoneOnly: true,
    },
  ],
};

/** A side panel that names its app: that app's context and line stay in the panel. A page of its own: one step. */
const LITE_HOST_NAME_TOUR: Tour = {
  id: "lite-host-name-2026-11-07",
  title: "Your notes app's context stays in its panel",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Only from its side panel",
      text: "A message you send from your notes app's side panel takes along what that app has open, when its extension adds it, and the line saying so shows in that panel. Messages from the full app don't take it along, and the full app doesn't show that line.",
      action: next,
      centred: true,
    },
  ],
};

/** #2845: the lite view at a computer's layout, and its assistant's start. A page of its own: the step stands alone. */
const LITE_ASSISTANT_TOUR: Tour = {
  id: "lite-assistant-2026-11-06",
  title: "The side panel as your notes app's assistant",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "A computer's chat in the side panel",
      text: "On a computer the side panel keeps the full chat at any width: the message box with the model, thinking level, plan mode, attach, <b>/</b> and <b>@</b>, at a computer's sizes. Its empty chat greets you as the notes app's assistant: the app can set the greeting, suggestions you click to send, and the box's text.",
      action: next,
      centred: true,
    },
  ],
};

/** #2844: the lite view in its host's look. It is a page of its own, so the step stands alone. */
const LITE_HOST_LOOK_TOUR: Tour = {
  id: "lite-host-look-2026-11-06",
  title: "The side panel in your notes app's look",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "In your notes app's look",
      text: "In another app's side panel the chat takes that app's look: the colours, font and text size it puts in the address (<b>bg</b>, <b>surface</b>, <b>fg</b>, <b>muted</b>, <b>border</b>, <b>accent</b>, <b>font</b>, <b>fontSize</b>). The list of tools mounted when a chat starts stays out of it; a warning or an error shows as one line.",
      action: next,
      centred: true,
    },
  ],
};

/** Math drawn by KaTeX: nothing to point at in a sandbox chat, so the step stands alone. */
const MATH_DRAWN_TOUR: Tour = {
  id: "math-drawn-2026-11-06",
  title: "Math, drawn whole",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Math, drawn whole",
      text: "Math in replies is drawn in its own fonts, the same on every device: a boxed result has its frame, a brace spans what it is under, and roots, integrals and fractions are drawn whole.",
      action: next,
      centred: true,
    },
  ],
};

/** #2843: the lite view, one chat for another app's side panel. It is a page of its own, so the step stands alone. */
const LITE_VIEW_TOUR: Tour = {
  id: "lite-view-2026-11-06",
  title: "A chat in another app's side panel",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "One chat, in another app's side panel",
      text: "Another app, such as your notes app, can show a chat of this app in its side panel: point it at this app's address followed by <b>/lite</b>. It has the chat and its message box, your recent chats in its title's menu, New chat, and a button that opens the chat here. Browser extensions and VS Code may always show it; any other page must be named on the computer the app runs on.",
      action: next,
      centred: true,
    },
  ],
};

/** #2846: `@` mentions of names with spaces, quoted or as words. */
const MENTION_SPACES_TOUR: Tour = {
  id: "mention-spaces-2026-11-07",
  title: "Names with spaces after @",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Names with spaces",
      text: `Type <b>@</b> and a name that has spaces, such as a file or a note: the menu keeps searching past each space while something matches, and closes once nothing does. <b>@"</b> starts a name in quotes, as in ${OMP}'s terminal. The row you pick replaces all you typed.`,
      action: next,
    },
  ],
};

/** #2842: an omp extension's lines beside the message box. */
const EXTENSION_WIDGETS_TOUR: Tour = {
  id: "extension-widgets-2026-11-06",
  title: "Your extensions' lines",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Lines from your extensions",
      text: `An extension can show a few lines next to the message box, as in ${OMP}'s terminal: above it, or below it when it asks, such as which notes go with your next message. It changes or clears them as it goes.`,
      action: next,
    },
  ],
};

const PROVIDER_ACCOUNTS = part("provider-accounts");

const PROVIDER_ACCOUNTS_TOUR: Tour = {
  id: "provider-accounts-2026-10-31",
  title: "Your provider accounts",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-providers"),
      title: "Providers",
      text: "Your sign-ins are at the top of <b>Providers</b>. Open it.",
      action: { kind: "appears", selector: part("provider-sign-in") },
    },
    {
      target: PROVIDER_ACCOUNTS,
      title: "Your accounts",
      text: "Each provider you are signed in to lists the accounts kept for it, and which one this chat uses. <b>Sign out</b> removes one account; the others stay.",
      action: next,
    },
    {
      target: part("provider-sign-in"),
      title: "Another account",
      text: "Sign in here to any provider, also one you use already: that adds another account. <b>Add another account</b> beside a provider does the same.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** #2784: a sign-in shows its page to open or copy, takes its code or address in Settings or the chat, and can stop. */
const SIGN_IN_PAGE_TOUR: Tour = {
  id: "sign-in-page-2026-11-02",
  title: "Signing in from any device",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-providers"),
      title: "Providers",
      text: "Sign-in is at the top of <b>Providers</b>. Open it.",
      action: { kind: "appears", selector: part("provider-sign-in") },
    },
    {
      target: part("provider-sign-in"),
      title: "Sign in",
      text: "Pick a provider and <b>Sign in</b>. Claude, ChatGPT and others have <b>Sign in here</b>: the page opens live in the app, from the app's own browser, and there is nothing to copy back. Any other shows its page with <b>Open</b> and <b>Copy link</b>, and takes the code it gives you here, or in the chat, where the same question shows. <b>Cancel sign-in</b> stops it.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

const DEVICES = part("devices");

const DEVICES_TOUR: Tour = {
  id: "devices-2026-10-31",
  title: "Paired devices",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The devices are under <b>App</b>, this app's own settings. Click it.",
      action: { kind: "click" },
    },
    {
      target: DEVICES,
      title: "Devices",
      text: "Each phone, computer or browser that opens the app is paired once, and listed here with when it last connected. <b>Rename</b> it, or <b>Remove</b> one you lost: its windows close, and it pairs again to come back.",
      action: next,
    },
    {
      target: part("pair-new-device"),
      title: "A new device",
      text: "<b>Pair a new device</b> shows a code for the new device to scan, and then its name and 6 digits to compare, to allow or deny; it can also make a one-time code to type. A new device can also ask without a code: every paired device then shows its request.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

const CONNECTION_TOUR: Tour = {
  id: "connection-2026-11-02",
  title: "The connection",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("connection"),
      title: "Connected or not",
      text: "This shows the link to the app's server: a green dot and <b>Connected</b>; amber and <b>Reconnecting…</b> while it comes back; red and <b>Disconnected</b> when the server turned this page away. Click it to reconnect at once.",
      action: next,
    },
    {
      target: part("connection"),
      title: "A link that went quiet",
      text: "A link can die without closing, after a phone sleeps for example. The app asks the server every 30 seconds, and at once when you come back to it; when no answer comes, it drops the link and opens a new one.",
      action: next,
    },
  ],
};

const PAIRED_ONLY_TOUR: Tour = {
  id: "paired-only-2026-11-02",
  title: "Only paired devices",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The devices are under <b>App</b>. Click it.",
      action: { kind: "click" },
    },
    {
      target: DEVICES,
      title: "Only these get in",
      text: "Only the devices listed here reach the app. Its link with the key in it opens the app on the server's own computer only; any other phone, computer or browser opens the app's address and pairs once. <b>Remove</b> a device and it stays out until it pairs again.",
      action: next,
    },
    {
      target: part("pair-new-device"),
      title: "Pairing a device",
      text: "<b>Pair a new device</b> shows a code for the new device to scan, or makes one to type. Or the new device asks, and a paired device allows it after comparing 6 digits.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

const THEME_GALLERY = part("theme-gallery");

const THEMES_TOUR: Tour = {
  id: "themes-2026-10-31",
  title: "Themes",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The themes are under <b>App</b>, this app's own settings. Click it.",
      action: { kind: "click" },
    },
    {
      target: THEME_GALLERY,
      title: "Every theme",
      text: "<b>Dark themes</b> and <b>Light themes</b> open on a card for each: a small picture of the app in that theme. A click makes it yours, as your dark theme or your light one.",
      action: next,
    },
    {
      target: `${SETTINGS_SHEET} ${part("theme")}`,
      title: "Light, Dark or the system's",
      text: "The sun shows your light theme and the moon your dark one; the screen, <b>Match the system</b>, follows your computer's setting.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings. The palette ({palette}) lists every theme too: type <b>Theme</b> and pick one.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** Themes change on a click only: pointing at one no longer redraws the app in it (2026-11-12). */
const THEME_CLICK_TOUR: Tour = {
  id: "theme-click-2026-11-12",
  title: "Themes change on a click",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The themes are under <b>App</b>. Click it.",
      action: { kind: "click" },
    },
    {
      target: THEME_GALLERY,
      title: "Click a theme to use it",
      text: "Open <b>Dark themes</b> or <b>Light themes</b>. Pointing at a card changes nothing now; a click makes it your theme. Showing a theme redraws every open chat, which made pointing across the cards slow.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings. In the palette ({palette}), moving through the theme rows changes nothing either; Enter picks one.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

const ZOOM_TOUR: Tour = {
  id: "zoom-2026-10-31",
  title: "Zoom the window",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Larger or smaller",
      text: "{zoomIn} draws the whole window larger, as a browser's zoom does, and {zoomOut} smaller. Press {zoomIn}.",
      action: keys("zoomIn"),
      desktopOnly: true,
    },
    {
      target: null,
      title: "Back to 100%",
      text: "{zoomReset} brings it back to 100%. The window keeps the zoom you leave it at for the next start. Press {zoomReset}.",
      action: keys("zoomReset"),
      desktopOnly: true,
    },
  ],
};

/** #2836 D6: omp's statistics on the dashboard. */
const STATS_TOUR: Tour = {
  id: "dashboard-stats-2026-11-06",
  title: "The statistics",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("dashboard-button"),
      title: "The dashboard",
      text: "{dashboard} opens the dashboard. Open it.",
      action: { kind: "appears", selector: DASHBOARD },
    },
    {
      target: `${DASHBOARD} [aria-label="Statistics"]`,
      title: "The statistics",
      text: "<b>Show the statistics</b> starts the statistics page on the server (what /stats shows: requests, costs, models, tools and errors) and shares it; <b>Open the statistics</b> then opens it here, on a phone too. Its first start reads every chat, so it can take a minute.",
      action: next,
    },
  ],
};

/** #2836 D5b: what the rules did, and whether a held chat's prompt cache is still warm. */
const ACTIVITY_TOUR: Tour = {
  id: "dashboard-activity-2026-11-06",
  title: "What the rules did",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("dashboard-button"),
      title: "The dashboard",
      text: "{dashboard} opens the dashboard. Open it.",
      action: { kind: "appears", selector: DASHBOARD },
    },
    {
      target: `${DASHBOARD} [aria-label="Activity"]`,
      title: "Activity",
      text: "<b>Activity</b> lists what the rules did, newest first: each chat they paused, held again or continued, and the ones you continued, skipped or resumed by hand, with the time, the rule and the condition. Under <b>Held chats</b>, one says whether its prompt cache is likely still warm (paused under 5 minutes ago) or is written again when it continues.",
      action: next,
    },
  ],
};

/** #2836 D5: the dashboard. */
const DASHBOARD_TOUR: Tour = {
  id: "dashboard-2026-11-06",
  title: "Your dashboard",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("dashboard-button"),
      title: "The dashboard",
      text: "Your usage windows and their pace, the rules that pause chats on conditions, and the chats they hold. {dashboard} opens it from anywhere. Open it.",
      action: { kind: "appears", selector: DASHBOARD },
    },
    {
      target: `${DASHBOARD} [aria-label="Rules"]`,
      title: "Rules",
      text: "A rule pauses the chats you pick while a condition holds: a window at a percent, the pace heading past a line before the window resets, or hours of the day. They stop at their next step and continue once none holds. A chat you resume by hand runs on until the condition next starts.",
      action: next,
    },
    {
      target: `${DASHBOARD} [aria-label="Held chats"]`,
      title: "Held chats",
      text: "The chats the rules hold, each with why and until when. They go on together, once nothing holds them. <b>Continue now</b> lets one go before that; <b>Skip</b> leaves it paused for you.",
      action: next,
    },
  ],
};

/** #2836 D1b: an HTML file the chat writes opens as a page, from the write's card. */
const PAGE_FROM_CHAT_TOUR: Tour = {
  id: "page-from-chat-2026-11-06",
  title: "A page the chat wrote",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Open what the chat wrote",
      text: "When the chat writes an HTML file in its folder, open the write's card in the chat: <b>Share as a page</b> makes it a page of its own on your paired devices, then <b>Open in browser</b> shows it with its styles, scripts and pictures. Ports lists it under Pages, with <b>Stop sharing</b>.",
      action: next,
      centred: true,
    },
  ],
};

const CHAT_DETAILS_TOUR: Tour = {
  id: "chat-details-2026-10-31",
  title: "A chat's details on the phone",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("chat-details-button"),
      title: "This chat's details",
      text: "On a phone, ⓘ in the top bar opens this chat's usage, agents, progress, jobs and side questions as a screen of their own. While the chat keeps a to-do list or has agents, the button shows their counts in place of ⓘ. Tap it.",
      action: { kind: "click" },
      phoneOnly: true,
    },
    {
      target: SIDE_PANEL,
      title: "One screen, named tabs",
      text: "The tabs at the top switch between them; ‹ Chat brings you back to the chat as you left it.",
      action: next,
      phoneOnly: true,
    },
  ],
};

/** #2837: on a phone, omp's to-do list and the chat's agents show in the top bar, not in a row above the message box. */
const PHONE_TOP_TOUR: Tour = {
  id: "phone-top-2026-11-06",
  title: "The to-do list and agents on the phone",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("chat-details-button"),
      title: "Up in the top bar",
      text: "On a phone, while the chat keeps a to-do list or has agents, this button shows how far the list got and how many agents are running, where ⓘ was. The row above the message box is gone. Tap it.",
      action: { kind: "click" },
      phoneOnly: true,
    },
    {
      target: SIDE_PANEL,
      title: "Progress first",
      text: "It opens the chat's details at Progress, or at Subagents when there is no list. ‹ Chat brings you back to the chat as you left it.",
      action: next,
      phoneOnly: true,
    },
  ],
};

const PHONE_SETTINGS_TOUR: Tour = {
  id: "phone-settings-2026-10-31",
  title: "Settings on the phone",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "On a phone, Settings fill the screen, as your phone's own do. Tap the gear.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
      phoneOnly: true,
    },
    {
      target: part("settings-tab-app"),
      title: "One section at a time",
      text: "Each section opens a screen of its own; ‹ Settings goes back, Done closes them. The App section holds the theme and What's new. Tap App.",
      action: { kind: "click" },
      phoneOnly: true,
    },
  ],
};

/** #2781: the app continues a chat a usage limit stopped. Nothing to try on demand, so the steps tell it. */
const USAGE_CONTINUE_TOUR: Tour = {
  id: "usage-continue-2026-11-01",
  title: "Continuing after a usage limit",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "When a usage limit stops a chat",
      text: "The app now continues the chat by itself a minute after the limit resets, even with every window closed. The failed request says when: <b>Continues by itself at</b> and the time.",
      action: next,
    },
    {
      target: null,
      title: "Continue now, or not",
      text: "<b>Continue now</b> tries again at once. <b>Don't continue</b> leaves the chat stopped, and so do Stop and a pause. In the chat list such a chat has a clock for its mark.",
      action: next,
    },
  ],
};

/** #2781 part 3: a marked chat pauses at its share of its provider's 5-hour window and goes on at the reset. */
const USAGE_PAUSE_TOUR: Tour = {
  id: "usage-pause-2026-11-02",
  title: "Pausing chats at a usage limit",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Usage",
      text: "Click <b>Usage</b>, the first button on this rail.",
      action: { kind: "appears", selector: SIDE_PANEL },
    },
    {
      target: part("usage-pause"),
      title: "Pause at the limit",
      text: "Mark a chat here, and it pauses as <b>/pause</b> does once its provider's 5-hour window reaches this percent: 95 unless you type another. When the window resets, it goes on by itself. Only the chats you mark pause, each at its own percent, and a paused chat says why and when it goes on.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Hide it",
      text: "Click <b>Usage</b> again to hide the side panel.",
      action: { kind: "disappears", selector: SIDE_PANEL },
    },
  ],
};

/** #13: a provider's accounts in Usage, their shares added up as `omp usage` does, and each account's own lines. */
const USAGE_ACCOUNTS_TOUR: Tour = {
  id: "usage-accounts-2026-11-10",
  title: "Usage for each of your accounts",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Usage",
      text: "Click <b>Usage</b>, the first button on this rail.",
      action: { kind: "appears", selector: SIDE_PANEL },
    },
    {
      target: `${SIDE_PANEL} section[aria-label="Your accounts"]`,
      title: "Each account",
      text: "With two or more accounts on a provider, each window's line adds up what they used: how many accounts' worth is used and left, and when the fullest one resets. <b>Each account</b> opens every account's own lines, each under its email.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Hide it",
      text: "Click <b>Usage</b> again to hide the side panel.",
      action: { kind: "disappears", selector: SIDE_PANEL },
    },
  ],
};

/** #14: a chat's own part of its provider's 5-hour window and its budget; a provider's chats paused at once. */
const USAGE_BUDGET_TOUR: Tour = {
  id: "usage-budget-2026-11-11",
  title: "A chat's budget, and a provider's chats",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Usage",
      text: "Click <b>Usage</b>, the first button on this rail.",
      action: { kind: "appears", selector: SIDE_PANEL },
    },
    {
      target: `${SIDE_PANEL} [data-tour="usage-budget"]`,
      title: "Its own budget",
      text: "Once a chat has replied, this says how much of its provider's 5-hour window the chat used itself: the window's growth between the app's readings, split by what each chat spent. <b>Pause this chat after its own part</b> pauses it there, as /pause does, until the window resets, while your other chats go on.",
      action: next,
    },
    {
      target: `${SIDE_PANEL} section[aria-label="Your accounts"]`,
      title: "A provider's chats",
      text: "Under each provider, <b>Pause chats</b> and <b>Continue chats</b> act on all its running chats at once. On the dashboard, a rule can pause every chat, or every chat on one provider, also those started later.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Hide it",
      text: "Click <b>Usage</b> again to hide the side panel.",
      action: { kind: "disappears", selector: SIDE_PANEL },
    },
  ],
};

/** #19: This chat's figures, the whole chat's from omp's statistics and those in its context from omp's /session. */
const USAGE_THIS_CHAT_TOUR: Tour = {
  id: "usage-this-chat-2026-11-11",
  title: "This chat's figures",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Usage",
      text: "Click <b>Usage</b>, the first button on this rail.",
      action: { kind: "appears", selector: SIDE_PANEL },
    },
    {
      target: `${SIDE_PANEL} section[aria-label="This chat"]`,
      title: "This chat",
      text: "Once the chat has replied, <b>The whole chat</b> shows what it spent, its replies, tool calls, subagents and tokens over its whole history, as the statistics count them. <b>In its context now</b> shows the figures of /session: when a chat is compacted, a summary takes the place of its older messages, so those count only what came since.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Hide it",
      text: "Click <b>Usage</b> again to hide the side panel.",
      action: { kind: "disappears", selector: SIDE_PANEL },
    },
  ],
};

/** #14: the dashboard's Tasks, and Queue for later beside Send (on a phone, in ＋). */
const TASKS_TOUR: Tour = {
  id: "tasks-2026-11-11",
  title: "Queued tasks",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("dashboard-button"),
      title: "The dashboard",
      text: "{dashboard} opens the dashboard. Open it.",
      action: { kind: "appears", selector: DASHBOARD },
    },
    {
      target: `${DASHBOARD} [aria-label="Tasks"]`,
      title: "Tasks",
      text: "A task is a message for a chat, or a new chat in a folder, that the server sends as soon as the chat is free, after its provider's 5-hour window resets, or at a time: never while the chat works, is paused or a rule holds it. A chat's tasks go one at a time, in this order: the arrows change it, and <b>Send now</b> lets one go. In a chat, <b>Queue for later</b> beside Send (on a phone, in <b>＋</b>) makes the typed message a task.",
      action: next,
    },
  ],
};

/** #15: the dashboard's overview, its chats, and its graphs of use and spend. */
const DASHBOARD_OVERVIEW_TOUR: Tour = {
  id: "dashboard-overview-2026-11-11",
  title: "The dashboard at a glance",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("dashboard-button"),
      title: "The dashboard",
      text: "{dashboard} opens the dashboard. Open it.",
      action: { kind: "appears", selector: DASHBOARD },
    },
    {
      target: `${DASHBOARD} [aria-label="Overview"]`,
      title: "At a glance",
      text: "What you spent in the last 24 hours and 7 days, the tokens and failures of the last 24 hours, your chats by what they do, and each window as a half ring, coloured as it fills: calm, then warning from 75%, then danger from 90%.",
      action: next,
    },
    {
      target: `${DASHBOARD} [aria-label="Chats"]`,
      title: "Every running chat",
      text: "What each chat does, the model it answers with, and its part of its provider's 5-hour window with what it spent there. <b>Pause</b> and <b>Continue</b> work as /pause does in the chat.",
      action: next,
    },
    {
      target: `${DASHBOARD} [aria-label="Over the day"]`,
      title: "Over the day",
      text: "Each window's use over the last day, from the server's readings, and below it each window split among the chats that used it. Statistics draws the cost of each hour or day the same way.",
      action: next,
    },
  ],
};

/** #2779 D6.2: signing in to an MCP server again from the device in use, in Settings → Tools. */
const MCP_SIGN_IN_TOUR: Tour = {
  id: "mcp-sign-in-2026-11-01",
  title: "Signing in to an MCP server",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Try it.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: SETTINGS_SHEET,
      title: "MCP servers",
      text: "Under <b>Tools</b>, <b>MCP servers</b> lists your chats' servers. <b>Sign in again</b>, beside a server reached over the network, opens its sign-in page on this device, wherever the server runs.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Finish here",
      text: "<b>Sign in here</b> opens the page live in the app; it closes once you are signed in. In your own browser instead, the last page cannot load: paste its address into the box, then <b>Finish sign-in</b>.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** #16: MCP servers added, edited, turned off and on, and removed in Settings → Tools. */
const MCP_SERVERS_TOUR: Tour = {
  id: "mcp-servers-2026-11-11",
  title: "Editing MCP servers",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Try it.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: SETTINGS_SHEET,
      title: "MCP servers",
      text: "Under <b>Tools</b>, <b>MCP servers</b> lists the servers in your MCP file, for every folder, and this folder's own: how each is reached, a switch to turn it off and on, <b>Test</b>, <b>Edit</b> and <b>Remove</b>.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Add a server",
      text: "<b>Add a server</b> takes the command that starts it or its address, or, in its <b>JSON</b> tab, the server's JSON from its page. Saved keys never come back to the page: an edit keeps them unless you type a new one.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** #17: a reply's link to a file of the chat's folder opens it in the app's own viewer. */
const FILE_LINKS_TOUR: Tour = {
  id: "file-links-2026-11-11",
  title: "Links to files in replies",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Links to files",
      text: "When a reply links to a file of this chat's folder, such as a report it wrote, a click opens the file here, over the chat, read over the app's own connection: nothing is put on the network for it. Close it and the chat is as you left it. A link out of the folder is not opened, and the app says where it pointed. Links to web pages open in a new tab.",
      action: next,
    },
  ],
};

/** #2770 D1 part 3: on the phone, menus come up from the foot of the screen, and a held message offers Copy and Edit. */
const PHONE_TOUCH_TOUR: Tour = {
  id: "phone-touch-2026-11-01",
  title: "Menus and messages on the phone",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Menus from the foot of the screen",
      text: "On a phone every menu comes up from the foot of the screen, its rows a thumb's size: the model menu, a chat's menu, a setting's choices. A tap above one closes it.",
      action: next,
      phoneOnly: true,
    },
    {
      target: null,
      title: "Hold a message",
      text: "Touch and hold one of your messages for <b>Copy</b> and <b>Edit</b>. A reply's thinking and its tools open with a tap.",
      action: next,
      phoneOnly: true,
    },
  ],
};

/** #2779 D1 part 4: on a tablet, the controls a finger takes are full-size and a column's edge is easy to take. */
const TABLET_TOUCH_TOUR: Tour = {
  id: "tablet-touch-2026-11-01",
  title: "On a tablet",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Full-size controls",
      text: "On a tablet the chat list's rows, the message box's buttons and Settings are a finger's size, and the buttons that show on pointing are always shown.",
      action: next,
      tabletOnly: true,
    },
    {
      target: null,
      title: "Resize the columns",
      text: "Drag the chat list's edge, or the side panel's, to make it wider or narrower: a touch close to the line takes it.",
      action: next,
      tabletOnly: true,
    },
  ],
};

/** #2775: on an Apple device's keyboard ⌘ does what Ctrl does, and the keys read ⌘. */
const COMMAND_KEYS_TOUR: Tour = {
  id: "command-keys-2026-11-02",
  title: "⌘ on an iPad or a Mac",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: MIDDLE,
      centred: true,
      title: "⌘ does what Ctrl does",
      text: "With an iPad's keyboard or on a Mac, every Ctrl key works with ⌘ too: ⌘O starts a new chat, ⌘P switches the model's role. {shortcuts} lists every key, shown with ⌘ there. Try it.",
      action: { kind: "appears", selector: KEY_LIST },
    },
    {
      target: KEY_LIST,
      title: "Close the list",
      text: "Esc closes it.",
      action: { kind: "disappears", selector: KEY_LIST },
    },
  ],
};

const ATTACH_FILES = part("attach-files");

const THINKING_MENU = '[data-slot="dropdown-menu-content"]';

/** #2837: the thinking level is a menu of the levels the model offers. */
const THINKING_MENU_TOUR: Tour = {
  id: "thinking-menu-2026-11-06",
  title: "Pick the thinking level",
  minutes: 1,
  sandbox: true,
  steps: [
    PLUS_STEP,
    {
      target: part("thinking"),
      title: "Thinking levels",
      text: "Click or tap the thinking level: the menu lists every level this model offers, the one in use checked. Try it.",
      action: { kind: "appears", selector: THINKING_MENU },
    },
    {
      target: THINKING_MENU,
      title: "Pick one",
      text: "Pick any level, or close the menu. On a computer {thinkingLevel} still steps to the next one.",
      action: { kind: "disappears", selector: THINKING_MENU },
    },
  ],
};

/** #2783, #2830: photos and any other file from the device's picker, on a computer and a phone. */
const ATTACH_FILES_TOUR: Tour = {
  id: "attach-files-2026-11-05",
  title: "Files in a message",
  minutes: 1,
  sandbox: false,
  steps: [
    PLUS_STEP,
    {
      target: ATTACH_FILES,
      title: "Attach files",
      text: "Tap or click here to add photos or any file to your message. Pictures go to the model with it; other files are uploaded to this chat's own folder, where the chat reads them and moves them where you ask. On a computer you can also drop or paste files on the box.",
      action: next,
    },
  ],
};

/** #2783: a picture from the device's picker, on a phone or a tablet (the paperclip since #2830). */
const ATTACH_IMAGES_TOUR: Tour = {
  id: "attach-images-2026-11-01",
  title: "Photos in a message",
  minutes: 1,
  sandbox: false,
  steps: [
    PLUS_STEP,
    {
      target: ATTACH_FILES,
      title: "Attach a photo",
      text: "Tap here to add photos or pictures to your message, from your library, the camera or your files. They go with the next message you send.",
      action: next,
    },
  ],
};

const PORTS_PANEL = part("ports-panel");

/** #2788: the services on the app's computer, and pages, opened on the paired devices. */
const PORTS_TOUR: Tour = {
  id: "ports-2026-11-02",
  title: "Ports and pages",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "A Ports panel",
      text: "Click <b>Ports</b> on this rail: the side panel opens on the services running on the app's computer.",
      action: { kind: "appears", selector: PORTS_PANEL },
    },
    {
      target: PORTS_PANEL,
      title: "Open a service on your devices",
      text: "Each service is listed with its port. <b>Share</b> one, then <b>Open</b> takes you to it in your browser; it opens only on devices paired with the app. A service a chat starts on a port someone picked, such as a dev server's 5173, is shared by itself, and the chat shows a line with <b>Open</b>.",
      action: next,
    },
    {
      target: PORTS_PANEL,
      title: "A page of your own",
      text: "An HTML file open in <b>Files</b> has <b>Share as a page</b>: then <b>Open in browser</b> shows it with its styles, scripts and pictures. Shared pages are listed here too, with <b>Stop sharing</b>.",
      action: next,
    },
  ],
};

const WORKBENCH_PANEL = part("workbench-panel");

/** Workbench: one thread per piece of work, where the agent posts its updates and asks, and you answer and write. */
const WORKBENCH_TOUR: Tour = {
  id: "workbench-2026-11-27",
  title: "Workbench",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "One thread per piece of work",
      text: "Click <b>Workbench</b> on this rail: each bug, feature or task gets a thread, kept on this server, never on GitHub. The button counts the threads that wait on you.",
      action: { kind: "appears", selector: WORKBENCH_PANEL },
    },
    {
      target: WORKBENCH_PANEL,
      title: "What waits on you comes first",
      text: "<b>Open</b> lists the threads still going, those that wait on you first; <b>Closed</b> the finished ones. A thread shows the agent's updates with a bar of its steps, its questions to answer, and a box to write in: what you write and answer reaches the thread's chat at once, also while it works.",
      action: next,
    },
    {
      target: WORKBENCH_PANEL,
      title: "Open one yourself",
      text: "<b>New thread</b> opens one in this chat's Workbench: a plan, a bug, or a question for the chat, which answers in the thread.",
      action: next,
    },
  ],
};

const KEPT_CHATS_TOUR: Tour = {
  id: "kept-chats-2026-11-27",
  title: "Chats kept open",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: "chat-list",
      title: "Going back is instant",
      text: "The last eight chats you left stay open in this page, so going back to one shows it as it is now. Resting the pointer on one of them no longer reads its file again.",
      action: next,
    },
  ],
};

/** Each chat's own Workbench: its threads, like a repository's issues; asking in a thread; Questions keeps /btw. */
const WORKBENCH_PER_CHAT_TOUR: Tour = {
  id: "workbench-per-chat-2026-11-27",
  title: "A Workbench for each chat",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Each chat has its own",
      text: "<b>Workbench</b> shows the threads of the chat you are in: one per plan, feature or bug, like a repository's issues. Another chat shows its own.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Ask in a thread",
      text: "Open a thread to ask the chat something: it answers in the thread, not in the chat. What stops the chat (a plan, a question it waits on) waits at the top of its Workbench; <b>Questions</b> keeps your /btw side questions.",
      action: next,
    },
  ],
};

/** Workbench's message box, and text kept until sent. */
const WORKBENCH_MESSAGE_BOX_TOUR: Tour = {
  id: "workbench-message-box-2026-11-28",
  title: "Type in Workbench",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Just type",
      text: "<b>Workbench</b> has a message box at its foot: type what you want and press Enter, and a thread opens for it, answered by the chat. New thread still lets you pick a kind; its details are optional.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Nothing you type is lost",
      text: "Your answers in a question card, a thread's box and the message box keep their text until you send it: leave, close the panel or reload, and it is still there.",
      action: next,
    },
  ],
};

/** A thread's row shows its latest words as plain text. */
const WORKBENCH_PLAIN_ROWS_TOUR: Tour = {
  id: "workbench-plain-rows-2026-11-27",
  title: "Plain previews in Workbench",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Readable previews",
      text: "In <b>Workbench</b>, the line under a thread's title shows the start of its latest entry as plain text, without Markdown's marks.",
      action: next,
    },
  ],
};

/** Workbench as a repository's issues: Open and Closed, with labels; the briefing on the dashboard. */
const WORKBENCH_OPEN_CLOSED_TOUR: Tour = {
  id: "workbench-open-closed-2026-11-27",
  title: "Open and Closed threads",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Open and Closed",
      text: "<b>Workbench</b> has two tabs, as a repository's issues: <b>Open</b>, with what waits on you first, and <b>Closed</b>. <b>Waiting on you</b> shows on a thread while a question in it has no answer.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "The briefing is on the dashboard",
      text: "Each morning at 9:00 the <b>Briefing</b> on the dashboard sums up every chat's threads: what moved, what waits on you, what is in progress.",
      action: next,
    },
  ],
};

/** Quick questions close by themselves. */
const WORKBENCH_QUESTION_TIMER_TOUR: Tour = {
  id: "workbench-question-timer-2026-11-29",
  title: "Quick questions close by themselves",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Questions close by themselves",
      text: "A <b>Workbench</b> thread of kind Question (what the message box opens) closes by itself a day after its last entry, once nothing in it waits on you. Bugs, features and tasks stay open until their work is done.",
      action: next,
    },
  ],
};

/** Question threads stay open an hour after their last entry. */
const WORKBENCH_QUESTION_HOUR_TOUR: Tour = {
  id: "workbench-question-hour-2026-11-30",
  title: "Questions close in an hour",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Answered questions stay a while",
      text: "A chat leaves a <b>Workbench</b> Question thread open once it answered, so you can read the answer and follow up; the thread closes by itself an hour after its last entry, once nothing in it waits on you.",
      action: next,
    },
  ],
};

/** Running chats take up an update's Workbench tools without a restart (#145). */
const THREAD_TOOLS_LIVE_TOUR: Tour = {
  id: "thread-tools-live-2026-12-01",
  title: "Chats keep up with updates",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "No restart needed",
      text: "After an update, a chat that keeps working gets the update's <b>Workbench</b> options (a thread's kind, new wording) at its next step, without waiting for a restart.",
      action: next,
    },
  ],
};

/** The lite view's theme can match the omp app's look (#144). */
const LITE_MATCH_APP_TOUR: Tour = {
  id: "lite-match-app-2026-12-01",
  title: "Panels that match the app",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: `Match ${brand.name}`,
      text: `In a side panel (SiYuan, VS Code, the browser), the sun or moon at the top now offers <b>Match ${brand.name}</b>: the panel takes the app's look kept for every device, and changes when you change it here.`,
      action: next,
    },
  ],
};

/** What the last reply changed, in the lite view inside SiYuan (#143). */
const LITE_EDITS_TOUR: Tour = {
  id: "lite-edits-2026-12-01",
  title: "See what a reply changed",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Show edits",
      text: "In the panel inside SiYuan, after a reply that changed your notes, a line above the message box says how many blocks it changed. <b>Show edits</b> lists each one before and after; <b>Reveal</b> takes you to it.",
      action: next,
    },
  ],
};

/** Workbench search, filters and tags (#146). */
const WORKBENCH_SEARCH_TOUR: Tour = {
  id: "workbench-search-2026-12-01",
  title: "Find threads",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Search, filters, tags",
      text: "In <b>Workbench</b>, the box under the tabs searches every thread's words, and takes filters such as <code>kind:bug</code>, <code>tag:ios</code> or <code>is:waiting</code>; <b>Filter</b> beside it writes them for you. Under a thread's title, <b>＋ Tag</b> tags it.",
      action: next,
    },
  ],
};

/** Going back to a chat shows the place you left it (#152). */
const READING_PLACE_TOUR: Tour = {
  id: "reading-place-2026-12-01",
  title: "Back where you were",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Your reading place is kept",
      text: "Go back to a chat you left scrolled up, from the list or another chat, and it opens at the message you were reading. A chat you left at its end opens at its newest message.",
      action: next,
    },
  ],
};

/** A restart in the middle of a new chat's first reply keeps the chat (#151). */
const RESTART_KEEPS_CHAT_TOUR: Tour = {
  id: "restart-keeps-chat-2026-12-01",
  title: "Chats survive a restart",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Nothing you sent is lost",
      text: "When the app's server restarts (an update) while a chat answers, the chat and your message stay, also in a new chat on its first reply. Only the reply that was cut off is gone; send again to have it answered.",
      action: next,
    },
  ],
};

/** Browser panel: references to passages of a web page (#149). */
const BROWSER_REFERENCES_TOUR: Tour = {
  id: "browser-references-2026-12-01",
  title: "Quotes from web pages",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Click a quote to see it on the page",
      text: "When a reply quotes a web page, the quote is a ↗ chip. In the browser's panel, a click selects that passage in the tab on that page and scrolls to it; otherwise the page opens with the passage highlighted.",
      action: next,
    },
  ],
};

/** VS Code: file references open in the editor; Show edits for the reply's edits (#148). */
const VSCODE_REFERENCES_TOUR: Tour = {
  id: "vscode-references-2026-12-01",
  title: "Files and edits in VS Code",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "References and edits in VS Code",
      text: "In the VS Code panel, a reply's link to a file of your folder opens in the editor at that line. After a reply that changed files, <b>Show edits</b> above the box lists the changed lines, before and after, with <b>Reveal</b>.",
      action: next,
    },
  ],
};

/** In the iPhone app, typing in a Workbench thread's box no longer leaves the screen pushed up (#157). */
const THREAD_BOX_IN_PLACE_TOUR: Tour = {
  id: "thread-box-in-place-2026-12-01",
  title: "Thread replies stay in place",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: WORKBENCH_PANEL,
      title: "The thread stays put",
      text: "In the iPhone app, typing a reply or an answer in a Workbench thread keeps the thread above the keyboard; the screen is no longer left pushed up with the box at its top.",
      action: next,
    },
  ],
};

/** The iPhone app draws at the screen's own rate, 120 Hz on ProMotion (#156). */
const IPHONE_120HZ_TOUR: Tour = {
  id: "iphone-120hz-2026-12-01",
  title: "Smoother scrolling in the iPhone app",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "120 frames a second",
      text: "On a ProMotion iPhone the app now scrolls and moves at 120 frames a second, twice the rate a web page gets in Safari.",
      action: next,
    },
  ],
};

/** In the iPhone app too, an answer box stays above the keyboard (#155). */
const ANSWER_ABOVE_KEYBOARD_APP_TOUR: Tour = {
  id: "answer-above-keyboard-app-2026-12-01",
  title: "Answers above the keyboard, in the iPhone app",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "You see what you type",
      text: "In the iPhone app as well, the box you type an answer in, such as a question's Other…, now stays above the keyboard.",
      action: next,
    },
  ],
};

/** On a phone, a code block's Copy is a full-size target (#154). */
const CODE_COPY_TARGET_TOUR: Tour = {
  id: "code-copy-target-2026-12-01",
  title: "Copy code with a tap",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "An easier Copy",
      text: "On a phone, a code block's Copy now takes a tap anywhere in the strip above the code, not just on the small button.",
      action: next,
    },
  ],
};

/** On a phone, an answer box stays above the keyboard (#153). */
const ANSWER_ABOVE_KEYBOARD_TOUR: Tour = {
  id: "answer-above-keyboard-2026-12-01",
  title: "Answers above the keyboard",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "You see what you type",
      text: "On a phone, the box you type an answer in (a question's Other…, or a Workbench question) now stays above the keyboard.",
      action: next,
    },
  ],
};

/** Workbench threads get the screen on a phone (#147). */
const WORKBENCH_PHONE_ROOM_TOUR: Tour = {
  id: "workbench-phone-room-2026-12-01",
  title: "More room for threads on a phone",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Threads get the screen",
      text: "On a phone, a Workbench thread now has one header row (← its title ⋯), folds its details away as you scroll into it, and its reply box is a single row: most of the screen is the thread.",
      action: next,
    },
  ],
};

/** References to SiYuan blocks in replies (#142). */
const SIYUAN_REFERENCES_TOUR: Tour = {
  id: "siyuan-references-2026-12-01",
  title: "References to your notes",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Click a ↗ reference",
      text: "When a reply points at a paragraph of a SiYuan note, it shows as a ↗ chip. In the panel inside SiYuan, a click opens that page, scrolled to the paragraph, and flashes it.",
      action: next,
    },
  ],
};

/** The Answered card shows each answer's note (#141). */
const WORKBENCH_RECEIPT_NOTE_TOUR: Tour = {
  id: "workbench-receipt-note-2026-12-01",
  title: "Notes on answered questions",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Your note stays with your answer",
      text: "In <b>Workbench</b>, once a thread's questions are sent, the <b>Answered</b> card shows each answer with the note you added to it.",
      action: next,
    },
  ],
};

/** The person picks a thread's kind (#139). */
const WORKBENCH_KIND_PICK_TOUR: Tour = {
  id: "workbench-kind-pick-2026-12-01",
  title: "Sort threads yourself",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "The kind is a menu",
      text: "In a <b>Workbench</b> thread, the kind under its title (New, Bug, Feature, Task, Question) is a menu: pick one yourself, and the thread's chat is told to keep it.",
      action: next,
    },
  ],
};

/** Older pages keep their link (#138). */
const OLDER_PAGES_TOUR: Tour = {
  id: "older-pages-2026-12-01",
  title: "Panels stay connected",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "No more drops after an update",
      text: "A page still running an older version (a panel in VS Code or Firefox, say) no longer drops its connection when the updated server sends something it cannot read, such as a Workbench thread changing: it passes that over until you reload it.",
      action: next,
    },
  ],
};

/** Workbench's boxes name pictures by marker, as the chat's message box (#137). */
const WORKBENCH_MARKERS_TOUR: Tour = {
  id: "workbench-markers-2026-12-01",
  title: "Image markers in Workbench",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "[Image #1] where you put it",
      text: "A picture pasted, dropped or added in a <b>Workbench</b> box is named in the text where the caret is, [Image #1], as in the chat's message box: a chip kept whole, renumbered when one goes, and the chat reads which picture you mean.",
      action: next,
    },
  ],
};

/** A closed thread's steps read complete (#136). */
const WORKBENCH_COMPLETE_TOUR: Tour = {
  id: "workbench-complete-2026-12-01",
  title: "Closed threads read complete",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Done means every step",
      text: "A closed <b>Workbench</b> thread shows all its steps done (6/6), also the ones its chat did not tick, and threads closed before read the same.",
      action: next,
    },
  ],
};

/** Thread messages reach a busy chat; questions wait for the chat's answer before closing (#134). */
const WORKBENCH_REACH_TOUR: Tour = {
  id: "workbench-reach-2026-12-01",
  title: "Your thread messages always arrive",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Never lost, never closed unanswered",
      text: "What you write or answer in <b>Workbench</b> reaches its chat even while the chat is busy compacting or paused: it goes in as soon as the chat can take it, in the middle of its work. A question thread now closes 15 minutes after the chat's reply, never while your words are unanswered.",
      action: next,
    },
  ],
};

/** Dialogs sized to their words in the Linux desktop app; the pairing prompt says what Allow gives (#133). */
const DIALOGS_FIT_TOUR: Tour = {
  id: "dialogs-fit-2026-12-01",
  title: "Dialogs that fit",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("settings"),
      title: "Sized to their words",
      text: "Dialogs are as tall as what they say, also in the desktop app on Linux, where they used to fill the window. When a device asks to pair, the prompt says what pairing gives it and what each button does; paired devices are in <b>Settings → App → Devices</b>.",
      action: next,
    },
  ],
};

/** Sub-threads (#132). */
const WORKBENCH_SUB_THREADS_TOUR: Tour = {
  id: "workbench-sub-threads-2026-12-01",
  title: "Sub-threads",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "One thread, several pieces",
      text: "When a <b>Workbench</b> thread asks for several things, its chat splits it into sub-threads under it, as a repository's sub-issues: they sit indented under their parent, which counts how many are closed, and each page leads to the other.",
      action: next,
    },
  ],
};

/** Marks light up by state instead of a dot (#131). */
const WORKBENCH_LIT_TOUR: Tour = {
  id: "workbench-lit-2026-12-01",
  title: "Marks that light up",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Amber needs you, the accent is news",
      text: "A <b>Workbench</b> thread's mark lights up amber while something in it waits on you, and in the accent while its chat added something since you read it; Workbench's button lights up the same way. No more dots.",
      action: next,
    },
  ],
};

/** Questions close after 15 minutes; new threads start unsorted (#130). */
const WORKBENCH_KINDS_TOUR: Tour = {
  id: "workbench-kinds-2026-12-01",
  title: "Threads start unsorted",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "The chat sorts what you send",
      text: "What you type in <b>Workbench</b>'s box opens a thread with no kind yet (a dashed circle): the chat that takes it makes it a bug, feature, task or question. Question threads now close by themselves 15 minutes after their last entry.",
      action: next,
    },
  ],
};

/** The iPhone app uses the whole screen (#129). */
const IPHONE_FILL_TOUR: Tour = {
  id: "iphone-fill-2026-12-01",
  title: "More room in the iPhone app",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "No bar over the keyboard",
      text: "In the iPhone app the keyboard has no ▲ ▼ ✓ bar above it any more, so the chat keeps that room: drag down on the chat to put the keyboard away, as in Messages. The chat list also starts right under the status bar.",
      action: next,
    },
  ],
};

/** The iPhone app takes the server's pages reliably (#135). */
const IPHONE_PAGES_TOUR: Tour = {
  id: "iphone-pages-2026-12-01",
  title: "Fewer reinstalls on the iPhone",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Updates without a new .ipa",
      text: "The iPhone app takes the server's newer pages more reliably: time it spends in the background no longer counts against a new build, a build gets a second chance, a download that fails is retried quietly, and the banner asking for a new .ipa shows only when the app really needs one.",
      action: next,
    },
  ],
};

/** The iPhone app has omp app's own icon (#128). */
const IPHONE_ICON_TOUR: Tour = {
  id: "iphone-icon-2026-12-01",
  title: "The iPhone app's icon",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: `${brand.name}'s own icon`,
      text: `The iPhone app now shows ${brand.name}'s icon on the Home Screen instead of a placeholder. Install the new release's .ipa to get it.`,
      action: next,
    },
  ],
};

/** The desktop app gives a chat access and shares a folder again (#127). */
const DESKTOP_ACCESS_ACL_TOUR: Tour = {
  id: "desktop-access-acl-2026-12-01",
  title: "Give a chat access in the desktop app",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: 'No more "not allowed by ACL"',
      text: "In the desktop app's Agent access panel, giving a chat access and sharing a folder work again: the window had not let the page use those two commands. Update the desktop app to get it.",
      action: next,
    },
  ],
};

/** Chats link files with their absolute path (#125). */
const ABSOLUTE_FILE_LINKS_TOUR: Tour = {
  id: "absolute-file-links-2026-12-01",
  title: "File links that open",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Links with the whole path",
      text: "Chats are now told to link a file they point you to with its absolute path, so a click opens it in the app's viewer from a reply or a Workbench thread alike.",
      action: next,
    },
  ],
};

/** Pasting pictures into Workbench in the desktop app (#123); a file with edits says so (#124). */
const PASTE_AND_EDITED_TOUR: Tour = {
  id: "paste-and-pane-2026-12-01",
  title: "Paste pictures in Workbench",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Ctrl+V a picture",
      text: "In the desktop app, <b>Workbench</b>'s boxes now take a pasted picture, as the chat's box does. An opened file says so while its changes are not saved, and asks before it closes.",
      action: next,
    },
  ],
};

/** A link to a missing file says which path and folder (#122). */
const MISSING_FILE_LINK_TOUR: Tour = {
  id: "missing-file-link-2026-12-01",
  title: "Links to files that aren't there",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Which path, which folder",
      text: "A link to a file the chat's folder doesn't have now says so plainly: \"docs/guide.md is not in\" and the folder it looked in, so a path written from another folder is easy to spot.",
      action: next,
    },
  ],
};

/** Workbench speed (#121). */
const WORKBENCH_SPEED_TOUR: Tour = {
  id: "workbench-speed-2026-12-01",
  title: "Faster Workbench",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Threads open at once",
      text: "A thread you read before now opens at once in <b>Workbench</b> and catches up behind; the list moves as threads change instead of being read again each time.",
      action: next,
    },
  ],
};

/** One link engine: file links work everywhere text is rendered (#120). */
const LINKS_EVERYWHERE_TOUR: Tour = {
  id: "links-everywhere-2026-11-30",
  title: "Links work everywhere",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "One way to follow a link",
      text: "A link to a file now opens the same way wherever it is: in a reply, a <b>Workbench</b> thread, a question, the dashboard, a Markdown file you are reading, and the lite view. A link that cannot open says why.",
      action: next,
    },
  ],
};

/** Images in Workbench's boxes (#119). */
const WORKBENCH_IMAGES_TOUR: Tour = {
  id: "workbench-images-2026-11-30",
  title: "Images in Workbench",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Send images",
      text: "<b>Workbench</b>'s message box and a thread's reply box take images: paste, drop or <b>Attach files</b>. The thread shows them, and its chat gets them with your message.",
      action: next,
    },
  ],
};

/** A thread with news from its chat has a dot until it is read (#118). */
const WORKBENCH_NEWS_TOUR: Tour = {
  id: "workbench-news-2026-11-30",
  title: "Threads with news",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "A dot for news",
      text: "When a chat writes in a thread, asks there or moves its progress, the thread gets a dot in <b>Workbench</b>, and Workbench's button a dot too. Reading the thread clears it, on every device; nothing is sent as a notification.",
      action: next,
    },
  ],
};

/** A message asking for several things becomes a thread for each. */
const WORKBENCH_SPLIT_TOUR: Tour = {
  id: "workbench-split-2026-11-30",
  title: "One thread per request",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Several asks, several threads",
      text: "Ask a chat for several things in one message, in the chat or in a thread, and it opens a <b>Workbench</b> thread for each, answering where you wrote with their names, so each piece is followed and closed on its own.",
      action: next,
    },
  ],
};

/** A job ticks its thread's step or closes it when it ends (`omp-app thread`). */
const WORKBENCH_THREAD_HOOK_TOUR: Tour = {
  id: "workbench-thread-hook-2026-11-30",
  title: "Threads that follow a job",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Ticked when the job ends",
      text: "A chat can hook a long job (a build, tests, a release) to its <b>Workbench</b> thread: when the job finishes, the thread's step is ticked, its words posted or the thread closed, shown as the app's entry, without the chat coming back to it.",
      action: next,
    },
  ],
};

/** The iPhone widget and the Apple Watch app (#112 glance). */
const IPHONE_GLANCE_TOUR: Tour = {
  id: "iphone-glance-2026-11-30",
  title: "Workbench on your wrist",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Widget and watch",
      text: "The iPhone app has a <b>widget</b> for the Home and Lock Screen: what waits on you and your open threads; a tap opens the thread. <b>omp-app-watch_&lt;version&gt;.ipa</b> adds an Apple Watch app: answer questions, write in a thread, ask the main chat, close or reopen threads, through your iPhone.",
      action: next,
    },
  ],
};

/** The iPhone app (#112): installed from a release's .ipa, current with the server by itself. */
const IPHONE_APP_TOUR: Tour = {
  id: "iphone-app-2026-11-30",
  title: "An app for the iPhone",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: `${brand.name} on the iPhone`,
      text: "Each release now has an iPhone app (<b>omp-app_&lt;version&gt;.ipa</b>), installed with a free Apple ID from your computer and paired with a one-time code. It keeps your server's address and its key in the iPhone's Keychain, and takes your server's newest pages by itself: <b>Reload</b> on its banner opens them.",
      action: next,
    },
  ],
};

/** A thread opened from Workbench's message box or New thread takes the keys. */
const WORKBENCH_FOCUS_TOUR: Tour = {
  id: "workbench-focus-2026-11-30",
  title: "Write on at once",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Ready to type",
      text: "Open a thread from <b>Workbench</b>'s message box or <b>New thread</b>, and its box is ready: keep typing to write in it.",
      action: next,
    },
  ],
};

/** Workbench's redesign: the chat's own box, rows like issues, a thread's head and steps, the phone's count. */
const WORKBENCH_REDESIGN_TOUR: Tour = {
  id: "workbench-redesign-2026-11-30",
  title: "Workbench, redesigned",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Rows like issues",
      text: "In <b>Workbench</b> each row shows its kind's mark, its title and how long ago it moved; one that waits on you has an amber edge and says how many questions. <b>New thread</b> sits beside Open and Closed, and its boxes are the chat's own message box in small, with the mic and send inside.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "A thread at a glance",
      text: 'A thread opens at the question that waits on you, else at its newest entry. Its head holds <b>Close thread</b> and an Open or Closed badge; its steps fold to one line, "Step 4 of 5", and open into a checklist. Writing in a closed thread reopens it, and closing or reopening tells its chat. Esc goes back to the list.',
      action: next,
    },
  ],
};

/** Open/closed only, questions answered in the chat, voice in Workbench, files and images in the lite view. */
const WORKBENCH_TIDY_TOUR: Tour = {
  id: "workbench-tidy-2026-11-29",
  title: "Workbench, tidier",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Open or closed",
      text: "A thread in <b>Workbench</b> is open or closed, nothing else; chats close theirs when the work is done. <b>Waiting on you</b> shows by itself while a question has no answer, and an answered card turns green.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Answer anywhere",
      text: "Answer a thread's question in the chat and the chat marks it answered in the thread. Workbench's boxes take voice input too: the mic or Alt+V.",
      action: next,
    },
  ],
};

/** Workbench's second step: questions asked while a chat works are asked in threads; the daily briefing. */
const WORKBENCH_CUTOVER_TOUR: Tour = {
  id: "workbench-cutover-2026-11-27",
  title: "Questions in Workbench",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Questions live in threads now",
      text: 'A chat that asks you something while it keeps working asks in its <b>Workbench</b> thread, and your answers reach it from there. Questions waiting from before were moved into a thread per chat, "Questions from …". What stops a chat (a question it waits on, a plan to approve) waits at the top of its Workbench; the <b>Questions</b> panel keeps your side questions.',
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "A briefing each morning",
      text: "At 9:00 the server writes the day's briefing on the dashboard: what moved, what waits on you and what is in progress, in every chat.",
      action: next,
    },
  ],
};

const ACCESS_PANEL = part("access-panel");

/** #20: the computers agents may reach through the app, their switches, and what ran on them. */
const AGENT_ACCESS_TOUR: Tour = {
  id: "agent-access-2026-11-16",
  title: "Agent access to your computers",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "An Agent access panel",
      text: "Click <b>Agent access</b> on this rail: the side panel lists the computers agents may reach through the app, and whether each is on.",
      action: { kind: "appears", selector: ACCESS_PANEL },
    },
    {
      target: ACCESS_PANEL,
      title: "On only at the computer, off from anywhere",
      text: "A computer is turned on at the computer itself, with its owner's password, for up to two hours. <b>Turn off</b> here ends its sessions at once, from any device. Each command that ran is listed with its chat, how it ended and when.",
      action: next,
    },
  ],
};

/** #2836 D1: the chats' services first, the machine's other ports folded away; an ended share says so. */
const SHARING_TOUR: Tour = {
  id: "sharing-2026-11-06",
  title: "Your chats' services first",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Ports",
      text: "Click <b>Ports</b> on this rail.",
      action: { kind: "appears", selector: PORTS_PANEL },
    },
    {
      target: PORTS_PANEL,
      title: "Your chats' services first",
      text: "The services your chats started, and the ones shared, come first. Every other port listening on the machine is folded under <b>Other services on this machine</b>. A share whose service stopped says so, here and in the chat's line, instead of offering a link that goes nowhere.",
      action: next,
    },
  ],
};

/** Only a port someone picked opens by itself: one handed out at random, or a debugger's, waits for Share. */
const PICKED_PORTS_TOUR: Tour = {
  id: "picked-ports-2026-11-09",
  title: "Which services open by themselves",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Ports",
      text: "Click <b>Ports</b> on this rail.",
      action: { kind: "appears", selector: PORTS_PANEL },
    },
    {
      target: PORTS_PANEL,
      title: "Only ports someone picked open by themselves",
      text: "A service a chat starts on a port someone picked, such as a dev server on 3000, 5173 or 8080, still opens on your paired devices by itself after 5 seconds, with a line in the chat. One on a port the system handed out at random (test servers, an editor's own ports) or a debugger's port is only listed here: <b>Share</b> opens it when you want it.",
      action: next,
    },
  ],
};

const RUNNING_TOUR: Tour = {
  id: "running-2026-11-02",
  title: "Chats running in other folders",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: CHAT_LIST,
      title: "Chats running in other folders",
      text: "A chat keeps running when you switch to another folder. While it works, waits for you or is paused, it stands among this folder's <b>Chats</b> with its folder's name and its mark. Click it to open it in the focused window, or drag it onto a window. <b>Stop running</b> in a running chat's menu ends it, here and in its own folder; it stays in its folder's list, and opening it starts it again.",
      action: next,
    },
  ],
};

const BROWSER_PANEL = part("browser-panel");

const BROWSER_TOUR: Tour = {
  id: "browser-2026-11-03",
  title: "A browser for chats",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "A Browser panel",
      text: "Click <b>Browser</b> on this rail: the side panel opens on the browsers your chats can use.",
      action: { kind: "appears", selector: BROWSER_PANEL },
    },
    {
      target: BROWSER_PANEL,
      title: "Which browser chats use",
      text: "<b>The hidden one</b> is a browser that runs out of sight on the app's computer, signed in to nothing. <b>The one shown here</b> is a Chrome on the app's computer, shown live: type an address, click and type in the page, and chats drive the same tabs; sign in to your sites in it once. <b>Your own browser</b> lets chats drive the browser on your computer.",
      action: next,
    },
    {
      target: BROWSER_PANEL,
      title: "Your own browser",
      text: "Chrome, Edge or another Chromium browser with the relay extension: your computer runs the line shown here to reach the app's computer, and once the browser connects, its tabs are listed here. While it is on, anything on the app's computer can drive it, so put the extension in a profile of its own. Chosen here, it stays until you choose another browser.",
      action: next,
    },
  ],
};

/** Your own browser stays chosen until another is chosen (2026-11-07). */
const BROWSER_STAYS_TOUR: Tour = {
  id: "browser-stays-2026-11-07",
  title: "Your own browser stays",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "The Browser panel",
      text: "Click <b>Browser</b> on this rail: the side panel opens on the browsers your chats can use.",
      action: { kind: "appears", selector: BROWSER_PANEL },
    },
    {
      target: BROWSER_PANEL,
      title: "Your own browser stays",
      text: "Chosen here, <b>Your own browser</b> no longer turns itself off after 30 minutes: chats use it until you choose another browser, and its relay starts again after the app restarts.",
      action: next,
    },
  ],
};

const QUESTIONS = part("questions");
const QUESTIONS_HIDDEN = part("questions-hidden");

const QUESTIONS_TOUR: Tour = {
  id: "questions-2026-11-03",
  title: "A chat's questions, one at a time",
  minutes: 2,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Have the chat ask you",
      text: "Type <b>Ask me two quick questions with your ask tool, one with several answers</b> and send it. Its questions show above the message box.",
      action: { kind: "appears", selector: QUESTIONS },
    },
    {
      target: QUESTIONS,
      title: "A tab for each question",
      text: "Pick an answer, or <b>Other…</b> to type your own; <b>Next</b> moves on (<b>Skip</b> while it has no answer), and <b>Review</b> shows every answer before <b>Submit</b>. <b>Note</b> adds a note the agent gets with your answer.",
      action: next,
    },
    {
      target: QUESTIONS,
      title: "Hide them for now",
      text: "Click <b>Hide</b>, or press {askHide}: the questions fold into one line above the message box, and the chat reads and scrolls freely.",
      action: { kind: "appears", selector: QUESTIONS_HIDDEN },
    },
    {
      target: QUESTIONS_HIDDEN,
      title: "Back to them",
      text: "Click <b>Show</b>: they come back as you left them. Answer them and press <b>Submit</b>; <b>Skip all</b> here, or Esc, closes them unanswered.",
      action: { kind: "appears", selector: QUESTIONS },
    },
  ],
};

const CHAT_LIST_EDGE = part("chat-list-edge");
const CHAT_LIST_HIDE = part("chat-list-hide");
const CHAT_LIST_SHOW = part("chat-list-show");

const CHAT_LIST_TOUR: Tour = {
  id: "chat-list-2026-11-03",
  title: "A chat list your size",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: CHAT_LIST_EDGE,
      title: "Make it wider or narrower",
      text: "Drag the chat list's right edge; with the keyboard on it, the arrow keys move it too. A double click gives the list its own width again.",
      action: next,
    },
    {
      target: CHAT_LIST_HIDE,
      title: "Hide it",
      text: "Click this, or press {chatList}: the list goes, and your chats get the whole window.",
      action: { kind: "appears", selector: CHAT_LIST_SHOW },
    },
    {
      target: CHAT_LIST_SHOW,
      title: "Bring it back",
      text: "Click this, at the top left, or press {chatList} again. The width and whether the list is hidden stay in this browser.",
      action: { kind: "appears", selector: CHAT_LIST_HIDE },
    },
  ],
};

const SEND_BUTTON = part("send-button");

const QUEUE_TOUR: Tour = {
  id: "queue-2026-11-04",
  title: "Stop, or queue",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: SEND_BUTTON,
      title: "One button, three jobs",
      text: "With nothing running, it sends. While the chat works and the box is empty, it is the square Stop.",
      action: next,
    },
    {
      target: SEND_BUTTON,
      title: "Type, and it queues",
      text: "Type while the chat works and it becomes Queue, an outlined arrow: the chat takes your message in without stopping, at once or after its current step as the Interrupt Mode setting says. Enter does the same.",
      action: next,
    },
    {
      target: SEND_BUTTON,
      title: "On a phone",
      text: "The return key adds a line, so this is how you queue from a phone. To stop the chat instead, empty the box and tap the square.",
      action: next,
      phoneOnly: true,
    },
  ],
};

/** An update of the app: when it came, what it added in one line, and the tours that show it. */
export interface Update {
  readonly id: string;
  /** When it came out: an ISO time with its offset, shown in the reader's own time. */
  readonly when: string;
  readonly summary: string;
  readonly tours: readonly Tour[];
}

/** The app runs omp 18.18.9 (2026-11-13). */
const OMP_18_18_9_TOUR: Tour = {
  id: "omp-18-18-9",
  title: "omp 18.18.9",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 18.18.9",
      text: "Your chats run on omp 18.18.9 now, up from 18.18.5: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

/** The app runs omp 18.20.0 (2026-11-14). */
const OMP_18_20_0_TOUR: Tour = {
  id: "omp-18-20-0",
  title: "omp 18.20.0",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 18.20.0",
      text: "Your chats run on omp 18.20.0 now, up from 18.18.9: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

/** The Firefox and Zen sidebar says why omp app did not open in it (2026-11-15). */
const ZEN_NO_ANSWER_TOUR: Tour = {
  id: "zen-no-answer-2026-11-15",
  title: "The sidebar says why",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "The sidebar says why",
      text: `When ${brand.name} doesn't open in the Firefox and Zen sidebar within 10 seconds, the sidebar now says why instead of showing the browser's error page: ${brand.name} can't be reached at its address (with the browser's reason), the address answers with something else, or ${brand.name} is too old to let the sidebar show it. <b>Try again</b> loads it again, and <b>Set the address</b> opens the extension's options. It needs this release's <b>omp-app-zen</b>.`,
      action: next,
    },
  ],
};

/** Settings → App → omp: how often omp is looked for, the install hour and Update now (2026-11-15). */
const OMP_UPDATE_SETTINGS_TOUR: Tour = {
  id: "omp-update-settings-2026-11-15",
  title: `${OMP} updates, when you want them`,
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: `${OMP} is under <b>App</b>, this app's own settings. Click it.`,
      action: { kind: "click" },
    },
    {
      target: part("omp-updates"),
      title: `When ${OMP} updates`,
      text: `<b>Look for a new ${OMP}</b> sets how often a newer ${OMP} is tested, from every night to every 14 nights, and <b>Install from</b> the hour a new ${OMP} that passed may install, for two hours. <b>Update now</b> looks for one at once and tests it, about 45 minutes; it installs at that hour, also while automatic updates are off, and before your app, each install is tried on a throwaway copy of it.`,
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** The app runs omp 18.20.2 (2026-11-16). */
const OMP_18_20_2_TOUR: Tour = {
  id: "omp-18-20-2",
  title: "omp 18.20.2",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 18.20.2",
      text: "Your chats run on omp 18.20.2 now, up from 18.20.0: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

/** What a side panel's app had open: a tag over the sent message (2026-11-16). */
const CONTEXT_TAG_TOUR: Tour = {
  id: "context-tag-2026-11-16",
  title: "What went with a message",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "What went with a message",
      text: "In a side panel (VS Code, the browser, a notes app), what you had open when you sent a message now shows as a small tag over the message, not inside it.",
      action: next,
    },
  ],
};

/** Search chats by meaning: Settings → App → Search by meaning, then the sidebar's Search (2026-11-16). */
const SEARCH_BY_MEANING_TOUR: Tour = {
  id: "search-by-meaning-2026-11-16",
  title: "Find a chat by what was said",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "Search by meaning is under <b>App</b>, this app's own settings. Click it.",
      action: { kind: "click" },
    },
    {
      target: part("search-by-meaning"),
      title: "Search by meaning",
      text: "Set an embedding service here (any OpenAI-style <b>/embeddings</b> address, its model and key), <b>Test</b> it, and turn it on. What you and the chat wrote is indexed in the background, newest chats first; tool output is not.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
    {
      target: part("search-chats"),
      title: "Search",
      text: "Type here as before: chats whose title has the words show at once, and a moment later <b>By meaning</b> lists the chats whose talk is closest to them, each with the passage that matched, even when no word is shared. The palette ({palette}) finds them too.",
      action: next,
    },
  ],
};

/** The app runs omp 18.22.2 (2026-11-19). */
const OMP_18_22_2_TOUR: Tour = {
  id: "omp-18-22-2",
  title: "omp 18.22.2",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 18.22.2",
      text: "Your chats run on omp 18.22.2 now, up from 18.20.2: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

/** The app runs omp 19.0.0 (2026-11-19). */
const OMP_19_0_0_TOUR: Tour = {
  id: "omp-19-0-0",
  title: "omp 19.0.0",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 19.0.0",
      text: "Your chats run on omp 19.0.0 now, up from 18.22.2: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

/** Styles (how the app is drawn) and eight new colour themes, in Settings → App → Look (2026-11-21). */
const STYLES_TOUR: Tour = {
  id: "styles-2026-11-21",
  title: "Styles and new themes",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "Styles and themes are under <b>App</b>. Click it.",
      action: { kind: "click" },
    },
    {
      target: part("style"),
      title: "Style",
      text: "A style is how the app is drawn: its type, shapes and spacing. <b>Paper</b> sets answers in a serif reading column, <b>Console</b> is dense and flat, <b>Blocks</b> reads like a terminal, <b>Glass</b> floats translucent panes, <b>Roomy</b> has phone-size text and bubbles. <b>Tern</b> is the look you know. Click one to see it at once.",
      action: next,
    },
    {
      target: part("theme-gallery"),
      title: "Themes",
      text: "A theme is the colours, and any theme goes with any style. <b>Dark themes</b> and <b>Light themes</b> open on all of them. Eight are new, made to go with the styles: omp-paper, omp-ink-ivory, omp-terminal, omp-warm-night, omp-glass-night, omp-graphite, omp-rose-dusk and omp-forest.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** Runs of tool calls drawn as one card, and the setting that turns it off (2026-11-21). */
const TOOL_GROUPS_TOUR: Tour = {
  id: "tool-groups-2026-11-21",
  title: "Tool calls, grouped",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Tool calls, grouped",
      text: 'Two or more tool calls in a row now show as one card, with the short lines written between them ("Checking the queue:"): the latest line says what it is doing, then how many calls. Click it to see each call and line; a red dot means one failed. Longer text, answers and conclusions stay in view.',
      action: next,
    },
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The setting is under <b>App</b>. Click it.",
      action: { kind: "click" },
    },
    {
      target: part("group-tools"),
      title: "Group tool calls",
      text: "Turn this off to see every call as its own card again, as before. It is kept in this browser.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** Agent access given without being asked, and its answers reaching the chats as notices (2026-11-22). */
const ACCESS_GRANTS_TOUR: Tour = {
  id: "access-grants-2026-11-22",
  title: "Give access first; answers come to the chat",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Agent access",
      text: "Click <b>Agent access</b> on this rail.",
      action: { kind: "appears", selector: ACCESS_PANEL },
    },
    {
      target: ACCESS_PANEL,
      title: "Give access first",
      text: "In the desktop app on a computer with agent access, <b>This computer</b> now offers <b>Give a chat access</b> (the chat open beside the panel first, then recent ones) and <b>Share a folder</b> by its path, each with your password, so an agent need not ask first. When a chat does ask, or asks for a folder, your answer comes into that chat as an <b>Agent access</b> notice: it neither waits nor tries again.",
      action: next,
    },
  ],
};

const ONE_PIECE_TOUR: Tour = {
  id: "workspaces-list-2026-11-23",
  title: "References are one piece",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: CHAT_LIST,
      title: "Fold a part away",
      text: "Click the name of one of the list's parts (Pinned, Chats) to fold it away; the list keeps it folded.",
      action: next,
    },
    {
      target: MESSAGE_BOX,
      title: "References are one piece",
      text: "A picture's <b>[Image #1, …]</b>, a mention from the <b>@</b> menu and a secret show as chips in the box: Backspace takes one whole, and the caret steps over it.",
      action: next,
    },
  ],
};

/** Set up omp-app: one centred step. */
const SETUP_TOUR: Tour = {
  id: "setup-2026-11-23",
  title: `Set up ${brand.name}`,
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: `Set up ${brand.name}`,
      text: "Settings → App → Set up (or the palette) asks a few questions about how you work, shows every setting that would change, and changes nothing before Apply. Undo setup puts them back. Fine-tune in a chat goes on in one that proposes settings for you to review.",
      action: next,
    },
  ],
};

/** The lite view's Theme (V257): one centred step, as the lite view's other updates have. */
const LITE_THEME_TOUR: Tour = {
  id: "lite-theme-2026-11-23",
  title: "A theme for the side panel",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Theme in the lite view",
      text: "In another app's side panel (SiYuan, VS Code, Zen), the sun or moon in the header picks the panel's theme: match that app (the default), or the app's own light or dark theme and which one.",
      action: next,
    },
  ],
};

const ONE_SIGN_TOUR: Tour = {
  id: "one-sign-2026-11-24",
  title: "Working, back online, Enter on an iPad",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "One sign that the chat works",
      text: "While the chat works after a group of tool calls, the group's head spins, as it does while a call runs; <b>thinking…</b> shows only where nothing else does, as after your message.",
      action: next,
    },
    {
      target: null,
      title: "Back online",
      text: "A device back from being offline or asleep reads its chat list, pins, running chats and the dashboard's counts again, so a chat another device started meanwhile is there.",
      action: next,
    },
    {
      target: null,
      title: "Enter on a tablet",
      text: "On an iPad with its on-screen keyboard up, return adds a line and Send sends; typing on a hardware keyboard, Enter sends and Shift+Enter adds a line.",
      action: next,
      tabletOnly: true,
    },
  ],
};

const LOOK_SCOPE_TOUR: Tour = {
  id: "look-scope-2026-11-24",
  title: "One look on every device",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Every device or This device",
      text: "Settings → App → Look starts with <b>Whose look</b>: <b>Every device</b> keeps the theme, style and the rest on the server, so each device you open the app on shows the same; <b>This device</b> gives this one its own, as the other settings have Every folder and This folder.",
      action: next,
    },
  ],
};

const AGENTS_FOLLOWED_TOUR: Tour = {
  id: "agents-followed-2026-11-24",
  title: "Subagents you come back to",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Their numbers keep moving",
      text: "A chat you come back to from another chat asks for its subagents' reports again: their numbers keep moving, and a subagent that ended no longer shows as running. The chat list's scroll bar is its own thin one now, beside each row's ⋯.",
      action: next,
    },
  ],
};

const VOICE_TOUR: Tour = {
  id: "voice-input-2026-11-25",
  title: "Voice input",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Talk instead of typing",
      text: `Settings → App → <b>Voice input</b> takes your own transcription server (llama.cpp's server with Qwen3-ASR, or any server with OpenAI's transcriptions); ${brand.name} comes with no model. Then the message box has a microphone (Alt+V): the box turns into a recording bar, the text comes in as you pause, and <b>Done</b> puts it in the box.`,
      action: next,
    },
    {
      target: null,
      title: "Nothing said is lost",
      text: "Each part is kept on this device until the server has it, and on the server with its audio. A part that couldn't be transcribed waits with <b>Retry</b>; a reload mid-recording keeps what was said. <b>Recent recordings</b> (right-click the microphone) lists them, with <b>Attach audio</b> to give the AI the recording itself.",
      action: next,
    },
  ],
};

const PDF_FAST_TOUR: Tour = {
  id: "pdf-fast-2026-11-25",
  title: "Large PDFs open fast",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The first page at once",
      text: "A PDF in the Files panel is read as its pages need it: the first page of a large one shows after a few reads, not after the whole file came over the connection, and a page further on loads as you scroll near it. Two fingers zoom the PDF itself, not the screen, so on a phone Back stays in reach; the bar at its top zooms too.",
      action: next,
    },
  ],
};

const VOICE_PAUSE_TOUR: Tour = {
  id: "voice-pause-2026-11-25",
  title: "Pause a recording",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Stop for a moment, then go on",
      text: "While voice input records, <b>Pause</b> (or P) turns the microphone off and stops the clock; what you said so far is written out meanwhile. <b>Resume</b> goes on in the same recording, and Done puts all of it in the box.",
      action: next,
    },
  ],
};

const VOICE_SILENCE_TOUR: Tour = {
  id: "voice-silence-2026-11-25",
  title: "No words from silence",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Only what you said",
      text: "A part of a recording with almost no sound in it (a tap, a breath) is no longer sent to be transcribed: speech models wrote a whole made-up sentence for one. On a phone the recording bar now fits the screen, Done included.",
      action: next,
    },
  ],
};

const VOICE_DETECTOR_TOUR: Tour = {
  id: "voice-detector-2026-11-26",
  title: "Only speech becomes text",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Sounds are left out",
      text: "Voice input now runs a speech detector over each part before it is transcribed: a cough, a dog, music or a click no longer comes back as a made-up sentence. Settings → App → Voice input → <b>Language</b> can name the languages you speak (Chinese and English mixed, say); text the model hears in another one is left out too.",
      action: next,
    },
  ],
};

const RUNNING_FIRST_TOUR: Tour = {
  id: "running-first-2026-11-27",
  title: "Running chats first",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: "chat-list",
      title: "Running chats on top",
      text: "A chat that is running stays above the chats that are not, in Chats and in Pinned, also while it works for a long time without a new message.",
      action: next,
    },
  ],
};

const SHARP_DIALOGS_TOUR: Tour = {
  id: "sharp-dialogs-2026-11-26",
  title: "Sharp dialogs",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "No more blur",
      text: "A question card opened wide, the keys, and every other window over the app are drawn sharp now. In a window of an odd size they used to sit half a pixel off, and their text came out blurred.",
      action: next,
    },
  ],
};

const HEADING_LINKS_TOUR: Tour = {
  id: "heading-links-2026-11-26",
  title: "Links to a heading",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Links within a text",
      text: "In a Markdown file shown in the Files panel, and in replies, a link to one of its own headings (such as <b>English · 中文 · For AI agents</b> at the top of a guide) now scrolls to that heading instead of doing nothing.",
      action: next,
    },
  ],
};

const NEW_CHAT_LISTED_TOUR: Tour = {
  id: "new-chat-listed-2026-11-26",
  title: "A new chat is listed at once",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Listed as you send",
      text: "A new chat is in the chat list, marked working, as soon as you send its first message, also while it still prepares its reply (it looks up your memories first). Before, it showed only once the reply began, which could take half a minute.",
      action: next,
    },
  ],
};

const BOX_BUTTONS_TOUR: Tour = {
  id: "box-buttons-2026-11-26",
  title: "The message box's buttons",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("voice-input"),
      title: "The microphone beside Send",
      text: "Voice input sits just left of Send now. In the recording bar, the highlighted button at the end sends what you said at once (Ctrl+Enter); the ✓ before it puts the text in the box (Enter).",
      action: next,
    },
    {
      target: null,
      title: "Plan and the keys",
      text: "The Plan button shows only while plan mode is on: {planMode} or the palette turns it on. The keyboard button at the foot of the chat list, beside What's new, lists every key ({shortcuts}).",
      action: next,
    },
  ],
};

/** The app runs omp 19.1.1 (2026-11-26). */
const OMP_19_1_1_TOUR: Tour = {
  id: "omp-19-1-1",
  title: "omp 19.1.1",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 19.1.1",
      text: "Your chats run on omp 19.1.1 now, up from 19.0.0: the app's automatic omp update tested it first, then moved your chats to it while they were paused. Rarely used tools now run as commands inside a bash call, and the bash card shows each one's own card underneath. In the Browser panel, a browser on the app's own computer joins through omp's extension by itself, with no token to paste, and a browser on another computer still comes through the desktop app or omp-app relay there, also once that computer has omp 19.1. omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

/** The app runs omp 19.3.0 (2026-11-30). */
const OMP_19_3_0_TOUR: Tour = {
  id: "omp-19-3-0",
  title: "omp 19.3.0",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 19.3.0",
      text: "Your chats run on omp 19.3.0 now, up from 19.1.1: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

/** The app runs omp 19.4.1 (2026-12-04). */
const OMP_19_4_1_TOUR: Tour = {
  id: "omp-19-4-1",
  title: "omp 19.4.1",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 19.4.1",
      text: "Your chats run on omp 19.4.1 now, up from 19.3.0: the app's automatic omp update tested it first, then moved your chats to it while they were paused. What you may notice: omp's question forms can hold yes/no cards (answer each with its two buttons, or leave it) and Mermaid diagrams (shown as their source), and subagents no longer start their own subagents unless Settings → omp → task.maxRecursionDepth allows it (2 or more, or -1 for no limit). omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

/** The app runs omp 19.4.5 (2026-12-07). */
const OMP_19_4_5_TOUR: Tour = {
  id: "omp-19-4-5",
  title: "omp 19.4.5",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 19.4.5",
      text: "Your chats run on omp 19.4.5 now, up from 19.4.1: the app's automatic omp update tested it first, then moved your chats to it while they were paused. What you may notice: Hide Secrets (Settings → Providers, under Privacy) has three choices: on hides your saved secrets as before (the app's Add a secret turns it on), auto hides only secrets pasted into a message, off hides nothing. A request now names each secret it carries as $$SEC1$$, $$SEC2$$ and so on. /slow on its own switches slow mode; /session info shows whether it is on. Images are made smaller before they are sent unless images.noAutoResize is on. omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

/** The app runs omp 19.4.9 (2026-12-10). */
const OMP_19_4_9_TOUR: Tour = {
  id: "omp-19-4-9",
  title: "omp 19.4.9",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 19.4.9",
      text: "Your chats run on omp 19.4.9 now, up from 19.4.5: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

/** The app runs omp 19.5.1 (2026-12-13). */
const OMP_19_5_1_TOUR: Tour = {
  id: "omp-19-5-1",
  title: "omp 19.5.1",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 19.5.1",
      text: "Your chats run on omp 19.5.1 now, up from 19.4.9: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

/** The app runs omp 19.6.1 (2026-12-16). */
const OMP_19_6_1_TOUR: Tour = {
  id: "omp-19-6-1",
  title: "omp 19.6.1",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 19.6.1",
      text: "Your chats run on omp 19.6.1 now, up from 19.5.1: the app's automatic omp update tested it first, then moved your chats to it while they were paused. What you may notice: a model preset is now the chat's own. Switching to one in Models moves this chat and the chats you start next to it, not your other chats, and No preset goes back to your configured roles. A role you change while a chat is on a preset stays in that chat until you save it as the preset. The thinking menu offers persistent on models that have it, such as GPT-6.3 Astra. omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

/** The app runs omp 19.8.1 (2026-12-19). */
const OMP_19_8_1_TOUR: Tour = {
  id: "omp-19-8-1",
  title: "omp 19.8.1",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 19.8.1",
      text: "Your chats run on omp 19.8.1 now, up from 19.6.1: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

/** The app runs omp 19.8.9 (2026-12-22). */
const OMP_19_8_9_TOUR: Tour = {
  id: "omp-19-8-9",
  title: "omp 19.8.9",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 19.8.9",
      text: "Your chats run on omp 19.8.9 now, up from 19.8.1: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

const SHARES_STAY_TOUR: Tour = {
  id: "shares-stay",
  title: "Shared pages stay open",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Shared pages stay open",
      text: "A page or a service you shared ended with each update of the server. Now it opens again at the same address, and a device signed in to it stays signed in.",
      action: next,
    },
  ],
};

const IPAD_COLUMNS_TOUR: Tour = {
  id: "ipad-columns",
  title: "The iPad app side by side",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The iPad app side by side",
      text: "In a wide window the app has columns: the chat list at the left, one to three chats, and the details of the chat in front at the right. Touch and hold a chat and pick <b>Open beside</b> to put it next to the others. What does not fit after turning the iPad is hidden, not closed.",
      action: next,
    },
  ],
};

const DASHBOARD_SPEED_TOUR: Tour = {
  id: "dashboard-speed",
  title: "The dashboard shows how fast the app feels",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The dashboard shows how fast the app feels",
      text: "At the end of the dashboard, <b>Speed</b> draws a bar for each day or version: long waits, stutters and things that moved by themselves, coloured by whose they were (the network's, the server's, the app's). Click one to see when it was, why, and what the app did around it.",
      action: next,
    },
  ],
};

const MESSAGE_KEPT_TOUR: Tour = {
  id: "message-kept",
  title: "A message is never lost on the way",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "A message is never lost on the way",
      text: "On a poor connection a message says <b>Sending</b> until the server has it. A reload, a crash or a closed app no longer loses it, the chat gets it only once, and one that fails for good says why.",
      action: next,
    },
  ],
};

const MODEL_FIRST_TOUR: Tour = {
  id: "model-first",
  title: "The chat's model stands first",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The chat's model stands first",
      text: "Open the model menu with {model}: the first row is the model this chat uses, and a model's name is never cut any more.",
      action: next,
    },
  ],
};

const IPHONE_STAYS_TOUR: Tour = {
  id: "iphone-stays",
  title: "The iPhone app stays connected",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The iPhone app stays connected",
      text: "Settings → App → <b>Stay connected</b> on the iPhone has Off, 10 min, 30 min and Always. iOS stops an app that is out of sight unless it plays sound, so the app plays silence for that time.",
      action: next,
    },
  ],
};

const PLAN_GOAL_TYPED_TOUR: Tour = {
  id: "plan-goal-typed",
  title: "/plan and /goal in the message box",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "/plan and /goal in the message box",
      text: "Type <b>/plan</b> to have the chat plan first, <b>/goal</b> and what to reach to set a goal, or <b>/guided-goal</b> to have it ask you about the goal first.",
      action: next,
    },
  ],
};

const THREAD_FOR_ANOTHER_CHAT_TOUR: Tour = {
  id: "thread-for-another-chat",
  title: "A chat can open a thread for another",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "A chat can open a thread for another",
      text: "Ask a chat to hand something to another one: it opens a thread there, that chat is told at once, and its updates, questions and result come back to the chat that asked.",
      action: next,
    },
  ],
};

const FORMULA_LATEX_TOUR: Tour = {
  id: "formula-latex",
  title: "The LaTeX of a formula",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The LaTeX of a formula",
      text: "Click a formula in a reply (on the iPhone, tap it) and its LaTeX shows under it, with <b>Copy</b>. A second click hides it.",
      action: next,
    },
  ],
};

const SEARCH_OLDER_TOUR: Tour = {
  id: "search-older",
  title: "Search finds older chats and app settings",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Search finds older chats and app settings",
      text: "The chat list shows your newest chats; the search now looks through all of them. The search in Settings finds the sections of the App page as well, and Enter opens the first.",
      action: next,
    },
  ],
};

const FIGURES_TOUR: Tour = {
  id: "figures",
  title: "Replies draw figures",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Replies draw figures",
      text: "Ask for a diagram, a chart or something to try with sliders, and the reply draws it. A table with numbers gets a chart by itself. Each figure has a button that shows its source.",
      action: next,
    },
  ],
};

const SECRET_REPLACE_TOUR: Tour = {
  id: "secret-replace",
  title: "Replace a saved secret",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Replace a saved secret",
      text: "In Settings → Providers → Secrets, <b>Replace…</b> beside a secret takes its new value, under the same name.",
      action: next,
    },
  ],
};

const BROWSER_READS_ALONG_TOUR: Tour = {
  id: "browser-reads-along",
  title: "The browser panel reads along",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The browser panel reads along",
      text: "In the browser extension's panel, each message carries the text the page shows right now, so you can ask about what you see. On a video, the chat knows where you are in it and can read its transcript.",
      action: next,
    },
  ],
};

const DOWNLOADS_TOUR: Tour = {
  id: "downloads",
  title: "Downloads show how far they are",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Downloads show how far they are",
      text: "A download from the Files panel shows at the window's corner with its progress and <b>Cancel</b>, goes on whatever you look at, and says where the file went.",
      action: next,
    },
  ],
};

const WORKBENCH_PIN_TOUR: Tour = {
  id: "workbench-pin",
  title: "Pin threads, and edit them from the list",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Pin threads, and edit them from the list",
      text: "Point at a thread's row: pin it to the top, rename it, change its kind, or close it. Pinned threads lead the list on every device you use.",
      action: next,
    },
  ],
};

const BRIEFING_TIERS_TOUR: Tour = {
  id: "briefing-tiers",
  title: "A shorter daily briefing",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "A shorter daily briefing",
      text: "The briefing starts with the counts, then <b>Needs you</b>, <b>In progress</b> and <b>Done since yesterday</b>. A thread's title opens it.",
      action: next,
    },
  ],
};

const IPHONE_OVER_THE_AIR_TOUR: Tour = {
  id: "iphone-over-the-air",
  title: "The iPhone app updates itself",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The iPhone app updates itself",
      text: "A banner under the top bar offers an update: <b>Download</b>, then <b>Restart</b>. Settings → App → This app can do it by itself.",
      action: next,
    },
  ],
};

const SETTINGS_PAGES_TOUR: Tour = {
  id: "settings-pages",
  title: "Settings, tidied",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-appearance"),
      title: "What matters first",
      text: "Each page starts with the settings this app uses. Click <b>Appearance</b>.",
      action: { kind: "click" },
    },
    {
      target: part("terminal-fold"),
      title: `Only in ${OMP}'s terminal`,
      text: `What only ${OMP}'s terminal reads is here, at the end of its page. It stood between the others.`,
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Under <b>App</b>, the themes open from <b>Dark themes</b> and <b>Light themes</b>. Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

const OPEN_FOLDER_TOUR: Tour = {
  id: "open-folder",
  title: "Any folder, by clicking",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: FOLDER,
      title: "Your folder",
      text: "Click here: it lists the folders that have chats.",
      action: { kind: "appears", selector: FOLDER_MENU },
    },
    {
      target: part("open-a-folder"),
      title: "Open a folder…",
      text: "This opens any other. Click it.",
      action: { kind: "appears", selector: part("open-folder") },
    },
    {
      target: part("open-folder"),
      title: "Go to it",
      text: "Click a folder to go into it, or type part of its name. A path works too. Open it, or press Esc to stay here.",
      action: { kind: "disappears", selector: part("open-folder") },
    },
  ],
};

const SETTING_ROWS_TOUR: Tour = {
  id: "setting-rows",
  title: "Settings with rows",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-interaction"),
      title: "Interaction",
      text: "What a tool may do without asking is under <b>Interaction</b>. Click it.",
      action: { kind: "click" },
    },
    {
      target: part("setting-rows"),
      title: "A row for each tool",
      text: "<b>Add</b> takes a tool's name and whether it is allowed, asks, or is blocked. <b>Save</b> keeps the rows. You typed this as code before.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "The models to go on with when one fails, under <b>Model</b>, are rows too. Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

const SIGN_IN_HERE_TOUR: Tour = {
  id: "sign-in-here",
  title: "Sign in here",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-providers"),
      title: "Providers",
      text: "Sign-in is at the top of <b>Providers</b>. Open it.",
      action: { kind: "appears", selector: part("provider-sign-in") },
    },
    {
      target: part("provider-sign-in"),
      title: "Sign in here",
      text: "After <b>Sign in</b>, Claude, ChatGPT and others have <b>Sign in here</b>: their page opens live in the app, from the app's own browser, on any device. Type and paste into it; it closes once you are signed in. A chat that is signed out has <b>Sign in</b> in it, and goes on by itself after.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

const IPHONE_APP_PAGES_TOUR: Tour = {
  id: "iphone-app-pages",
  title: "The iPhone's Settings → App, a page for each part",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The iPhone's Settings → App, a page for each part",
      text: "On the iPhone and the iPad, Settings → <b>App</b> is a short list: Look, Voice input, Notifications, Devices and the rest each open on a page of their own. The search in Settings goes straight to one.",
      action: next,
    },
  ],
};

const SIGN_IN_ENDS_TOUR: Tour = {
  id: "sign-in-ends",
  title: "Before a sign-in ends",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-providers"),
      title: "Providers",
      text: "Your sign-ins are at the top of <b>Providers</b>. Open it.",
      action: { kind: "appears", selector: part("provider-sign-in") },
    },
    {
      target: part("provider-sign-in"),
      title: "Until when",
      text: "A provider that says how long a sign-in lasts (Claude: about a month) has <b>Signed in until</b> under its name, over this. Three days before, and once more the day before, its chats have <b>Sign in again</b> over their message box, and your devices with notifications on get one. <b>Later</b> puts it off.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "If it ended",
      text: "Sign in from any one chat: every other one that stopped for it goes on by itself some seconds later. Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

const LONG_PASTE_TOUR: Tour = {
  id: "long-paste",
  title: "A very long paste goes as a file",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "A very long paste goes as a file",
      text: "Text of more than 50,000 characters pasted into a message box, such as a long log, becomes the file <b>pasted-text.txt</b>. The chat reads it from there, and the box stays free for your message.",
      action: next,
    },
  ],
};

const THREAD_BOX_TOUR: Tour = {
  id: "thread-box",
  title: "Files, photos and voice in threads",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Files, photos and voice in threads",
      text: "Paste or drop a file or a picture into the box of a thread, speak with the mic, or add a secret, as in a chat. A file goes to the chat that gets the message.",
      action: next,
    },
  ],
};

const THREAD_TIMES_TOUR: Tour = {
  id: "thread-times",
  title: "A thread says when its work is there",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "A thread says when its work is there",
      text: "When a chat gives a time for its work, the thread shows it in its row and at its head, with the time first promised beside one that moved. The chat is asked where it stands once the time has passed.",
      action: next,
    },
  ],
};

const LEFT_QUESTIONS_TOUR: Tour = {
  id: "left-questions",
  title: "Old questions no longer count",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Old questions no longer count",
      text: "A question stops counting as waiting on you once nothing happened in its thread and its chat for three days. It stays in its thread, can still be answered, and counts again as soon as the work goes on.",
      action: next,
    },
  ],
};

const RUNNING_AGENTS_TOUR: Tour = {
  id: "running-agents",
  title: "The agents that run stand first",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The agents that run stand first",
      text: "In a chat's list of agents, those that run are at the top, the one started last first. The ones that ended follow under them.",
      action: next,
    },
  ],
};

const DEVICE_VERSIONS_TOUR: Tour = {
  id: "device-versions",
  title: `Which ${brand.name} each device runs`,
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: `Which ${brand.name} each device runs`,
      text: "Settings → App → <b>Devices</b> says which version each of your devices runs, and what brings the newest one there: a reload, a restart of the app or its update.",
      action: next,
    },
  ],
};

const IPHONE_MORE_TOUR: Tour = {
  id: "iphone-more",
  title: "More in the iPhone and iPad app",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "More in the iPhone and iPad app",
      text: "Share an HTML file as a page, open the statistics, play a recording made on any of your devices, and find the app's own places from the chat list's search. On an iPad a file opens beside your chats.",
      action: next,
    },
  ],
};

const ONE_QUESTION_TOUR: Tour = {
  id: "one-question",
  title: "One question at a time on the iPhone",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "One question at a time on the iPhone",
      text: "In the iPhone app's dashboard, <b>Answer … questions</b> shows everything your chats ask you, one question over the whole screen: a tap answers it and brings the next, and for five seconds you can take it back.",
      action: next,
    },
  ],
};

const SHARED_THREADS_TOUR: Tour = {
  id: "shared-threads",
  title: "Two chats in one thread",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Two chats in one thread",
      text: "At the head of a thread in Workbench, <b>Share</b> adds another chat. Both then work in it and hear what the other and you write there, and it stands in the Workbench of both.",
      action: next,
    },
  ],
};

const HELD_TOGETHER_TOUR: Tour = {
  id: "held-together-2026-12-25",
  title: "Held chats go on together",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("dashboard-button"),
      title: "The chats your rules hold",
      text: "The dashboard lists them. Open it with {dashboard}.",
      action: { kind: "appears", selector: DASHBOARD },
    },
    {
      target: `${DASHBOARD} [aria-label="Held chats"]`,
      title: "Held chats",
      text: "Each says why it waits and until when. When the usage window resets they all go on in the same moment. <b>Continue now</b> lets one go before that; <b>Skip</b> leaves it paused for you.",
      action: next,
    },
  ],
};

/** The app runs omp 19.8.14 (2026-12-25). */
const OMP_19_8_14_TOUR: Tour = {
  id: "omp-19-8-14",
  title: "omp 19.8.14",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 19.8.14",
      text: "Your chats run on omp 19.8.14 now, up from 19.8.9: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

/** Each question says what it needs of the person (2026-12-25). */
const QUESTION_TYPES_TOUR: Tour = {
  id: "question-types",
  title: "Questions sorted by what they need of you",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("dashboard-button"),
      title: "What waits for you",
      text: "The number counts what you can answer. What you have to do yourself first is not in it. Open the dashboard with {dashboard}.",
      action: { kind: "appears", selector: DASHBOARD },
    },
    {
      target: `${DASHBOARD} [aria-label="Questions in threads"]`,
      title: "Decide, Tell, Do yourself",
      text: "Every question your chats ask, by what it needs: a choice, something only you know, or something you have to do first. Click one to open it in its thread; click its label to say that it needs something else. The iPhone asks the first two one by one and keeps the third in a list of its own.",
      action: next,
    },
  ],
};

/** A new device scans a code, with nothing to type (2026-12-27). */
const SCAN_A_CODE_TOUR: Tour = {
  id: "scan-a-code",
  title: "Pair by scanning",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The devices are under <b>App</b>. Click it.",
      action: { kind: "click" },
    },
    {
      target: part("pair-new-device"),
      title: "A code to scan",
      text: "This shows a code. Scan it with the new device: nothing to type there. The device's name and six digits then stand in the code's place, and <b>Allow</b> lets it in. A scan alone lets nobody in, and the code changes every two minutes.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** Whose word counts, and what needs the person's yes (2026-12-29). */
const YOUR_YES_TOUR: Tour = {
  id: "your-yes",
  title: "What needs your yes",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The list is under <b>App</b>. Click it.",
      action: { kind: "click" },
    },
    {
      target: part("your-yes"),
      title: "What needs your yes",
      text: "What chats and agents ask you about before they do it, one a line. Take lines off or write your own. Every chat is told the list as it starts, and that only your own word counts: what another chat says you want is no permission.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** One thing in the middle of the window at a time, and the way back and forward (2026-12-29). */
const ONE_CHAT_TOUR: Tour = {
  id: "one-chat-at-a-time",
  title: "One chat at a time",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: CHAT_LIST,
      title: "Click a chat to show it",
      text: "It takes the middle of the window. The one you leave goes on working, and is as you left it when you come back. Workspaces, tabs and split windows are gone.",
      action: next,
    },
    {
      target: null,
      title: "Back and forward",
      text: "{back} and {forward} go through the chats and pages you looked at, as your browser's own buttons and the ones at the side of a mouse do.",
      action: next,
      notOnPhone: true,
    },
    {
      target: null,
      title: "Back",
      text: "Your browser's Back, or a swipe from the edge of the screen, goes from a chat to the list, and on to what you looked at before.",
      action: next,
      phoneOnly: true,
    },
    {
      target: NEW_CHAT_BUTTON,
      title: "New chat",
      text: "<b>＋</b>, or {newChat}. There is one new chat until you send in it: what you wrote and did not send is still in it.",
      action: next,
      notOnPhone: true,
    },
  ],
};

/** Questions that go ahead by themselves (2026-12-30). */
const QUESTION_CLOCKS_TOUR: Tour = {
  id: "question-clocks",
  title: "Questions that go ahead",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("dashboard-button"),
      title: "What waits for you",
      text: "Open the dashboard with {dashboard}.",
      action: { kind: "appears", selector: DASHBOARD },
    },
    {
      target: `${DASHBOARD} [aria-label="Questions in threads"]`,
      title: "Small ones need not hold up the work",
      text: "A choice that can be taken back may have a time: when it goes ahead, and with what. These stand after those that wait for you. In its thread it says how to take it back, and <b>Wait for me</b> keeps it until you answer.",
      action: next,
    },
  ],
};

/** The programs that go on after a chat's turn (2026-12-30). */
const WATCHES_TOUR: Tour = {
  id: "watches",
  title: "Watches",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "The app's own page",
      text: "Click <b>App</b>.",
      action: { kind: "click" },
    },
    {
      target: part("watches"),
      title: "What your chats look after",
      text: "A chat can leave a program running that looks after something: a page that should stay up, a certificate that is about to end. It goes on after the chat's turn and after a restart, and tells its thread when there is something. Here you see each one, and stop it.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** Office files, tables, notebooks and archives are shown in the Files panel (2026-12-27). */
const FILE_PREVIEWS_TOUR: Tour = {
  id: "file-previews",
  title: "More files to look at",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Files",
      text: "Click <b>Files</b> on this rail: the side panel opens on the chat folder's files.",
      action: { kind: "appears", selector: FILES_PANEL },
      notOnPhone: true,
    },
    {
      target: FILES_PANEL,
      title: "Click one to see it",
      text: "Word, PowerPoint and Excel files show their pages, a workbook one sheet at a time (the app's computer needs LibreOffice for them). A CSV file is a table: click a column to sort by it. A notebook shows its cells with their results, and a ZIP or TAR what is inside. A file you sent with a message opens from its name there. <b>Download</b> gives the file itself.",
      action: next,
      notOnPhone: true,
    },
    {
      target: null,
      title: "More files to look at",
      text: "Under <b>Details</b> → <b>Files</b>, tap a file to see it: Word, PowerPoint and Excel files show their pages, a CSV file is a table, a notebook shows its cells with their results, and a ZIP or TAR what is inside. A file you sent with a message opens from its name there.",
      action: next,
      phoneOnly: true,
    },
  ],
};

/** The questions that wait, one at a time, in a browser and from each chat (2026-12-29). */
const QUESTION_ROUND_TOUR: Tour = {
  id: "question-round",
  title: "Questions one at a time",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "What a chat asks you",
      text: "When a chat has questions for you, their number stands in amber above its box. Click it, and they come one at a time.",
      action: next,
    },
    {
      target: null,
      title: "Pick an answer, then press Next",
      text: "Click an answer, or press <b>1</b> to <b>9</b>: it is marked, and you can still pick another. <b>Next</b> or Enter gives it, and for five seconds <b>Take back</b> undoes that. <b>At the end</b> leaves a question for later in the round, <b>Remind me</b> for another day. The thread's name over the question opens its thread.",
      action: next,
    },
    {
      target: part("dashboard-button"),
      title: "Every chat's at once",
      text: "At the top of the dashboard ({dashboard}) the same number asks what all your chats want to know.",
      action: next,
      notOnPhone: true,
    },
    {
      target: null,
      title: "Every chat's at once",
      text: "Open <b>Dashboard</b> from the chat list: at its top the same number asks what all your chats want to know.",
      action: next,
      phoneOnly: true,
    },
  ],
};

/** A persistent agent is a chat (2026-12-30). */
const PERSISTENT_AGENTS_TOUR: Tour = {
  id: "persistent-agents",
  title: "Persistent agents",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: NEW_CHAT_BUTTON,
      title: "Begin one",
      text: "Press <b>＋</b> for a new chat.",
      action: { kind: "appears", selector: part("new-chat-kind") },
    },
    {
      target: part("new-chat-kind"),
      title: "A chat, or a persistent agent",
      text: "Choose <b>Persistent agent</b> for work that goes on for weeks: a project you build, your applications, the machines at home. It is a chat like any other, with its one conversation.",
      action: next,
    },
    {
      target: `${CHAT_LIST} section[aria-label="Agents"]`,
      title: "Where they stand",
      text: "Persistent agents stand under <b>Agents</b>, whatever their folder. A chat you have goes there with <b>Move to Agents</b> in its menu, and back with <b>Move to Chats</b>. A chat can switch itself too, and says so.",
      action: next,
    },
    {
      target: null,
      title: "What is different",
      text: "Left alone for most of an hour, one with a long conversation is summarised, its last messages kept word for word: your next message is then not paid for with all of it read again. News from other chats waits for that message.",
      action: next,
    },
  ],
};

/** One message to all agents and chats (2026-12-30). */
const TO_ALL_TOUR: Tour = {
  id: "message-to-all",
  title: "A message to all",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("to-all"),
      title: "Tell everyone at once",
      text: "The megaphone sends one message to all your agents, all your chats or both. It wakes nobody: a chat at work reads it at its next step, the others with their next turn.",
      action: next,
    },
    {
      target: null,
      title: "How long it counts",
      text: "Two days, unless you choose otherwise. Under the box you see who has read each one, and <b>Take back</b> keeps it from everybody who has not. A persistent agent sends one only if you allow it in its menu.",
      action: next,
    },
  ],
};

/** Set times at which a chat gets to work by itself (2026-12-31). */
const WAKE_UPS_TOUR: Tour = {
  id: "wake-ups",
  title: "Wake-ups",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Say when",
      text: "Tell a chat when it is to get to work by itself: “every day at 9:00, look for new papers”. It sets that time, and from then on starts by itself, also while no app is open.",
      action: next,
    },
    {
      target: null,
      title: "See and change them",
      text: "<b>Wake-ups…</b> in a chat's menu has its times, each with a switch, and adds one. <b>Settings → App → Wake-ups</b> lists those of all your chats.",
      action: next,
    },
  ],
};

const HELPERS_TOUR: Tour = {
  id: "helpers-in-the-list",
  title: "A chat's subagents",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: CHAT_LIST,
      title: "Subagents stand under their chat",
      text: "A chat that had subagents at work in the last day says how many: “3 subagents, 2 working”. The arrow at the end of its row shows them, each with what it does and for how long.",
      action: next,
    },
    {
      target: MIDDLE,
      centred: true,
      title: "Open one like a chat",
      text: "A click shows what it was told and what it does as it does it, with <b>Stop</b> while it works. Its chat's name at the top leads back.",
      action: next,
    },
    {
      target: MIDDLE,
      centred: true,
      title: "Write to it",
      text: "The box at the bottom goes to that subagent alone. One that has finished wakes up with your message and goes on.",
      action: next,
    },
    {
      target: CHAT_LIST,
      title: "Names that last",
      text: "A new chat is named after what it is about, not after its first task. One you still use a day later gets a name for all you use it for, once, and keeps it. <b>Rename</b> in its menu gives it your own.",
      action: next,
    },
  ],
};

/** What the app cannot do yet is asked for by the chats, and built after the person's yes (2027-01-02). */
const REQUESTS_TOUR: Tour = {
  id: "feature-requests",
  title: "Ask for a missing feature",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Ask any chat for it",
      text: "A chat looks in the app's guide. What the app cannot do yet it asks of the agent that builds the app, in a thread, with what you want in your own words.",
      action: next,
    },
    {
      target: null,
      title: "Nothing is built before your yes",
      text: "The plan comes in that thread as a question: <b>Build it</b>, <b>Change it</b> or <b>Don't build it</b>. Until you said yes the thread takes no steps and no commits, and under its title it says how the plan stands. Once it is built, the chat you asked goes on with what you wanted.",
      action: next,
    },
    {
      target: CHAT_LIST,
      title: "Which agent takes them",
      text: "<b>Takes feature requests</b> in the menu of a persistent agent makes it that one. One agent takes them; without it, a chat only tells you that the app cannot do it.",
      action: next,
    },
  ],
};

/** The iPhone shows tables, notebooks, JSON, archives, web pages and SVG as what they are; the browser folds (2027-01-02). */
const IPHONE_FILES_TOUR: Tour = {
  id: "iphone-files",
  title: "More files on the iPhone",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "More files on the iPhone",
      text: "In the iPhone and iPad app, a file under <b>Details</b> → <b>Files</b> opens as what it is: a CSV file as a table (tap a column's name to sort by it, a row to see all of it), a notebook with its results, a ZIP or TAR with what is inside, a web page and an SVG as you would see them, and JSON as lines that fold with a tap. <b>Source</b> shows the text.",
      action: next,
    },
    {
      target: null,
      title: "The files of a message",
      text: "A file that you sent with a message opens with a tap on its name under the message.",
      action: next,
    },
    {
      target: null,
      title: "In the browser",
      text: "There the <b>Files</b> panel folds JSON, web pages and code too, with the arrows beside the line numbers, and shows a photo as an iPhone takes it (HEIC).",
      action: next,
    },
  ],
};

const NAMED_CHATS_TOUR: Tour = {
  id: "named-chats-2027-01-02",
  title: "Name another chat with @",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Name a chat",
      text: "Type <b>@</b> and a part of another chat's name. Your agents stand first, then the chats it fits, then the folder's files.",
      action: { kind: "appears", selector: MENU },
    },
    {
      target: MESSAGE_BOX,
      title: "What it is for",
      text: "The chat you write to is told which one you mean. It can read that chat, and hands it what your words want from it, in a thread whose answer comes back. In your message, a click on the name opens the chat.",
      action: next,
    },
  ],
};

/** The app runs omp 19.9.1. */
const OMP_19_9_1_TOUR: Tour = {
  id: "omp-19-9-1",
  title: "omp 19.9.1",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "omp 19.9.1",
      text: "Your chats run on omp 19.9.1 now, up from 19.8.14. After <b>/reload</b> a changed skill, rule or extension works in the chat at once, and the pictures, sounds and films a chat makes with code open from the card that made them. omp's own notes on what changed are in its changelog.",
      action: next,
    },
  ],
};

/** A new chat on another program than omp, which has a sign-in of its own (2027-01-10). */
const CHATS_ON_PI_TOUR: Tour = {
  id: "chats-on-pi",
  title: "Chats on pi",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: NEW_CHAT_BUTTON,
      title: "A new chat",
      text: "Press <b>＋</b> for a new chat.",
      action: { kind: "appears", selector: part("runs-on") },
    },
    {
      target: part("runs-on"),
      title: "What it runs on",
      text: `${OMP}, as all your chats so far, or <b>pi</b>, a second agent program that comes with the app. What you have typed stays in the box. A chat stays on the program it began with, and both stand in the same list.`,
      action: next,
    },
    {
      target: null,
      title: "Sign in once",
      text: `pi has sign-ins of its own, apart from ${OMP}'s: in the settings under <b>Providers</b>, at <b>Sign-in for pi</b>. A chat that needs one says so, and its <b>Sign in</b> leads there.`,
      action: next,
    },
    {
      target: null,
      title: "What it has",
      text: `Your instructions, skills, memory, secrets and MCP servers, Workbench, jobs and subagents, as a chat on ${OMP} has them. It has no plan mode, no goals and no roles, and the app leaves those out. To begin every new chat on pi, choose it in the settings at <b>New chats run on</b>.`,
      action: next,
    },
    {
      target: null,
      title: "A chat you have",
      text: "It stays on its program. <b>Go on in pi…</b> in its menu begins a new chat there that has a summary of it and its last messages. The first one stays as it is.",
      action: next,
    },
  ],
};

/**
 * Every update that brought tours, newest first: the What's new list, and the card offers what came since the reader
 * last looked. Each update that changes the app adds itself at the top, with its tour.
 */
export const UPDATES: readonly Update[] = [
  {
    id: "2027-01-10-chats-on-pi",
    when: "2026-12-31T20:50:00Z",
    summary:
      "A chat can run on pi, a second agent program that comes with the app, beside your chats on omp: choose it at Runs on, above the message box of a new chat. It knows your instructions, skills, memory, secrets and MCP servers, and has sign-ins of its own, in the settings under Providers. Go on in pi, in a chat's menu, begins one that takes up what that chat was about.",
    tours: [CHATS_ON_PI_TOUR],
  },
  {
    id: "2027-01-05-omp-19-9-1",
    when: "2026-12-31T20:45:00Z",
    summary:
      "Your chats run on omp 19.9.1 now, up from 19.8.14. After /reload a changed skill, rule or extension works in the chat at once, and the pictures, sounds and films a chat makes with code open from the card that made them. omp's own notes on what changed are in its changelog.",
    tours: [OMP_19_9_1_TOUR],
  },
  {
    id: "2027-01-02-named-chats",
    when: "2026-12-30T22:50:00Z",
    summary:
      "Name another chat in a message: type @ and a part of its name, your agents first. The chat you write to is told which one you mean, can read it, and hands it what you want from it. Also in Workbench's threads, and on the iPhone. And where an agent writes a thread's id, you see the thread's name.",
    tours: [NAMED_CHATS_TOUR],
  },
  {
    id: "2027-01-02-feature-requests",
    when: "2026-12-30T22:45:00Z",
    summary:
      "Ask any chat for something the app cannot do yet: it asks the agent that builds the app, in a thread, and goes on with what you wanted once it is there. Nothing is built before your yes: the plan comes as a question, and the thread says under its title how it stands. The agent they go to is the one with Takes feature requests in its menu switched on. And an agent starts threads with other persistent agents, and with any other chat only after you named that one to it with @: it wakes none you left long ago.",
    tours: [REQUESTS_TOUR],
  },
  {
    id: "2027-01-02-iphone-files",
    when: "2026-12-30T22:25:00Z",
    summary:
      "The iPhone app shows more kinds of files as what they are: CSV as a table you can sort, notebooks with their results, what is inside a ZIP or TAR, web pages, SVG, OpenDocument, and JSON that folds. In the browser, JSON and code fold too, and photos as an iPhone takes them (HEIC) show.",
    tours: [IPHONE_FILES_TOUR],
  },
  {
    id: "2027-01-02-helpers-in-the-list",
    when: "2026-12-30T22:20:00Z",
    summary:
      "A chat's subagents stand under it in the chat list: how many there are and how many work, and with the arrow each one, with what it does. Open one like a chat: read along, write to it, stop it, or wake a finished one with a message. And a chat is named after what it is about, and keeps its name while the work in it changes.",
    tours: [HELPERS_TOUR],
  },
  {
    id: "2026-12-31-wake-ups",
    when: "2026-12-30T22:15:00Z",
    summary:
      "A chat can get to work by itself at set times, every day or on some: tell it when, or choose Wake-ups… in its menu. It starts also while no app is open, and a time that passed while the server was off comes once afterwards. Settings → App → Wake-ups lists those of all your chats.",
    tours: [WAKE_UPS_TOUR],
  },
  {
    id: "2026-12-30-persistent-agents",
    when: "2026-12-29T17:08:00Z",
    summary:
      "Persistent agents are chats now: choose Persistent agent above the message box of a new chat, or Move to Agents in the menu of one you have. They stand under Agents, whatever their folder. The form that made an agent of its own is gone; agents made with it before stay as they are.",
    tours: [PERSISTENT_AGENTS_TOUR],
  },
  {
    id: "2026-12-30-message-to-all",
    when: "2026-12-29T17:07:00Z",
    summary:
      "One message to all your agents, all your chats or both: the megaphone in the chat list. It wakes nobody, says until when it counts, shows who has read it, and can be taken back.",
    tours: [TO_ALL_TOUR],
  },
  {
    id: "2026-12-29-question-round",
    when: "2026-12-28T16:49:00Z",
    summary:
      "Go through a chat's questions one at a time, from the chat: the amber number above its message box, or the button on top of its Workbench. Pick an answer, then press Next: on the iPhone too, a tap alone no longer sends it. The dashboard does it for every chat, in the browser now as well.",
    tours: [QUESTION_ROUND_TOUR],
  },
  {
    id: "2026-12-27-file-previews",
    when: "2026-12-28T16:48:00Z",
    summary:
      "In the browser and the desktop window, the Files panel shows more kinds of files: Word, PowerPoint and Excel files as pages, CSV files as tables you can sort, Jupyter notebooks with their results, and what is inside a ZIP or TAR.",
    tours: [FILE_PREVIEWS_TOUR],
  },
  {
    id: "2026-12-30-watches",
    when: "2026-12-28T16:47:00Z",
    summary:
      "Watches: when a chat leaves something running that looks after a page, a certificate or a download, it goes on after the chat's turn and after a restart, and tells its thread. Settings → App → Watches lists them all, each with Stop.",
    tours: [WATCHES_TOUR],
  },
  {
    id: "2026-12-30-question-clocks",
    when: "2026-12-28T16:46:00Z",
    summary:
      "A small question that can be taken back need not hold up the work: its chat may give it a time, and goes ahead with what it recommends if you say nothing until then. Wait for me keeps it until you answer.",
    tours: [QUESTION_CLOCKS_TOUR],
  },
  {
    id: "2026-12-29-your-yes",
    when: "2026-12-28T16:45:00Z",
    summary:
      "Whose word counts: a chat that passes on what you said shows your own words on a card, looked up by the app, and a press goes to where you said them. What needs your yes, in Settings → App, lists what chats and agents ask you about first; only you can change it.",
    tours: [YOUR_YES_TOUR],
  },
  {
    id: "2026-12-29-one-chat-at-a-time",
    when: "2026-12-27T19:12:00Z",
    summary:
      "One chat at a time: workspaces, tabs and split windows are gone. The middle of the window shows one thing, and Back and Forward go through what you looked at before. New chats you wrote in and did not send come up in New chat, one after the other.",
    tours: [ONE_CHAT_TOUR],
  },
  {
    id: "2026-12-27-scan-a-code",
    when: "2026-12-26T18:56:00Z",
    summary:
      "Pair a new device by scanning a code, with nothing to type: Settings → App → Devices → Pair a new device. The screen that shows the code then asks you to allow the device. A device that asks without a code also says where it asks from.",
    tours: [SCAN_A_CODE_TOUR],
  },
  {
    id: "2026-12-25-question-types",
    when: "2026-12-25T19:50:00Z",
    summary:
      "Every question your chats ask says what it needs of you: Decide, Tell or Do yourself. What you have to do yourself is no longer counted, nor asked one by one on the iPhone; it has a list of its own.",
    tours: [QUESTION_TYPES_TOUR],
  },
  {
    id: "2026-12-25-omp-19-8-14",
    when: "2026-12-25T14:21:41Z",
    summary:
      "Your chats run on omp 19.8.14 now, up from 19.8.9: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
    tours: [OMP_19_8_14_TOUR],
  },
  {
    id: "2026-12-25-held-together",
    when: "2026-12-25T08:15:00Z",
    summary:
      "When a usage window resets, all the chats your rules held go on in the same moment, not one every three minutes.",
    tours: [HELD_TOGETHER_TOUR],
  },
  {
    id: "2026-12-25-iphone-app-pages",
    when: "2026-12-25T03:00:00Z",
    summary:
      "On the iPhone, Settings → App is a short list, and each part of it opens on a page of its own.",
    tours: [IPHONE_APP_PAGES_TOUR],
  },
  {
    id: "2026-12-25-sign-in-ends",
    when: "2026-12-25T00:10:00Z",
    summary:
      "Sign in once, and every chat that stopped for it goes on by itself. Three days before a sign-in ends its chats say so, and Settings → Providers says until when you are signed in.",
    tours: [SIGN_IN_ENDS_TOUR],
  },
  {
    id: "2026-12-25-setting-rows",
    when: "2026-12-24T23:30:00Z",
    summary:
      "Settings you had to type as code have rows now: what a tool may do, the models to go on with when one fails, an agent's model.",
    tours: [SETTING_ROWS_TOUR],
  },
  {
    id: "2026-12-25-open-folder",
    when: "2026-12-24T23:29:00Z",
    summary: "Open a folder shows the folders to click through, on the web and on the phone.",
    tours: [OPEN_FOLDER_TOUR],
  },
  {
    id: "2026-12-25-sign-in",
    when: "2026-12-24T23:05:00Z",
    summary:
      "Signed out of Claude? The chat still opens and has Sign in, and the sign-in page opens live in the app, on any device: nothing to copy back.",
    tours: [SIGN_IN_HERE_TOUR],
  },
  {
    id: "2026-12-25-settings",
    when: "2026-12-24T22:26:00Z",
    summary:
      "Settings start with what this app uses: what only omp's terminal reads, and the themes, open when you want them.",
    tours: [SETTINGS_PAGES_TOUR],
  },
  {
    id: "2026-12-24-long-paste",
    when: "2026-12-24T17:40:00Z",
    summary: "Text of more than 50,000 characters pasted into a message box goes as a file.",
    tours: [LONG_PASTE_TOUR],
  },
  {
    id: "2026-12-24-one-question",
    when: "2026-12-24T17:38:00Z",
    summary: "The iPhone app asks you everything that waits on you one question at a time.",
    tours: [ONE_QUESTION_TOUR],
  },
  {
    id: "2026-12-24-shared-threads",
    when: "2026-12-24T17:37:00Z",
    summary: "Two chats can work in one Workbench thread: share it with another chat at its head.",
    tours: [SHARED_THREADS_TOUR],
  },
  {
    id: "2026-12-24-thread-box",
    when: "2026-12-24T17:36:00Z",
    summary:
      "The message box in a thread, and at the foot of Workbench, works like a chat's: files, pictures, secrets and your voice.",
    tours: [THREAD_BOX_TOUR],
  },
  {
    id: "2026-12-24-thread-times",
    when: "2026-12-24T17:35:00Z",
    summary: "Workbench threads show when their work will be there, as their chat said.",
    tours: [THREAD_TIMES_TOUR],
  },
  {
    id: "2026-12-24-left-questions",
    when: "2026-12-24T17:34:00Z",
    summary:
      "A question left for three days no longer counts as waiting on you; you can still answer it.",
    tours: [LEFT_QUESTIONS_TOUR],
  },
  {
    id: "2026-12-24-running-agents",
    when: "2026-12-24T17:33:00Z",
    summary: "The agents list shows the running ones on top.",
    tours: [RUNNING_AGENTS_TOUR],
  },
  {
    id: "2026-12-24-device-versions",
    when: "2026-12-24T17:32:00Z",
    summary: "The list of your devices says which version of the app each one runs.",
    tours: [DEVICE_VERSIONS_TOUR],
  },
  {
    id: "2026-12-24-iphone-more",
    when: "2026-12-24T17:31:00Z",
    summary:
      "The iPhone app shares pages, opens omp's statistics and plays your recordings; on an iPad files open beside the chats.",
    tours: [IPHONE_MORE_TOUR],
  },
  {
    id: "2026-12-23-shares-stay",
    when: "2026-12-23T14:54:33Z",
    summary:
      "Pages and services you shared stay open, at the same address, when the server is updated.",
    tours: [SHARES_STAY_TOUR],
  },
  {
    id: "2026-12-23-ipad-columns",
    when: "2026-12-23T07:47:02Z",
    summary:
      "On an iPad, the iPhone app shows the chat list, up to three chats and a chat's details side by side.",
    tours: [IPAD_COLUMNS_TOUR],
  },
  {
    id: "2026-12-22-dashboard-speed",
    when: "2026-12-22T22:19:27Z",
    summary:
      "The dashboard has a Speed part: the slow moments you could notice for each minute you used the app, by day and by version.",
    tours: [DASHBOARD_SPEED_TOUR],
  },
  {
    id: "2026-12-22-message-kept",
    when: "2026-12-22T17:06:26Z",
    summary:
      "A message shows in the chat as soon as you send it, and is kept on your device until the server has it.",
    tours: [MESSAGE_KEPT_TOUR],
  },
  {
    id: "2026-12-22-model-first",
    when: "2026-12-22T13:51:54Z",
    summary: "The model menu starts with the model the chat uses, by its full name.",
    tours: [MODEL_FIRST_TOUR],
  },
  {
    id: "2026-12-22-iphone-stays",
    when: "2026-12-22T12:41:54Z",
    summary:
      "The iPhone app stays connected for 10 minutes after you leave it, so your chats are current when you come back.",
    tours: [IPHONE_STAYS_TOUR],
  },
  {
    id: "2026-12-22-plan-goal-typed",
    when: "2026-12-22T08:48:55Z",
    summary: "/plan, /goal and /guided-goal work when you type them in the message box.",
    tours: [PLAN_GOAL_TYPED_TOUR],
  },
  {
    id: "2026-12-22-omp-19-8-9",
    when: "2026-12-22T05:58:35Z",
    summary:
      "Your chats run on omp 19.8.9 now, up from 19.8.1: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
    tours: [OMP_19_8_9_TOUR],
  },
  {
    id: "2026-12-19-omp-19-8-1",
    when: "2026-12-19T13:23:35Z",
    summary:
      "Your chats run on omp 19.8.1 now, up from 19.6.1: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
    tours: [OMP_19_8_1_TOUR],
  },
  {
    id: "2026-12-19-thread-for-another-chat",
    when: "2026-12-19T07:08:29Z",
    summary:
      "A chat's agent can open a Workbench thread for another chat, which takes the work and reports back.",
    tours: [THREAD_FOR_ANOTHER_CHAT_TOUR],
  },
  {
    id: "2026-12-16-omp-19-6-1",
    when: "2026-12-16T07:02:39Z",
    summary:
      "Your chats run on omp 19.6.1 now, up from 19.5.1: the app's automatic omp update tested it first, then moved your chats to it while they were paused. What you may notice: a model preset is now the chat's own. Switching to one in Models moves this chat and the chats you start next to it, not your other chats, and No preset goes back to your configured roles. A role you change while a chat is on a preset stays in that chat until you save it as the preset. The thinking menu offers persistent on models that have it, such as GPT-6.3 Astra. omp's own notes on what changed are in its changelog.",
    tours: [OMP_19_6_1_TOUR],
  },
  {
    id: "2026-12-13-omp-19-5-1",
    when: "2026-12-13T08:47:22Z",
    summary:
      "Your chats run on omp 19.5.1 now, up from 19.4.9: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
    tours: [OMP_19_5_1_TOUR],
  },
  {
    id: "2026-12-12-formula-latex",
    when: "2026-12-12T17:40:27Z",
    summary: "A click on a formula shows its LaTeX, with Copy.",
    tours: [FORMULA_LATEX_TOUR],
  },
  {
    id: "2026-12-11-search-older",
    when: "2026-12-11T03:58:39Z",
    summary:
      "Searching chats by title finds older ones too, and the settings' search finds the app's own settings.",
    tours: [SEARCH_OLDER_TOUR],
  },
  {
    id: "2026-12-10-omp-19-4-9",
    when: "2026-12-10T06:41:19Z",
    summary:
      "Your chats run on omp 19.4.9 now, up from 19.4.5: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
    tours: [OMP_19_4_9_TOUR],
  },
  {
    id: "2026-12-08-figures",
    when: "2026-12-08T21:32:20Z",
    summary:
      "Replies can draw: diagrams, drawings, charts under tables, cards to try and small pages that move or turn in 3D.",
    tours: [FIGURES_TOUR],
  },
  {
    id: "2026-12-08-secret-replace",
    when: "2026-12-08T21:31:43Z",
    summary: "A saved secret's value can be replaced in place.",
    tours: [SECRET_REPLACE_TOUR],
  },
  {
    id: "2026-12-07-omp-19-4-5",
    when: "2026-12-07T07:35:38Z",
    summary:
      "Your chats run on omp 19.4.5 now, up from 19.4.1: the app's automatic omp update tested it first, then moved your chats to it while they were paused. What you may notice: Hide Secrets (Settings → Providers, under Privacy) has three choices: on hides your saved secrets as before (the app's Add a secret turns it on), auto hides only secrets pasted into a message, off hides nothing. A request now names each secret it carries as $$SEC1$$, $$SEC2$$ and so on. /slow on its own switches slow mode; /session info shows whether it is on. Images are made smaller before they are sent unless images.noAutoResize is on. omp's own notes on what changed are in its changelog.",
    tours: [OMP_19_4_5_TOUR],
  },
  {
    id: "2026-12-05-browser-reads-along",
    when: "2026-12-05T01:34:06Z",
    summary:
      "In a browser's side panel, a chat sees the text on your screen, and can read a video's transcript.",
    tours: [BROWSER_READS_ALONG_TOUR],
  },
  {
    id: "2026-12-05-downloads",
    when: "2026-12-05T00:38:24Z",
    summary: "Downloads show their progress, can be cancelled, and may be larger than 200 MB.",
    tours: [DOWNLOADS_TOUR],
  },
  {
    id: "2026-12-04-omp-19-4-1",
    when: "2026-12-04T11:14:50Z",
    summary:
      "Your chats run on omp 19.4.1 now, up from 19.3.0: the app's automatic omp update tested it first, then moved your chats to it while they were paused. What you may notice: omp's question forms can hold yes/no cards (answer each with its two buttons, or leave it) and Mermaid diagrams (shown as their source), and subagents no longer start their own subagents unless Settings → omp → task.maxRecursionDepth allows it (2 or more, or -1 for no limit). omp's own notes on what changed are in its changelog.",
    tours: [OMP_19_4_1_TOUR],
  },
  {
    id: "2026-12-03-workbench-pin",
    when: "2026-12-03T08:14:33Z",
    summary: "Workbench threads can be pinned, renamed, sorted and closed right from the list.",
    tours: [WORKBENCH_PIN_TOUR],
  },
  {
    id: "2026-12-03-briefing-tiers",
    when: "2026-12-03T07:38:07Z",
    summary:
      "The dashboard's daily briefing names each thread once: what needs you, what moved, what is done.",
    tours: [BRIEFING_TIERS_TOUR],
  },
  {
    id: "2026-12-03-iphone-over-the-air",
    when: "2026-12-03T07:20:40Z",
    summary: "The iPhone app gets its updates from your server, without installing it again.",
    tours: [IPHONE_OVER_THE_AIR_TOUR],
  },
  {
    id: "2026-12-01-thread-box-in-place",
    when: "2026-12-01T18:30:00Z",
    summary:
      "In the iPhone app, typing in a Workbench thread keeps it above the keyboard; the screen no longer stays pushed up.",
    tours: [THREAD_BOX_IN_PLACE_TOUR],
  },
  {
    id: "2026-12-01-iphone-120hz",
    when: "2026-12-01T15:15:00Z",
    summary: "The iPhone app scrolls at 120 frames a second on a ProMotion iPhone.",
    tours: [IPHONE_120HZ_TOUR],
  },
  {
    id: "2026-12-01-answer-above-keyboard-app",
    when: "2026-12-01T14:00:00Z",
    summary: "In the iPhone app, the box you type an answer in stays above the keyboard too.",
    tours: [ANSWER_ABOVE_KEYBOARD_APP_TOUR],
  },
  {
    id: "2026-12-01-code-copy-target",
    when: "2026-12-01T13:00:00Z",
    summary: "On a phone, a code block's Copy takes a tap anywhere in the strip above the code.",
    tours: [CODE_COPY_TARGET_TOUR],
  },
  {
    id: "2026-12-01-answer-above-keyboard",
    when: "2026-12-01T12:30:00Z",
    summary:
      "On a phone, the box you type an answer in, in a question card or in Workbench, stays above the keyboard.",
    tours: [ANSWER_ABOVE_KEYBOARD_TOUR],
  },
  {
    id: "2026-12-01-reading-place",
    when: "2026-12-01T12:00:00Z",
    summary:
      "Going back to a chat you left scrolled up opens it at the message you were reading, not at its end.",
    tours: [READING_PLACE_TOUR],
  },
  {
    id: "2026-12-01-restart-keeps-chat",
    when: "2026-12-01T11:30:00Z",
    summary:
      "A restart of the server in the middle of a new chat's first reply no longer loses the chat: it opens again with your message.",
    tours: [RESTART_KEEPS_CHAT_TOUR],
  },
  {
    id: "2026-12-01-browser-references",
    when: "2026-12-01T11:00:00Z",
    summary:
      "A reply's quote of a web page is a ↗ chip: in the browser's panel a click selects that passage on the page and scrolls to it.",
    tours: [BROWSER_REFERENCES_TOUR],
  },
  {
    id: "2026-12-01-vscode-references",
    when: "2026-12-01T10:40:00Z",
    summary:
      "In the VS Code panel, a reply's link to a file of your folder opens in the editor at its line, and Show edits lists the lines a reply changed, from the changes you accepted.",
    tours: [VSCODE_REFERENCES_TOUR],
  },
  {
    id: "2026-12-01-workbench-phone-room",
    when: "2026-12-01T10:15:00Z",
    summary:
      "On a phone, a Workbench thread gets most of the screen: one header row with ⋯ for its actions, details that fold away as you read, and a one-row reply box.",
    tours: [WORKBENCH_PHONE_ROOM_TOUR],
  },
  {
    id: "2026-11-30-iphone-glance",
    when: "2026-12-01T09:45:00Z",
    summary:
      "The iPhone app has a Home and Lock Screen widget showing what waits on you in Workbench, and each release carries omp-app-watch_<version>.ipa with an Apple Watch app: answer waiting questions, write in a thread, ask the main chat something new, and close or reopen threads, carried out through the iPhone.",
    tours: [IPHONE_GLANCE_TOUR],
  },
  {
    id: "2026-12-01-workbench-search",
    when: "2026-12-01T09:20:00Z",
    summary:
      "Workbench can search: words found in any thread's entries, filters such as kind:bug, tag:ios and is:waiting, and tags you add under a thread's title.",
    tours: [WORKBENCH_SEARCH_TOUR],
  },
  {
    id: "2026-12-01-thread-tools-live",
    when: "2026-12-01T08:45:00Z",
    summary:
      "Chats that keep working through an update get its Workbench options (such as a thread's kind) at their next step, without a restart.",
    tours: [THREAD_TOOLS_LIVE_TOUR],
  },
  {
    id: "2026-12-01-lite-match-app",
    when: "2026-12-01T08:10:00Z",
    summary:
      "Side panels can match the app: Match omp app in a panel's theme menu takes the look kept for every device and follows it when you change it.",
    tours: [LITE_MATCH_APP_TOUR],
  },
  {
    id: "2026-12-01-lite-edits",
    when: "2026-12-01T07:45:00Z",
    summary:
      "In the panel inside SiYuan, a reply that changed your notes says so above the message box: Show edits lists each changed block before and after, and Reveal takes you to it.",
    tours: [LITE_EDITS_TOUR],
  },
  {
    id: "2026-12-01-siyuan-references",
    when: "2026-12-01T06:50:00Z",
    summary:
      "Replies point at the paragraph they mean in your SiYuan notes: a ↗ chip that, clicked in the panel inside SiYuan, opens the page scrolled to it and flashes it.",
    tours: [SIYUAN_REFERENCES_TOUR],
  },
  {
    id: "2026-12-01-workbench-receipt-note",
    when: "2026-12-01T06:04:00Z",
    summary:
      "Workbench's Answered card shows the note you added to an answer, under that answer, as the chat got it.",
    tours: [WORKBENCH_RECEIPT_NOTE_TOUR],
  },
  {
    id: "2026-12-01-workbench-kind-pick",
    when: "2026-12-01T04:25:00Z",
    summary:
      "You can sort a Workbench thread yourself: the kind under its title is a menu (Bug, Feature, Task, Question), and the thread's chat is told to keep your choice. omp-app thread <id> --kind <kind> sorts one from a job's command too.",
    tours: [WORKBENCH_KIND_PICK_TOUR],
  },
  {
    id: "2026-12-01-older-pages",
    when: "2026-12-01T03:48:00Z",
    summary:
      "Pages still running an older version (panels in VS Code or Firefox, say) keep their connection after an update: a change they cannot read, such as a Workbench thread changing, is passed over instead of dropping the connection each time.",
    tours: [OLDER_PAGES_TOUR],
  },
  {
    id: "2026-12-01-workbench-markers",
    when: "2026-12-01T03:35:00Z",
    summary:
      "Workbench's boxes take pictures as the chat's message box does, with the same engine: each is named in the text where the caret is ([Image #1, 800x600]), drawn as a chip and kept whole, the others renumbered when one goes; a picture whose marker you deleted is not sent, and the chat reads which picture you mean.",
    tours: [WORKBENCH_MARKERS_TOUR],
  },
  {
    id: "2026-12-01-workbench-complete",
    when: "2026-12-01T03:29:00Z",
    summary:
      "A closed Workbench thread shows all its steps done, also the ones its chat did not tick; threads closed before read the same.",
    tours: [WORKBENCH_COMPLETE_TOUR],
  },
  {
    id: "2026-12-01-iphone-pages",
    when: "2026-12-01T03:27:00Z",
    summary:
      "The iPhone app takes the server's newer pages more reliably, so new features and fixes arrive without reinstalling: switching away or locking the phone no longer makes a new build count as failed, a build gets a second chance, a failed download is retried quietly, and the banner asking for a new .ipa shows only when the app really needs one (and goes once it does not). This needs the new .ipa once.",
    tours: [IPHONE_PAGES_TOUR],
  },
  {
    id: "2026-12-01-workbench-reach",
    when: "2026-12-01T03:22:00Z",
    summary:
      "What you write or answer in a Workbench thread reaches its chat even when the chat was busy (compacting, paused) at that moment: it goes in within half a minute of the chat being able to take it, in the middle of its work, where before it could wait for hours. Question threads close 15 minutes after the chat's reply, never while your words in them are unanswered.",
    tours: [WORKBENCH_REACH_TOUR],
  },
  {
    id: "2026-12-01-dialogs-fit",
    when: "2026-12-01T01:46:00Z",
    summary:
      'Dialogs are as tall as their words in the desktop app on Linux, where they filled the window. The "A device wants to pair" prompt now says that a paired device can use the app as you, which digits to compare, and what Allow, Deny and Esc do.',
    tours: [DIALOGS_FIT_TOUR],
  },
  {
    id: "2026-12-01-workbench-sub-threads",
    when: "2026-12-01T01:30:00Z",
    summary:
      "Workbench has sub-threads: a chat splits a thread that bundles several things into sub-threads under it (as a repository's sub-issues). They sit indented under their parent in the list, the parent counts how many are closed, and each page leads to the other.",
    tours: [WORKBENCH_SUB_THREADS_TOUR],
  },
  {
    id: "2026-12-01-workbench-lit",
    when: "2026-12-01T01:23:00Z",
    summary:
      "Workbench marks light up instead of showing a dot: amber while something waits on you, the accent for news from the chat; a thread's kind mark, Workbench's button and the phone's Details button alike.",
    tours: [WORKBENCH_LIT_TOUR],
  },
  {
    id: "2026-12-01-workbench-kinds",
    when: "2026-12-01T01:20:00Z",
    summary:
      "What you type in Workbench's box opens a thread with no kind yet, and the chat that takes it sorts it (bug, feature, task or question); New thread offers New first too. Question threads close by themselves 15 minutes after their last entry instead of an hour.",
    tours: [WORKBENCH_KINDS_TOUR],
  },
  {
    id: "2026-12-01-iphone-fill",
    when: "2026-12-01T01:16:00Z",
    summary:
      "The iPhone app uses more of the screen: no ▲ ▼ ✓ bar over the keyboard (drag down on the chat to put the keyboard away, as in Messages), and the chat list starts right under the status bar.",
    tours: [IPHONE_FILL_TOUR],
  },
  {
    id: "2026-12-01-iphone-icon",
    when: "2026-12-01T01:13:00Z",
    summary:
      "The iPhone app shows omp app's own icon on the Home Screen instead of a placeholder (from the new release's .ipa).",
    tours: [IPHONE_ICON_TOUR],
  },
  {
    id: "2026-12-01-desktop-access-acl",
    when: "2026-12-01T00:56:00Z",
    summary:
      'The desktop app\'s Agent access panel gives a chat access and shares a folder again; both had failed with "Command access_add_chat not allowed by ACL". Update the desktop app (Settings → App → omp-app → Update this app) to get it.',
    tours: [DESKTOP_ACCESS_ACL_TOUR],
  },
  {
    id: "2026-12-01-absolute-file-links",
    when: "2026-12-01T00:47:00Z",
    summary:
      "Chats are told to link the files they point you to as Markdown links with their absolute path, which open in the app's viewer from a reply or a Workbench thread alike; a path in backticks does not open.",
    tours: [ABSOLUTE_FILE_LINKS_TOUR],
  },
  {
    id: "2026-12-01-paste-and-pane",
    when: "2026-12-01T00:35:00Z",
    summary:
      "Ctrl+V of a picture works in Workbench's boxes in the desktop app. An opened file says so while its changes are not saved, and asks before it closes.",
    tours: [PASTE_AND_EDITED_TOUR],
  },
  {
    id: "2026-12-01-missing-file-link",
    when: "2026-12-01T00:30:00Z",
    summary:
      "A link to a file the folder does not have says which path it looked for and in which folder, instead of naming only the first folder that was not there.",
    tours: [MISSING_FILE_LINK_TOUR],
  },
  {
    id: "2026-12-01-workbench-speed",
    when: "2026-12-01T00:22:00Z",
    summary:
      "Workbench is quicker: a thread you read before opens at once and catches up behind, a thread is read again only when something was added, and the list moves as threads change instead of being read again on every change. Pages also report Workbench's timings to the server's log, so what is still slow can be measured.",
    tours: [WORKBENCH_SPEED_TOUR],
  },
  {
    id: "2026-11-30-links-everywhere",
    when: "2026-11-30T23:45:00Z",
    summary:
      "File links open the same way everywhere text is shown: replies, Workbench threads (from the folder of the thread's chat), side-panel questions and plans, dashboard cards, Markdown files in the viewer (from their own folder) and the lite view. A link that cannot open says why instead of doing nothing.",
    tours: [LINKS_EVERYWHERE_TOUR],
  },
  {
    id: "2026-11-30-workbench-images",
    when: "2026-11-30T23:13:00Z",
    summary:
      "Workbench's message box and a thread's reply box take images (paste, drop or Attach files): the thread shows them, and its chat gets them with the message, as from its own message box.",
    tours: [WORKBENCH_IMAGES_TOUR],
  },
  {
    id: "2026-11-30-workbench-news",
    when: "2026-11-30T23:04:00Z",
    summary:
      "A Workbench thread its chat added something to since you last read it has a dot, and Workbench's button too (Details on a phone); reading the thread clears it on every device. No notification goes out.",
    tours: [WORKBENCH_NEWS_TOUR],
  },
  {
    id: "2026-11-30-workbench-split",
    when: "2026-11-30T22:58:00Z",
    summary:
      "A message asking a chat for several things, in the chat or in a Workbench thread, becomes a thread for each: the chat answers where you wrote with the new threads, then works in each one.",
    tours: [WORKBENCH_SPLIT_TOUR],
  },
  {
    id: "2026-11-30-iphone-app",
    when: "2026-11-30T18:42:00Z",
    summary:
      "An iPhone app: each release carries omp-app_<version>.ipa, installed with a free Apple ID (iloader and SideStore) and paired with a one-time code. It keeps the server's address and key in the Keychain, and takes the server's newer pages by itself, so a server update needs no reinstall.",
    tours: [IPHONE_APP_TOUR],
  },
  {
    id: "2026-11-30-workbench-thread-hook",
    when: "2026-11-30T18:40:00Z",
    summary:
      "Workbench threads can follow a job by themselves: a chat hooks a build, test run or release to its thread (omp-app thread), and when the job ends the step is ticked or the thread closed, shown as the app's entry.",
    tours: [WORKBENCH_THREAD_HOOK_TOUR],
  },
  {
    id: "2026-11-30-workbench-question-hour",
    when: "2026-11-30T18:00:00Z",
    summary:
      "Question threads in Workbench stay open after the chat answers them, so you can read the answer and follow up, and close by themselves an hour after their last entry (a day before). Anything a chat needs from you now always comes as a question in its thread, so it shows as Waiting on you.",
    tours: [WORKBENCH_QUESTION_HOUR_TOUR],
  },
  {
    id: "2026-11-30-workbench-focus",
    when: "2026-11-30T11:45:00Z",
    summary:
      "A thread you open from Workbench's message box or New thread is ready to type in: its box takes the keys at once on a computer.",
    tours: [WORKBENCH_FOCUS_TOUR],
  },
  {
    id: "2026-11-30-workbench-redesign",
    when: "2026-11-30T11:15:00Z",
    summary:
      "Workbench, redesigned: its boxes look and grow like the chat's message box, rows show each thread's kind, age and what waits on you, a thread opens at its question with Close thread and its steps folded at the top, and on a phone the Details button counts what waits on you.",
    tours: [WORKBENCH_REDESIGN_TOUR],
  },
  {
    id: "2026-11-30-omp-19-3-0",
    when: "2026-11-30T07:33:55Z",
    summary:
      "Your chats run on omp 19.3.0 now, up from 19.1.1: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
    tours: [OMP_19_3_0_TOUR],
  },
  {
    id: "2026-11-29-workbench-question-timer",
    when: "2026-11-29T18:05:00Z",
    summary:
      "Quick questions in Workbench (threads of kind Question) close by themselves a day after their last entry, once nothing in them waits on you; chats are told to use Question for quick ones and close them when answered.",
    tours: [WORKBENCH_QUESTION_TIMER_TOUR],
  },
  {
    id: "2026-11-29-workbench-tidy",
    when: "2026-11-29T17:45:00Z",
    summary:
      "Workbench threads are only open or closed, and Waiting on you shows by itself while a question is unanswered; a question you answer in the chat is marked answered in its thread; Workbench's boxes take voice input; in the lite view, a reply's file links and result images open over the view.",
    tours: [WORKBENCH_TIDY_TOUR],
  },
  {
    id: "2026-11-28-workbench-message-box",
    when: "2026-11-28T02:35:00Z",
    summary:
      "Workbench has a message box: type and press Enter and a thread opens for it. Answers, replies and the New thread form keep their text until sent, and a thread's details are optional.",
    tours: [WORKBENCH_MESSAGE_BOX_TOUR],
  },
  {
    id: "2026-11-27-workbench-plain-rows",
    when: "2026-11-27T16:15:00Z",
    summary:
      "Workbench's list shows a thread's latest words as plain text: Markdown's marks such as ** no longer show in the line under its title.",
    tours: [WORKBENCH_PLAIN_ROWS_TOUR],
  },
  {
    id: "2026-11-27-workbench-open-closed",
    when: "2026-11-27T15:45:00Z",
    summary:
      "Workbench's threads are in two tabs, Open and Closed, with In progress and Waiting on you as labels; the daily briefing is on the dashboard, over every chat, instead of a thread.",
    tours: [WORKBENCH_OPEN_CLOSED_TOUR],
  },
  {
    id: "2026-11-27-workbench-per-chat",
    when: "2026-11-27T03:25:00Z",
    summary:
      "Each chat has its own Workbench, its threads like a repository's issues, and the dashboard shows every chat's in one large Workbench; a thread you open is answered in the thread; what stops a chat is at the top of its Workbench, and Questions keeps the /btw side questions.",
    tours: [WORKBENCH_PER_CHAT_TOUR],
  },
  {
    id: "2026-11-27-kept-chats",
    when: "2026-11-27T01:25:00Z",
    summary:
      "Resting the pointer on a chat the page keeps open, or one a window shows, no longer reads its file again.",
    tours: [KEPT_CHATS_TOUR],
  },
  {
    id: "2026-11-27-workbench-cutover",
    when: "2026-11-27T01:10:00Z",
    summary:
      "Questions a chat asks while it works are asked in its Workbench thread (waiting ones moved there), the dashboard and lite view answer them too, and a daily briefing is written at 9:00.",
    tours: [WORKBENCH_CUTOVER_TOUR],
  },
  {
    id: "2026-11-27-workbench",
    when: "2026-11-27T00:50:00Z",
    summary:
      "Workbench: one thread per bug, feature or task, where the agent posts its updates and progress and asks you, and you answer and write; it reaches the thread's chat at once, also while it works.",
    tours: [WORKBENCH_TOUR],
  },
  {
    id: "2026-11-27-running-first",
    when: "2026-11-27T00:30:00Z",
    summary:
      "Running chats stay above the chats that are not running, also while they work for a long time without a new message.",
    tours: [RUNNING_FIRST_TOUR],
  },
  {
    id: "2026-11-26-sharp-dialogs",
    when: "2026-11-26T23:30:00Z",
    summary:
      "A question card opened wide, and every other window over the app, is drawn sharp: they sat half a pixel off in a window of an odd size, and blurred.",
    tours: [SHARP_DIALOGS_TOUR],
  },
  {
    id: "2026-11-26-heading-links",
    when: "2026-11-26T23:20:00Z",
    summary:
      "A link to a heading of the same text (a guide's English · 中文 · For AI agents) scrolls to that heading, in a Markdown file's rendered view and in replies.",
    tours: [HEADING_LINKS_TOUR],
  },
  {
    id: "2026-11-26-new-chat-listed",
    when: "2026-11-26T23:00:00Z",
    summary:
      "A new chat is in the chat list, marked working, as soon as you send its first message, also while omp still prepares its reply; before, it showed only once the reply began.",
    tours: [NEW_CHAT_LISTED_TOUR],
  },
  {
    id: "2026-11-26-box-buttons",
    when: "2026-11-26T22:00:00Z",
    summary:
      "The microphone sits just left of Send; in the recording bar the highlighted button at the end sends at once and ✓ before it puts the text in the box. Plan shows in the box only while it is on (Alt+Shift+P turns it on), and a keyboard button at the foot of the chat list shows every key.",
    tours: [BOX_BUTTONS_TOUR],
  },
  {
    id: "2026-11-26-omp-19-1-1",
    when: "2026-11-26T07:47:49Z",
    summary:
      "Your chats run on omp 19.1.1 now, up from 19.0.0: the app's automatic omp update tested it first, then moved your chats to it while they were paused. Rarely used tools now run as commands inside a bash call, and the bash card shows each one's own card underneath. In the Browser panel, a browser on the app's own computer joins through omp's extension by itself, with no token to paste, and a browser on another computer still comes through the desktop app or omp-app relay there, also once that computer has omp 19.1. omp's own notes on what changed are in its changelog.",
    tours: [OMP_19_1_1_TOUR],
  },
  {
    id: "2026-11-26-voice-detector",
    when: "2026-11-26T04:00:00Z",
    summary:
      "Voice input transcribes only speech: a speech detector (Silero VAD, built in) leaves out parts that hold no voice, so sounds no longer come back as made-up text, and Language can name the languages you speak (text in another one is left out).",
    tours: [VOICE_DETECTOR_TOUR],
  },
  {
    id: "2026-11-25-voice-silence",
    when: "2026-11-25T23:30:00Z",
    summary:
      "Voice input writes only what you said: a part with almost no sound is not transcribed (the model made up a sentence for silence). On a phone the recording bar fits the screen again, Done included.",
    tours: [VOICE_SILENCE_TOUR],
  },
  {
    id: "2026-11-25-voice-pause",
    when: "2026-11-25T13:00:00Z",
    summary:
      "Voice input can pause: Pause (or P) turns the microphone off and keeps the recording, and Resume goes on in it; Done puts everything said in the box.",
    tours: [VOICE_PAUSE_TOUR],
  },
  {
    id: "2026-11-25-pdf-fast",
    when: "2026-11-25T03:00:00Z",
    summary:
      "Large PDFs open fast: the Files panel reads only the parts of a PDF its pages need, so the first page shows at once and a page further on loads as you scroll near it. A pinch zooms the PDF, not the screen (on a phone the zoomed screen hid Back), with zoom buttons too; and on a phone a picture's name in the message box is marked exactly over its words.",
    tours: [PDF_FAST_TOUR],
  },
  {
    id: "2026-11-25-voice",
    when: "2026-11-25T00:30:00Z",
    summary:
      "Voice input: a microphone in the message box sends what you say to your own transcription server, with Chinese and English mixed; the box becomes a recording bar, and Done puts the text in the box. Every part is kept until it is transcribed, and each recording stays on the server with its audio for the AI.",
    tours: [VOICE_TOUR],
  },
  {
    id: "2026-11-24-agents-followed",
    when: "2026-11-24T23:30:00Z",
    summary:
      "Subagents stay followed: a chat you come back to from another chat keeps their numbers moving and shows an ended subagent as ended (it stayed running on an iPhone). The chat list's scroll bar no longer covers each row's ⋯.",
    tours: [AGENTS_FOLLOWED_TOUR],
  },
  {
    id: "2026-11-24-look-scope",
    when: "2026-11-24T04:00:00Z",
    summary:
      "The app's look follows you: Settings → App → Look → Whose look keeps the theme, style and the rest on the server for every device (the default), or gives one device its own.",
    tours: [LOOK_SCOPE_TOUR],
  },
  {
    id: "2026-11-24-one-sign",
    when: "2026-11-24T03:00:00Z",
    summary:
      "One sign that omp works: a group of tool calls spins while omp works after it, in place of thinking… under it. A page that missed a reply (as a side panel did) shows it after 20 quiet seconds. A device back online reads its chat list again, so chats started elsewhere meanwhile show. On an iPad, Enter sends from a hardware keyboard and adds a line from the on-screen one. A chat a usage limit holds continues once you switch it to a model of a provider whose window is clear.",
    tours: [ONE_SIGN_TOUR],
  },
  {
    id: "2026-11-23-setup",
    when: "2026-11-24T02:00:00Z",
    summary:
      "Set up omp-app: a few questions about how you use omp, then the settings that fit, shown before anything changes and undone in one click; on a new install it is offered on the first card. Fine-tune with omp continues in a chat whose proposal you review the same way.",
    tours: [SETUP_TOUR],
  },
  {
    id: "2026-11-23-lite-theme",
    when: "2026-11-24T01:30:00Z",
    summary:
      "The lite view in another app's side panel has a Theme button: match that app's light or dark and its colours (the default), or use one of the app's own light or dark themes.",
    tours: [LITE_THEME_TOUR],
  },
  {
    id: "2026-11-23-workspaces-list",
    when: "2026-11-23T20:30:00Z",
    summary:
      "In the message box a picture, a mention or a secret is one piece, and the chat list's parts fold. A message waiting for omp shows its pictures. Your answers from Questions have Edit, while they wait and in the chat, which takes them back to the panel. A reload that does not finish on an iPhone is tried again, then says so.",
    tours: [ONE_PIECE_TOUR],
  },
  {
    id: "2026-11-22-access-grants",
    when: "2026-11-22T23:10:00Z",
    summary:
      "Agent access: in the desktop app's Agent access panel, give a chat access or share a folder yourself, without an agent asking first. When an agent does ask (for a chat's access or a folder), your answer comes into its chat as an Agent access notice, so it neither waits nor tries again.",
    tours: [ACCESS_GRANTS_TOUR],
  },
  {
    id: "2026-11-21-tool-groups",
    when: "2026-11-21T07:50:00Z",
    summary:
      'Two or more tool calls in a row show as one card, with omp\'s short lines between them ("Checking the queue:"): the latest says what it is doing; click it for each call. Settings → App → Look → Group tool calls turns it off.',
    tours: [TOOL_GROUPS_TOUR],
  },
  {
    id: "2026-11-21-styles",
    when: "2026-11-21T07:15:00Z",
    summary:
      "Styles: in Settings → App → Look, pick how the app is drawn apart from its colours (Paper, Console, Blocks, Glass, Roomy, or Tern as before), and eight new colour themes made to go with them. On a phone your own messages now sit at the right, as on a computer.",
    tours: [STYLES_TOUR],
  },
  {
    id: "2026-11-19-omp-19-0-0",
    when: "2026-11-19T17:36:30Z",
    summary:
      "Your chats run on omp 19.0.0 now, up from 18.22.2: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
    tours: [OMP_19_0_0_TOUR],
  },
  {
    id: "2026-11-19-omp-18-22-2",
    when: "2026-11-19T02:16:19Z",
    summary:
      "Your chats run on omp 18.22.2 now, up from 18.20.2: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
    tours: [OMP_18_22_2_TOUR],
  },
  {
    id: "2026-11-16-agent-access",
    when: "2026-11-16T17:00:00-06:00",
    summary:
      "Agents can work on your other computers through the app: a computer you enroll is reached only while it is on, turned on at that computer with its owner's password for up to two hours, and off from any device. The computer shows that an agent is working on it, with each command and what it prints; the Agent access panel lists the computers and what ran.",
    tours: [AGENT_ACCESS_TOUR],
  },
  {
    id: "2026-11-16-context-tag",
    when: "2026-11-16T13:30:00-06:00",
    summary:
      "In a side panel (VS Code, the browser, a notes app), what you had open when you sent a message shows as a small tag over the message instead of a chip inside it.",
    tours: [CONTEXT_TAG_TOUR],
  },
  {
    id: "2026-11-16-search-by-meaning",
    when: "2026-11-16T01:24:00-06:00",
    summary:
      "Search finds chats by meaning: once an embedding service is set in Settings → App → Search by meaning, the sidebar's Search and the palette also list the chats whose talk is closest to your words, each with the passage that matched, after the chats whose title has them. What you and omp wrote is indexed in the background; tool output is not, and with it off nothing is sent anywhere.",
    tours: [SEARCH_BY_MEANING_TOUR],
  },
  {
    id: "2026-11-16-omp-18-20-2",
    when: "2026-11-16T06:26:46Z",
    summary:
      "Your chats run on omp 18.20.2 now, up from 18.20.0: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
    tours: [OMP_18_20_2_TOUR],
  },
  {
    id: "2026-11-15-omp-update-settings",
    when: "2026-11-15T23:20:00-06:00",
    summary:
      "Settings → App → omp says when omp updates: Look for a new omp sets how often a newer omp is tested (every night up to every 14 nights, every third as before), and Install from the hour one that passed installs, for two hours (3 a.m. as before). Update now looks for one at once and tests it, about 45 minutes, and it installs at that hour, also while automatic updates are off. Each install is now tried first on a throwaway copy of the app, and your app is touched only when the copy moved over cleanly.",
    tours: [OMP_UPDATE_SETTINGS_TOUR],
  },
  {
    id: "2026-11-15-zen-no-answer",
    when: "2026-11-15T22:50:00-06:00",
    summary:
      "When omp app doesn't open in the Firefox and Zen sidebar within 10 seconds, the sidebar says why instead of showing the browser's error page: omp app can't be reached at its address (with the browser's reason), the address answers with something else, or omp app is too old to let the sidebar show it. Try again loads it again, and Set the address opens the extension's options. It needs this release's omp-app-zen.",
    tours: [ZEN_NO_ANSWER_TOUR],
  },
  {
    id: "2026-11-14-omp-18-20-0",
    when: "2026-11-14T18:54:53Z",
    summary:
      "Your chats run on omp 18.20.0 now, up from 18.18.9: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
    tours: [OMP_18_20_0_TOUR],
  },
  {
    id: "2026-11-13-omp-18-18-9",
    when: "2026-11-13T07:03:13Z",
    summary:
      "Your chats run on omp 18.18.9 now, up from 18.18.5: the app's automatic omp update tested it first, then moved your chats to it while they were paused. omp's own notes on what changed are in its changelog.",
    tours: [OMP_18_18_9_TOUR],
  },
  {
    id: "2026-11-13-omp-updates",
    when: "2026-11-13T00:40:00-06:00",
    summary:
      "Settings → App has an omp section: the omp release your chats run on. On a computer where omp is updated automatically at night, it also has a switch that turns those updates on or off, what the last run came to, and a new omp that is ready to move to.",
    tours: [OMP_UPDATES_TOUR],
  },
  {
    id: "2026-11-12-pause-kept",
    when: "2026-11-12T20:31:00-06:00",
    summary:
      "A paused chat stays paused when its omp starts again, after a crash or when the app moves the chat to a new omp: until now the new omp started unpaused and the chat went on by itself. A message you send it waits until you resume it, as in any paused chat.",
    tours: [PAUSE_KEPT_TOUR],
  },
  {
    id: "2026-11-12-webkit-open",
    when: "2026-11-12T14:05:00-06:00",
    summary:
      "On an iPhone, an iPad and in the desktop app, a chat that ran since the app started opens faster: the server sends its history without each streamed piece of the replies that ended, and the app draws that history once instead of once for each thing in it (about 75 draws, a third to half a second there). What's new lays out only the updates you scroll to, and opens in about 90 ms there instead of 150.",
    tours: [WEBKIT_OPEN_TOUR],
  },
  {
    id: "2026-11-12-zen-one-chat",
    when: "2026-11-12T13:25:00-06:00",
    summary:
      "The Firefox and Zen sidebar stays open as you go from tab to tab: one panel for the window, with one chat, instead of a panel and a chat for each tab that loaded again at every switch. The chat is pointed at the tab in front: the chip above the box names it, and each message carries it. The reply your message begins acts on that tab until it ends, though you turn to another; a reply begun any other way (on another device, from a task, by Resume, by the app after a usage limit) acts on no tab. It needs this release's omp-app-zen.",
    tours: [ZEN_ONE_CHAT_TOUR],
  },
  {
    id: "2026-11-12-note-fold",
    when: "2026-11-12T12:45:00-06:00",
    summary:
      "A long message from another agent, such as a subagent's report, starts folded in the chat: who wrote it and the start of its first line. Click it to read all of it, and again to fold it; the pane's fold of tool output opens and folds them too. A short one still shows whole.",
    tours: [NOTE_FOLD_TOUR],
  },
  {
    id: "2026-11-12-lighter-send",
    when: "2026-11-12T08:41:00-06:00",
    summary:
      "Sending in a long chat does less work: each message from the server had the app rebuild the What's new list out of sight, every update in it with its date written out, about a third of the work of a send (22 ms of it on the test computer). The list is built only while it shows.",
    tours: [LIGHTER_SEND_TOUR],
  },
  {
    id: "2026-11-12-first-open",
    when: "2026-11-12T08:31:00-06:00",
    summary:
      'Settings, the dashboard and the first file you open now come up at once the first time too: their first open in each session took about a third of a second (354 ms for Settings, 338 for the dashboard, the later ones under 60), because the page waited out a pause React keeps after showing something that was still loading, though Settings and the dashboard had been loaded in the background long before. The Files panel now loads the code editor while it shows, so the first file opened draws in it at once instead of saying "Loading the editor…", and Settings opens with omp\'s settings in it from the start.',
    tours: [FIRST_OPEN_TOUR],
  },
  {
    id: "2026-11-12-zen-always-on",
    when: "2026-11-12T07:55:00-06:00",
    summary:
      "The Firefox and Zen sidebar no longer asks: the tab in front gets its chat as soon as the sidebar shows it, the chat you had there before when there was one. A chat you never wrote in stops on the server 30 seconds after you leave its tab, unless something of yours waits in it (an unsent draft, a queued message, a usage budget), so passing through tabs keeps nothing running. A selection goes with a message when it follows your own pointer or keys, the chip shows the selected words when you point at it, and Don't send this holds for the same site until you go to another. It needs this release's omp-app-zen.",
    tours: [ZEN_ALWAYS_ON_TOUR],
  },
  {
    id: "2026-11-12-pairing-notice",
    when: "2026-11-12T04:10:00-06:00",
    summary:
      "The pairing page inside another app's panel says which app it is inside, and that pairing gives that app this device's key, before you ask or type a one-time code; the notification of a pairing request says so too.",
    tours: [PAIRING_NOTICE_TOUR],
  },
  {
    id: "2026-11-12-opens-at-once",
    when: "2026-11-12T03:41:00-06:00",
    summary:
      "Settings and the palette open at once. Settings and the dashboard load in the background a moment after the app is up, so their first open no longer waits about half a second for their code and omp's settings, again after every update. The palette (Ctrl+K) draws far fewer rows: before you type, the app's commands and the first chats and models, with a line on how to find themes, tours and omp's commands; a search shows the first 30 matches of each kind.",
    tours: [OPENS_AT_ONCE_TOUR],
  },
  {
    id: "2026-11-12-settings-at-once",
    when: "2026-11-12T03:28:00-06:00",
    summary:
      "Settings move when clicked: a switch, a choice or a menu shows its new value at once, not after the server has written omp's settings file; a write the server cannot save puts it back, and the row says why. Scrolling up a long chat after omp renamed it no longer waits while the server reads the whole chat again.",
    tours: [SETTINGS_AT_ONCE_TOUR],
  },
  {
    id: "2026-11-12-pairing-origin",
    when: "2026-11-12T03:26:00-06:00",
    summary:
      "A pairing request from a panel inside another app (a browser extension, VS Code) says so when you are asked to allow it: which app the panel is inside, and whether that app paired before, since an allowed panel keeps its own key. A one-time code in an address works only in a page of its own, not inside another app's frame.",
    tours: [PAIRING_ORIGIN_TOUR],
  },
  {
    id: "2026-11-12-stats-at-once",
    when: "2026-11-12T03:18:00-06:00",
    summary:
      "omp's statistics answer at once: the dashboard's overview and Statistics, and Usage → This chat, waited each time while omp's statistics page read the chats, up to a minute after the app restarted. The page now keeps reading the chats as they change, starts a little after the app does, and a view waits at most ten seconds for a reading still running, then shows the one before it.",
    tours: [STATS_AT_ONCE_TOUR],
  },
  {
    id: "2026-11-12-device-names",
    when: "2026-11-12T03:11:00-06:00",
    summary:
      'A device you pair is named for what it is and the computer it is on, as "Zen sidebar on my-laptop", "VS Code on my-laptop", "Firefox on my-laptop" or "Home Screen app on my-phone": the computer\'s name as Tailscale knows it, or the system\'s (Linux, iPhone) when the app cannot tell. You can still change it while pairing and in Settings → App → Devices.',
    tours: [DEVICE_NAMES_TOUR],
  },
  {
    id: "2026-11-12-integrations-gone",
    when: "2026-11-12T03:06:00-06:00",
    summary:
      "Settings → App → Integrations is gone: browser extensions (Firefox, Zen, Chrome) and VS Code may always show omp app in a panel, and each panel still pairs once before it is signed in, so pairing is the lock. Other pages that show the app in a frame are named in the server's OMP_APP_FRAME_ANCESTORS, as before.",
    tours: [INTEGRATIONS_GONE_TOUR],
  },
  {
    id: "2026-11-12-long-chats",
    when: "2026-11-12T02:55:00-06:00",
    summary:
      "Lists answer at once after a long chat changes. When omp renamed a long chat (hundreds of megabytes), the server read the whole chat again for each device that asked for the running chats or the chat list, one after another, so the lists took seconds, sometimes over half a minute. Now a long chat is shown as it was at once and read again only once, in the background, and the lists update when that is done.",
    tours: [LONG_CHATS_TOUR],
  },
  {
    id: "2026-11-12-theme-click",
    when: "2026-11-12T00:30:00-06:00",
    summary:
      "Themes change on a click only: pointing at a card in Settings → App, or moving through the palette's theme rows, no longer shows the app in that theme. Each of those previews redrew every open chat, which made the gallery slow to point across.",
    tours: [THEME_CLICK_TOUR],
  },
  {
    id: "2026-11-12-panel-key",
    when: "2026-11-12T00:15:00-06:00",
    summary:
      "The Firefox and Zen sidebar and VS Code's panel sign in with their key in the connection's handshake instead of its address, after a security review: an address can end up in the log of a proxy in between, and the key is what signs a panel in. A panel open during the update keeps working, and signs in the new way the next time it loads. The sidebar's tools now also stay off omp app's pages when the app runs on the same computer and a tab names it differently (localhost instead of 127.0.0.1).",
    tours: [PANEL_KEY_TOUR],
  },
  {
    id: "2026-11-11-zen-safety",
    when: "2026-11-11T21:44:00-06:00",
    summary:
      "The Firefox and Zen sidebar is safer, after a security review: its tools never act on omp app's own pages, so a chat cannot answer its own approval or a pairing request; clicking a field no longer reports what it holds (a password the browser filled stays unread); the tab's address goes with your messages without its query and fragment, where sign-in codes travel; the browser's key goes only to the address it paired with (a new address pairs again); page reading is capped; and Chat about this tab binds the tab you are looking at. It needs this release's omp-app-zen.",
    tours: [ZEN_SAFETY_TOUR],
  },
  {
    id: "2026-11-11-secrets-commands",
    when: "2026-11-11T20:23:00-06:00",
    summary:
      "Secrets go only into commands: a saved secret is filled in for bash and eval, and any other tool call that carries a secret's placeholder (a file write, a page fetch, an MCP tool, a to-do, a question) is refused. A secret saved while a chat runs is filled in by the chat's own omp when the command runs, with no restart, and the chat keeps the command with the placeholder.",
    tours: [SECRETS_COMMANDS_TOUR],
  },
  {
    id: "2026-11-11-questions-enter",
    when: "2026-11-11T19:38:00-06:00",
    summary:
      "In the Questions panel, Enter in an answer you write moves to the next question, then to the button, and never sends the card by itself: before, it sent every question at once, the ones you had not reached with their recommended choice. The button or Ctrl+Enter (⌘+Enter) sends.",
    tours: [ENTER_MOVES_ON_TOUR],
  },
  {
    id: "2026-11-11-secrets-guard",
    when: "2026-11-11T19:22:00-06:00",
    summary:
      "Secrets are guarded more closely, after a review: a saved secret is hidden in everything the AI is sent, notes about finished background commands and its own instructions too; a removed secret stops working at once, also in running chats; a picture in a reply is a link, never fetched by itself; and omp-app secret refuses a pasted value of several lines rather than keeping its first.",
    tours: [SECRETS_GUARD_TOUR],
  },
  {
    id: "2026-11-11-vscode-copy",
    when: "2026-11-11T15:01:00-06:00",
    summary:
      "Copy works in VS Code's panel: a code block's Copy, a message's and the others said Couldn't copy, because VS Code lets only its own pages write the clipboard. The panel now hands the text to VS Code, which puts it in your clipboard. It needs this release's omp-app-vscode.",
    tours: [VSCODE_COPY_TOUR],
  },
  {
    id: "2026-11-11-secrets",
    when: "2026-11-11T12:35:00-06:00",
    summary:
      "Secrets as placeholders: the key button in the message box (Secret in ＋ on a phone) saves a key or password under a name, and puts its placeholder in your message. omp's Hide Secrets shows the AI the placeholder wherever the value would appear, and puts the value in a command that uses it, also in a chat already running. The AI can hand a value back the same way, with a notice to copy it. They are listed in Settings → Providers → Secrets, and omp-app secret lists, adds and removes them in a terminal.",
    tours: [SECRETS_TOUR],
  },
  {
    id: "2026-11-11-swipe-stops",
    when: "2026-11-11T10:52:00-06:00",
    summary:
      "On an iPhone or an iPad, a swipe up a long chat stops at the top of the messages loaded, where the top says Loading earlier messages…; they go in as soon as the scroll rests, with your place kept, and the next swipe goes on. A fling no longer runs far past them into blank space.",
    tours: [SWIPE_STOPS_TOUR],
  },
  {
    id: "2026-11-11-this-chat",
    when: "2026-11-11T08:07:00-06:00",
    summary:
      "Usage → This chat counts the whole chat: what it spent, omp's replies, its tool calls, subagents and tokens over its whole history, its subagents' included, as omp's statistics count them. omp's /session figures follow, plainly, under In its context now: dollars, your messages, omp's replies and tool calls, and tokens in brief with the exact count on hover. They count only what came since omp last compacted the chat.",
    tours: [USAGE_THIS_CHAT_TOUR],
  },
  {
    id: "2026-11-11-file-links",
    when: "2026-11-11T07:32:00-06:00",
    summary:
      "A reply's link to a file of the chat's folder (a report, a CSV, a page it wrote) opens the file in the app's own viewer, over the chat, read over the app's own connection like the Files panel: nothing of the folder is put on the network for it. A link out of the chat's folder is not opened, and the app says where it pointed.",
    tours: [FILE_LINKS_TOUR],
  },
  {
    id: "2026-11-11-mcp-servers",
    when: "2026-11-11T07:31:00-06:00",
    summary:
      "Settings → Tools → MCP servers edits them: Add a server takes the command that starts it (its arguments, variables and folder) or its address over HTTP or SSE (its headers), or the server's JSON from its page; each server has a switch, Test, Edit and Remove, and is kept for every folder or for this folder alone. Saved keys never reach the page and stay unless typed over; the open chat reads its servers again after each change.",
    tours: [MCP_SERVERS_TOUR],
  },
  {
    id: "2026-11-11-dashboard-overview",
    when: "2026-11-11T07:12:00-06:00",
    summary:
      "The dashboard opens on an overview: spend in the last 24 hours and 7 days, the tokens and failures of the last 24 hours, your chats by what they do, and each window as a half ring coloured as it fills. Chats lists every running chat with its model and its part of its window, and pauses or continues it. Usage draws each window's use over the day and each window split among its chats, and Statistics draws the cost of each hour or day, with each model's share coloured. Statistics and the overview now have omp's statistics page read the chats first, so they count the latest requests.",
    tours: [DASHBOARD_OVERVIEW_TOUR],
  },
  {
    id: "2026-11-11-tasks",
    when: "2026-11-11T07:11:00-06:00",
    summary:
      "The dashboard's Tasks: messages for your chats, or a new chat in a folder, that the server sends in order as each chat is free, after its provider's 5-hour window resets, or at a time, never while the chat works, is paused or a rule holds it. Reorder them, send one now, change or remove it; the sent ones fold below with Open chat. In a chat, Queue for later beside Send (on a phone, in ＋) makes the typed message a task.",
    tours: [TASKS_TOUR],
  },
  {
    id: "2026-11-11-chat-budget",
    when: "2026-11-11T02:46:00-06:00",
    summary:
      "Usage → Its own budget says how much of its provider's 5-hour window a chat used itself, an estimate: the window's growth between the app's readings, split by what each chat spent. Pause this chat after its own part pauses it there, as /pause does, until the window resets; the chat, and the dashboard's queue and activity, say so, also after a reload. Under each provider in Usage, Pause chats and Continue chats act on all its running chats at once, and on the dashboard a rule can pause every chat, or every chat on one provider, also those started later.",
    tours: [USAGE_BUDGET_TOUR],
  },
  {
    id: "2026-11-10-usage-accounts",
    when: "2026-11-10T22:23:00-06:00",
    summary:
      "Usage counts a provider's accounts together, as omp usage does: with two or more, each window's line says how many accounts' worth is used and left and when the fullest one resets, and Each account opens every account's own lines.",
    tours: [USAGE_ACCOUNTS_TOUR],
  },
  {
    id: "2026-11-10-search-engines",
    when: "2026-11-10T22:22:00-06:00",
    summary:
      "Models → Web search shows every search engine omp has, each saying where its key comes from, and the order a web search tries them in. TinyFish, Keenable, Brave, Jina and Firecrawl, which omp has no sign-in for, take their key there, as do Kagi, Tavily, Exa and the other engines with an API key: typed hidden, kept in omp's own store (an auth broker's too), checked with a real search, then replaced or removed; the page never shows a saved key. Keenable without a key searches only when picked, and says so. Test search runs one search with an engine alone, and Search with this first and Add as a fallback set the order. Settings → Providers → Web search keys opens it. The window keeps its rows clear of Close.",
    tours: [SEARCH_ENGINES_TOUR],
  },
  {
    id: "2026-11-10-list-steps-aside",
    when: "2026-11-10T11:45:00-06:00",
    summary:
      "In a narrow window, a side panel no longer squeezes the chat to a strip: the chat list and the panel take turns. While the panel is open, the list steps aside, and it comes back when the panel closes. The button at the top left or Ctrl+B brings the list back and closes the panel.",
    tours: [LIST_STEPS_ASIDE_TOUR],
  },
  {
    id: "2026-11-10-everything-that-waits",
    when: "2026-11-10T05:35:00-06:00",
    summary:
      "The Questions panel holds all a chat waits on you for. The questions omp asks without waiting come as one card per ask, in the order asked: each with its choices and the recommended one already picked, Other… and a note, Skip on each, and one button at the foot that saves the answers or sends them. A long question shows its start and Read all, which opens the same card wide over the app, the whole screen on a phone. omp's plan in plan mode is a card above the message box now, not a window over the app, and waits in Questions too, with Read all, Approve and Keep planning. omp's questions that stop a chat wait in Questions and on the dashboard as well, answered in any of them. The dashboard's cards are the same. omp's notices show above the cards over the message box, never on them. In a very narrow side bar, such as VS Code's at its narrowest, the controls under the message box scroll sideways and Send stays in view.",
    tours: [EVERYTHING_THAT_WAITS_TOUR],
  },
  {
    id: "2026-11-10-earlier-messages",
    when: "2026-11-10T02:30:00-06:00",
    summary:
      "Scrolling up a long chat reads its earlier messages about two screens before the top, so a quick swipe on the phone finds them there. The top of the chat says Loading earlier messages… while they are read; when a read fails it says so with Try again, and reads them again by itself once the connection is back; and once the first message shows, it says Beginning of the chat, with the day it began.",
    tours: [EARLIER_MESSAGES_TOUR],
  },
  {
    id: "2026-11-10-omp-18-18",
    when: "2026-11-10T01:55:00-06:00",
    summary:
      "Your chats run on omp 18.18.5. omp's questions come as one card above the message box: every question of an ask in the order asked, each under its heading, with round marks, tick boxes, lists, boxes to write in and pictures, omp's checks under a question, and Submit for them all. Nothing the question's author wrote can run in the page. A web search's card names the search engines that failed before one answered. Settings has omp's new settings, among them Prewalk planning model and Prewalk target, Restricted Folders and Per-Call Model; omp's Auto Update is not offered, and omp-app tui never updates the app's omp. Settings → Providers signs in to Devin, also with the Devin command line's login or with Windsurf Enterprise. A chat that another omp held, and that omp moved to a new file, opens as one chat. Answers from OpenAI and Codex models are shorter, as omp's Text Verbosity is low by default now.",
    tours: [OMP_FORM_TOUR],
  },
  {
    id: "2026-11-09-one-row",
    when: "2026-11-09T21:30:00-06:00",
    summary:
      "The row under the message box stays one row in a narrow window: the model's name shortens, the thinking level and Plan show only their icons, and Send stays at the end. Your own answer to a question with choices takes several lines, in the Questions panel and in omp's question dialog: Shift+Enter starts a new line, Enter sends. VS Code's panel sends what you are looking at in a notebook too: the notebook, the cell and the lines you selected in it, or the cell's text; another tab's file, or a preview's name. The line above the message box says it, such as \"Lines 3–7 of cell 4, notes.ipynb\". In VS Code's panel, the arrow and Open in the desktop app work: VS Code opens the full app or the desktop app for the panel, which stays on the chat.",
    tours: [ONE_ROW_TOUR],
  },
  {
    id: "2026-11-09-try-again",
    when: "2026-11-09T20:00:00-06:00",
    summary:
      "A chat that could not open has Try again, and one whose open the connection dropped under opens again by itself once the connection is back; a chat the server no longer has offers New chat. While the connection is lost, the banner has Change server, which opens Settings → App → Server, where a browser now takes another server's address too; the desktop app's page for a server that does not answer has Try again, the servers it opened and a field for another address. A chat in VS Code's panel is an ordinary chat in the app's folder, with omp's own tools, and the VS Code tools for the project open there.",
    tours: [CHANGE_SERVER_TOUR],
  },
  {
    id: "2026-11-09-vscode-right",
    when: "2026-11-09T16:30:00-06:00",
    summary:
      "VS Code's omp app panel sits in VS Code's right-hand side bar, beside its other chat panels, and says what is wrong instead of staying blank: omp app can't be reached, or it doesn't let VS Code show it yet, with Try again. When VS Code's own proxy can't reach the app, the panel names the proxy and Connect without the proxy opens the app. The address other devices open the app at can be any HTTPS address, not only a Tailscale one.",
    tours: [VSCODE_RIGHT_TOUR],
  },
  {
    id: "2026-11-09-picked-ports",
    when: "2026-11-09T15:30:00-06:00",
    summary:
      "Only a service on a port someone picked, such as a dev server's 3000, 5173 or 8080, opens on your paired devices by itself. One on a port the system handed out at random, or a debugger's, is only listed in Ports until you click Share, and adds no line to the chat.",
    tours: [PICKED_PORTS_TOUR],
  },
  {
    id: "2026-11-09-lite-find",
    when: "2026-11-09T12:14:00-06:00",
    summary:
      "In another app's panel, the chat's name lists the folder's recent chats and Find a chat finds any of them by its title; the arrow can open the chat in the desktop app, which now takes omp-app links, and the panel keeps that choice.",
    tours: [LITE_FIND_TOUR],
  },
  {
    id: "2026-11-09-skip",
    when: "2026-11-09T11:22:00-06:00",
    summary:
      "Skip on a question omp asked without waiting means no answer: nothing goes to omp for it, and when only skips are left to go, no message goes at all.",
    tours: [SKIP_TOUR],
  },
  {
    id: "2026-11-09-vscode",
    when: "2026-11-09T11:00:00-06:00",
    summary:
      "omp app in VS Code: its extension shows the chat in VS Code's side bar for the folder open there, on the computer VS Code runs on. The chat reads, searches and changes that folder's files and runs its commands, each change shown as a diff to accept or reject and each command asked first; omp's own tools for the server's files stay out of those chats. A panel's tools are now offered to the model by name.",
    tours: [VSCODE_TOUR],
  },
  {
    id: "2026-11-09-dashboard-extras",
    when: "2026-11-09T03:39:00-06:00",
    summary:
      "The dashboard's button counts the questions waiting and the to-dos due; a chat's menu and the palette add to-dos; the list copies as Markdown; and a saved chat opened from a link shows its messages again.",
    tours: [DASHBOARD_EXTRAS_TOUR],
  },
  {
    id: "2026-11-09-dashboard-parts",
    when: "2026-11-09T02:32:00-06:00",
    summary:
      "The dashboard gains every chat's questions, answered there; one to-do list for you and your chats' agents (their tool shared_todos), with Undo and a copy in SiYuan; and omp's statistics in brief.",
    tours: [DASHBOARD_PARTS_TOUR],
  },
  {
    id: "2026-11-09-dashboard-page",
    when: "2026-11-09T02:01:00-06:00",
    summary:
      "The dashboard is a page of its own: it opens in the middle of the window, and its button pressed again gives back what was there. A bar at its top goes to each part.",
    tours: [DASHBOARD_PAGE_TOUR],
  },
  {
    id: "2026-11-09-settings-search",
    when: "2026-11-09T01:25:00-06:00",
    summary:
      "Searching Settings works on a phone: the field stays as you type, and the results show under it.",
    tours: [SETTINGS_SEARCH_TOUR],
  },
  {
    id: "2026-11-08-debug-log",
    when: "2026-11-08T16:30:00-06:00",
    summary:
      "Save debug log is back, in the palette and in Settings → App, where a phone finds it too. It downloads what the app did as one file to attach to an issue, the same report omp-app debug-report writes, and the page's own errors are in the app's log again.",
    tours: [DEBUG_LOG_TOUR],
  },
  {
    id: "2026-11-07-answers-across-asks",
    when: "2026-11-07T23:18:00-06:00",
    summary:
      "Answers to separate questions from omp now wait for each other: each one waits in Questions under Ready to send, and Send answers sends the ones you have answered together, as one message, leaving the unanswered questions open. Once every open question has an answer or a skip, they go by themselves.",
    tours: [ANSWERS_ACROSS_ASKS_TOUR],
  },
  {
    id: "2026-11-07-browser-stays",
    when: "2026-11-07T19:56:00-06:00",
    summary:
      "Your own browser, chosen in the Browser panel, now stays until you choose another, and the app's own browser tells websites it is plain Chrome. On a computer, the line above the message box keeps its room, so the chat no longer jumps when a reply starts or ends. A phone back from another app no longer flashes Reconnecting while its connection comes back, and the usage numbers open at once.",
    tours: [BROWSER_STAYS_TOUR],
  },
  {
    id: "2026-11-07-answers-together",
    when: "2026-11-07T18:52:00-06:00",
    summary:
      "Your answers to omp's questions now go together: when omp asks several at once, each answer waits under Ready to send, where you can still change it, and once every question has an answer or a skip they go to omp as one message, not one each. Send now sends the ready ones sooner.",
    tours: [ANSWERS_TOGETHER_TOUR],
  },
  {
    id: "2026-11-07-questions-panel",
    when: "2026-11-07T13:52:00-06:00",
    summary:
      "The side panel's BTW history is now called Questions: the questions omp asks you and your /btw side questions, each on its own tab; its rail button counts the questions waiting for you. /btw now opens it on your side questions, with the answer, also while questions wait for you.",
    tours: [QUESTIONS_PANEL_TOUR],
  },
  {
    id: "2026-11-07-async-questions",
    when: "2026-11-07T13:07:00-06:00",
    summary:
      "omp can ask you questions without waiting for the answers, and keep working: each waits in the Questions panel's Questions for you tab, with omp's context and its choices or a box to write in, and a note if you like; the rail's Questions button counts them. Your answer goes into the chat as your message, between omp's steps; Skip leaves it to omp.",
    tours: [ASYNC_QUESTIONS_TOUR],
  },
  {
    id: "2026-11-07-mention-spaces",
    when: "2026-11-07T02:07:00-06:00",
    summary:
      "The @ menu takes names with spaces: @\"lecture 3 keeps it open up to the closing quote, as in omp's terminal, and words with a space between them (@lecture 3) keep it searching while something matches. The row you pick replaces all you typed, and a file with spaces goes in quoted.",
    tours: [MENTION_SPACES_TOUR],
  },
  {
    id: "2026-11-07-lite-host-name",
    when: "2026-11-07T02:01:00-06:00",
    summary:
      "A side panel in another app can name that app in its address (host): what that app's extensions add to your messages, such as the page you have open there, then goes only with messages sent from its panel, and their line about it shows only there. Messages from the full app carry nothing of it.",
    tours: [LITE_HOST_NAME_TOUR],
  },
  {
    id: "2026-11-06-lite-assistant",
    when: "2026-11-07T00:30:00-06:00",
    summary:
      "In another app's side panel on a computer, the chat keeps a computer's layout at any width: the desktop message box with the model, thinking level, plan mode, attach, / and @, at a computer's sizes (a phone keeps the phone's). Its empty chat greets you as that app's assistant: the app can set the greeting, suggestions you click to send and the box's text (greeting, suggest, placeholder), with no folder or keys; the header is one line in its muted colour, at its text size.",
    tours: [LITE_ASSISTANT_TOUR],
  },
  {
    id: "2026-11-06-lite-host-look",
    when: "2026-11-06T20:32:00-06:00",
    summary:
      "In another app's side panel, the chat takes that app's look: the colours, font and text size it puts in the address (bg, surface, fg, muted, border, accent, font, fontSize), from the first paint. The list of tools omp mounts when a chat starts stays out of it, and a warning or an error from the start shows as one line. The full app is unchanged.",
    tours: [LITE_HOST_LOOK_TOUR],
  },
  {
    id: "2026-11-06-math-drawn",
    when: "2026-11-06T20:21:00-06:00",
    summary:
      "Math in replies is drawn in its own fonts, the same on every device: a boxed result has its frame, a brace spans what it is under, and roots, integrals and fractions are drawn whole instead of in the browser's own math font.",
    tours: [MATH_DRAWN_TOUR],
  },
  {
    id: "2026-11-06-lite-view",
    when: "2026-11-06T19:27:00-06:00",
    summary:
      "The app can sit in another app's side panel, such as your notes app's: its address followed by /lite shows one chat and its message box, with your recent chats in the title's menu, New chat, and a button that opens the chat in the full app. It takes the light or dark look the other app asks for. Browser extensions and VS Code may always show it; any other page must be named on the computer the app runs on.",
    tours: [LITE_VIEW_TOUR],
  },
  {
    id: "2026-11-06-extension-widgets",
    when: "2026-11-06T15:03:00-06:00",
    summary:
      "omp's extensions can show lines next to the message box, as in omp's terminal: above it, or below it when they ask, changed and cleared as the extension goes. A chat you open later shows what its extensions show now.",
    tours: [EXTENSION_WIDGETS_TOUR],
  },
  {
    id: "2026-11-06-phone-no-keys",
    when: "2026-11-06T10:49:00-06:00",
    summary:
      "On a phone, nothing comes up between the message box and your keyboard any more: the row of keys is gone, as your keyboard has / @ and !. ⚡ beside Send puts your quick prompts in the keyboard's place, where Sent brings back what you sent, and ⌨ brings the keyboard back. The empty box names the model and its level on one line, and Send sits centred in the box.",
    tours: [PHONE_QUICK_KEY_TOUR],
  },
  {
    id: "2026-11-06-models-view",
    when: "2026-11-06T06:06:00-06:00",
    summary:
      "omp's Models has its Models view: the Models tab lists Recent, All models and each provider with its count, then the providers not signed in, with how to sign in to each (Sign in, for one with a sign-in page). Kind tabs and the search narrow the list, and a picked model's roles, under the list, give it a role or clear one.",
    tours: [MODELS_VIEW_TOUR],
  },
  {
    id: "2026-11-06-compaction-limit",
    when: "2026-11-06T05:52:00-06:00",
    summary:
      "omp's Models sets a model's compaction limit, as K does in omp's terminal: the picked role's model says when its chats compact and what decides it, and Compaction limit… takes a token base (400k), a fixed point (f400k) or a share of the window (80%), with omp's word on where that compacts as you type; empty goes back to omp's setting. A limit that opens the model's larger window asks first.",
    tours: [COMPACTION_LIMIT_TOUR],
  },
  {
    id: "2026-11-06-dashboard-activity",
    when: "2026-11-06T05:44:00-06:00",
    summary:
      "The dashboard's Activity lists what the rules did, newest first: each chat they paused, held again or continued, and the ones you continued, skipped or resumed by hand, with the time, the rule and the condition. A held chat says whether its prompt cache is likely still warm (paused under 5 minutes ago) or is written again when it continues.",
    tours: [ACTIVITY_TOUR],
  },
  {
    id: "2026-11-06-model-presets",
    when: "2026-11-06T05:34:00-06:00",
    summary:
      "omp's Models keeps presets: Save as… names every role's model and the default thinking level as they are, and picking a preset puts them back and moves the chat to its default model; Delete removes one. New role…, under the roles, names a role of your own, and the first model you give it creates it. They are omp's own presets and roles, so the terminal has them too.",
    tours: [PRESETS_TOUR],
  },
  {
    id: "2026-11-06-dashboard-stats",
    when: "2026-11-06T05:28:00-06:00",
    summary:
      "The dashboard shows omp's own statistics, as /stats shows them (requests, costs, models, tools and errors): Show omp's statistics starts omp's page on the server, and Open omp's statistics opens it here, on a phone too.",
    tours: [STATS_TOUR],
  },
  {
    id: "2026-11-06-role-fallbacks",
    when: "2026-11-06T05:20:00-06:00",
    summary:
      "omp's Models (Alt+M, or Roles and models… in the model menu) sets each role's fallbacks: the models omp tries, in order, when the role's model fails. Add one from the models the role takes, change the order, or remove one; omp keeps them in its settings, so the terminal uses them too.",
    tours: [FALLBACKS_TOUR],
  },
  {
    id: "2026-11-06-dashboard",
    when: "2026-11-06T05:05:00-06:00",
    summary:
      "The dashboard (Ctrl+Shift+D, or the gauge at the foot of the rail on the right; on a phone, beside Settings at the foot of the chat list): your usage windows and their pace; rules that pause the chats you pick while a condition holds (a window at a percent, the pace heading past a line before the reset, hours of the day) and continue them once none does; and the queue of the chats they hold, which continue one at a time, three minutes apart. A chat you resume by hand while it is held now runs on until the condition next starts.",
    tours: [DASHBOARD_TOUR],
  },
  {
    id: "2026-11-06-page-from-chat",
    when: "2026-11-06T04:25:00-06:00",
    summary:
      "An HTML file omp writes in a chat's folder opens as a page from the write's card: Share as a page, then Open in browser shows it on your paired devices, with its styles, scripts and pictures.",
    tours: [PAGE_FROM_CHAT_TOUR],
  },
  {
    id: "2026-11-06-phone-plus",
    when: "2026-11-06T04:21:00-06:00",
    summary:
      "On a phone, ＋ beside the message box holds a photo or file, the quick prompts, Pause while omp works, and this chat's model, thinking level, plan mode and goal. The keys a phone lacks come up with the keyboard, in one line, and go with it, so the chat has the room while you read; the empty box names the model and its level.",
    tours: [PHONE_PLUS_TOUR],
  },
  {
    id: "2026-11-06-sharing",
    when: "2026-11-06T01:15:00-06:00",
    summary:
      "Ports lists the services your chats started, and the shared ones, first; every other port on the machine folds away under Other services on this machine. A share whose service stopped says so, in Ports and in the chat's line, instead of offering a link that goes nowhere, and a page in Files offers Share as a page again. With the next server update a chat's service is shared once it has run for 5 seconds (no rows that come and go), omp's browser relay is never shared, and /stats is shared by itself.",
    tours: [SHARING_TOUR],
  },
  {
    id: "2026-11-06-roles-menu",
    when: "2026-11-06T01:00:00-06:00",
    summary:
      "omp's roles are in the model menu: the roles Ctrl+P switches between are listed at its top, each with its model and the thinking level it names, and a pick switches the chat to that role. A model a role uses carries the role's name in the list. Roles and models…, at the menu's foot and in Settings → Model, opens omp's model panel at the chat's role, where every role's model is set.",
    tours: [ROLES_MENU_TOUR],
  },
  {
    id: "2026-11-06-phone-top",
    when: "2026-11-06T00:38:00-06:00",
    summary:
      "On a phone, omp's to-do list and the chat's agents moved from the row above the message box into the top bar: the button where ⓘ was shows how far the list got and how many agents are running, and a tap opens them. The chat starts right under the status bar, and the empty bands above and below it are gone. The chat list starts a little lower, below the band iOS blurs under the status bar of the Home Screen app, so its top stays sharp.",
    tours: [PHONE_TOP_TOUR],
  },
  {
    id: "2026-11-06-thinking-menu",
    when: "2026-11-06T00:20:00-06:00",
    summary:
      "The thinking level in the message box is a menu now: click or tap it to see every level the model offers and pick one, instead of stepping through them. Shift+Tab still steps to the next.",
    tours: [THINKING_MENU_TOUR],
  },
  {
    id: "2026-11-04-attach-files",
    when: "2026-11-04T23:58:00-06:00",
    summary:
      "The paperclip in the message box, on a computer and on a phone, attaches any file: pictures go to the model with your message, and every other file is uploaded to the chat's own folder, where omp reads it and moves it where you ask. You can also drop or paste files on the box, and a file in a sent message downloads with a click.",
    tours: [ATTACH_FILES_TOUR],
  },
  {
    id: "2026-11-04-queue",
    when: "2026-11-04T02:45:00-06:00",
    summary:
      "While omp works, the button beside the message box follows what you do: with the box empty it is the square Stop, and once you type it becomes Queue, an outlined arrow that hands omp your message without stopping it, as Enter does. On a phone that is how you queue. The working line's time also keeps its room beside a long plan.",
    tours: [QUEUE_TOUR],
  },
  {
    id: "2026-11-03-chat-list",
    when: "2026-11-03T22:30:00-06:00",
    summary:
      "The chat list resizes and hides: drag its right edge, or hide it with the button at its top or Ctrl+B, and your chats get the whole window; a button at the top left brings it back.",
    tours: [CHAT_LIST_TOUR],
  },
  {
    id: "2026-11-03-questions",
    when: "2026-11-03T19:30:00-06:00",
    summary:
      "omp's questions come one at a time, as omp's own question dialog asks them: a tab for each, Next and Review, Other… to type your own, a note on an answer, and Hide to fold them into one line until you are ready. They take at most about half the chat, so the conversation stays in view.",
    tours: [QUESTIONS_TOUR],
  },
  {
    id: "2026-11-03-browser",
    when: "2026-11-03T12:18:00-06:00",
    summary:
      "A Browser panel chooses the browser chats use: a Chrome on the app's computer, shown live in the panel, where you click and type and chats drive the same tabs; or your own Edge on your computer, through omp's relay, for 30 minutes at a time.",
    tours: [BROWSER_TOUR],
  },
  {
    id: "2026-11-02-running",
    when: "2026-11-02T22:10:00-06:00",
    summary:
      "Chats that run in other folders are listed at the top of the chat list, with their folder's name and their mark: open one from there in a window, or stop it.",
    tours: [RUNNING_TOUR],
  },
  {
    id: "2026-11-02-ports",
    when: "2026-11-02T20:47:00-06:00",
    summary:
      "A Ports panel lists the services running on the app's computer: share one and open it in the browser on your paired devices. A service a chat starts is shared by itself, and an HTML file in Files opens as a page.",
    tours: [PORTS_TOUR],
  },
  {
    id: "2026-11-02-connection",
    when: "2026-11-02T15:10:00-06:00",
    summary:
      "The foot of the chat list shows whether the app is connected, reconnecting or disconnected, and a click reconnects at once. A link that stops answering is noticed and opened again.",
    tours: [CONNECTION_TOUR],
  },
  {
    id: "2026-11-02-paired-only",
    when: "2026-11-02T11:38:00-06:00",
    summary:
      "Only paired devices reach the app: its link opens it on the server's own computer only, and every other device pairs once with a code.",
    tours: [PAIRED_ONLY_TOUR],
  },
  {
    id: "2026-11-02-usage-pause",
    when: "2026-11-02T11:14:00-06:00",
    summary:
      "Mark a chat in Usage to pause it when its provider's 5-hour window reaches its own percent (95 unless you change it); it goes on when the window resets.",
    tours: [USAGE_PAUSE_TOUR],
  },
  {
    id: "2026-11-02-command-keys",
    when: "2026-11-02T10:12:00-06:00",
    summary:
      "With an iPad's keyboard or on a Mac, every Ctrl key works with ⌘ too, and the app lists its keys with ⌘.",
    tours: [COMMAND_KEYS_TOUR],
  },
  {
    id: "2026-11-02-sign-in-page",
    when: "2026-11-02T03:03:00-06:00",
    summary:
      "A sign-in shows its page with Open and Copy link, takes the code or address it asks for in Settings or in the chat, and Cancel sign-in stops it.",
    tours: [SIGN_IN_PAGE_TOUR],
  },
  {
    id: "2026-11-02-attach-images",
    when: "2026-11-02T02:45:00-06:00",
    summary:
      "On a phone or a tablet, the message box has a button that adds photos or pictures to your message from the device's own picker.",
    tours: [ATTACH_IMAGES_TOUR],
  },
  {
    id: "2026-11-02-files",
    when: "2026-11-02T02:40:00-06:00",
    summary:
      "A Files panel in the side panel: the chat folder's files from any device, with previews, an editor whose saves stop and ask when the file changed on disk, uploads, downloads, and deletes you can undo.",
    tours: [FILES_TOUR],
  },
  {
    id: "2026-11-01-tablet-touch",
    when: "2026-11-01T22:32:00-06:00",
    summary:
      "On a tablet the chat list, the message box, the side panels and Settings have controls a finger's size, and a column's edge can be dragged from close to its line.",
    tours: [TABLET_TOUCH_TOUR],
  },
  {
    id: "2026-11-01-phone-touch",
    when: "2026-11-01T18:30:00-06:00",
    summary:
      "On a phone, menus come up from the foot of the screen with rows a thumb's size, and a tap above one closes it; hold one of your messages for Copy and Edit; a reply's thinking and tool rows and the tours card are full-size too.",
    tours: [PHONE_TOUCH_TOUR],
  },
  {
    id: "2026-11-01-mcp-sign-in",
    when: "2026-11-01T15:14:00-06:00",
    summary:
      "Settings → Tools → MCP servers: Sign in again signs in to an MCP server from the device you use, its page opening there and the address your browser ends on pasted in place; a provider's sign-in page now opens on another device too.",
    tours: [MCP_SIGN_IN_TOUR],
  },
  {
    id: "2026-11-01-usage-continue",
    when: "2026-11-01T10:42:00-06:00",
    summary:
      "A chat a usage limit stopped now continues by itself a minute after the limit resets, even with every window closed: the failed request says when, with Continue now and Don't continue, and the chat list marks it with a clock.",
    tours: [USAGE_CONTINUE_TOUR],
  },
  {
    id: "2026-10-31-phone-settings",
    when: "2026-10-31T22:50:00-05:00",
    summary:
      "On a phone, Settings fill the screen: the sections as rows with ›, each a screen with ‹ Settings and Done; the theme and What's new moved there from the list's ⋯ menu, which is gone.",
    tours: [PHONE_SETTINGS_TOUR],
  },
  {
    id: "2026-10-31-chat-details",
    when: "2026-10-31T22:40:00-05:00",
    summary:
      "On a phone, a chat's details (usage, agents, progress, jobs, side questions) open from ⓘ in its top bar as a screen of their own, with named tabs; the list's ⋯ menu no longer holds them.",
    tours: [CHAT_DETAILS_TOUR],
  },
  {
    id: "2026-10-31-zoom",
    when: "2026-10-31T21:50:00-05:00",
    summary:
      "In the desktop window, Ctrl + and Ctrl − zoom the whole window and Ctrl 0 brings it back to 100%; the window keeps its zoom for the next start.",
    tours: [ZOOM_TOUR],
  },
  {
    id: "2026-10-31-pause-list",
    when: "2026-10-31T21:40:00-05:00",
    summary: "The chat list marks a paused chat, in every window, wherever the chat is open.",
    tours: [PAUSE_LIST_TOUR],
  },
  {
    id: "2026-10-31-themes",
    when: "2026-10-31T21:10:00-05:00",
    summary:
      "33 themes, each readable throughout: Catppuccin, Tokyo Night, Rosé Pine, Nord, Gruvbox, Dracula, Solarized, Everforest, Kanagawa, One, Ayu and GitHub. Settings → App shows them as cards; point at one to see the app in it.",
    tours: [THEMES_TOUR],
  },
  {
    id: "2026-10-31-pause",
    when: "2026-10-31T17:10:00-05:00",
    summary:
      "Pause a chat with /pause or the Pause button: every agent holds at its next step until you resume. Pause all chats in the Jobs tab and the palette.",
    tours: [PAUSE_TOUR],
  },
  {
    id: "2026-10-31-phone",
    when: "2026-10-31T12:45:00-05:00",
    summary:
      "On a phone: the app opens on a new chat, a key row and quick prompts above the keyboard, and a tidier chat list.",
    tours: [PHONE_TOUR],
  },
  {
    id: "2026-10-31-devices",
    when: "2026-10-31T05:58:00-05:00",
    summary:
      "Pair a phone or another computer with a code or a QR code; Settings → App → Devices lists them and removes one.",
    tours: [DEVICES_TOUR],
  },
  {
    id: "2026-10-31-jobs",
    when: "2026-10-31T05:20:00-05:00",
    summary:
      "A Jobs panel: the commands and subagents omp runs in the background, their output, and Cancel job.",
    tours: [JOBS_TOUR],
  },
  {
    id: "2026-10-31-provider-accounts",
    when: "2026-10-31T01:52:00-05:00",
    summary:
      "Several accounts for one provider in Settings → Providers: add another, sign one out.",
    tours: [PROVIDER_ACCOUNTS_TOUR],
  },
  {
    id: "2026-10-30-iphone",
    when: "2026-10-30T23:30:00-05:00",
    summary:
      "omp on an iPhone: add it to the Home Screen, clear of the notch and the home bar, the message box above the keyboard.",
    tours: [IPHONE_TOUR],
  },
  {
    id: "2026-10-30-whats-new",
    when: "2026-10-30T22:40:00-05:00",
    summary:
      "This list of updates and their tours; after an update, its card names the new tours and shows them one after another.",
    tours: [WHATS_NEW_TOUR],
  },
  {
    id: "2026-10-30-model-menu",
    when: "2026-10-30T18:44:00-05:00",
    summary:
      "A model menu with Favorites, Recent and each provider's newest models; hide the ones you never use.",
    tours: [MODEL_MENU_TOUR],
  },
  {
    id: "2026-10-30-side-rail",
    when: "2026-10-30T14:12:00-05:00",
    summary: "Side questions stay beside the chat, and a rail at the right edge opens each panel.",
    tours: [SIDE_RAIL_TOUR],
  },
  {
    id: "2026-10-30-inbox",
    when: "2026-10-30T10:06:00-05:00",
    summary: "An inbox: a bell for the chats that need you.",
    tours: [INBOX_TOUR],
  },
  {
    id: "2026-10-30-notes",
    when: "2026-10-30T09:30:00-05:00",
    summary:
      "omp's short notes show above the message box, and windows open with Tern's short pop.",
    tours: [NOTES_TOUR],
  },
  {
    id: "2026-10-30-agents-progress",
    when: "2026-10-30T09:19:00-05:00",
    summary:
      "The side panel gains Subagents and Progress: the chat's subagents, the goal, the todo list and plan mode.",
    tours: [AGENTS_PROGRESS_TOUR],
  },
  {
    id: "2026-10-30-model-hub",
    when: "2026-10-30T09:18:00-05:00",
    summary: "A model and a thinking level for each of omp's roles.",
    tours: [MODEL_HUB_TOUR],
  },
  {
    id: "2026-10-30-side-panel",
    when: "2026-10-30T08:41:00-05:00",
    summary: "A side panel beside your chats, with Usage first.",
    tours: [SIDE_PANEL_TOUR],
  },
  {
    id: "2026-10-30-side-questions",
    when: "2026-10-30T08:37:00-05:00",
    summary: "Ask omp a side question with /btw, also while it works.",
    tours: [SIDE_QUESTIONS],
  },
  {
    id: "2026-10-30-roles",
    when: "2026-10-30T05:02:00-05:00",
    summary: "Switch the chat to another role's model, as in omp.",
    tours: [MODELS_AND_ROLES],
  },
  {
    id: "2026-10-30-folders",
    when: "2026-10-30T03:36:00-05:00",
    summary: "Switch folders from the top of the chat list.",
    tours: [FOLDERS],
  },
  {
    id: "2026-10-30-tours",
    when: "2026-10-30T03:26:00-05:00",
    summary: "Click-through tours of the basics.",
    tours: [YOUR_CHATS, MESSAGE_BOX_TOUR, INSIDE_A_CHAT, PALETTE_AND_SETTINGS],
  },
];

/** Every tour, oldest first: the palette's order. */
export const TOURS: readonly Tour[] = [...UPDATES].reverse().flatMap((update) => update.tours);
