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
      text: "The chats in this folder, with the newest first and the pinned ones at the top. Chats that wait for an approval or an answer are listed first, followed by running chats. The list does not change its order while you point at it, and pinned chats keep their places. Select a chat to show it.",
      action: next,
    },
    {
      target: SEARCH_CHATS,
      title: "Search chats",
      text: "Enter part of a chat's title. The chats in this folder are listed first, followed by the chats in your other folders.",
      action: next,
    },
    {
      target: NEW_CHAT_BUTTON,
      title: "A new chat",
      text: "<b>＋</b> or {newChat} starts a chat in this folder.",
      action: next,
      notOnPhone: true,
    },
    {
      target: null,
      title: "More windows",
      text: "In the desktop window, {newWindow} opens another window on the same server. You can close each window separately.",
      action: next,
      desktopOnly: true,
    },
    {
      target: part("theme"),
      title: "Light or dark",
      text: "Select light or dark, or match the system.",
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
  text: "On a phone, <b>＋</b> contains the chat's settings, photos and files. Tap it.",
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
      text: "{send} sends a message. While the chat works, {send} steers the reply, {followUp} queues a message, and the Stop button stops the chat. {newline} starts a new line.",
      action: next,
    },
    {
      target: MESSAGE_BOX,
      title: "Commands",
      text: "Enter <b>/</b> to see the commands.",
      action: { kind: "appears", selector: MENU },
    },
    {
      target: MESSAGE_BOX,
      title: "Mention a file",
      text: "Delete the /, then enter <b>@</b> and part of a file name.",
      action: { kind: "appears", selector: `${MENU}[data-kind="file"]` },
    },
    {
      target: MESSAGE_BOX,
      title: "Run a command",
      text: "Clear the box and enter <b>!</b> to run a shell command without the model, or <b>$</b> to run Python. Clear the box again afterwards.",
      action: { kind: "appears", selector: part("shell-mode") },
    },
    PLUS_STEP,
    {
      target: part("model"),
      title: "The model",
      text: "{model} or this button opens the list of models. Try it, then press Esc to close the list.",
      action: keys("model"),
    },
    {
      target: part("thinking"),
      title: "Thinking",
      text: "{thinkingLevel} switches to the next thinking level. Select the level to see all of them. Try the key.",
      action: keys("thinkingLevel"),
    },
    {
      // On a computer the bar shows Plan only while it is on (2026-11-26): the key's step points at the box.
      target: MESSAGE_BOX,
      title: "Plan mode",
      text: "{planMode} turns on plan mode. The chat then plans first, and changes nothing until you approve the plan. The button is visible while plan mode is on. Try it.",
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
      title: "Images and drafts",
      text: "Paste or drop images here. Your text is saved, even after a reload, and you can write before a chat is ready.",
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
      text: "{foldTools} expands or collapses all tool cards. Try it.",
      action: keys("foldTools"),
    },
    {
      target: MIDDLE,
      centred: true,
      title: "Collapse them again",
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
      text: "While the chat has subagents, {helper} shows the running subagent with its current work, Stop, and a message box. Press {helper} or Esc to return to the chat.",
      action: next,
    },
    {
      target: part("todos"),
      title: "Todos",
      text: "When the chat uses a to-do list, this shows the progress. Select it to see the list.",
      action: next,
    },
    {
      target: MESSAGE_BOX,
      title: "Goals",
      text: "In the palette ({palette}), “Set a goal for this chat…” gives it an objective and a token budget. You can then pause, resume or cancel the goal.",
      action: next,
    },
    {
      target: MESSAGE_BOX,
      title: "When the chat asks",
      text: "Approvals and questions appear above the message box. {followUp} approves and {deny} denies. Questions mark the recommended answer.",
      action: next,
    },
    {
      target: MIDDLE,
      centred: true,
      title: "Correct a turn",
      text: "A failed request offers Retry ({retry}) and Switch model. Point to one of your messages and select Edit to change it and send it again.",
      action: next,
    },
  ],
};

const PALETTE_AND_SETTINGS: Tour = {
  id: "palette-settings-2026-10-30",
  title: "Palette, shortcuts and settings",
  minutes: 2,
  sandbox: false,
  steps: [
    {
      target: MIDDLE,
      centred: true,
      title: "The palette",
      text: "{palette} opens the palette with commands, files, chats and models. Try it.",
      action: { kind: "appears", selector: PALETTE },
    },
    {
      target: PALETTE,
      title: "Filter the results",
      text: "The tabs at the top show only one type. Enter text to search. Esc closes the palette.",
      action: { kind: "disappears", selector: PALETTE },
    },
    {
      target: MIDDLE,
      centred: true,
      title: "Keyboard shortcuts",
      text: "{shortcuts} lists all keyboard shortcuts. Try it.",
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
      text: "{settings} or this gear opens the settings of the app and of your chats, with a search. Changed settings have a dot and Reset. Try it.",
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
      text: "A chat works in a folder, and the list shows the chats of that folder. New chat starts a chat here.",
      action: next,
    },
    {
      target: FOLDER,
      title: "Switch folders",
      text: "Select this to see the folders that have chats. <b>Open a folder…</b> accepts any path.",
      action: { kind: "appears", selector: FOLDER_MENU },
    },
    {
      target: FOLDER_MENU,
      title: "Select a folder",
      text: "Select a folder to see its chats, or press Esc to stay here. The app remembers your selection.",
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
      text: "{nextRole} switches this chat to the model of the next role, such as smol, default or slow. Try it.",
      action: keys("nextRole"),
    },
    {
      target: part("model"),
      title: "Switch back",
      text: "The roles appear above the box for a moment, with the current one highlighted. {previousRole} switches back.",
      action: keys("previousRole"),
    },
    {
      target: part("model"),
      title: "Any model",
      text: "{model} or this button selects any model for this chat only. {modelHub} sets the model of each role.",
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
      text: "Select the model, or press {model}.",
      action: { kind: "appears", selector: MODEL_MENU },
    },
    {
      target: part("model-star"),
      title: "Star a model",
      text: "Starred models are listed first, under <b>Favorites</b>, on all your devices. Select the star or press {starModel} to star or unstar the highlighted model.",
      action: { kind: "click" },
    },
    {
      target: MODEL_MENU,
      title: "Favorites, recent and other models",
      text: "Your favorites are followed by recently used models, then by all models of each provider, newest first. The eye next to a model hides it ({hideModel}). Hidden models are collapsed at the bottom, and the search still finds them.",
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
      title: "Ask a side question",
      text: "Enter <b>/btw</b>, select it in the menu with Enter, and press Enter again. The side panel opens <b>Side questions</b>, where this chat's side questions are saved.",
      action: { kind: "appears", selector: BTW_PANEL },
    },
    {
      target: BTW_PANEL,
      title: "Your side questions",
      text: "Ask about this chat in the field below, even while the agent works. The answer appears here and stays out of the chat. <b>Follow-up</b> continues the question shown, <b>New question</b> starts another, and <b>Copy answer</b> copies the answer. <b>/btw</b> with a question in the message box asks here too. You can close the panel while an answer is written. The chat tells you when it is ready.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Open it again",
      text: "<b>/btw</b>, the button on this bar and {palette} open it again.",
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
      text: "The agent can ask you a question and continue to work. The question waits in <b>Questions</b>, under <b>Questions for you</b>. The button on this bar shows the number of waiting questions. Select or write an answer, add a note if you like, and select <b>Send answer</b>. It is sent to the chat as your message. <b>Skip</b> sends nothing.",
      action: next,
    },
  ],
};

/** The side panel's BTW history became Side questions. */
const QUESTIONS_PANEL_TOUR: Tour = {
  id: "questions-panel-2026-11-07",
  title: "The Side questions panel",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Side questions",
      text: "<b>Side questions</b> contains what you asked about this chat on the side. <b>/btw</b> opens it. A question that stops a chat is at the top of its <b>Workbench</b>, and the Workbench button on this bar shows how many wait.",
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
      text: "Your answers wait in <b>Questions</b> under <b>Ready to send</b>, where you can still change them with <b>Edit</b>. They are sent together as one message when every open question is answered or skipped. <b>Send answers</b> sends the finished ones earlier.",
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
      text: "In <b>Questions</b>, Enter finishes a written answer and moves to the next question, then to the send button. It never sends the card. The button sends it, and so does Ctrl+Enter (⌘+Enter on a Mac). Shift+Enter starts a new line.",
      action: next,
    },
  ],
};

/** Answers to separate asks wait for each other too (2026-11-07). */
const ANSWERS_ACROSS_ASKS_TOUR: Tour = {
  id: "answers-across-asks-2026-11-07",
  title: "Answers to separate questions",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Answers to separate questions",
      text: "When a chat asks questions at different times, your answers are collected in <b>Questions</b>, under <b>Ready to send</b>. <b>Send answers</b> sends the finished answers as one message, and the other questions stay open. When every question is answered or skipped, the answers are sent automatically.",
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
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: `${SETTINGS_SHEET} [aria-label="Search settings"]`,
      title: "Search",
      text: "Enter a search term to filter the settings. On a phone, the results appear below the field, with the place where changes are saved. Clear the field to see the sections again.",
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
      text: "{dashboard} or this button opens the dashboard in the middle of the window. Press it again to return to the previous view. Open it.",
      action: { kind: "appears", selector: DASHBOARD },
    },
    {
      target: `${DASHBOARD} [aria-label="Dashboard parts"]`,
      title: "Sections",
      text: "This bar opens each section.",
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
      target: `${DASHBOARD} #dashboard-now`,
      title: "Questions from all chats",
      text: "Questions that any chat asked while it continued to work appear here, under the chat's name. An answer waits until all questions of its chat are answered. The answers are then sent to the chat as your message.",
      action: next,
    },
    {
      target: `${DASHBOARD} [aria-label="To-do list"]`,
      title: "One to-do list",
      text: "One list for you and your chats, which stays when a chat ends. You can add, check off, start, edit and reorder items. Each change shows who made it, and <b>Undo</b> reverses it. Agents use the tool <b>shared_todos</b> to read, add, start and complete items.",
      action: next,
    },
    {
      target: `${DASHBOARD} [aria-label="Copy in SiYuan"]`,
      title: "A copy in SiYuan",
      text: "Keep a copy at the end of a SiYuan page. It is updated after each change, and items that you check off there are completed here too.",
      action: next,
    },
    {
      target: `${DASHBOARD} [aria-label="Statistics"]`,
      title: "Statistics",
      text: "The statistics for 24 hours, 7 days or 30 days. They show requests, cost, tokens, cache, failures, the cost per hour or day, and the most expensive models. A link opens the full page.",
      action: next,
    },
  ],
};

/** What waits on the dashboard's button, and the new ways to add to the to-do list (2026-11-09, D7h). */
const DASHBOARD_EXTRAS_TOUR: Tour = {
  id: "dashboard-extras-2026-11-09",
  title: "Waiting for you",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("dashboard-button"),
      title: "Waiting for you",
      text: "This button shows the number of unanswered questions in all chats and of to-dos due today or earlier. <b>Add to the to-do list</b> is in a chat's menu, and <b>Add a to-do</b> is in the palette. You can copy the list as Markdown.",
      action: next,
    },
  ],
};

/** Skip means no answer (2026-11-09). */
const SKIP_TOUR: Tour = {
  id: "skip-2026-11-09",
  title: "Skip sends no answer",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Skip",
      text: "<b>Skip</b> in <b>Questions</b> now sends nothing to the agent. Your other answers are still sent together as one message. If you skip every question, no message is sent.",
      action: next,
    },
  ],
};

/** The lite view finds a chat and opens it in the desktop app (2026-11-09). */
const LITE_FIND_TOUR: Tour = {
  id: "lite-find-2026-11-09",
  title: "Search chats in a panel and open them in the desktop app",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "In a panel",
      text: "In a panel of another app, select the chat's name to see the recent chats of the folder. <b>Search chats</b> finds any chat by its title. The arrow next to it opens the chat in the full app. Select <b>Open in the desktop app</b> in its menu to use the desktop app instead. The panel remembers this choice. The desktop app supports this from this update on.",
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
      text: "Install <b>omp-app-vscode</b> from this release's files in VS Code (Extensions → ⋯ → Install from VSIX) and enter the address of this app. The chat appears in the right side bar (Ctrl+Alt+B) and works in the folder that is open there. You approve each change as a diff, and each command is asked first.",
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
      text: `With <b>${brand.name}-vscode</b> from this release, VS Code shows ${brand.name} in its right side bar (Ctrl+Alt+B). If the panel cannot display the app, it shows the reason, such as an unreachable address or an outdated app. Select <b>Try again</b> afterwards.`,
      action: next,
    },
  ],
};

/** Panels need no switch: pairing is the lock (2026-11-12). */
const INTEGRATIONS_GONE_TOUR: Tour = {
  id: "integrations-gone-2026-11-12",
  title: "Panels are always available",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Panels are always available",
      text: `Settings → App → Integrations was removed. Browser extensions (Firefox, Zen, Chrome) and VS Code can always display ${brand.name} in a panel. Each panel must still be paired once before it can be used.`,
      action: next,
    },
  ],
};

/** A long message from another agent starts folded in the chat (2026-11-12). */
const NOTE_FOLD_TOUR: Tour = {
  id: "note-fold-2026-11-12",
  title: "Long agent messages are collapsed",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Long agent messages are collapsed",
      text: "A long message from another agent shows the sender and the start of its first line. Select it to expand or collapse it. Short messages are shown in full.",
      action: next,
    },
  ],
};

/** The Firefox and Zen sidebar stays open with one chat, pointed at the tab in front (2026-11-12). */
const ZEN_ONE_CHAT_TOUR: Tour = {
  id: "zen-one-chat-2026-11-12",
  title: "One sidebar chat for the whole window",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "One sidebar chat for the whole window",
      text: "The Firefox and Zen sidebar now stays open with one chat when you switch tabs. The label above the message box names the active tab, which is included in your next message. The reply works only in that tab until it ends. <b>New chat</b> starts another chat. This requires <b>omp-app-zen</b> from this release.",
      action: next,
    },
  ],
};

/** About and updates, omp: the omp the chats run on, and its automatic updates (2026-11-13). */
const OMP_UPDATES_TOUR: Tour = {
  id: "omp-updates-2026-11-13",
  title: `${OMP} in Settings`,
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: `${OMP} is under <b>App</b>, the settings of this app. Select it.`,
      action: { kind: "click" },
    },
    {
      target: part("omp-updates"),
      title: OMP,
      text: `The ${OMP} version of your chats. If ${OMP} is updated at night, select the row to turn automatic updates on or off and to see the last result.`,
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
      text: "When the program of a paused chat restarts, after a crash or an update, the chat now stays paused. Messages that you send wait until you resume it.",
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
      text: "On an iPhone, an iPad and in the desktop app, running chats now open faster. Their history is displayed in one step. What's new loads only the updates that you scroll to.",
      action: next,
    },
  ],
};

/** Sending in a long chat does less: the What's new list is no longer rebuilt behind the scenes (2026-11-12). */
const LIGHTER_SEND_TOUR: Tour = {
  id: "lighter-send-2026-11-12",
  title: "Sending is faster",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Sending is faster",
      text: "The app rebuilt the hidden What's new list after every message from the server. This took about a third of the time of sending in a long chat. The list is now built only while it is open.",
      action: next,
    },
  ],
};

/** Settings, the dashboard and the first file open at once the first time too (2026-11-12). */
const FIRST_OPEN_TOUR: Tour = {
  id: "first-open-2026-11-12",
  title: "Settings, the dashboard and files open immediately",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("settings"),
      title: "Fast settings",
      text: "{settings} or this gear now opens the settings immediately. Before, the first time took about a third of a second. Try it.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes the settings. The dashboard and the first file in the Files panel now also open faster.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** The pairing page in a panel says which app it is inside (2026-11-12). */
const PAIRING_NOTICE_TOUR: Tour = {
  id: "pairing-notice-2026-11-12",
  title: "The pairing page names the surrounding app",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "The pairing page names the surrounding app",
      text: "In a panel of another app (a browser extension or VS Code), the pairing page now names that app. It explains that pairing gives the app this device's key. The notification of a pairing request contains the same information.",
      action: next,
    },
  ],
};

/** Settings, the dashboard and the palette open at once (2026-11-12). */
const OPENS_AT_ONCE_TOUR: Tour = {
  id: "opens-at-once-2026-11-12",
  title: "Settings and the palette open immediately",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Settings and the palette open immediately",
      text: "Settings and the dashboard now load in the background after the app starts, so they open immediately. The palette (Ctrl+K) is also faster. It first shows the app's commands and the first chats and models. It explains how to find themes, tours and the chat's commands. A search shows the first 30 results of each type.",
      action: next,
    },
  ],
};

/** A setting's switch or choice moves when it is clicked (2026-11-12). */
const SETTINGS_AT_ONCE_TOUR: Tour = {
  id: "settings-at-once-2026-11-12",
  title: "Settings respond immediately",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Settings respond immediately",
      text: "In Settings, a switch or menu now shows its new value immediately, before the server has saved it. If the server cannot save it, the setting changes back and shows the reason. Scrolling up in a long chat is no longer delayed after it was renamed.",
      action: next,
    },
  ],
};

/** A pairing request from a panel inside another app says so, and which app (2026-11-12). */
const PAIRING_ORIGIN_TOUR: Tour = {
  id: "pairing-origin-2026-11-12",
  title: "Panels name the surrounding app",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Panels name the surrounding app",
      text: "When a panel in another app requests pairing, the prompt now shows <b>In a panel inside</b> with the app's name. It also shows if that app was paired before. Settings → App → Devices contains the same information. A one-time code in an address (<b>#pair=</b>, used by QR codes) works only outside of other apps.",
      action: next,
    },
  ],
};

/** omp's statistics answer at once (2026-11-12). */
const STATS_AT_ONCE_TOUR: Tour = {
  id: "stats-at-once-2026-11-12",
  title: "Statistics load immediately",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Statistics load immediately",
      text: "The dashboard's overview, Statistics and Usage → This chat no longer wait for the statistics page, which now updates continuously. If an update takes longer than ten seconds, the previous numbers are shown.",
      action: next,
    },
  ],
};

/** A device that pairs is named for what it is and the computer it is on (2026-11-12). */
const DEVICE_NAMES_TOUR: Tour = {
  id: "device-names-2026-11-12",
  title: "Clearer device names",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Clearer device names",
      text: 'A newly paired device is now named after its app and computer, such as "Zen sidebar on my-laptop". Before, it was named "Linux · Firefox", for example. The computer\'s name comes from Tailscale or the system. You can change it during pairing and in Settings → App → Devices.',
      action: next,
    },
  ],
};

