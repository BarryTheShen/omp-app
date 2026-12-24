/** What the desktop app has otherwise than the web app on purpose: the screens, the comparison's lines, and why. */
export const KEPT: readonly { readonly on: RegExp; readonly what: RegExp; readonly why: string }[] = [
  {
    on: /./,
    what: /extra .*word "(?:desk\.test|server|· Connected)/,
    why: "The desktop app keeps several servers: the one it shows is named at the foot of the chat list.",
  },
  {
    on: /./,
    what: /missing .*word "Connected"/,
    why: "The same line there says the server's name and that it is connected.",
  },
  {
    on: /./,
    what: /extra .*word "\d+\." at/,
    why: "A browser draws a numbered list's numbers itself; the app draws them as text.",
  },
  {
    on: /^Settings$/,
    what: /extra .*word "This desktop app is/,
    why: "The desktop app says which release it is itself, beside the server's.",
  },
  {
    on: /^Dialog-(?:models|search-engines)/,
    what: /extra .*icon "chevron"/,
    why: "A browser draws the arrow of its own select box itself; the app draws one.",
  },
  {
    on: /^(?:A-file-s-window|Two-chats-and-a-panel)$/,
    what: /differs .*: (?:[xy] -?\d+(?:, )?)+$/,
    why: "A window opened beside others takes its room from the chats; the web's splitter widens the side panel as well.",
  },
  {
    on: /^A-code-file/,
    what: /word "\/\/ Answers everyone\." at .*: colour/,
    why: "A line of source is told in one colour, its base; its words are drawn in the theme's code colours.",
  },
  {
    on: /^Dashboard-a-to-do/,
    what: /extra .*word "YYYY-MM-DD"/,
    why: "A browser writes the empty date in its own date field itself.",
  },
  {
    on: /^Palette/,
    what: /word "Ctrl\+(?:Shift\+(?:→|←|Q|Tab)|Tab|W)"/,
    why: "In a browser's tab the browser keeps these keys, so the web tells its second ones; the app has the first.",
  },
  {
    on: /Agent-access-panel$/,
    what: /word "(?:Agent access is not|Agents can reach a computer|No computers are linked|Recent activity|No activity since)/,
    why: "The desktop's test server has agent access on, the web's has it off.",
  },
  {
    on: /Browser-panel$/,
    what: /"(?:The app's own browser runs|Start the browser|No Chrome or Chromium)/,
    why: "The desktop's test server has no Chrome on it.",
  },
  {
    on: /Ports-panel$/,
    what: /word "Other services on this machine/,
    why: "The desktop's test server runs beside other services.",
  },
  {
    on: /^Dialog-models$/,
    what: /(?:missing|extra) .*\(scrolled\)/,
    why: "The app draws the models in sight only.",
  },
  {
    on: /^Inbox$/,
    what: /word "(?:\d+:\d+ [AP]M|Done|Nothing needs you\.)"|"Clear"/,
    why: "Whether the last reply counts as seen depends on the moment it came: the list holds it or is empty.",
  },
  {
    on: /^Palette-searched$/,
    what: /differs .*: y -30$|1 min/,
    why: "The app lists the tours it can show: the web's list has the phone's Settings between them.",
  },
  {
    on: /^Settings/,
    what: /word "omp [\d.]+ · omp-app/,
    why: "The app's own release stands under the server's.",
  },
];

/** Where a line more, or a line that breaks elsewhere, moves all that stands under it: from `from` on, by `by` px. */
export const ROOM: readonly { readonly on: RegExp; readonly from: RegExp; readonly by: number; readonly right?: number; readonly why: string }[] = [
  { on: /^Settings$/, from: /^The newest release/, by: 22, right: 440, why: "The line with the desktop app's own release." },
  {
    on: /^Settings-Model$/,
    from: /^Advisor$/,
    by: 20,
    right: 440,
    why: "The description of Anthropic Cache Keepalive breaks into five lines, a browser's into four.",
  },
];

/** What is each app's own from a line down (at the right of `right`): not held to the other's. */
export const OWN: readonly { readonly on: RegExp; readonly below: RegExp; readonly right: number; readonly why: string }[] = [
  {
    on: /^Dashboard-(?!tab-Speed)/,
    below: /^The slow moments you could notice/,
    right: 960,
    why: "The slow moments are those of the app itself, read when its page comes into sight.",
  },
];

/** A page scrolled to a part of it stands where the parts under that let it: it is held from this title. */
export const HELD: readonly { readonly on: RegExp; readonly from: RegExp; readonly why: string }[] = [
  { on: /^Dashboard-tab-Speed$/, from: /^The slow moments you could notice/, why: "How long the list of slow moments is differs with each run." },
];