/** Lists answer at once after a long chat changes (2026-11-12). */
const LONG_CHATS_TOUR: Tour = {
  id: "long-chats-2026-11-12",
  title: "Lists load immediately",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Lists load immediately",
      text: "The chat list no longer waits while the server loads a long chat that was renamed. The list shows the previous state and updates afterwards.",
      action: next,
    },
  ],
};

/** The Firefox and Zen sidebar binds the tab in front by itself, and a chat never written in stops soon (2026-11-12). */
const ZEN_ALWAYS_ON_TOUR: Tour = {
  id: "zen-always-on-2026-11-12",
  title: "The sidebar is always active",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "The sidebar is always active",
      text: "The Firefox and Zen sidebar no longer asks before it starts. The active tab gets its previous chat or a new one. An unused chat stops 30 seconds after you leave its tab. It continues if it contains a draft, a queued message or a budget. Text that you select yourself is sent with your message, and the label shows it. <b>Do not send this</b> applies to the site until you go to another one. This requires <b>omp-app-zen</b> from this release.",
      action: next,
    },
  ],
};

/** A panel's key goes in its connection's handshake, and the sidebar's tools know the app by each of its names (2026-11-12). */
const PANEL_KEY_TOUR: Tour = {
  id: "panel-key-2026-11-12",
  title: "Keys of panels are no longer in addresses",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Keys of panels are no longer in addresses",
      text: `The Firefox and Zen sidebar and the VS Code panel no longer send their key in the address. A proxy could log it there. You do not need to change anything. The sidebar's tools also cannot open ${brand.name}'s own pages under any address of this computer.`,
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
      text: `In the Firefox and Zen sidebar, a chat's tools can no longer use ${brand.name}'s own pages. A chat therefore cannot answer its own approval. The address of a tab is sent without its query and fragment. The browser's key is sent only to the paired address. This requires <b>${brand.name}-zen</b> from this release.`,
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
      text: "<b>Copy</b> for code blocks and messages now works in the VS Code panel. This requires <b>omp-app-vscode</b> from this release.",
      action: next,
    },
  ],
};

/** Another server, in Settings → App → Server; the banner's Change server and the desktop's page lead there (2026-11-09). */
const CHANGE_SERVER_TOUR: Tour = {
  id: "change-server-2026-11-09",
  title: "Switch servers",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "Select <b>App</b>.",
      action: { kind: "click" },
    },
    {
      target: part("server"),
      title: "The server",
      text: "This shows the connected server, and you can enter the address of another one. The desktop app also lists previously opened servers. If the connection is lost, <b>Change server</b> in the banner opens this page. In the desktop app, the error page also offers <b>Try again</b> and another address.",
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
      title: "One row at any width",
      text: "On a computer, the model, the thinking level, Plan and Send stay in one row below the message box. In a narrow window, the model's name is shortened, and the thinking level and Plan show only their icons.",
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
      title: "All questions in one card",
      text: "The agent's questions appear above the message box as one card. Recommended answers are already selected, and <b>Other…</b> accepts your own answer. <b>Submit</b> or Enter sends all answers, and <b>Skip</b> or Esc sends none. <b>Hide</b> collapses the card to one line.",
      action: next,
    },
  ],
};

/** The Questions panel holds all a chat waits on you for: cards per ask, Read all, plans, omp's questions (2026-11-10). */
const EVERYTHING_THAT_WAITS_TOUR: Tour = {
  id: "everything-that-waits-2026-11-10",
  title: "Everything waiting for you",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("chat-details-button"),
      title: "Questions and plans in one place",
      text: "On a phone, a chat's <b>Questions</b> are in its details. Select ⓘ or the counts in the top bar.",
      action: { kind: "click" },
      phoneOnly: true,
    },
    {
      target: SIDE_PANEL,
      title: "Everything waiting for you in a chat",
      text: "The <b>Questions</b> tab contains everything that waits for you in a chat, and shows the number. This includes plans with <b>Approve</b> and <b>Keep planning</b>, questions that stop the chat, and questions that do not. Recommended answers are already selected, and each question has <b>Skip</b>. <b>Read all</b> opens a long question or plan in full screen. You can answer here or in the chat.",
      action: next,
      phoneOnly: true,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Questions and plans in one place",
      text: "<b>Questions</b> now contains everything that waits for you in a chat, and its button shows the number. This includes plans with <b>Approve</b> and <b>Keep planning</b>, questions that stop the chat, and questions that do not. Recommended answers are already selected, and each question has <b>Skip</b>. <b>Read all</b> opens a long question or plan in a large view. You can answer here or in the chat. The dashboard lists these questions too.",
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
      text: "Scroll up in a long chat to load earlier messages automatically. The top shows <b>Loading earlier messages…</b> in the meantime. If loading fails, <b>Try again</b> appears, and the app also retries when the connection is restored. At the first message, the top shows <b>Beginning of the chat</b> with the date.",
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
      title: "Add secret",
      text: "Paste a key or a password here and enter a name. The agent sees only a placeholder, and the value is inserted in commands that use it. When the agent saves a value for you, a notice offers <b>Copy</b>. Your secrets are in Settings → Providers → <b>Secrets</b>.",
      action: next,
    },
  ],
};

/** Secrets kept from the AI more thoroughly, after a review of Hide Secrets (2026-11-11). */
const SECRETS_GUARD_TOUR: Tour = {
  id: "secrets-guard-2026-11-11",
  title: "Better protection of secrets",
  minutes: 1,
  sandbox: false,
  steps: [
    PLUS_STEP,
    {
      target: part("add-secret"),
      title: "Where secrets stay hidden",
      text: "Saved secrets are now also hidden in notes about background commands, in the agent's instructions and in summaries. A removed secret stops working immediately, even in running chats. Images in a reply are links that you open yourself, so nothing is loaded automatically.",
      action: next,
    },
  ],
};

/** A secret goes only into commands, and a running chat takes a new one in with no restart (2026-11-11). */
const SECRETS_COMMANDS_TOUR: Tour = {
  id: "secrets-commands-2026-11-11",
  title: "Secrets are used only in commands",
  minutes: 1,
  sandbox: false,
  steps: [
    PLUS_STEP,
    {
      target: part("add-secret"),
      title: "Only commands receive secrets",
      text: "A saved secret is inserted only in commands (bash, eval), which you can read in full in the card. All other tools with a secret's placeholder are blocked, such as writing a file or opening a page. A new secret works immediately in running chats.",
      action: next,
    },
  ],
};

/** On an iPhone or an iPad, a swipe up stops at the top of what is loaded (2026-11-11). */
const SWIPE_STOPS_TOUR: Tour = {
  id: "swipe-stops-2026-11-11",
  title: "Scrolling up in a long chat on an iPhone",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Scrolling stops at loaded messages",
      text: "On an iPhone or iPad, scrolling up stops at the top of the loaded messages, where <b>Loading earlier messages…</b> appears. They are added when scrolling stops, and your position stays the same. Then you can continue to scroll.",
      action: next,
    },
  ],
};

/** A side panel in a narrow window: the chat list steps aside so the chat keeps its room (2026-11-10). */
const LIST_STEPS_ASIDE_TOUR: Tour = {
  id: "list-steps-aside-2026-11-10",
  title: "More space next to a side panel",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "The chat list is hidden automatically",
      text: "In a narrow window, the chat list is hidden while a side panel is open. The button before the tabs or {chatList} shows the list and closes the panel.",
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
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The debug log is under <b>App</b>, the settings of this app. Select it.",
      action: { kind: "click" },
    },
    {
      target: part("debug-log"),
      title: "Debug log",
      text: "If something goes wrong, <b>Save debug log</b> downloads a file for your issue report. It contains the app's versions, the last lines of its log and the page's errors. You can also enter <b>debug</b> in the palette ({palette}).",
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
      text: "This bar at the right edge opens the side panel next to your chats. {sidePanel} also shows or hides it. Select <b>Usage</b>, the first button.",
      action: { kind: "appears", selector: SIDE_PANEL },
    },
    {
      target: SIDE_PANEL,
      title: "Usage",
      text: "For the current chat, this shows the used context, messages, tokens and cost, updated after every reply. Below are the limits of your accounts and their reset times.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Hide it",
      text: "Select the panel's button again, or press {sidePanel}. The palette also contains this command. The app remembers if the panel is open.",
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
      text: "{modelHub} opens the models, where you set the model of each role. Try it.",
      action: { kind: "appears", selector: MODEL_HUB },
    },
    {
      target: MODEL_HUB,
      title: "Each role's model",
      text: "The roles are on the left with their models. <b>auto</b> means that the model is selected automatically. Select a model on the right to assign it to the role. <b>Default</b> also changes this chat. {nextRole} switches between the other roles, and the agent uses them for other work (subagents, commit messages, …). You can also set the thinking level, and <b>Clear role</b> removes the model. Esc closes the view.",
      action: { kind: "disappears", selector: MODEL_HUB },
    },
  ],
};

/** #2838 part 3: presets and roles of one's own in omp's Models. */
const PRESETS_TOUR: Tour = {
  id: "model-presets-2026-11-06",
  title: "Presets and custom roles",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Models",
      text: "{modelHub} opens the models. Try it.",
      action: { kind: "appears", selector: MODEL_HUB },
    },
    {
      target: `${MODEL_HUB} [data-tour="model-presets"]`,
      title: "Presets",
      text: "A preset saves the models of all roles and the default thinking level. <b>Save as…</b> saves the current ones. Select a preset to restore it and switch this chat to its default model. <b>New role…</b> below the roles adds a custom role, which is created with its first model. Esc closes the view.",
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
      text: "{modelHub} opens the models. Try it.",
      action: { kind: "appears", selector: MODEL_HUB },
    },
    {
      target: `${MODEL_HUB} [data-tour="role-fallbacks"]`,
      title: "Fallbacks",
      text: `If the model of the selected role fails, for example at a usage limit, these models are tried in order. <b>Add fallback…</b> adds a model, the arrows change the order, and × removes a model. They are saved in the settings and also apply in ${OMP}'s terminal. Esc closes the view.`,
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
      text: "{modelHub} opens the models. Try it.",
      action: { kind: "appears", selector: MODEL_HUB },
    },
    {
      target: `${MODEL_HUB} [data-role="web"]`,
      title: "Web search",
      text: "The web search is a role that uses search engines instead of models. Select <b>Web search</b>.",
      action: { kind: "click" },
    },
    {
      target: `${MODEL_HUB} [data-tour="search-order"]`,
      title: "Order",
      text: "The search engines are tried in this order until one works. Without your own fallbacks, the default list is used. The arrows move an engine, × removes it, and <b>Restore the default fallbacks</b> deletes your list.",
      action: next,
    },
    {
      target: `${MODEL_HUB} [data-tour="search-engines"]`,
      title: "Search engines and keys",
      text: "All search engines, grouped by availability, with the source of each key. Open one to enter its key, which is saved on the server and tested with a search. Afterwards, <b>Replace key</b> and <b>Remove key</b> are available. <b>Test search</b> tests one engine. <b>Use first</b> and <b>Add as fallback</b> add it to the order. Esc closes the view.",
      action: { kind: "disappears", selector: MODEL_HUB },
    },
  ],
};

/** #2838 part 4: a model's compaction limit in omp's Models. */
const COMPACTION_LIMIT_TOUR: Tour = {
  id: "compaction-limit-2026-11-06",
  title: "When chats are compacted",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Models",
      text: "{modelHub} opens the models. Try it.",
      action: { kind: "appears", selector: MODEL_HUB },
    },
    {
      target: `${MODEL_HUB} [data-tour="compaction-limit"]`,
      title: "Compaction limit",
      text: "This line shows when chats with this model are compacted, and which setting applies. <b>Compaction limit…</b> (or K on the role) sets a limit for the model. Enter a token base (400k), a fixed point (f400k) or a share of the window (80%). The result appears while you type. Leave the field empty to use the general setting. Esc closes the view.",
      action: { kind: "disappears", selector: MODEL_HUB },
    },
  ],
};

/** #2838 part 5: omp's Models view in the app's Models. */
const MODELS_VIEW_TOUR: Tour = {
  id: "models-view-2026-11-06",
  title: "All models by provider and type",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Models",
      text: "{modelHub} opens the models. Try it.",
      action: { kind: "appears", selector: MODEL_HUB },
    },
    {
      target: `${MODEL_HUB} [aria-label="View"]`,
      title: "Roles or models",
      text: "<b>Models</b> lists all models under Recent, All models and each provider. Providers without a sign-in follow, with instructions. Filter the list with the tabs and the search. Select a model, then a role below the list to assign it. Select a highlighted role to clear it. Esc closes the view.",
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
      text: "Select the model. The roles that {nextRole} switches between (smol, default, slow, …) are at the top of the menu. Select one to use its model and thinking level in this chat. Models in the list below show the name of their role.",
      action: { kind: "appears", selector: MODEL_MENU },
    },
    {
      target: part("model-roles-link"),
      title: "Roles and models",
      text: "<b>Roles and models…</b> sets the model and thinking level of each role, for this project or for all folders. It is also in Settings → Model, and on a computer under {modelHub}. Select it.",
      action: { kind: "appears", selector: MODEL_HUB },
    },
    {
      target: MODEL_HUB,
      title: "The list of models",
      text: "The roles are on the left, and the models of the selected role are on the right. Select a model to assign it. Close the panel when you are finished.",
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
      text: "This bar at the right edge, or {sidePanel}, shows the side panel. Try it.",
      action: { kind: "appears", selector: SIDE_PANEL },
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Four panels",
      text: "<b>Usage</b> shows limits and costs. <b>Subagents</b> lists the subagents of the chat, and you can open each one. <b>Progress</b> shows the goal, the to-do list and plan mode. <b>Questions</b> contains side questions and the agent's questions. All panels show the current chat.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Hide it",
      text: "Select the panel's button again, or press {sidePanel}.",
      action: { kind: "disappears", selector: SIDE_PANEL },
    },
  ],
};

const NOTES_TOUR: Tour = {
  id: "notes-2026-10-30",
  title: "Notices above the message box",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Short notices",
      text: "Short notices now appear above the message box for a few seconds, for example when an action failed. The output of commands and errors when opening a chat stay in the chat. Windows and menus now open with a short animation.",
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
      text: "This bell collects chats that are waiting for you and turns that ended in other chats. It shows their number. Open it.",
      action: { kind: "appears", selector: INBOX },
    },
    {
      target: INBOX,
      title: "Return to a chat",
      text: "Select a row to open its chat. Viewing a chat removes its finished entries, and <b>Clear</b> removes all finished entries. A chat that is waiting for your answer stays until you answer.",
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
      text: "The buttons of the side panel are on this bar at the right edge, including <b>Usage</b>, <b>Subagents</b>, <b>Progress</b> and <b>Questions</b>. Select a button to open its panel, and again to close it. Select <b>Questions</b>, the button with the question mark.",
      action: { kind: "appears", selector: BTW_PANEL },
    },
    {
      target: BTW_PANEL,
      title: "Side questions next to the chat",
      text: "<b>/btw</b> no longer covers the screen. Its questions and answers appear here, and you can continue to read and use the chat.",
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
      title: "The Jobs panel",
      text: "Select <b>Jobs</b> on this bar to see this chat's background jobs.",
      action: { kind: "appears", selector: JOBS_PANEL },
    },
    {
      target: JOBS_PANEL,
      title: "What runs in the background",
      text: "Commands and subagents that the chat runs in the background, and those that ended a few minutes ago. Select a command to see its output. <b>Stop job</b> stops a job of this chat. You can also open a subagent.",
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
      title: "The Files panel",
      text: "Select <b>Files</b> on this bar to see the files of the chat's folder, on any device.",
      action: { kind: "appears", selector: FILES_PANEL },
    },
    {
      target: FILES_PANEL,
      title: "View, edit and share files",
      text: "Select a file to display it below the list. <b>Search files</b> finds a file in any folder of the chat. Text files have <b>Edit</b> and <b>Save</b>, and the app asks before it overwrites a changed file. Drop files here to upload them. The menu of a row creates, renames, downloads and deletes files (with Undo). It can also insert a file's name in your chat.",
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
      text: "Enter <b>/pause</b> here and send it. All agents of this chat (the main agent, its subagents and the advisor) pause at their next step. Replies and tools that are already running finish first. While the agent works, <b>Pause</b> is at the end of the line above the message box.",
      action: { kind: "appears", selector: PAUSED_ROW },
    },
    {
      target: PAUSED_ROW,
      title: "Paused",
      text: "The clock shows the duration. New messages wait. Select <b>Resume</b>, or press Esc, Enter or Space in the empty message box, to continue.",
      action: { kind: "disappears", selector: PAUSED_ROW },
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "All chats at once",
      text: "<b>Pause all</b> is on the dashboard, above the running chats. The palette ({palette}) has <b>Pause all chats</b> and <b>Resume all chats</b>. You can undo each for eight seconds.",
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
      text: "A paused chat has a pause symbol before its title in all windows. Pause a chat with <b>/pause</b>, or with <b>Pause</b> at the end of the line above the message box.",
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
      title: "All updates in one place",
      text: "This button lists all updates of the app with their tours, newest first. Open it.",
      action: { kind: "appears", selector: WHATS_NEW_LIST },
    },
    {
      target: WHATS_NEW_LIST,
      title: "Repeat a tour",
      text: "Each update has a date, a short description and its tours. Completed tours are marked <b>Completed</b>. After an update, a card below the chat list names the new tours. <b>Take the tours</b> starts them one after another.",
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
      text: "On an iPhone, open the app's address in Safari, select <b>Share</b>, then <b>Add to Home Screen</b>. The app then opens from its icon in full screen. Pair it the first time. Allow it on a paired device, or enter a one-time code.",
      action: next,
    },
    {
      target: MESSAGE_BOX,
      title: "Typing on a phone",
      text: "The message box stays above the keyboard, and the page no longer zooms in when you select a field.",
      action: next,
    },
  ],
};

const PHONE_TOUR: Tour = {
  id: "phone-2026-10-31",
  title: "Controls on your phone",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("quick-prompts-key"),
      title: "Your quick prompts",
      text: "Next to Send, <b>⚡</b> shows your quick prompts instead of the keyboard, and <b>⌨</b> shows the keyboard again. Select <b>⚡</b>.",
      action: { kind: "appears", selector: part("quick-panel") },
    },
    {
      target: part("quick-panel"),
      title: "Send a prompt directly",
      text: "Select a prompt to send it, or touch and hold it to edit it first. <b>Sent</b> lists your messages in this chat. Select one to insert it in the message box again.",
      action: next,
    },
    {
      target: part("plus"),
      title: "＋ for more options",
      text: "<b>＋</b> contains photos, files, quick prompts and this chat's model, thinking level, plan mode and goal. The empty message box shows the model and its level.",
      action: next,
    },
    {
      target: part("phone-top-bar"),
      title: "Your chats",
      text: "The app opens with a new chat. <b>Chats</b> opens the list, and the pencil starts another chat. Touch and hold a chat in the list to pin, rename or delete it.",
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
      title: "＋ next to the message box",
      text: "On a phone, <b>＋</b> contains photos, files, quick prompts and this chat's model, thinking level, plan mode and goal. Select it.",
      action: { kind: "appears", selector: PLUS_SHEET },
      phoneOnly: true,
    },
    {
      target: PLUS_SHEET,
      title: "All options in one menu",
      text: "Select an option. The model and the thinking level open their own lists. Tap above the menu to close it.",
      action: { kind: "disappears", selector: PLUS_SHEET },
      phoneOnly: true,
    },
  ],
};

/** #2837: on a phone, ⚡ sits beside Send. */
const PHONE_QUICK_KEY_TOUR: Tour = {
  id: "phone-quick-key-2026-11-06",
  title: "⚡ next to Send",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("quick-prompts-key"),
      title: "Your quick prompts",
      text: "On a phone, <b>⚡</b> is next to Send. Select it to show your quick prompts instead of the keyboard.",
      action: { kind: "appears", selector: part("quick-panel") },
      phoneOnly: true,
    },
    {
      target: part("quick-panel"),
      title: "Send a prompt directly",
      text: "Select a prompt to send it, or touch and hold it to edit it first. <b>⌨</b> next to Send shows the keyboard again.",
      action: next,
      phoneOnly: true,
    },
  ],
};

/** A side panel that names its app: that app's context and line stay in the panel. A page of its own: one step. */
const LITE_HOST_NAME_TOUR: Tour = {
  id: "lite-host-name-2026-11-07",
  title: "The context of your notes app stays in its panel",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Only from its side panel",
      text: "Messages from the side panel of your notes app can contain what is open in that app. A line in the panel shows this. Messages from the full app do not contain it.",
      action: next,
      centred: true,
    },
  ],
};

/** #2845: the lite view at a computer's layout, and its assistant's start. A page of its own: the step stands alone. */
const LITE_ASSISTANT_TOUR: Tour = {
  id: "lite-assistant-2026-11-06",
  title: "The side panel as an assistant in your notes app",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The full chat in the side panel",
      text: "On a computer, the side panel shows the full chat at any width. This includes the model, thinking level, plan mode, attachments, <b>/</b> and <b>@</b>. The notes app can set the greeting, suggestions and the text in the message box.",
      action: next,
      centred: true,
    },
  ],
};

/** #2844: the lite view in its host's look. It is a page of its own, so the step stands alone. */
const LITE_HOST_LOOK_TOUR: Tour = {
  id: "lite-host-look-2026-11-06",
  title: "The side panel matches your notes app",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The appearance of your notes app",
      text: "In another app's side panel, the chat uses the colors and fonts that the app sets in the address. The values are <b>bg</b>, <b>surface</b>, <b>fg</b>, <b>muted</b>, <b>border</b>, <b>accent</b>, <b>font</b> and <b>fontSize</b>. The list of tools at the start of a chat is hidden. Warnings and errors are shown as one line.",
      action: next,
      centred: true,
    },
  ],
};

/** Math drawn by KaTeX: nothing to point at in a sandbox chat, so the step stands alone. */
const MATH_DRAWN_TOUR: Tour = {
  id: "math-drawn-2026-11-06",
  title: "Complete math formulas",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Complete math formulas",
      text: "Math in replies now uses its own fonts and looks the same on all devices. Frames, braces, roots, integrals and fractions are displayed completely.",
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
      text: "Another app, such as your notes app, can show a chat in its side panel. Use this app's address followed by <b>/lite</b>. The panel contains the chat, your recent chats, New chat, and a button that opens the chat here. Browser extensions and VS Code can always show it. Other pages must be allowed on the server.",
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
      text: `Enter <b>@</b> and a name with spaces, such as a file or a note. The menu continues to search while there are results. <b>@"</b> starts a name in quotes, as in ${OMP}'s terminal. Your selection replaces the text that you entered.`,
      action: next,
    },
  ],
};

/** #2842: an omp extension's lines beside the message box. */
const EXTENSION_WIDGETS_TOUR: Tour = {
  id: "extension-widgets-2026-11-06",
  title: "Lines from extensions",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Lines from your extensions",
      text: `An extension can show a few lines above or below the message box, as in ${OMP}'s terminal. For example, they can list the notes that are sent with your next message. The extension updates or removes them.`,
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
      text: "{settings} or this gear opens the settings. Open them.",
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
      text: "Each provider shows your accounts and the one that this chat uses. <b>Sign out</b> removes one account, and the others stay.",
      action: next,
    },
    {
      target: part("provider-sign-in"),
      title: "Another account",
      text: "Sign in to any provider here. If you already use the provider, this adds another account. <b>Add account</b> next to a provider does the same.",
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
  title: "Sign in from any device",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens the settings. Open them.",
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
      text: "Select a provider and <b>Sign in</b>. For Claude, ChatGPT and others, <b>Sign in here</b> opens the page in the app. You do not need to copy anything back. Other providers show their page with <b>Open</b> and <b>Copy link</b>. Enter their code here or in the chat. <b>Cancel sign-in</b> stops the process.",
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
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The devices are under <b>App</b>, the settings of this app. Select it.",
      action: { kind: "click" },
    },
    {
      target: DEVICES,
      title: "Devices",
      text: "Each phone, computer or browser is paired once and listed here with its last connection. You can <b>Rename</b> a device, or <b>Remove</b> one that you lost. Its windows then close, and it must be paired again.",
      action: next,
    },
    {
      target: part("pair-new-device"),
      title: "A new device",
      text: "<b>Pair a new device</b> shows a code for the new device to scan. Then compare its name and 6 digits. You can also create a one-time code to enter. A new device can also request pairing without a code. All paired devices then show the request.",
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
      title: "Connection status",
      text: "This shows the connection to the server. Green is <b>Connected</b>, amber is <b>Reconnecting…</b>, and red is <b>Disconnected</b> because the server rejected this page. Select it to reconnect immediately.",
      action: next,
    },
    {
      target: part("connection"),
      title: "Interrupted connections",
      text: "A connection can fail without notice, for example after a phone sleeps. The app checks the connection every 30 seconds and when you return to it. If the server does not respond, the app reconnects.",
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
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The devices are under <b>App</b>. Select it.",
      action: { kind: "click" },
    },
    {
      target: DEVICES,
      title: "Only these devices have access",
      text: "Only the devices listed here can access the app. The link that contains the key works only on the server itself. All other devices open the app's address and are paired once. If you <b>Remove</b> a device, it has no access until it is paired again.",
      action: next,
    },
    {
      target: part("pair-new-device"),
      title: "Pair a device",
      text: "<b>Pair a new device</b> shows a code to scan or creates one to enter. The new device can also send a request, which you allow on a paired device after you compare 6 digits.",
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
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The themes are under <b>App</b>, the settings of this app. Select it.",
      action: { kind: "click" },
    },
    {
      target: THEME_GALLERY,
      title: "All themes",
      text: "<b>Dark themes</b> and <b>Light themes</b> show a card with a small preview for each theme. Select a card to use it as your dark or light theme.",
      action: next,
    },
    {
      target: `${SETTINGS_SHEET} ${part("theme")}`,
      title: "Light, dark or system",
      text: "The sun uses your light theme, and the moon your dark one. The screen, <b>Match the system</b>, follows your computer's setting.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes the settings. The palette ({palette}) also lists all themes. Enter <b>Theme</b> and select one.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

/** Themes change on a click only: pointing at one no longer redraws the app in it (2026-11-12). */
const THEME_CLICK_TOUR: Tour = {
  id: "theme-click-2026-11-12",
  title: "Themes change only when selected",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The themes are under <b>App</b>. Select it.",
      action: { kind: "click" },
    },
    {
      target: THEME_GALLERY,
      title: "Select a theme to use it",
      text: "Open <b>Dark themes</b> or <b>Light themes</b>. Pointing to a card no longer changes the theme, because this was slow with many open chats. Select a card to use it.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Esc closes the settings. In the palette ({palette}), moving through the themes also changes nothing. Enter selects one.",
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
      text: "{zoomIn} enlarges the whole window, like the zoom of a browser, and {zoomOut} reduces it. Press {zoomIn}.",
      action: keys("zoomIn"),
      desktopOnly: true,
    },
    {
      target: null,
      title: "Back to 100%",
      text: "{zoomReset} resets the zoom to 100%. The window keeps its zoom for the next start. Press {zoomReset}.",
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
      text: "<b>Show the statistics</b> starts the statistics page on the server and shares it. The page shows requests, costs, models, tools and errors. <b>Open the statistics</b> then opens it here or on a phone. The first start can take a minute because all chats are processed.",
      action: next,
    },
  ],
};

/** #2836 D5b: what the rules did, and whether a held chat's prompt cache is still warm. */
const ACTIVITY_TOUR: Tour = {
  id: "dashboard-activity-2026-11-06",
  title: "Actions of your rules",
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
      target: `${DASHBOARD} [aria-label="Rules"]`,
      title: "Activity",
      text: "<b>Activity</b> lists the actions of your rules, newest first. Each entry shows the chat, the time, the rule and the condition. <b>Paused by rules</b> shows if a chat's prompt cache is probably still valid or must be written again. It is valid for about 5 minutes after the pause.",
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
      text: "The dashboard shows your usage windows and their pace, the rules that pause chats, and the paused chats. {dashboard} opens it from anywhere. Open it.",
      action: { kind: "appears", selector: DASHBOARD },
    },
    {
      target: `${DASHBOARD} [aria-label="Rules"]`,
      title: "Rules",
      text: "A rule pauses the selected chats while a condition applies. Conditions are the use of a window, its pace, and hours of the day. Chats stop at their next step and continue when no condition applies. A chat that you resume manually runs until the condition applies again.",
      action: next,
    },
    {
      target: `${DASHBOARD} [aria-label="Rules"]`,
      title: "Paused by rules",
      text: "The chats that your rules paused, with the reason and the end of the pause. They continue together when no condition applies. <b>Continue now</b> continues a chat immediately. <b>Skip</b> keeps it paused until you resume it.",
      action: next,
    },
  ],
};

/** #2836 D1b: an HTML file the chat writes opens as a page, from the write's card. */
const PAGE_FROM_CHAT_TOUR: Tour = {
  id: "page-from-chat-2026-11-06",
  title: "A page created by the chat",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Open a page created by the chat",
      text: "When the chat creates an HTML file in its folder, open its card in the chat. <b>Share as page</b> shares the file with your paired devices. <b>Open in browser</b> displays it with its styles, scripts and images. Ports lists it under Pages, with <b>Stop sharing</b>.",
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
      text: "On a phone, ⓘ in the top bar opens the chat's usage, agents, progress, jobs and side questions. If the chat has a to-do list or agents, the button shows their numbers instead of ⓘ. Select it.",
      action: { kind: "click" },
      phoneOnly: true,
    },
    {
      target: SIDE_PANEL,
      title: "One screen with tabs",
      text: "Switch between the tabs at the top. ‹ Chat returns to the chat.",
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
      title: "In the top bar",
      text: "On a phone, this button shows the completed to-do items and the running agents instead of ⓘ. The row above the message box was removed. Select it.",
      action: { kind: "click" },
      phoneOnly: true,
    },
    {
      target: SIDE_PANEL,
      title: "Progress first",
      text: "This opens the chat's details at Progress, or at Subagents if there is no list. ‹ Chat returns to the chat.",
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
      text: "On a phone, the settings fill the screen. Select the gear.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
      phoneOnly: true,
    },
    {
      target: part("settings-tab-app"),
      title: "One section at a time",
      text: "Each section has its own screen. Select ‹ Settings to return and Done to close the settings. App contains the theme and What's new. Select App.",
      action: { kind: "click" },
      phoneOnly: true,
    },
  ],
};

/** #2781: the app continues a chat a usage limit stopped. Nothing to try on demand, so the steps tell it. */
const USAGE_CONTINUE_TOUR: Tour = {
  id: "usage-continue-2026-11-01",
  title: "Continue after a usage limit",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "When a usage limit stops a chat",
      text: "The app continues the chat automatically one minute after the limit resets, even if no window is open. The failed request shows the time.",
      action: next,
    },
    {
      target: null,
      title: "Continue now or never",
      text: "<b>Continue now</b> tries again immediately. <b>Do not continue</b> keeps the chat stopped, and so do Stop and a pause. In the chat list, these chats have a clock.",
      action: next,
    },
  ],
};

/** #2781 part 3: a marked chat pauses at its share of its provider's 5-hour window and goes on at the reset. */
const USAGE_PAUSE_TOUR: Tour = {
  id: "usage-pause-2026-11-02",
  title: "Pause chats at a usage limit",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Usage",
      text: "Select <b>Usage</b> on this bar.",
      action: { kind: "appears", selector: SIDE_PANEL },
    },
    {
      target: part("usage-pause"),
      title: "Pause this chat at",
      text: "<b>Limit</b> pauses the chat when its provider's 5-hour window reaches this percentage. The default is 95. The chat resumes automatically when the window resets. Each chat has its own percentage, and a paused chat shows the reason and the time.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Hide it",
      text: "Select <b>Usage</b> again to hide the side panel.",
      action: { kind: "disappears", selector: SIDE_PANEL },
    },
  ],
};

/** #13: a provider's accounts in Usage, their shares added up as `omp usage` does, and each account's own lines. */
const USAGE_ACCOUNTS_TOUR: Tour = {
  id: "usage-accounts-2026-11-10",
  title: "Usage per account",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Usage",
      text: "Select <b>Usage</b> on this bar.",
      action: { kind: "appears", selector: SIDE_PANEL },
    },
    {
      target: `${SIDE_PANEL} section[aria-label="Limits"]`,
      title: "By account",
      text: "If a provider has two or more accounts, each line shows their total use. It also shows when the most used account resets. <b>By account</b> shows the limits of each account under its email address.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Hide it",
      text: "Select <b>Usage</b> again to hide the side panel.",
      action: { kind: "disappears", selector: SIDE_PANEL },
    },
  ],
};

/** #14: a chat's own part of its provider's 5-hour window and its budget; a provider's chats paused at once. */
const USAGE_BUDGET_TOUR: Tour = {
  id: "usage-budget-2026-11-11",
  title: "Budget of a chat and chats of a provider",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Usage",
      text: "Select <b>Usage</b> on this bar.",
      action: { kind: "appears", selector: SIDE_PANEL },
    },
    {
      target: `${SIDE_PANEL} [data-tour="usage-pause"]`,
      title: "Chat share",
      text: "After the first reply, this shows the chat's share of its provider's 5-hour window. The share is estimated from the growth of the window and the spending of each chat. <b>Chat share</b> pauses only this chat at this percentage until the window resets.",
      action: next,
    },
    {
      target: `${SIDE_PANEL} section[aria-label="Limits"]`,
      title: "A provider's chats",
      text: "These are the limits of your accounts. On the dashboard, <b>Pause chats</b> under a provider pauses all its running chats, and a rule can pause all chats, or all chats of one provider, including new ones.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Hide it",
      text: "Select <b>Usage</b> again to hide the side panel.",
      action: { kind: "disappears", selector: SIDE_PANEL },
    },
  ],
};

/** #19: This chat's figures, the whole chat's from omp's statistics and those in its context from omp's /session. */
const USAGE_THIS_CHAT_TOUR: Tour = {
  id: "usage-this-chat-2026-11-11",
  title: "Statistics of this chat",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Usage",
      text: "Select <b>Usage</b> on this bar.",
      action: { kind: "appears", selector: SIDE_PANEL },
    },
    {
      target: `${SIDE_PANEL} [data-tour="usage-numbers"]`,
      title: "Tokens and messages",
      text: "Open this after the first reply. <b>Entire chat</b> shows the cost, replies, tool calls, subagents and tokens of the whole history. <b>Current context</b> shows the figures of /session. After a chat is compacted, these include only the messages since then.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Hide it",
      text: "Select <b>Usage</b> again to hide the side panel.",
      action: { kind: "disappears", selector: SIDE_PANEL },
    },
  ],
};

/** #14: the dashboard's Tasks, and Send later beside Send (on a phone, in ＋). */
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
      text: "A task is a message for a chat, or for a new chat in a folder. The server sends it when the chat is idle, after the 5-hour window resets, or at a set time. It is never sent while the chat is working or paused. The tasks of a chat are sent in this order, which you can change with the arrows. <b>Send now</b> sends one immediately. <b>Send later</b> next to Send (on a phone, in <b>＋</b>) turns your message into a task.",
      action: next,
    },
  ],
};

/** #15: the dashboard's overview, its chats, and its graphs of use and spend. */
const DASHBOARD_OVERVIEW_TOUR: Tour = {
  id: "dashboard-overview-2026-11-11",
  title: "The dashboard overview",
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
      target: `${DASHBOARD} [aria-label="Limits"]`,
      title: "Limits",
      text: "The usage windows of your accounts, with a warning color from 75% and a danger color from 90%. <b>Usage</b> below shows your costs in the last 24 hours and 7 days.",
      action: next,
    },
    {
      target: `${DASHBOARD} [aria-label="Running"]`,
      title: "All running chats",
      text: "The status, model and cost of each chat, and its share of the provider's 5-hour window. Select a chat to open it. <b>Pause</b> and <b>Resume</b> work like /pause in the chat, and <b>Pause all</b> pauses all of them at once.",
      action: next,
    },
    {
      target: `${DASHBOARD} [aria-label="Last 24 hours"]`,
      title: "Last 24 hours",
      text: "The use of each window during the last day, and the share of each chat. Statistics shows the cost per hour or day in the same way.",
      action: next,
    },
  ],
};

/** #2779 D6.2: signing in to an MCP server again from the device in use, in Settings → Tools. */
const MCP_SIGN_IN_TOUR: Tour = {
  id: "mcp-sign-in-2026-11-01",
  title: "Sign in to an MCP server",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens the settings. Try it.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: SETTINGS_SHEET,
      title: "MCP servers",
      text: "Under <b>Tools</b>, <b>MCP servers</b> lists the servers of your chats. For a server on the network, <b>Sign in again</b> opens the sign-in page on this device.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Finish the sign-in here",
      text: "<b>Sign in here</b> opens the page in the app and closes it after the sign-in. If you use your own browser, the last page cannot load. Paste its address into the field, then select <b>Finish sign-in</b>.",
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
  title: "Edit MCP servers",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens the settings. Try it.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: SETTINGS_SHEET,
      title: "MCP servers",
      text: "Under <b>Tools</b>, <b>MCP servers</b> lists the servers for all folders and those for this folder. Each has its address or command, a switch, <b>Test</b>, <b>Edit</b> and <b>Remove</b>.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Add server",
      text: "<b>Add server</b> accepts a command, an address, or JSON from the server's page in the <b>JSON</b> tab. Saved keys are never displayed again. They stay unchanged unless you enter a new one.",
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
      text: "Select a link to a file in this chat's folder to open the file here, over the chat. The file is not published on the network. Close it to return to the chat. Links to files outside the folder do not open, and the app shows their path. Links to web pages open in a new tab.",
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
      title: "Menus at the bottom of the screen",
      text: "On a phone, all menus open at the bottom of the screen with large rows. Tap above a menu to close it.",
      action: next,
      phoneOnly: true,
    },
    {
      target: null,
      title: "Touch and hold a message",
      text: "Touch and hold one of your messages for <b>Copy</b> and <b>Edit</b>. Select the thinking or the tools of a reply to open them.",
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
      title: "Large controls",
      text: "On a tablet, the rows of the chat list, the buttons of the message box and the settings are larger. Buttons that otherwise appear only when you point to them are always visible.",
      action: next,
      tabletOnly: true,
    },
    {
      target: null,
      title: "Resize the columns",
      text: "Drag the edge of the chat list or the side panel to change its width.",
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
      title: "⌘ works like Ctrl",
      text: "On an iPad keyboard or a Mac, all Ctrl shortcuts also work with ⌘. For example, ⌘O starts a new chat, and ⌘P switches the role of the model. {shortcuts} lists all shortcuts. Try it.",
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
  title: "Select the thinking level",
  minutes: 1,
  sandbox: true,
  steps: [
    PLUS_STEP,
    {
      target: part("thinking"),
      title: "Thinking levels",
      text: "Select the thinking level to see all levels of this model. The current one is checked. Try it.",
      action: { kind: "appears", selector: THINKING_MENU },
    },
    {
      target: THINKING_MENU,
      title: "Select a folder",
      text: "Select a level, or close the menu. On a computer, {thinkingLevel} switches to the next level.",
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
      text: "Select this to add photos or other files to your message. Images are sent to the model. Other files are uploaded to this chat's own folder, where the chat can read and move them. On a computer, you can also drop or paste files.",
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
      text: "Select this to add images from your library, the camera or your files. They are sent with your next message.",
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
      title: "The Ports panel",
      text: "Select <b>Ports</b> on this bar to see the services that run on the server.",
      action: { kind: "appears", selector: PORTS_PANEL },
    },
    {
      target: PORTS_PANEL,
      title: "Open a service on your devices",
      text: "Each service is listed with its port. Select <b>Share</b>, then <b>Open</b> to open it in your browser. It opens only on paired devices. A service that a chat starts on a chosen port, such as 5173, is shared automatically. The chat then shows a line with <b>Open</b>.",
      action: next,
    },
    {
      target: PORTS_PANEL,
      title: "Share your own page",
      text: "An HTML file in <b>Files</b> has <b>Share as page</b>. <b>Open in browser</b> then displays it with its styles, scripts and images. Shared pages are also listed here, with <b>Stop sharing</b>.",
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
      title: "One thread for each piece of work",
      text: "Select <b>Workbench</b> on this bar. Each bug, feature or task has a thread, saved on this server and not on GitHub. The button shows the number of threads that are waiting for you.",
      action: { kind: "appears", selector: WORKBENCH_PANEL },
    },
    {
      target: WORKBENCH_PANEL,
      title: "Threads that are waiting for you",
      text: "<b>Open</b> lists active threads, and those that are waiting for you come first. <b>Closed</b> lists finished ones. A thread shows the agent's updates, its steps, its questions and a message box. Your messages and answers are sent to the chat immediately, even while it works.",
      action: next,
    },
    {
      target: WORKBENCH_PANEL,
      title: "Create a thread",
      text: "<b>New thread</b> creates a thread in this chat's Workbench for a plan, a bug or a question. The chat answers in the thread.",
      action: next,
    },
  ],
};

const KEPT_CHATS_TOUR: Tour = {
  id: "kept-chats-2026-11-27",
  title: "Recent chats stay loaded",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: "chat-list",
      title: "Return to a chat immediately",
      text: "The last eight chats stay loaded, so they open immediately in their current state. Pointing to one of them no longer loads its file again.",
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
      text: "<b>Workbench</b> shows the threads of the current chat, with one for each plan, feature or bug. Every other chat has its own threads.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Ask in a thread",
      text: "Create a thread to ask the chat a question. It answers in the thread. Plans and questions that stop the chat are at the top of its Workbench. <b>Questions</b> contains your /btw side questions.",
      action: next,
    },
  ],
};

/** Workbench's message box, and text kept until sent. */
const WORKBENCH_MESSAGE_BOX_TOUR: Tour = {
  id: "workbench-message-box-2026-11-28",
  title: "Write in Workbench",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Write a message",
      text: "<b>Workbench</b> has a message box at the bottom. Enter your request and press Enter to create a thread, which the chat answers. New thread also lets you select the kind.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Your text is saved",
      text: "Your text in question cards, threads and the message box is saved until you send it. You can close the panel or reload the page.",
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
      text: "In <b>Workbench</b>, the line below a thread's title shows the start of its latest entry without Markdown formatting.",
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
      text: "<b>Workbench</b> has two tabs. <b>Open</b> lists threads that are waiting for you first, and <b>Closed</b> lists finished ones. A thread with an unanswered question shows <b>Waiting for you</b>.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "The briefing is on the dashboard",
      text: "Every morning at 9:00, the <b>Briefing</b> on the dashboard summarizes the threads of all chats. It lists changes, questions for you and work in progress.",
      action: next,
    },
  ],
};

/** Quick questions close by themselves. */
const WORKBENCH_QUESTION_TIMER_TOUR: Tour = {
  id: "workbench-question-timer-2026-11-29",
  title: "Minor questions close automatically",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Questions close automatically",
      text: "A <b>Workbench</b> thread of the kind Question closes automatically one day after its last entry. It stays open while it is waiting for you. Bugs, features and tasks stay open until their work is finished.",
      action: next,
    },
  ],
};

/** Question threads stay open an hour after their last entry. */
const WORKBENCH_QUESTION_HOUR_TOUR: Tour = {
  id: "workbench-question-hour-2026-11-30",
  title: "Questions close after one hour",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Answered questions stay open for a while",
      text: "After a chat answers a Question thread in <b>Workbench</b>, the thread stays open so that you can reply. It closes automatically one hour after its last entry, unless it is waiting for you.",
      action: next,
    },
  ],
};

/** Running chats take up an update's Workbench tools without a restart (#145). */
const THREAD_TOOLS_LIVE_TOUR: Tour = {
  id: "thread-tools-live-2026-12-01",
  title: "Chats receive updates",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "No restart needed",
      text: "After an update, running chats use the new <b>Workbench</b> options at their next step, without a restart.",
      action: next,
    },
  ],
};

/** The lite view's theme can match the omp app's look (#144). */
const LITE_MATCH_APP_TOUR: Tour = {
  id: "lite-match-app-2026-12-01",
  title: "Panels use the app's appearance",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: `Match ${brand.name}`,
      text: `In a side panel (SiYuan, VS Code, the browser), the sun or moon now offers <b>Match ${brand.name}</b>. The panel then uses the same appearance as all your devices.`,
      action: next,
    },
  ],
};

/** What the last reply changed, in the lite view inside SiYuan (#143). */
const LITE_EDITS_TOUR: Tour = {
  id: "lite-edits-2026-12-01",
  title: "View the changes of a reply",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Show edits",
      text: "In the SiYuan panel, a line above the message box shows how many blocks a reply changed. <b>Show edits</b> lists each block before and after the change, and <b>Reveal</b> opens it.",
      action: next,
    },
  ],
};

/** Workbench search, filters and tags (#146). */
const WORKBENCH_SEARCH_TOUR: Tour = {
  id: "workbench-search-2026-12-01",
  title: "Search threads",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Search, filters and tags",
      text: "In <b>Workbench</b>, the field below the tabs searches the text of all threads. It accepts filters such as <code>kind:bug</code>, <code>tag:ios</code> or <code>is:waiting</code>, and <b>Filter</b> inserts them for you. <b>＋ Tag</b> below a thread's title adds a tag.",
      action: next,
    },
  ],
};

/** Going back to a chat shows the place you left it (#152). */
const READING_PLACE_TOUR: Tour = {
  id: "reading-place-2026-12-01",
  title: "Return to your position",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Your reading position is saved",
      text: "A chat opens at the message that you last read. If you left it at the end, it opens at the newest message.",
      action: next,
    },
  ],
};

/** A restart in the middle of a new chat's first reply keeps the chat (#151). */
const RESTART_KEEPS_CHAT_TOUR: Tour = {
  id: "restart-keeps-chat-2026-12-01",
  title: "Chats continue after a restart",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "Your messages are saved",
      text: "If the server restarts during a reply, for example for an update, the chat and your message stay. Only the interrupted reply is lost. Send your message again to receive an answer.",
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
      title: "Select a quote to see it on the page",
      text: "A quote from a web page appears as a ↗ label. In the browser panel, select it to scroll to the passage in the open tab. Otherwise, the page opens with the passage highlighted.",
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
      text: "In the VS Code panel, links to files open in the editor at the correct line. After a reply that changed files, <b>Show edits</b> above the message box lists the changed lines, with <b>Reveal</b>.",
      action: next,
    },
  ],
};

/** In the iPhone app, typing in a Workbench thread's box no longer leaves the screen pushed up (#157). */
const THREAD_BOX_IN_PLACE_TOUR: Tour = {
  id: "thread-box-in-place-2026-12-01",
  title: "Thread replies stay in position",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: WORKBENCH_PANEL,
      title: "The thread stays in position",
      text: "In the iPhone app, a Workbench thread now stays above the keyboard while you type. The screen no longer stays shifted afterwards.",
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
      text: "On a ProMotion iPhone, the app now scrolls at 120 frames per second. This is twice the frame rate of a web page in Safari.",
      action: next,
    },
  ],
};

/** In the iPhone app too, an answer box stays above the keyboard (#155). */
const ANSWER_ABOVE_KEYBOARD_APP_TOUR: Tour = {
  id: "answer-above-keyboard-app-2026-12-01",
  title: "Answer fields above the keyboard in the iPhone app",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Your text stays visible",
      text: "In the iPhone app, the field for your own answer, such as Other…, now stays above the keyboard.",
      action: next,
    },
  ],
};

/** On a phone, a code block's Copy is a full-size target (#154). */
const CODE_COPY_TARGET_TOUR: Tour = {
  id: "code-copy-target-2026-12-01",
  title: "Copy code more easily",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "An easier Copy",
      text: "On a phone, select anywhere in the bar above a code block to copy the code.",
      action: next,
    },
  ],
};

/** On a phone, an answer box stays above the keyboard (#153). */
const ANSWER_ABOVE_KEYBOARD_TOUR: Tour = {
  id: "answer-above-keyboard-2026-12-01",
  title: "Answer fields above the keyboard",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Your text stays visible",
      text: "On a phone, the field for your own answer (Other… or in Workbench) now stays above the keyboard.",
      action: next,
    },
  ],
};

/** Workbench threads get the screen on a phone (#147). */
const WORKBENCH_PHONE_ROOM_TOUR: Tour = {
  id: "workbench-phone-room-2026-12-01",
  title: "More space for threads on a phone",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Threads fill the screen",
      text: "On a phone, a Workbench thread now has one header row and a message box of one row. Its details collapse when you scroll.",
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
      title: "Select a ↗ reference",
      text: "A reference to a paragraph of a SiYuan note appears as a ↗ label. In the SiYuan panel, select it to open the page at this paragraph, which is highlighted briefly.",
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
      title: "Your note stays visible",
      text: "In <b>Workbench</b>, the <b>Answered</b> card of a thread shows each answer with your note.",
      action: next,
    },
  ],
};

/** The person picks a thread's kind (#139). */
const WORKBENCH_KIND_PICK_TOUR: Tour = {
  id: "workbench-kind-pick-2026-12-01",
  title: "Change the kind of a thread",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "The kind is a menu",
      text: "In a <b>Workbench</b> thread, the kind below the title (New, Bug, Feature, Task, Question) is a menu. The chat keeps the kind that you select.",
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
      title: "Stable connection after an update",
      text: "A page with an older version, such as a panel in VS Code, now stays connected after a server update. It ignores data that it cannot read until you reload it.",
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
      title: "[Image #1] in your text",
      text: "When you add an image to a <b>Workbench</b> message, [Image #1] appears at the cursor, as in the chat. The chat then knows which image you mean. The numbers are updated when you remove an image.",
      action: next,
    },
  ],
};

/** A closed thread's steps read complete (#136). */
const WORKBENCH_COMPLETE_TOUR: Tour = {
  id: "workbench-complete-2026-12-01",
  title: "Closed threads show all steps",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "All steps are completed",
      text: "A closed <b>Workbench</b> thread now shows all steps as completed (6/6), including those that the chat did not mark. This also applies to older threads.",
      action: next,
    },
  ],
};

/** Thread messages reach a busy chat; questions wait for the chat's answer before closing (#134). */
const WORKBENCH_REACH_TOUR: Tour = {
  id: "workbench-reach-2026-12-01",
  title: "Your thread messages are always delivered",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Messages are not lost",
      text: "Your messages and answers in <b>Workbench</b> reach the chat even while it is compacting or paused. A Question thread now closes 15 minutes after the chat's reply, but never before your message is answered.",
      action: next,
    },
  ],
};

/** Dialogs sized to their words in the Linux desktop app; the pairing prompt says what Allow gives (#133). */
const DIALOGS_FIT_TOUR: Tour = {
  id: "dialogs-fit-2026-12-01",
  title: "Dialogs with the right size",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("settings"),
      title: "Sized to their content",
      text: "Dialogs now fit their content, also in the desktop app on Linux. When a device requests pairing, the prompt explains what pairing allows and what each button does. Paired devices are in <b>Settings → App → Devices</b>.",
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
      title: "One thread with several tasks",
      text: "When a <b>Workbench</b> thread contains several requests, the chat divides it into sub-threads. They are listed below the main thread, which shows how many are closed.",
      action: next,
    },
  ],
};

/** Marks light up by state instead of a dot (#131). */
const WORKBENCH_LIT_TOUR: Tour = {
  id: "workbench-lit-2026-12-01",
  title: "Highlighted symbols",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Amber is for questions, the accent color for updates",
      text: "The symbol of a <b>Workbench</b> thread is amber while a question is waiting for you. It has the accent color if the chat added something new. The Workbench button works the same way and replaces the dots.",
      action: next,
    },
  ],
};

/** Questions close after 15 minutes; new threads start unsorted (#130). */
const WORKBENCH_KINDS_TOUR: Tour = {
  id: "workbench-kinds-2026-12-01",
  title: "New threads have no kind",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "The chat sorts your threads",
      text: "A message in <b>Workbench</b> creates a thread without a kind, shown as a dashed circle. The chat then sets the kind to bug, feature, task or question. Question threads now close automatically 15 minutes after their last entry.",
      action: next,
    },
  ],
};

/** The iPhone app uses the whole screen (#129). */
const IPHONE_FILL_TOUR: Tour = {
  id: "iphone-fill-2026-12-01",
  title: "More space in the iPhone app",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "No bar above the keyboard",
      text: "The iPhone app no longer shows the ▲ ▼ ✓ bar above the keyboard, so the chat has more space. Drag down on the chat to hide the keyboard. The chat list now starts directly below the status bar.",
      action: next,
    },
  ],
};

/** The iPhone app takes the server's pages reliably (#135). */
const IPHONE_PAGES_TOUR: Tour = {
  id: "iphone-pages-2026-12-01",
  title: "Fewer installations on the iPhone",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Updates without a new .ipa",
      text: "The iPhone app now loads newer pages from the server more reliably and retries failed downloads. The banner for a new .ipa appears only when a new installation is required.",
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
      title: `The icon of ${brand.name}`,
      text: `The iPhone app now has its own icon on the Home Screen. Install the .ipa of the new release to get it.`,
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
      text: "In the desktop app's Agent access panel, you can give a chat access and share a folder again. The window had blocked these two commands. Update the desktop app to get the fix.",
      action: next,
    },
  ],
};

/** Chats link files with their absolute path (#125). */
const ABSOLUTE_FILE_LINKS_TOUR: Tour = {
  id: "absolute-file-links-2026-12-01",
  title: "File links with the full path",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Links with the full path",
      text: "Chats now use the absolute path in links to files. The links open in the app's viewer from replies and from Workbench threads.",
      action: next,
    },
  ],
};

/** Pasting pictures into Workbench in the desktop app (#123); a file with edits says so (#124). */
const PASTE_AND_EDITED_TOUR: Tour = {
  id: "paste-and-pane-2026-12-01",
  title: "Paste images in Workbench",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Paste images with Ctrl+V",
      text: "In the desktop app, you can now paste images in <b>Workbench</b>. An open file shows if its changes are not saved, and the app asks before you close it.",
      action: next,
    },
  ],
};

/** A link to a missing file says which path and folder (#122). */
const MISSING_FILE_LINK_TOUR: Tour = {
  id: "missing-file-link-2026-12-01",
  title: "Links to missing files",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "The path and the folder",
      text: 'A link to a missing file now shows the path and the folder that was searched, such as "docs/guide.md is not in" and the folder.',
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
      title: "Threads open immediately",
      text: "A thread that you read before now opens immediately in <b>Workbench</b> and then updates. The list is also updated without loading it again.",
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
      title: "Links open the same way",
      text: "Links to files now open the same way in replies, <b>Workbench</b> threads, questions, the dashboard, Markdown files and side panels. If a link cannot be opened, the reason is shown.",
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
      text: "The message boxes in <b>Workbench</b> and in threads accept images. Paste or drop them, or select <b>Attach files</b>. They appear in the thread and are sent to its chat.",
      action: next,
    },
  ],
};

/** A thread with news from its chat has a dot until it is read (#118). */
const WORKBENCH_NEWS_TOUR: Tour = {
  id: "workbench-news-2026-11-30",
  title: "Updated threads",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "A dot for updates",
      text: "When a chat adds something to a thread, the thread and the <b>Workbench</b> button show a dot. The dot disappears on all devices when you read the thread. No notification is sent.",
      action: next,
    },
  ],
};

/** A message asking for several things becomes a thread for each. */
const WORKBENCH_SPLIT_TOUR: Tour = {
  id: "workbench-split-2026-11-30",
  title: "One thread for each request",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Several requests, several threads",
      text: "If you ask for several things in one message, the chat creates a <b>Workbench</b> thread for each. You can then follow and close them separately.",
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
      title: "Steps completed by a job",
      text: "A chat can connect a long job, such as a build, a test or a release, to its <b>Workbench</b> thread. When the job ends, the app completes the step, posts a message or closes the thread.",
      action: next,
    },
  ],
};

/** The iPhone widget and the Apple Watch app (#112 glance). */
const IPHONE_GLANCE_TOUR: Tour = {
  id: "iphone-glance-2026-11-30",
  title: "Workbench on your watch",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Widget and watch",
      text: "The iPhone app has a <b>widget</b> for the Home and Lock Screen. It shows your open threads and those that are waiting for you. Select one to open it. <b>omp-app-watch_&lt;version&gt;.ipa</b> adds an Apple Watch app. You can answer questions, write in threads, ask the main chat, and close or reopen threads.",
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
      text: "Each release now has an iPhone app (<b>omp-app_&lt;version&gt;.ipa</b>). You install it from your computer with a free Apple ID and pair it with a one-time code. The server's address and the key are saved in the iPhone's Keychain. The app loads new pages from your server automatically, and <b>Reload</b> in its banner opens them.",
      action: next,
    },
  ],
};

/** A thread opened from Workbench's message box or New thread takes the keys. */
const WORKBENCH_FOCUS_TOUR: Tour = {
  id: "workbench-focus-2026-11-30",
  title: "Continue to write",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Ready to type",
      text: "After you create a thread in <b>Workbench</b> or with <b>New thread</b>, you can continue to type in the thread.",
      action: next,
    },
  ],
};

/** Workbench's redesign: the chat's own box, rows like issues, a thread's head and steps, the phone's count. */
const WORKBENCH_REDESIGN_TOUR: Tour = {
  id: "workbench-redesign-2026-11-30",
  title: "New design of Workbench",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Threads as a list",
      text: "In <b>Workbench</b>, each row shows the kind, the title and the time of the last change. Threads that are waiting for you have an amber edge and the number of questions. <b>New thread</b> is next to Open and Closed.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Overview of a thread",
      text: 'A thread opens at the question that is waiting for you, or at its newest entry. The header contains <b>Close thread</b> and the status. The steps are collapsed to one line, such as "Step 4 of 5". A message in a closed thread reopens it. Esc returns to the list.',
      action: next,
    },
  ],
};

/** Open/closed only, questions answered in the chat, voice in Workbench, files and images in the lite view. */
const WORKBENCH_TIDY_TOUR: Tour = {
  id: "workbench-tidy-2026-11-29",
  title: "A simpler Workbench",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Open or closed",
      text: "A thread in <b>Workbench</b> is either open or closed, and chats close their threads when the work is finished. <b>Waiting for you</b> appears automatically while a question is unanswered. Answered cards are green.",
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Answer anywhere",
      text: "If you answer a thread's question in the chat, the chat marks it as answered in the thread. Workbench also supports voice input with the microphone or Alt+V.",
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
      title: "Questions are now in threads",
      text: 'A chat that has a question but continues to work now asks in its <b>Workbench</b> thread. Older questions were moved to one thread per chat, "Questions from …". Questions and plans that stop a chat are at the top of its Workbench. <b>Questions</b> contains your side questions.',
      action: next,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "A briefing each morning",
      text: "At 9:00, the server writes the briefing of the day on the dashboard. It lists changes, questions for you and work in progress in all chats.",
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
      text: "Select <b>Agent access</b> here. The side panel lists the computers that agents can reach through the app, and shows for each one whether access is on.",
      action: { kind: "appears", selector: ACCESS_PANEL },
    },
    {
      target: ACCESS_PANEL,
      title: "Turned on only by you",
      text: "Access is turned on at the computer itself, with its owner's password, or on an iPhone or iPad that was added there. It ends after the time selected. <b>Turn off</b> here ends all sessions immediately, from any device. Each command is listed with its chat, its result and its time.",
      action: next,
    },
  ],
};

/** #2836 D1: the chats' services first, the machine's other ports folded away; an ended share says so. */
const SHARING_TOUR: Tour = {
  id: "sharing-2026-11-06",
  title: "Services of your chats first",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Ports",
      text: "Select <b>Ports</b> on this bar.",
      action: { kind: "appears", selector: PORTS_PANEL },
    },
    {
      target: PORTS_PANEL,
      title: "Services of your chats first",
      text: "Services that your chats started and shared services are listed first. All other ports are collapsed under <b>Other services on the server</b>. If a shared service has stopped, this is shown here and in the chat.",
      action: next,
    },
  ],
};

/** Only a port someone picked opens by itself: one handed out at random, or a debugger's, waits for Share. */
const PICKED_PORTS_TOUR: Tour = {
  id: "picked-ports-2026-11-09",
  title: "Services that open automatically",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Ports",
      text: "Select <b>Ports</b> on this bar.",
      action: { kind: "appears", selector: PORTS_PANEL },
    },
    {
      target: PORTS_PANEL,
      title: "Only chosen ports open automatically",
      text: "A service that a chat starts on a chosen port, such as 3000, 5173 or 8080, still opens automatically. It opens on your paired devices after 5 seconds. Services on random ports and debugger ports are only listed here. Select <b>Share</b> to open them.",
      action: next,
    },
  ],
};

const RUNNING_TOUR: Tour = {
  id: "running-2026-11-02",
  title: "Running chats in other folders",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: CHAT_LIST,
      title: "Running chats in other folders",
      text: "A chat continues when you switch to another folder. While it is working, waiting for you or paused, it is listed under <b>Chats</b> with its folder's name. Select it to open it. <b>Stop chat</b> in its menu ends the work. The chat stays in the list of its folder, and you can open it again.",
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
      text: "Select <b>Browser</b> here. The side panel lists the browsers that your chats can use.",
      action: { kind: "appears", selector: BROWSER_PANEL },
    },
    {
      target: BROWSER_PANEL,
      title: "Which browser chats use",
      text: "<b>Hidden browser</b> runs on the server in the background and is not signed in to any website. <b>The app's browser</b> is a Chrome on the server that you see live. You can open pages in it and sign in to your sites once, and chats use the same tabs. <b>Your own browser</b> lets chats use the browser on your computer.",
      action: next,
    },
    {
      target: BROWSER_PANEL,
      title: "Your own browser",
      text: "This is Chrome, Edge or another Chromium browser with the relay extension. Run the command shown here on your computer. The tabs are listed here once the browser is connected. Programs on the server can control this browser while it is on, so use a separate browser profile for the extension. Your choice stays until you select another browser.",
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
      text: "Select <b>Browser</b> here. The side panel lists the browsers that your chats can use.",
      action: { kind: "appears", selector: BROWSER_PANEL },
    },
    {
      target: BROWSER_PANEL,
      title: "Your own browser stays",
      text: "<b>Your own browser</b> no longer turns off after 30 minutes. Chats use it until you select another browser, and its relay starts again after the app restarts.",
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
      title: "Let the agent ask you",
      text: "Enter <b>Ask me two quick questions with your ask tool, one with several answers</b> and send it. The questions appear above the message box.",
      action: { kind: "appears", selector: QUESTIONS },
    },
    {
      target: QUESTIONS,
      title: "A tab for each question",
      text: "Select an answer and the next question opens, or select <b>Other…</b> to write your own. <b>Your answers</b> shows all of them before you <b>Submit</b> them, and nothing is sent before that. <b>Note</b> adds a note to your answer for the agent.",
      action: next,
    },
    {
      target: QUESTIONS,
      title: "Hide the questions",
      text: "Select <b>Hide</b>, or press Esc, to collapse the questions to one line above the message box. Your answers are kept.",
      action: { kind: "appears", selector: QUESTIONS_HIDDEN },
    },
    {
      target: QUESTIONS_HIDDEN,
      title: "Show the questions again",
      text: "Select <b>Show</b> to continue where you stopped. Answer the questions and select <b>Submit</b>. <b>Skip all</b> closes them without an answer.",
      action: { kind: "appears", selector: QUESTIONS },
    },
  ],
};

const CHAT_LIST_EDGE = part("chat-list-edge");
const CHAT_LIST_HIDE = part("chat-list-hide");
const CHAT_LIST_SHOW = part("chat-list-show");

const CHAT_LIST_TOUR: Tour = {
  id: "chat-list-2026-11-03",
  title: "Change the width of the chat list",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: CHAT_LIST_EDGE,
      title: "Make it wider or narrower",
      text: "Drag the right edge of the chat list, or use the arrow keys when it has the focus. Double-click it to restore the default width.",
      action: next,
    },
    {
      target: CHAT_LIST_HIDE,
      title: "Hide it",
      text: "Select this, or press {chatList}, to hide the list. Your chats then fill the window.",
      action: { kind: "appears", selector: CHAT_LIST_SHOW },
    },
    {
      target: CHAT_LIST_SHOW,
      title: "Show the list again",
      text: "Select this button at the top left, or press {chatList} again. This browser remembers the width and the visibility of the list.",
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
      title: "One button with three functions",
      text: "If the chat is idle, this button sends your message. While the chat works and the message box is empty, it is Stop.",
      action: next,
    },
    {
      target: SEND_BUTTON,
      title: "Queue a message",
      text: "If you type while the chat works, the button becomes Queue, an outlined arrow. The chat receives your message without stopping, immediately or after the current step, depending on the Interrupt Mode setting. Enter does the same.",
      action: next,
    },
    {
      target: SEND_BUTTON,
      title: "On a phone",
      text: "The return key adds a line, so use this button to queue a message. To stop the agent, clear the message box and select the square.",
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
      text: "Your chats run on omp 18.18.9 (previously 18.18.5). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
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
      text: "Your chats run on omp 18.20.0 (previously 18.18.9). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
      action: next,
    },
  ],
};

/** The Firefox and Zen sidebar says why omp app did not open in it (2026-11-15). */
const ZEN_NO_ANSWER_TOUR: Tour = {
  id: "zen-no-answer-2026-11-15",
  title: "The sidebar shows the reason",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: TRANSCRIPT,
      title: "The sidebar shows the reason",
      text: `If ${brand.name} does not open in the Firefox and Zen sidebar within 10 seconds, the sidebar shows the reason. For example, the address is unreachable, or ${brand.name} is too old. <b>Try again</b> loads it again, and <b>Set address</b> opens the extension's settings. This requires <b>${brand.name}-zen</b> from this release.`,
      action: next,
    },
  ],
};

/** About and updates, omp: how often omp is looked for, the install hour and Update now (2026-11-15). */
const OMP_UPDATE_SETTINGS_TOUR: Tour = {
  id: "omp-update-settings-2026-11-15",
  title: `Set the time of ${OMP} updates`,
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: `${OMP} is under <b>App</b>, the settings of this app. Select it.`,
      action: { kind: "click" },
    },
    {
      target: part("omp-updates"),
      title: `Time of ${OMP} updates`,
      text: `Select the row to open its settings. <b>Check for ${OMP} updates</b> sets how often a new ${OMP} version is tested, from every night to every 14 nights. <b>Install time</b> sets the hour when a tested version can be installed. <b>Update now</b> checks and tests immediately, which takes about 45 minutes. The version is then installed at the set hour, even if automatic updates are off.`,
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
      text: "Your chats run on omp 18.20.2 (previously 18.20.0). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
      action: next,
    },
  ],
};

/** What a side panel's app had open: a tag over the sent message (2026-11-16). */
const CONTEXT_TAG_TOUR: Tour = {
  id: "context-tag-2026-11-16",
  title: "The context of a message",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The context of a message",
      text: "In side panels (VS Code, the browser, a notes app), a label above your message shows its context.",
      action: next,
    },
  ],
};

/** Search chats by meaning: Settings → App → Search by meaning, then the sidebar's Search (2026-11-16). */
const SEARCH_BY_MEANING_TOUR: Tour = {
  id: "search-by-meaning-2026-11-16",
  title: "Search chats by content",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "Search by meaning is under <b>App</b>, the settings of this app. Select it.",
      action: { kind: "click" },
    },
    {
      target: part("search-by-meaning"),
      title: "Search by meaning",
      text: "Enter an embedding service here, with the address of its OpenAI-style <b>/embeddings</b> interface, its model and key. Then <b>Test</b> it and turn it on. The messages of all chats are indexed in the background, newest chats first. Tool output is not indexed.",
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
      text: "Enter a search term as before. Chats with matching titles appear immediately. <b>By meaning</b> then lists chats with similar content and the matching passage, even if no word is the same. The palette ({palette}) finds them too.",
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
      text: "Your chats run on omp 18.22.2 (previously 18.20.2). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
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
      text: "Your chats run on omp 19.0.0 (previously 18.22.2). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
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
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "Styles and themes are under <b>App</b>. Select it.",
      action: { kind: "click" },
    },
    {
      target: part("style"),
      title: "Style",
      text: "A style sets the fonts, shapes and spacing of the app. <b>Paper</b> uses a serif font, <b>Console</b> is compact and flat, and <b>Blocks</b> looks like a terminal. <b>Glass</b> has translucent areas, and <b>Roomy</b> has large text and bubbles. <b>Tern</b> is the previous style. Select one to see it immediately.",
      action: next,
    },
    {
      target: part("theme-gallery"),
      title: "Themes",
      text: "A theme sets the colors, and every theme works with every style. <b>Dark themes</b> and <b>Light themes</b> show all of them. Eight are new, omp-paper, omp-ink-ivory, omp-terminal, omp-warm-night, omp-glass-night, omp-graphite, omp-rose-dusk and omp-forest.",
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
  title: "Grouped tool calls",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Grouped tool calls",
      text: "Two or more tool calls in a row now appear as one card, with the agent's short lines between them. The latest line shows the current work and the number of calls. Select the card to see all calls. A red dot marks a failed call. Longer text and answers stay visible.",
      action: next,
    },
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The setting is under <b>App</b>. Select it.",
      action: { kind: "click" },
    },
    {
      target: part("group-tools"),
      title: "Group tool calls",
      text: "Turn this off to show every call as its own card again. This setting is saved in this browser.",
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
  title: "Allow access before a chat asks",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Agent access",
      text: "Select <b>Agent access</b> here.",
      action: { kind: "appears", selector: ACCESS_PANEL },
    },
    {
      target: ACCESS_PANEL,
      title: "Allow access first",
      text: "On a computer with agent access, the desktop app shows <b>Allow access…</b> here. Select it to give a chat access before the chat asks for it. When a chat asks for access or a folder, your answer appears in that chat as an <b>Agent access</b> notice.",
      action: next,
    },
  ],
};

const ONE_PIECE_TOUR: Tour = {
  id: "workspaces-list-2026-11-23",
  title: "References are single units",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: CHAT_LIST,
      title: "Collapse a section",
      text: "Select the name of a section in the list (Pinned, Chats) to collapse it. The list remembers this.",
      action: next,
    },
    {
      target: MESSAGE_BOX,
      title: "References are single units",
      text: "<b>[Image #1, …]</b>, mentions from the <b>@</b> menu and secrets appear as labels in the message box. Backspace deletes a whole label, and the cursor skips it.",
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
      text: "Settings → App → Set up asks how you work and then lists all settings that would change. Nothing changes until you select Apply, and Undo setup restores the previous settings. Fine-tune in a chat starts a chat that suggests settings for you to review. The palette also contains Set up.",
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
      title: "The theme of the side panel",
      text: `In another app's side panel (SiYuan, VS Code, Zen), the sun or moon in the header sets its theme. By default, it matches that app. You can also use a light or dark theme of ${brand.name}.`,
      action: next,
    },
  ],
};

const ONE_SIGN_TOUR: Tour = {
  id: "one-sign-2026-11-24",
  title: "Work indicator, reconnecting, and Enter on an iPad",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "One indicator for running work",
      text: "While the agent works after a group of tool calls, the indicator of the group spins. <b>thinking…</b> appears only if nothing else shows that the agent is working.",
      action: next,
    },
    {
      target: null,
      title: "After a reconnect",
      text: "After a device was offline or asleep, the app loads the chat list, pins, running chats and dashboard counts again. Chats that you started on other devices then appear.",
      action: next,
    },
    {
      target: null,
      title: "Enter on a tablet",
      text: "With the on-screen keyboard of an iPad, return adds a line, and Send sends the message. With a hardware keyboard, Enter sends the message, and Shift+Enter adds a line.",
      action: next,
      tabletOnly: true,
    },
  ],
};

const LOOK_SCOPE_TOUR: Tour = {
  id: "look-scope-2026-11-24",
  title: "One appearance on all devices",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "All devices or this device",
      text: "Settings → App → Appearance starts with <b>Appearance applies to</b>. <b>All devices</b> saves the theme and style on the server for every device. <b>This device</b> gives this device its own appearance.",
      action: next,
    },
  ],
};

const AGENTS_FOLLOWED_TOUR: Tour = {
  id: "agents-followed-2026-11-24",
  title: "Current status of subagents",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Their numbers are updated",
      text: "When you return to a chat, the status of its subagents is now loaded again. Finished subagents no longer appear as running. The chat list also has its own thin scroll bar.",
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
      title: "Speak instead of typing",
      text: `Settings → App → <b>Voice input</b> accepts your own transcription server, such as llama.cpp with Qwen3-ASR. Any server with OpenAI's transcription API works. ${brand.name} includes no model. The message box then has a microphone (Alt+V). The text appears when you pause, and <b>Done</b> inserts it in the message box.`,
      action: next,
    },
    {
      target: null,
      title: "Your recordings are saved",
      text: "Each part is saved on this device until the server has received it. If a part could not be transcribed, <b>Retry</b> appears. A reload does not delete a recording. <b>Recent recordings</b> (right-click the microphone) lists all of them, and <b>Attach audio</b> sends the recording itself to the agent.",
      action: next,
    },
  ],
};

const PDF_FAST_TOUR: Tour = {
  id: "pdf-fast-2026-11-25",
  title: "Large PDF files open faster",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The first page appears immediately",
      text: "The Files panel now loads only the pages of a PDF file that you view, so large files open faster. Pinch to zoom the PDF instead of the whole screen, or use the bar at the top.",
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
      title: "Pause and resume",
      text: "During a recording, <b>Pause</b> (or P) turns off the microphone and stops the clock. The recorded speech is transcribed in the meantime. <b>Resume</b> continues the same recording, and Done inserts all of it in the message box.",
      action: next,
    },
  ],
};

const VOICE_SILENCE_TOUR: Tour = {
  id: "voice-silence-2026-11-25",
  title: "No text from silence",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Only your speech",
      text: "Parts of a recording that contain almost no sound are no longer transcribed, because speech models invented text for them. On a phone, the recording bar now fits the screen.",
      action: next,
    },
  ],
};

const VOICE_DETECTOR_TOUR: Tour = {
  id: "voice-detector-2026-11-26",
  title: "Only speech is transcribed",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Other sounds are ignored",
      text: "Voice input now detects speech in each part before it is transcribed, so coughs, music and other noise no longer produce text. You can select your languages in Settings → App → Voice input → <b>Language</b>. Text in other languages is then ignored.",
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
      title: "Running chats at the top",
      text: "Running chats are always listed above the others, in Chats and in Pinned. This is also true if they have no new message for a long time.",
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
      text: "Question cards, keyboard shortcuts and all other dialogs are now displayed sharply in windows of any size.",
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
      title: "Links within a document",
      text: "In replies and in Markdown files of the Files panel, links to a heading in the same document now work.",
      action: next,
    },
  ],
};

const NEW_CHAT_LISTED_TOUR: Tour = {
  id: "new-chat-listed-2026-11-26",
  title: "New chats are listed immediately",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Listed when you send",
      text: "A new chat now appears in the chat list as soon as you send its first message. Before, it appeared only when the reply started, which could take half a minute.",
      action: next,
    },
  ],
};

const BOX_BUTTONS_TOUR: Tour = {
  id: "box-buttons-2026-11-26",
  title: "Buttons of the message box",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("voice-input"),
      title: "The microphone next to Send",
      text: "Voice input is now to the left of Send. In the recording bar, the highlighted button at the end sends your text immediately (Ctrl+Enter). The ✓ before it inserts the text in the message box (Enter).",
      action: next,
    },
    {
      target: null,
      title: "Plan and keyboard shortcuts",
      text: "The Plan button appears only while plan mode is on. {planMode} or the palette turns it on. The keyboard button below the chat list shows all keyboard shortcuts ({shortcuts}).",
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
      text: "Your chats run on omp 19.1.1 (previously 19.0.0). The automatic update tested this version first, then installed it while the chats were paused. Rarely used tools now run as commands in bash, and the bash card shows their cards. In the Browser panel, a browser on the server connects automatically through omp's extension. A browser on another computer still connects through the desktop app or omp-app relay. omp's changelog lists all changes.",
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
      text: "Your chats run on omp 19.3.0 (previously 19.1.1). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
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
      text: "Your chats run on omp 19.4.1 (previously 19.3.0). The automatic update tested this version first, then installed it while the chats were paused. Question forms can now contain yes/no cards and Mermaid diagrams, which are shown as source. Subagents no longer start their own subagents, unless Settings → omp → task.maxRecursionDepth allows it (2 or more, or -1 for no limit). omp's changelog lists all changes.",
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
      text: "Your chats run on omp 19.4.5 (previously 19.4.1). The automatic update tested this version first, then installed it while the chats were paused. Hide Secrets (Settings → Providers, under Privacy) now has three options. On hides your saved secrets, auto hides only secrets that you paste into a message, and off hides nothing. Requests name each secret as $$SEC1$$, $$SEC2$$ and so on. /slow switches slow mode, and /session info shows its status. Images are reduced in size before they are sent, unless images.noAutoResize is on. omp's changelog lists all changes.",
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
      text: "Your chats run on omp 19.4.9 (previously 19.4.5). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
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
      text: "Your chats run on omp 19.5.1 (previously 19.4.9). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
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
      text: "Your chats run on omp 19.6.1 (previously 19.5.1). The automatic update tested this version first, then installed it while the chats were paused. A model preset now applies only to the chat and to new chats. No preset restores your configured roles. If you change a role, the change stays in this chat until you save the preset. The thinking menu offers persistent for models that support it, such as GPT-6.3 Astra. omp's changelog lists all changes.",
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
      text: "Chats run on omp 19.8.1 (previously 19.6.1). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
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
      text: "Chats run on omp 19.8.9 (previously 19.8.1). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
      action: next,
    },
  ],
};

const SHARES_STAY_TOUR: Tour = {
  id: "shares-stay",
  title: "Shared pages stay available",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Shared pages stay available",
      text: "Shared pages and services no longer end when the server is updated. They open again at the same address, and signed-in devices stay signed in.",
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
      text: "In a wide window, the app has columns. The chat list is on the left, followed by one to three chats and the details of the active chat. Touch and hold a chat and select <b>Open beside</b> to add it. Columns that do not fit after you rotate the iPad are hidden, not closed.",
      action: next,
    },
  ],
};

const DASHBOARD_SPEED_TOUR: Tour = {
  id: "dashboard-speed",
  title: "Speed of the app on the dashboard",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Speed of the app on the dashboard",
      text: "At the end of the dashboard, <b>Speed</b> shows a bar for each day or version. It counts long waits, stutters and unexpected movement, colored by cause (network, server or app). Select a slow moment to see when and why it happened.",
      action: next,
    },
  ],
};

const MESSAGE_KEPT_TOUR: Tour = {
  id: "message-kept",
  title: "Messages are not lost on a poor connection",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Messages are not lost on a poor connection",
      text: "On a poor connection, a message shows <b>Sending</b> until the server has received it. Messages survive a reload, a crash or a closed app and are delivered only once. A message that cannot be sent shows the reason.",
      action: next,
    },
  ],
};

const MODEL_FIRST_TOUR: Tour = {
  id: "model-first",
  title: "The current model is listed first",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The current model is listed first",
      text: "Open the model menu with {model}. The first row is the model of this chat, and model names are no longer cut off.",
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
      text: "On the iPhone, Settings → App → <b>Stay connected</b> offers Off, 10 min, 30 min and Always. iOS stops apps in the background unless they play sound, so the app plays silence for that time.",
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
      text: "Type <b>/plan</b> to have the chat plan first. Type <b>/goal</b> and an objective to set a goal, or <b>/guided-goal</b> to have it ask you about the goal first.",
      action: next,
    },
  ],
};

const THREAD_FOR_ANOTHER_CHAT_TOUR: Tour = {
  id: "thread-for-another-chat",
  title: "A chat can create a thread for another chat",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "A chat can create a thread for another chat",
      text: "Ask a chat to assign work to another chat. It creates a thread there and notifies that chat. The updates, questions and results are sent back to the chat that asked.",
      action: next,
    },
  ],
};

const FORMULA_LATEX_TOUR: Tour = {
  id: "formula-latex",
  title: "The LaTeX source of a formula",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The LaTeX source of a formula",
      text: "Select a formula in a reply to show its LaTeX source below it, with <b>Copy</b>. Select it again to hide the source.",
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
      text: "The chat list shows your newest chats, and its search includes all of them. The search in Settings also finds the sections of the App page. Enter opens the first result.",
      action: next,
    },
  ],
};

const FIGURES_TOUR: Tour = {
  id: "figures",
  title: "Figures in replies",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Figures in replies",
      text: "Ask for a diagram, a chart or an interactive figure with sliders, and it appears in the reply. Tables with numbers get a chart automatically. Each figure has a button that shows its source.",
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
      text: "In Settings → Providers → Secrets, <b>Replace…</b> next to a secret saves a new value under the same name.",
      action: next,
    },
  ],
};

const BROWSER_READS_ALONG_TOUR: Tour = {
  id: "browser-reads-along",
  title: "The browser panel includes the page",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "The browser panel includes the page",
      text: "In the browser extension's panel, each message includes the visible text of the page, so you can ask about it. For a video, the chat knows the current position and can read the transcript.",
      action: next,
    },
  ],
};

const DOWNLOADS_TOUR: Tour = {
  id: "downloads",
  title: "Download progress",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Download progress",
      text: "A download from the Files panel appears in the corner of the window with its progress and <b>Cancel</b>. It continues while you use other parts of the app, and shows where the file was saved.",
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
      text: "Point at a thread's row to pin, rename or close the thread, or to change its kind. Pinned threads are listed first on all your devices.",
      action: next,
    },
  ],
};

const BRIEFING_TIERS_TOUR: Tour = {
  id: "briefing-tiers",
  title: "A shorter briefing",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "A shorter briefing",
      text: "The briefing starts with the counts, followed by <b>Waiting for you</b>, <b>In progress</b> and <b>Completed since yesterday</b>. Select a thread's title to open it.",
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
      text: "A banner below the top bar offers updates with <b>Download</b> and <b>Restart</b>. Settings → App → This app can install them automatically.",
      action: next,
    },
  ],
};

const SETTINGS_PAGES_TOUR: Tour = {
  id: "settings-pages",
  title: "Settings in a clearer order",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-appearance"),
      title: "Relevant settings first",
      text: "Each page starts with the settings that this app uses. Select <b>Appearance</b>.",
      action: { kind: "click" },
    },
    {
      target: part("terminal-fold"),
      title: `Only in ${OMP}'s terminal`,
      text: `Settings that only ${OMP}'s terminal uses are listed here, at the end of the page.`,
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Under <b>App</b>, the themes open from <b>Dark themes</b> and <b>Light themes</b>. Esc closes the settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

const OPEN_FOLDER_TOUR: Tour = {
  id: "open-folder",
  title: "Browse to any folder",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: FOLDER,
      title: "Your folder",
      text: "Select this button to list the folders that have chats.",
      action: { kind: "appears", selector: FOLDER_MENU },
    },
    {
      target: part("open-a-folder"),
      title: "Open a folder…",
      text: "This opens any other folder. Select it.",
      action: { kind: "appears", selector: part("open-folder") },
    },
    {
      target: part("open-folder"),
      title: "Browse folders",
      text: "Select a folder to open its subfolders, or type part of its name. You can also enter a path. Open the folder, or use Esc to stay here.",
      action: { kind: "disappears", selector: part("open-folder") },
    },
  ],
};

const SETTING_ROWS_TOUR: Tour = {
  id: "setting-rows",
  title: "Settings as rows",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-interaction"),
      title: "Interaction",
      text: "Tool permissions are under <b>Interaction</b>. Select it.",
      action: { kind: "click" },
    },
    {
      target: part("setting-rows"),
      title: "A row for each tool",
      text: "<b>Add</b> sets a tool's name and whether it is allowed, asks, or is blocked. <b>Save</b> saves the rows. Before, these settings had to be typed as code.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "Close settings",
      text: "Fallback models, under <b>Model</b>, are also shown as rows. Esc closes the settings.",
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
      text: "{settings} or this gear opens the settings. Open them.",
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
      text: "After <b>Sign in</b>, Claude, ChatGPT and other providers offer <b>Sign in here</b>. The provider's page opens in the app on any device and closes when you are signed in. A chat that is signed out shows <b>Sign in</b> and continues automatically afterwards.",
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
  title: "Separate pages in the iPhone's Settings → App",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Separate pages in the iPhone's Settings → App",
      text: "On the iPhone and the iPad, Settings → <b>App</b> is a short list. Appearance, Voice input, Notifications, Devices and the other items each open their own page. The search in Settings also finds these pages.",
      action: next,
    },
  ],
};

const SIGN_IN_ENDS_TOUR: Tour = {
  id: "sign-in-ends",
  title: "Before a sign-in expires",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens the settings. Open them.",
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
      title: "Expiry date",
      text: "For providers with a limited sign-in (Claude lasts about a month), <b>Signed in until</b> is shown under the name. Three days and one day before the expiry, the chats show <b>Sign in again</b> and your devices receive a notification. <b>Later</b> postpones the notice.",
      action: next,
    },
    {
      target: SETTINGS_SHEET,
      title: "After the sign-in expired",
      text: "Sign in from any chat. Other chats that stopped for the same reason continue automatically after a few seconds. Esc closes the settings.",
      action: { kind: "disappears", selector: SETTINGS_SHEET },
    },
  ],
};

const LONG_PASTE_TOUR: Tour = {
  id: "long-paste",
  title: "Long pasted text is attached as a file",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Long pasted text is attached as a file",
      text: "Text of more than 50,000 characters, such as a long log, is attached as <b>pasted-text.txt</b>. The chat reads the text from the file, and the message box stays free for your message.",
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
      text: "Paste or drop files and images into a thread's message box, use voice input, or add a secret. Files are sent to the chat that receives the message.",
      action: next,
    },
  ],
};

const THREAD_TIMES_TOUR: Tour = {
  id: "thread-times",
  title: "Expected completion times in threads",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Expected completion times in threads",
      text: "When a chat gives a time for its work, the thread shows it in its row and at the top. If the time changes, the original time is also shown. When the time has passed, the chat is asked for an update.",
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
      text: "A question no longer counts as waiting for you after three days without activity in its thread and chat. It stays in the thread and can still be answered. When the work continues, the question counts again.",
      action: next,
    },
  ],
};

const RUNNING_AGENTS_TOUR: Tour = {
  id: "running-agents",
  title: "Running agents are listed first",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Running agents are listed first",
      text: "A chat's list of agents starts with the running agents, most recently started first. Agents that have ended follow below.",
      action: next,
    },
  ],
};

const DEVICE_VERSIONS_TOUR: Tour = {
  id: "device-versions",
  title: `The app version of each device`,
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: `The app version of each device`,
      text: "Settings → App → <b>Devices</b> shows which version each device runs and how to update it.",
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
      text: "Share an HTML file as a page, open the statistics, and play recordings from any device. The search in the chat list also finds app pages. On an iPad, files open beside your chats.",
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
      text: "On the dashboard of the iPhone app, <b>Answer … questions</b> shows all questions from your chats, one at a time. Select an answer to see the next question. You can undo each answer for five seconds.",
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
      text: "At the top of a Workbench thread, <b>Share</b> adds another chat. Both chats work in the thread, receive all messages there, and show the thread in their Workbench.",
      action: next,
    },
  ],
};

const HELD_TOGETHER_TOUR: Tour = {
  id: "held-together-2026-12-25",
  title: "Paused chats continue together",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("dashboard-button"),
      title: "Chats paused by rules",
      text: "The dashboard lists these chats. Open it with {dashboard}.",
      action: { kind: "appears", selector: DASHBOARD },
    },
    {
      target: `${DASHBOARD} [aria-label="Rules"]`,
      title: "Paused by rules",
      text: "Each chat shows why it is paused and until when. When the usage window resets, all of them continue at the same time. <b>Continue now</b> continues a chat earlier. <b>Skip</b> keeps it paused until you resume it.",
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
      text: "Chats run on omp 19.8.14 (previously 19.8.9). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
      action: next,
    },
  ],
};

/** Each question says what it needs of the person (2026-12-25). */
const QUESTION_TYPES_TOUR: Tour = {
  id: "question-types",
  title: "Questions by what is required from you",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("dashboard-button"),
      title: "Waiting for you",
      text: "The number counts the questions that you can answer. Actions that you have to do yourself are not included. Open the dashboard with {dashboard}.",
      action: { kind: "appears", selector: DASHBOARD },
    },
    {
      target: `${DASHBOARD} #dashboard-now`,
      title: "Decision, Information, Action",
      text: "Every question is sorted by what is required from you. This is a decision, information that only you have, or an action. Select a question to open its thread, or select its label to change the type. The iPhone asks the first two types one at a time and lists the third separately.",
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
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The devices are under <b>App</b>. Select it.",
      action: { kind: "click" },
    },
    {
      target: part("pair-new-device"),
      title: "Scan the code",
      text: "Scan this code with the new device. You do not need to type anything there. The device's name and six digits then replace the code, and <b>Allow</b> pairs the device. No device is paired by the scan alone, and the code changes every two minutes.",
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
  title: "Actions that need approval",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("settings"),
      title: "Settings",
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App",
      text: "The list is under <b>App</b>. Select it.",
      action: { kind: "click" },
    },
    {
      target: part("your-yes"),
      title: "Actions that need approval",
      text: "Actions that chats and agents ask you about first, one per line. Remove lines or add your own. Every chat receives the list when it starts. Only your own messages count as approval, not what another chat reports.",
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
      title: "Select a chat to show it",
      text: "The chat appears in the middle of the window. The previous chat continues to work and is unchanged when you return. Workspaces, tabs and split windows were removed.",
      action: next,
    },
    {
      target: null,
      title: "Back and forward",
      text: "{back} and {forward} move through the pages that you viewed, like the Back and Forward buttons of a browser.",
      action: next,
      notOnPhone: true,
    },
    {
      target: null,
      title: "Back",
      text: "Your browser's Back button, or a swipe from the screen edge, returns to the list and to earlier pages.",
      action: next,
      phoneOnly: true,
    },
    {
      target: NEW_CHAT_BUTTON,
      title: "New chat",
      text: "Select <b>＋</b>, or use {newChat}. There is one new chat until you send a message, and it keeps your unsent text.",
      action: next,
      notOnPhone: true,
    },
  ],
};

/** Questions that go ahead by themselves (2026-12-30). */
const QUESTION_CLOCKS_TOUR: Tour = {
  id: "question-clocks",
  title: "Questions with a time limit",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: part("dashboard-button"),
      title: "Waiting for you",
      text: "Open the dashboard with {dashboard}.",
      action: { kind: "appears", selector: DASHBOARD },
    },
    {
      target: `${DASHBOARD} #dashboard-now`,
      title: "Minor questions do not stop the work",
      text: "A question whose answer can be undone may have a time limit. It shows when the chat continues and with which answer. The thread explains how to undo that choice. <b>Wait for my answer</b> keeps the question open.",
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
      text: "{settings} or this gear opens the settings. Open them.",
      action: { kind: "appears", selector: SETTINGS_SHEET },
    },
    {
      target: part("settings-tab-app"),
      title: "App settings",
      text: "Select <b>App</b>.",
      action: { kind: "click" },
    },
    {
      target: part("watches"),
      title: "Watches of your chats",
      text: "A chat can leave a program running, for example to check a page or an expiring certificate. The program continues after the chat's turn and after a restart, and reports to the chat's thread. Here you can see and stop each one.",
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
  title: "More file types",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Files",
      text: "Select <b>Files</b> on this rail to show the files of the chat's folder in the side panel.",
      action: { kind: "appears", selector: FILES_PANEL },
      notOnPhone: true,
    },
    {
      target: FILES_PANEL,
      title: "Select a file to display it",
      text: "Word, PowerPoint and Excel files are displayed as pages (this requires LibreOffice on the server). CSV files are tables that you can sort by column. Notebooks show cells with results, and ZIP and TAR files show their contents. Files in a message open when you select their name. <b>Download</b> saves the original file.",
      action: next,
      notOnPhone: true,
    },
    {
      target: null,
      title: "More file types",
      text: "Under <b>Details</b> → <b>Files</b>, select a file to display it. Word, PowerPoint and Excel files are shown as pages, CSV files as tables, and notebooks with their results. ZIP and TAR files show their contents. Files in a message open when you select their name.",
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
      title: "Questions from a chat",
      text: "When a chat has questions for you, their number appears in amber above the message box. Select it to answer them one at a time.",
      action: next,
    },
    {
      target: null,
      title: "Select an answer, then Next",
      text: "Select an answer, or use the keys <b>1</b> to <b>9</b>. You can change it until you select <b>Next</b> or use Enter. <b>Undo</b> is available for five seconds. <b>Ask at the end</b> moves a question to the end, and <b>Remind me</b> to another day. Select the thread's name above the question to open the thread.",
      action: next,
    },
    {
      target: part("dashboard-button"),
      title: "Questions from all chats",
      text: "The same number at the top of the dashboard ({dashboard}) shows the questions from all your chats.",
      action: next,
      notOnPhone: true,
    },
    {
      target: null,
      title: "Questions from all chats",
      text: "Open <b>Dashboard</b> from the chat list. The same number at the top shows the questions from all your chats.",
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
      title: "Create an agent",
      text: "Select <b>＋</b> for a new chat.",
      action: { kind: "appears", selector: part("new-chat-kind") },
    },
    {
      target: part("new-chat-kind"),
      title: "Chat or persistent agent",
      text: "Select <b>Persistent agent</b> for long-term work, such as a project, your applications or the machines at home. It works like any other chat and has one conversation.",
      action: next,
    },
    {
      target: `${CHAT_LIST} section[aria-label="Agents"]`,
      title: "Location in the chat list",
      text: "Persistent agents are listed under <b>Agents</b>, regardless of their folder. Move an existing chat there with <b>Move to Agents</b> in its menu, and return it with <b>Move to Chats</b>. A chat can also change this itself and then shows a notice.",
      action: next,
    },
    {
      target: null,
      title: "Differences from a chat",
      text: "After almost an hour without activity, a long conversation is summarized, and its last messages are kept unchanged. This lowers the cost of your next message. Updates from other chats are delivered with that message.",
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
      title: "Send one message to everyone",
      text: "The megaphone sends one message to all agents, all chats or both. The message starts no agents. Running chats read it at their next step, and the others at their next turn.",
      action: next,
    },
    {
      target: null,
      title: "Duration",
      text: "A message is valid for two days by default. Below the field you can see who has read it. <b>Withdraw</b> removes it for everyone who has not read it. A persistent agent can send such messages only if you allow this in its menu.",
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
      title: "Set a time",
      text: "Tell a chat when to start working, for example “every day at 9:00, look for new papers”. The chat sets that time and then starts automatically, even when no app is open.",
      action: next,
    },
    {
      target: null,
      title: "View and edit wake-ups",
      text: "<b>Wake-ups…</b> in a chat's menu lists its times, each with a switch, and lets you add one. <b>Settings → App → Wake-ups</b> lists the wake-ups of all chats.",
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
      title: "Subagents are listed below their chat",
      text: "A chat shows how many subagents worked for it in the last day, for example “3 subagents, 2 working”. Use the arrow at the end of the row to show each subagent with its action and running time.",
      action: next,
    },
    {
      target: MIDDLE,
      centred: true,
      title: "Open a subagent like a chat",
      text: "Select a subagent to see its instructions and its current work, with <b>Stop</b> while it is working. The chat's name at the top returns to the chat.",
      action: next,
    },
    {
      target: MIDDLE,
      centred: true,
      title: "Message a subagent",
      text: "The message box at the bottom sends only to this subagent. A finished subagent resumes when it receives your message.",
      action: next,
    },
    {
      target: CHAT_LIST,
      title: "Permanent chat names",
      text: "A new chat is named after its topic, not after its first task. If you still use it a day later, the name is updated once to cover everything and then stays. <b>Rename</b> in the chat's menu sets your own name.",
      action: next,
    },
  ],
};

/** What the app cannot do yet is asked for by the chats, and built after the person's yes (2027-01-02). */
const REQUESTS_TOUR: Tour = {
  id: "feature-requests",
  title: "Request a missing feature",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Ask any chat",
      text: "The chat checks the app's guide. If the feature is missing, the chat sends your request in a thread to the agent that builds the app.",
      action: next,
    },
    {
      target: null,
      title: "Nothing is built without your approval",
      text: "The plan appears in the thread as a question with <b>Build it</b>, <b>Change it</b> and <b>Don't build it</b>. No work starts until you approve, and the status of the plan is shown below the title. When the feature is available, the chat you asked continues with your request.",
      action: next,
    },
    {
      target: CHAT_LIST,
      title: "The agent that receives the requests",
      text: "<b>Receives feature requests</b> in the menu of a persistent agent selects that agent. Only one agent can receive them. Without one, a chat only tells you that the app does not have the feature.",
      action: next,
    },
  ],
};

/** The iPhone shows tables, notebooks, JSON, archives, web pages and SVG as what they are; the browser folds (2027-01-02). */
const IPHONE_FILES_TOUR: Tour = {
  id: "iphone-files",
  title: "More file types on the iPhone",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "More file types on the iPhone",
      text: "In the iPhone and iPad app, files under <b>Details</b> → <b>Files</b> are displayed by type. CSV files are tables (select a column to sort, or a row to see it in full). Notebooks show their results, and ZIP and TAR files their contents. Web pages and SVG are rendered, and JSON can be collapsed. <b>Source</b> shows the text.",
      action: next,
    },
    {
      target: null,
      title: "Files in a message",
      text: "Select the name of a file below a message to open it.",
      action: next,
    },
    {
      target: null,
      title: "In the browser",
      text: "In the browser, the <b>Files</b> panel can also collapse JSON, web pages and code. Use the arrows next to the line numbers. It also displays iPhone photos (HEIC).",
      action: next,
    },
  ],
};

const NAMED_CHATS_TOUR: Tour = {
  id: "named-chats-2027-01-02",
  title: "Mention another chat with @",
  minutes: 1,
  sandbox: true,
  steps: [
    {
      target: MESSAGE_BOX,
      title: "Mention a chat",
      text: "Type <b>@</b> and part of another chat's name. Your agents are listed first, then matching chats, then files in the folder.",
      action: { kind: "appears", selector: MENU },
    },
    {
      target: MESSAGE_BOX,
      title: "Purpose",
      text: "The chat you write to can read the mentioned chat and sends it your request in a thread. The answer comes back in the same thread. Select the name in your message to open the mentioned chat.",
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
      text: "Your chats run on omp 19.9.1 (previously 19.8.14). After <b>/reload</b>, a changed skill, rule or extension works in the chat immediately. Images, audio and video that a chat creates with code open from the card that created them. omp's changelog lists all changes.",
      action: next,
    },
  ],
};

/** Every text of the apps was written anew, by the rules in docs/development.md (2027-01-06). */
const CLEAR_TEXTS_TOUR: Tour = {
  id: "clear-texts",
  title: "Clearer texts",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: null,
      title: "Clearer texts",
      text: "All texts in the apps and the guides are now in plain language, and each thing has one name everywhere. Times and durations also have one format.",
      action: next,
    },
  ],
};

/** A chat asks once for a whole job on a computer, and one password allows it (2027-01-06). */
const ACCESS_JOBS_TOUR: Tour = {
  id: "access-jobs",
  title: "One request for a chat's work on your computer",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Agent access",
      text: "Select <b>Agent access</b> here.",
      action: { kind: "appears", selector: ACCESS_PANEL },
      notOnPhone: true,
    },
    {
      target: ACCESS_PANEL,
      title: "One request, one password",
      text: "A chat asks once for everything its work needs on your computer: the time, folders, and administrator rights (sudo). The computer shows a notification with <b>Review</b> and <b>Deny</b>. In the panel you can leave out a part or make it smaller. <b>Allow…</b> asks for your password once.",
      action: next,
      notOnPhone: true,
    },
    {
      target: null,
      title: "See it and end it from any device",
      text: "Each chat with access has a card. It shows what the chat can do, how much time is left, and which commands it runs. <b>End access</b> takes everything away, and so does the end of the time. <b>Allow access…</b> at the computer allows a chat before it asks.",
      action: next,
    },
    {
      target: null,
      title: "Allow a request on your iPhone",
      text: "At the computer, select <b>Allow access…</b> and then <b>Add iPhone or iPad…</b>. In the app on the iPhone, open Agent access, tap <b>Add iPhone…</b> and scan the code. Requests can then be allowed on the iPhone with Face ID while the computer is unlocked. The iPhone can never allow sudo.",
      action: next,
    },
  ],
};

/** The menus with fewer steps (2027-01-07). */
const SIMPLER_MENUS_TOUR: Tour = {
  id: "simpler-menus",
  title: "Simpler menus",
  minutes: 2,
  sandbox: true,
  steps: [
    PLUS_STEP,
    {
      target: part("model"),
      title: "Model and thinking",
      text: "The menu lists your favorites and the models of your roles first. The thinking level is in the same menu.",
      action: next,
    },
    {
      target: MESSAGE_BOX,
      title: "Send a message later",
      text: "While there is text in the box, the clock next to <b>Send</b> opens <b>Send later</b>. Select when this chat is idle, when the limit resets, or a time. The message is sent automatically then.",
      action: next,
      notOnPhone: true,
    },
    {
      target: SEARCH_CHATS,
      title: "Find a chat in any folder",
      text: "The search lists the chats of this folder first, followed by the chats in your other folders.",
      action: next,
      notOnPhone: true,
    },
    {
      target: SIDE_PANEL_RAIL,
      title: "Side panels",
      text: "The most used panels are listed first. In a window of 1,600 pixels or more, each button shows its name.",
      action: next,
      notOnPhone: true,
    },
    {
      target: part("dashboard-button"),
      title: "Dashboard",
      text: "The dashboard has five parts: <b>Now</b>, <b>Workbench</b>, <b>To do</b>, <b>Tasks</b> and <b>Usage</b>. One button, <b>Pause all</b>, pauses and resumes your running chats.",
      action: next,
      notOnPhone: true,
    },
    {
      target: null,
      title: "Undo",
      text: "After you pause all chats, delete a file, or remove a task or a rule, <b>Undo</b> is available for eight seconds.",
      action: next,
    },
  ],
};

/** A chat asks once before it uses the person's own browser, and shows on a card what it does there (2027-01-09). */
const OWN_BROWSER_TOUR: Tour = {
  id: "own-browser",
  title: "Chats in your own browser",
  minutes: 1,
  sandbox: false,
  steps: [
    {
      target: SIDE_PANEL_RAIL,
      title: "Browser",
      text: "Select <b>Browser</b> here.",
      action: { kind: "appears", selector: BROWSER_PANEL },
      notOnPhone: true,
    },
    {
      target: BROWSER_PANEL,
      title: "Each chat requests access once",
      text: "With <b>Your own browser</b>, a chat requests access before it uses your browser. The request appears on all your devices. <b>Allow</b> is for its current task, 8 hours at most. <b>Always allow</b> is valid until you end it.",
      action: next,
      notOnPhone: true,
    },
    {
      target: null,
      title: "See what a chat does, and take over",
      text: "Each chat has a card with a live view of its tab. <b>Take over</b> gives the browser to you, <b>Continue</b> gives it back, and <b>Stop</b> ends the chat's work there. A bar in the tab itself has the same buttons.",
      action: next,
    },
    {
      target: null,
      title: "No tabs are left behind",
      text: "Ten minutes after a chat has finished, the tabs that it opened are closed. Tabs that you used and forms that it filled in stay open, and its card lists them. <b>End access</b> ends its permission at any time.",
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
      text: "Select <b>＋</b> for a new chat.",
      action: { kind: "appears", selector: part("runs-on") },
    },
    {
      target: part("runs-on"),
      title: "What it runs on",
      text: `Select ${OMP}, which runs all your chats so far, or <b>pi</b>, a second agent program that comes with the app. Your text stays in the box. A chat keeps the program that it started with. The list shows the chats of both programs.`,
      action: next,
    },
    {
      target: null,
      title: "Sign in once",
      text: `pi has its own sign-ins, separate from those of ${OMP}. They are in the settings under <b>Providers</b>, in the section <b>Sign-in for pi</b>. A chat that needs a sign-in tells you, and its <b>Sign in</b> button opens this section.`,
      action: next,
    },
    {
      target: null,
      title: "What it has",
      text: `A chat on pi has your instructions, skills, memory, secrets and MCP servers, and also Workbench, jobs and subagents, like a chat on ${OMP}. It has no plan mode, goals or roles. To start every new chat on pi, change <b>New chats run on</b> in the settings.`,
      action: next,
    },
    {
      target: null,
      title: "An existing chat",
      text: "An existing chat keeps its program. <b>Continue in pi…</b> in its menu starts a new chat on pi with a summary and the last messages of the existing chat, which does not change.",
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
    when: "2027-01-02T14:30:00Z",
    summary:
      "A chat can now run on pi, a second agent program that comes with the app. Select it under Runs on, above the message box of a new chat. Chats on pi have your instructions, skills, memory, secrets and MCP servers. pi has its own sign-ins, which are in the settings under Providers. Continue in pi, in the menu of a chat, starts a new chat on pi that continues the work of that chat.",
    tours: [CHATS_ON_PI_TOUR],
  },
  {
    id: "2027-01-09-own-browser",
    when: "2027-01-02T14:25:00Z",
    summary:
      "A chat now requests access once before it uses your own browser (Edge, Chrome or another Chromium browser), and you can answer on any device. The Browser panel shows a card for each chat with a live view of its tab. You can take over, give the browser back, or stop the chat, also in the tab itself. Two chats cannot use the same tab. When a chat has finished, the tabs that it opened are closed. If the browser or the connection is interrupted, the chat waits and then continues by itself. The computer of the browser stays awake while a chat works there, if the new version of the desktop app is installed on it.",
    tours: [OWN_BROWSER_TOUR],
  },
  {
    id: "2027-01-07-simpler-menus",
    when: "2027-01-02T14:20:00Z",
    summary:
      "The menus have fewer steps. The model menu lists your favorites and the models of your roles first, and includes the thinking level. The clock next to Send sends a message later. The search in the chat list covers all folders. The Files panel has a search, and the side panels, the usage panel and the dashboard are shorter. After you pause all chats, delete a file, or remove a task or a rule, Undo is available for eight seconds.",
    tours: [SIMPLER_MENUS_TOUR],
  },
  {
    id: "2027-01-06-access-jobs",
    when: "2027-01-02T14:16:00Z",
    summary:
      "A chat that needs one of your computers asks once for everything its work needs: the time, folders, and administrator rights (sudo). You allow it at the computer with one password, and can leave out a part or make it smaller. The Agent access panel shows what each chat can do, how much time is left and which commands it runs. You can end its access from any device, and everything is taken away when the time is over. An iPhone or iPad that you add at the computer can allow requests with Face ID, except for sudo. To use it, install the new version of the desktop app on that computer.",
    tours: [ACCESS_JOBS_TOUR],
  },
  {
    id: "2027-01-06-clear-texts",
    when: "2027-01-02T14:15:00Z",
    summary:
      "All texts in the apps and the guides are now in plain language, and each thing has one name everywhere. Times and durations also have one format. On the iPhone, a new device that asks to pair is shown above every page. A subagent that ends without an answer says so, and a message that you stop or edit is back in the message box even if you leave the chat at once.",
    tours: [CLEAR_TEXTS_TOUR],
  },
  {
    id: "2027-01-05-omp-19-9-1",
    when: "2027-01-02T14:10:00Z",
    summary:
      "Chats run on omp 19.9.1 (previously 19.8.14). After /reload, a changed skill, rule or extension works in the chat immediately. Images, audio and video that a chat creates with code open from the card that created them. omp's changelog lists all changes.",
    tours: [OMP_19_9_1_TOUR],
  },
  {
    id: "2027-01-02-named-chats",
    when: "2027-01-02T14:00:00Z",
    summary:
      "Mention another chat in a message. Type @ and part of its name. Your agents are listed first. The chat you write to can read the mentioned chat and send it your request. This also works in Workbench threads and on the iPhone. Thread IDs in an agent's text are shown as thread names.",
    tours: [NAMED_CHATS_TOUR],
  },
  {
    id: "2027-01-02-feature-requests",
    when: "2027-01-02T13:59:00Z",
    summary:
      "Ask any chat for a feature that the app does not have yet. The chat sends your request to the agent that builds the app, and continues when the feature is available. Nothing is built before you approve the plan. Requests go to the agent with Receives feature requests turned on in its menu. Agents can start threads with other persistent agents, and with other chats only after you mention them with @.",
    tours: [REQUESTS_TOUR],
  },
  {
    id: "2027-01-02-iphone-files",
    when: "2027-01-02T13:58:00Z",
    summary:
      "The iPhone app displays more file types. CSV files are sortable tables, notebooks show their results, and ZIP and TAR files show their contents. Web pages, SVG, OpenDocument and collapsible JSON are also displayed. In the browser, JSON and code can also be collapsed, and HEIC photos are displayed.",
    tours: [IPHONE_FILES_TOUR],
  },
  {
    id: "2027-01-02-helpers-in-the-list",
    when: "2027-01-02T13:57:00Z",
    summary:
      "The chat list shows a chat's subagents below the chat, with their number and current action. Open a subagent like a chat to follow its work, send a message, or stop it. A message also resumes a finished subagent. Chats are named after their topic and keep that name.",
    tours: [HELPERS_TOUR],
  },
  {
    id: "2026-12-31-wake-ups",
    when: "2026-12-30T22:15:00Z",
    summary:
      "A chat can start working automatically at set times, every day or on selected days. Tell the chat when, or select Wake-ups… in its menu. This also works when no app is open. A time missed while the server was off is made up once. Settings → App → Wake-ups lists the wake-ups of all chats.",
    tours: [WAKE_UPS_TOUR],
  },
  {
    id: "2026-12-30-persistent-agents",
    when: "2026-12-29T17:08:00Z",
    summary:
      "Persistent agents are now chats. Select Persistent agent above the message box of a new chat. For an existing chat, select Move to Agents in its menu. Persistent agents are listed under Agents, regardless of their folder. The separate form for agents was removed. Existing agents stay unchanged.",
    tours: [PERSISTENT_AGENTS_TOUR],
  },
  {
    id: "2026-12-30-message-to-all",
    when: "2026-12-29T17:07:00Z",
    summary:
      "Send one message to all agents, all chats or both with the megaphone in the chat list. The message starts no agents. It shows how long it is valid and who has read it, and you can withdraw it.",
    tours: [TO_ALL_TOUR],
  },
  {
    id: "2026-12-29-question-round",
    when: "2026-12-28T16:49:00Z",
    summary:
      "Answer a chat's questions one at a time. Select the amber number above its message box or the button at the top of its Workbench. Select an answer, then Next. On the iPhone, selecting an answer alone no longer sends it. The dashboard does the same for all chats, now also in the browser.",
    tours: [QUESTION_ROUND_TOUR],
  },
  {
    id: "2026-12-27-file-previews",
    when: "2026-12-28T16:48:00Z",
    summary:
      "In the browser and the desktop window, the Files panel displays more file types. Word, PowerPoint and Excel files are shown as pages, and CSV files as sortable tables. Jupyter notebooks show their results, and ZIP and TAR files show their contents.",
    tours: [FILE_PREVIEWS_TOUR],
  },
  {
    id: "2026-12-30-watches",
    when: "2026-12-28T16:47:00Z",
    summary:
      "Watches are programs that a chat leaves running, for example to check a page, a certificate or a download. They continue after the chat's turn and after a restart, and report to the chat's thread. Settings → App → Watches lists them all, each with Stop.",
    tours: [WATCHES_TOUR],
  },
  {
    id: "2026-12-30-question-clocks",
    when: "2026-12-28T16:46:00Z",
    summary:
      "A minor question no longer stops the work. Its chat can set a time and continues with the recommended answer if you do not answer by then. Wait for my answer keeps the question open.",
    tours: [QUESTION_CLOCKS_TOUR],
  },
  {
    id: "2026-12-29-your-yes",
    when: "2026-12-28T16:45:00Z",
    summary:
      "When a chat passes on what you said, your original words are shown on a card. Select the card to see where you said them. Settings → App → Actions that need approval lists what chats and agents ask you about first. Only you can change the list.",
    tours: [YOUR_YES_TOUR],
  },
  {
    id: "2026-12-29-one-chat-at-a-time",
    when: "2026-12-27T19:12:00Z",
    summary:
      "Workspaces, tabs and split windows were removed. The window shows one chat or page at a time, and Back and Forward move through the ones you viewed. New chats with unsent text appear in New chat, one after the other.",
    tours: [ONE_CHAT_TOUR],
  },
  {
    id: "2026-12-27-scan-a-code",
    when: "2026-12-26T18:56:00Z",
    summary:
      "Pair a new device by scanning a code, without typing. Open Settings → App → Devices → Pair a new device. The screen with the code then asks you to allow the device. A device that requests pairing without a code also shows where the request comes from.",
    tours: [SCAN_A_CODE_TOUR],
  },
  {
    id: "2026-12-25-question-types",
    when: "2026-12-25T19:50:00Z",
    summary:
      "Every question shows what is required from you: Decision, Information or Action. Actions are no longer counted or asked one at a time on the iPhone. They have their own list.",
    tours: [QUESTION_TYPES_TOUR],
  },
  {
    id: "2026-12-25-omp-19-8-14",
    when: "2026-12-25T14:21:41Z",
    summary:
      "Chats run on omp 19.8.14 (previously 19.8.9). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
    tours: [OMP_19_8_14_TOUR],
  },
  {
    id: "2026-12-25-held-together",
    when: "2026-12-25T08:15:00Z",
    summary:
      "When a usage window resets, all chats that your rules paused continue at the same time. Before, one continued every three minutes.",
    tours: [HELD_TOGETHER_TOUR],
  },
  {
    id: "2026-12-25-iphone-app-pages",
    when: "2026-12-25T03:00:00Z",
    summary: "On the iPhone, Settings → App is a short list, and each item opens its own page.",
    tours: [IPHONE_APP_PAGES_TOUR],
  },
  {
    id: "2026-12-25-sign-in-ends",
    when: "2026-12-25T00:10:00Z",
    summary:
      "Sign in once, and every chat that stopped because of the sign-in continues automatically. Chats show a notice three days before a sign-in expires, and Settings → Providers shows the expiry date.",
    tours: [SIGN_IN_ENDS_TOUR],
  },
  {
    id: "2026-12-25-setting-rows",
    when: "2026-12-24T23:30:00Z",
    summary:
      "Settings that had to be typed as code now have rows. These are tool permissions, fallback models and an agent's model.",
    tours: [SETTING_ROWS_TOUR],
  },
  {
    id: "2026-12-25-open-folder",
    when: "2026-12-24T23:29:00Z",
    summary: "Open a folder now lets you browse folders, on the web and on the phone.",
    tours: [OPEN_FOLDER_TOUR],
  },
  {
    id: "2026-12-25-sign-in",
    when: "2026-12-24T23:05:00Z",
    summary:
      "If you are signed out of Claude, the chat still opens and shows Sign in. The sign-in page opens in the app on any device, and you do not need to copy anything back.",
    tours: [SIGN_IN_HERE_TOUR],
  },
  {
    id: "2026-12-25-settings",
    when: "2026-12-24T22:26:00Z",
    summary:
      "Settings start with those that this app uses. Settings for omp's terminal and the themes are collapsed.",
    tours: [SETTINGS_PAGES_TOUR],
  },
  {
    id: "2026-12-24-long-paste",
    when: "2026-12-24T17:40:00Z",
    summary:
      "Text of more than 50,000 characters that you paste into a message box is attached as a file.",
    tours: [LONG_PASTE_TOUR],
  },
  {
    id: "2026-12-24-one-question",
    when: "2026-12-24T17:38:00Z",
    summary: "The iPhone app shows all questions that are waiting for you, one at a time.",
    tours: [ONE_QUESTION_TOUR],
  },
  {
    id: "2026-12-24-shared-threads",
    when: "2026-12-24T17:37:00Z",
    summary:
      "Two chats can work in one Workbench thread. Share the thread with another chat at its top.",
    tours: [SHARED_THREADS_TOUR],
  },
  {
    id: "2026-12-24-thread-box",
    when: "2026-12-24T17:36:00Z",
    summary:
      "The message boxes in threads and in Workbench now support files, images, secrets and voice input.",
    tours: [THREAD_BOX_TOUR],
  },
  {
    id: "2026-12-24-thread-times",
    when: "2026-12-24T17:35:00Z",
    summary:
      "Workbench threads show when their work is expected to be finished, as stated by the chat.",
    tours: [THREAD_TIMES_TOUR],
  },
  {
    id: "2026-12-24-left-questions",
    when: "2026-12-24T17:34:00Z",
    summary:
      "A question that is open for three days no longer counts as waiting for you. You can still answer it.",
    tours: [LEFT_QUESTIONS_TOUR],
  },
  {
    id: "2026-12-24-running-agents",
    when: "2026-12-24T17:33:00Z",
    summary: "The list of agents shows running agents first.",
    tours: [RUNNING_AGENTS_TOUR],
  },
  {
    id: "2026-12-24-device-versions",
    when: "2026-12-24T17:32:00Z",
    summary: "The list of devices shows the app version of each device.",
    tours: [DEVICE_VERSIONS_TOUR],
  },
  {
    id: "2026-12-24-iphone-more",
    when: "2026-12-24T17:31:00Z",
    summary:
      "The iPhone app can share pages, open omp's statistics and play recordings. On an iPad, files open beside the chats.",
    tours: [IPHONE_MORE_TOUR],
  },
  {
    id: "2026-12-23-shares-stay",
    when: "2026-12-23T14:54:33Z",
    summary:
      "Shared pages and services stay available at the same address when the server is updated.",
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
      "The dashboard has a Speed section. It shows the noticeable delays per minute of use, by day and by version.",
    tours: [DASHBOARD_SPEED_TOUR],
  },
  {
    id: "2026-12-22-message-kept",
    when: "2026-12-22T17:06:26Z",
    summary:
      "A message appears in the chat as soon as you send it. It is saved on your device until the server has received it.",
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
      "Chats run on omp 19.8.9 (previously 19.8.1). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
    tours: [OMP_19_8_9_TOUR],
  },
  {
    id: "2026-12-19-omp-19-8-1",
    when: "2026-12-19T13:23:35Z",
    summary:
      "Chats run on omp 19.8.1 (previously 19.6.1). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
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
      "Your chats run on omp 19.6.1 (previously 19.5.1). The automatic update tested this version first, then installed it while the chats were paused. A model preset now applies only to the chat and to new chats. No preset restores your configured roles. If you change a role, the change stays in this chat until you save the preset. The thinking menu offers persistent for models that support it, such as GPT-6.3 Astra. omp's changelog lists all changes.",
    tours: [OMP_19_6_1_TOUR],
  },
  {
    id: "2026-12-13-omp-19-5-1",
    when: "2026-12-13T08:47:22Z",
    summary:
      "Your chats run on omp 19.5.1 (previously 19.4.9). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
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
      "Your chats run on omp 19.4.9 (previously 19.4.5). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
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
      "Your chats run on omp 19.4.5 (previously 19.4.1). The automatic update tested this version first, then installed it while the chats were paused. Hide Secrets (Settings → Providers, under Privacy) now has three options. On hides your saved secrets, auto hides only secrets that you paste into a message, and off hides nothing. Requests name each secret as $$SEC1$$, $$SEC2$$ and so on. /slow switches slow mode, and /session info shows its status. Images are reduced in size before they are sent, unless images.noAutoResize is on. omp's changelog lists all changes.",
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
      "Your chats run on omp 19.4.1 (previously 19.3.0). The automatic update tested this version first, then installed it while the chats were paused. Question forms can now contain yes/no cards and Mermaid diagrams, which are shown as source. Subagents no longer start their own subagents, unless Settings → omp → task.maxRecursionDepth allows it (2 or more, or -1 for no limit). omp's changelog lists all changes.",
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
      "Question threads in Workbench stay open after the chat answers them, so you can read the answer and follow up, and close by themselves an hour after their last entry (a day before). Anything a chat needs from you now always comes as a question in its thread, so it shows as Waiting for you.",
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
      "Your chats run on omp 19.3.0 (previously 19.1.1). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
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
      "Workbench threads are only open or closed, and Waiting for you shows by itself while a question is unanswered; a question you answer in the chat is marked answered in its thread; Workbench's boxes take voice input; in the lite view, a reply's file links and result images open over the view.",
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
      "Workbench's threads are in two tabs, Open and Closed, with In progress and Waiting for you as labels; the daily briefing is on the dashboard, over every chat, instead of a thread.",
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
      "Your chats run on omp 19.1.1 (previously 19.0.0). The automatic update tested this version first, then installed it while the chats were paused. Rarely used tools now run as commands in bash, and the bash card shows their cards. In the Browser panel, a browser on the server connects automatically through omp's extension. A browser on another computer still connects through the desktop app or omp-app relay. omp's changelog lists all changes.",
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
      "The app's look follows you: Settings → App → Appearance → Appearance applies to keeps the theme, style and the rest on the server for every device (the default), or gives one device its own.",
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
      'Two or more tool calls in a row show as one card, with omp\'s short lines between them ("Checking the queue:"): the latest says what it is doing; click it for each call. Settings → App → Appearance → Group tool calls turns it off.',
    tours: [TOOL_GROUPS_TOUR],
  },
  {
    id: "2026-11-21-styles",
    when: "2026-11-21T07:15:00Z",
    summary:
      "Styles: in Settings → App → Appearance, pick how the app is drawn apart from its colours (Paper, Console, Blocks, Glass, Roomy, or Tern as before), and eight new colour themes made to go with them. On a phone your own messages now sit at the right, as on a computer.",
    tours: [STYLES_TOUR],
  },
  {
    id: "2026-11-19-omp-19-0-0",
    when: "2026-11-19T17:36:30Z",
    summary:
      "Your chats run on omp 19.0.0 (previously 18.22.2). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
    tours: [OMP_19_0_0_TOUR],
  },
  {
    id: "2026-11-19-omp-18-22-2",
    when: "2026-11-19T02:16:19Z",
    summary:
      "Your chats run on omp 18.22.2 (previously 18.20.2). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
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
      "Your chats run on omp 18.20.2 (previously 18.20.0). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
    tours: [OMP_18_20_2_TOUR],
  },
  {
    id: "2026-11-15-omp-update-settings",
    when: "2026-11-15T23:20:00-06:00",
    summary:
      "Settings → App → About and updates says when omp updates, in the row omp: Check for omp updates sets how often a newer omp is tested (every night up to every 14 nights, every third as before), and Install time the hour one that passed installs, for two hours (3 a.m. as before). Update now looks for one at once and tests it, about 45 minutes, and it installs at that hour, also while automatic updates are off. Each install is now tried first on a throwaway copy of the app, and your app is touched only when the copy moved over cleanly.",
    tours: [OMP_UPDATE_SETTINGS_TOUR],
  },
  {
    id: "2026-11-15-zen-no-answer",
    when: "2026-11-15T22:50:00-06:00",
    summary:
      "When omp app doesn't open in the Firefox and Zen sidebar within 10 seconds, the sidebar says why instead of showing the browser's error page: omp app can't be reached at its address (with the browser's reason), the address answers with something else, or omp app is too old to let the sidebar show it. Try again loads it again, and Set address opens the extension's options. It needs this release's omp-app-zen.",
    tours: [ZEN_NO_ANSWER_TOUR],
  },
  {
    id: "2026-11-14-omp-18-20-0",
    when: "2026-11-14T18:54:53Z",
    summary:
      "Your chats run on omp 18.20.0 (previously 18.18.9). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
    tours: [OMP_18_20_0_TOUR],
  },
  {
    id: "2026-11-13-omp-18-18-9",
    when: "2026-11-13T07:03:13Z",
    summary:
      "Your chats run on omp 18.18.9 (previously 18.18.5). The automatic update tested this version first, then installed it while the chats were paused. omp's changelog lists all changes.",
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
      "The Firefox and Zen sidebar no longer asks: the tab in front gets its chat as soon as the sidebar shows it, the chat you had there before when there was one. A chat you never wrote in stops on the server 30 seconds after you leave its tab, unless something of yours waits in it (an unsent draft, a queued message, a usage budget), so passing through tabs keeps nothing running. A selection goes with a message when it follows your own pointer or keys, the chip shows the selected words when you point at it, and Do not send this holds for the same site until you go to another. It needs this release's omp-app-zen.",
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
      "Usage → This chat counts the whole chat: what it spent, omp's replies, its tool calls, subagents and tokens over its whole history, its subagents' included, as omp's statistics count them. omp's /session figures follow, plainly, under Current context: dollars, your messages, omp's replies and tool calls, and tokens in brief with the exact count on hover. They count only what came since omp last compacted the chat.",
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
      "Settings → Tools → MCP servers edits them: Add server takes the command that starts it (its arguments, variables and folder) or its address over HTTP or SSE (its headers), or the server's JSON from its page; each server has a switch, Test, Edit and Remove, and is kept for every folder or for this folder alone. Saved keys never reach the page and stay unless typed over; the open chat reads its servers again after each change.",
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
      "Usage → Chat budget says how much of its provider's 5-hour window a chat used itself, an estimate: the window's growth between the app's readings, split by what each chat spent. Pause this chat at its own share pauses it there, as /pause does, until the window resets; the chat, and the dashboard's queue and activity, say so, also after a reload. Under each provider in Usage, Pause chats and Continue chats act on all its running chats at once, and on the dashboard a rule can pause every chat, or every chat on one provider, also those started later.",
    tours: [USAGE_BUDGET_TOUR],
  },
  {
    id: "2026-11-10-usage-accounts",
    when: "2026-11-10T22:23:00-06:00",
    summary:
      "Usage counts a provider's accounts together, as omp usage does: with two or more, each window's line says how many accounts' worth is used and left and when the fullest one resets, and By account opens every account's own lines.",
    tours: [USAGE_ACCOUNTS_TOUR],
  },
  {
    id: "2026-11-10-search-engines",
    when: "2026-11-10T22:22:00-06:00",
    summary:
      "Models → Web search shows every search engine omp has, each saying where its key comes from, and the order a web search tries them in. TinyFish, Keenable, Brave, Jina and Firecrawl, which omp has no sign-in for, take their key there, as do Kagi, Tavily, Exa and the other engines with an API key: typed hidden, kept in omp's own store (an auth broker's too), checked with a real search, then replaced or removed; the page never shows a saved key. Keenable without a key searches only when picked, and says so. Test search runs one search with an engine alone, and Use first and Add as fallback set the order. Settings → Providers → Web search keys opens it. The window keeps its rows clear of Close.",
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
      "In another app's panel, the chat's name lists the folder's recent chats and Search chats finds any of them by its title; the arrow can open the chat in the desktop app, which now takes omp-app links, and the panel keeps that choice.",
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
      "An HTML file omp writes in a chat's folder opens as a page from the write's card: Share as page, then Open in browser shows it on your paired devices, with its styles, scripts and pictures.",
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
      "Ports lists the services your chats started, and the shared ones, first; every other port on the machine folds away under Other services on this machine. A share whose service stopped says so, in Ports and in the chat's line, instead of offering a link that goes nowhere, and a page in Files offers Share as page again. With the next server update a chat's service is shared once it has run for 5 seconds (no rows that come and go), omp's browser relay is never shared, and /stats is shared by itself.",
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
      "A chat a usage limit stopped now continues by itself a minute after the limit resets, even with every window closed: the failed request says when, with Continue now and Do not continue, and the chat list marks it with a clock.",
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
      "A Jobs panel: the commands and subagents omp runs in the background, their output, and Stop job.",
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
