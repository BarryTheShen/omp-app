/** What the desktop app has otherwise than the web app on purpose: the screens, the comparison's lines, and why. */
export const KEPT: readonly { readonly on: RegExp; readonly what: RegExp; readonly why: string }[] =
  [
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
      what: /extra .*word "(?:This desktop app is|omp-app [\d.]+, the newest)/,
      why: "The desktop app says which release it is itself, beside the server's.",
    },
    {
      on: /^(?:A-thread-s-kinds|Threads-filter)$/,
      what: /missing {2}box 304×74 .*#0d(?:eb9d27|d88914)$|extra .*icon "(?:pin|pencil|bug|circle-check)"/,
      why: "A waiting thread's faint amber: just under what the comparison counts as a fill in the app's shade of it; the row's buttons stay while the menu of one is open.",
    },
    {
      on: /^Dashboard-(?:Overview|Workbench)-with-a-question$/,
      what: /box (?:410|441)×74 .*(?:fill #[0-9a-f]+ for #0deb9d27|#0dd88914$)/,
      why: "The row read and waiting has two fills on the web, one over the other; the app draws their mix.",
    },
    {
      on: /^(?:Jobs-panel-one-running|Agents-panel-one-done)$/,
      what: /(?:missing|extra) .*word "(?:[\d.]+m?s|\([\d.]+m?s\)|bash · Running · [\d.]+s)"/,
      why: "How long it took so far: another number each run, and in parts of their own on the web.",
    },
    {
      on: /^A-file-s-window$/,
      what: /word "(?:\/\/ Answers everyone\.|call_tool thread_)/,
      why: "The windows' widths (above), and a source's line told in one colour.",
    },
    {
      on: /^Dialog-search-engines$/,
      what: /extra .*word "No presets yet"/,
      why: "A native select's words are not told by the web.",
    },
    {
      on: /^Palette-searched$/,
      what: /missing .*word "Tour: Settings on the phone"/,
      why: "The phone's tour of Settings is not listed on a computer's app.",
    },
    {
      on: /^Dashboard-tab-Speed$/,
      what: /(?:word|control) "(?:\d+×|slow moments a minute|Dec \d+: |Show omp's statistics|Frozen|Froze for|A click that|Slow typing|Send: |Chats: |Usage: )|icon "chevron"| {2}box /,
      why: "Counts of each app's own slow moments, and the marks drawn from them.",
    },
    {
      on: /^Dashboard-a-task-for-a-time$/,
      what: /word "\d+" .*(?:weight|colour)|icon "chevron-left"|box (?:28×28|212×212)/,
      why: "The hour offered is an hour from now, so another one each run; the clock's round is a drawing on the web.",
    },
    {
      on: /^Dashboard-Overview-with-a-question$/,
      what: /word "(?:Show omp's|Speed|The slow moments|Reading omp's|Requests|Cost|Tokens in|\d+ \/ \d+|Read from the cache|A reply takes|fake-model)/,
      why: "The web was still reading omp's statistics: what is under them stands higher.",
    },
    {
      on: /^(?:A-paused-chat|omp-at-work)$/,
      what: /word "(?:Steady line 0|Beginning of the chat|stream_steady)|missing {2}box 124×38/,
      why: "How far the reply has run by then, and so how far the chat is scrolled.",
    },
    {
      on: /^Two-chats-side-by-side$/,
      what: /"Choose a model"|icon "(?:chevron|brain)"/,
      why: "The web named the second chat's model a moment later.",
    },
    {
      on: /^Two-chats-and-a-panel$/,
      what: /control "|box |word "(?:[\d.]+K?%?|[\d.]+K of|omp reports no|Updated|\d+:\d+ [AP]M|Reading…)/,
      why: "The side panel keeps its width, so the windows share the rest; what the panel had read by then.",
    },
    {
      on: /Browser-panel$/,
      what: /missing {2}box 127×28/,
      why: "The app's server here has no browser to start, so there is no button for it.",
    },
    {
      on: /Usage-panel$/,
      what: /box (?:320×1|32×18|16×16|64×32) /,
      why: "The browser's scroll bar takes 6 px, so two rows' words break and what is under them stands lower.",
    },
    {
      on: /^(?:Reply-ask_user|Reply-math_shapes|Questions-panel-asked|A-chat-s-row-menu|An-empty-workspace|the-chat|The-keys|Dashboard-a-to-do-being-edited)$/,
      what: /missing {2}box (?:1\d×1\d|75×26|28×28|6×6) |extra {4}box (?:251×34|6×6|228×32) /,
      why: "A sign drawn as an icon in the app, an equation's frame inside its picture, a passing note, a row under the pointer, the ring of the button last pressed.",
    },
    {
      on: /^Dashboard-/,
      what: /box 586×\d+ /,
      why: "The statistics card is as long as what was counted by then.",
    },
    {
      on: /^A-file-s-window$/,
      what: /control "(?:Close|Send|Edit|Download|Open as tab|Wrap|thread_)|box .*/,
      why: "The side panel keeps its width when a window opens beside a chat, so the windows share the rest.",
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
      on: /^Reply-(?:stream_math|math_shapes)$/,
      what: /missing .*word "[^ "]{1,3}"|extra .*word ".*\uFFFC/,
      why: "The app draws an equation as one picture; the browser's is made of letters.",
    },
    {
      on: /^Settings$/,
      what: /"(?:127\.0\.0\.1|desk\.test|Open(?: now| another server)?|Type (?:its|the other)|Connect|One-time|ABCD|https:\/\/omp\.example|Notifications on this device|A question waiting|This desktop app|Pair|Remove)/,
      why: "The app keeps several servers and pairs with a code, and notifies by itself.",
    },
    {
      on: /^Settings-(?:Shell|Model)$/,
      what: /word "(?:Refuse git commands|Keep a Claude subscription).*: y -?\d+, tall/,
      why: "A long description breaks into a line more or less than in a browser.",
    },
    {
      on: /Usage-panel$|^Two-chats-and-a-panel$/,
      what: /word "% of its provider's 5-hour window".*: .*tall/,
      why: "The browser's scroll bar takes 6 px, so these words break into two lines.",
    },
    {
      on: /^Settings$/,
      what: /"(?:No device is paired yet|This is the newest release|, as of |omp desktop on|desktop window · Paired|This device|Rename|Remove)/,
      why: "The app is a paired device itself, and its server cannot ask for the newest release.",
    },
    {
      on: /^Settings-Model$/,
      what: /"Argv template for the command/,
      why: "Qt breaks these long words at a slash, and takes a line less.",
    },
    {
      on: /^Dialog-models$/,
      what: /^ *extra .*"(?:No presets yet|Add a fallback…)"/,
      why: "The web's are the browser's own selects, whose words it does not tell.",
    },
    {
      on: /^Dialog-an-MCP-server$/,
      what: /modelcontextprotocol.*: y/,
      why: "Both lines of the hint are told as one, each app with its own height for it.",
    },
    {
      on: /^Reply-math_shapes$/,
      what: /The result is/,
      why: "An equation in a line is a picture in the text, told with the line's whole height.",
    },
    {
      on: /^Model-menu$/,
      what: /Claude Mythos 5\.2|claude-mythos-5-2/,
      why: "A row under the list's lower edge: one app tells it, the other takes it as covered.",
    },
    {
      on: /^(?:A-long-thread|A-file|A-code-file|A-new-thread|A-thread|Threads|Workbench-panel|Files-panel)/,
      what: /differs +word "(?:Beginning of the chat|tool said|call_tool thread|thread_(?:open|ask|update)|\{\\").*: y -?\d+(?:, tall 65 for 40)?$/,
      why: "A thread's id is another each run, and the width of its letters decides whether a line of a tool's answer breaks.",
    },
    {
      on: /^(?:A-(?:long-)?thread|A-file|A-code-file|A-new-thread|Threads|Workbench-panel|Files-panel)/,
      what: /missing +word "Thread" at|extra +word "tool said: Opened thread/,
      why: "The same words: the web's end before the thread's name and begin again after it, and how many letters it has differs.",
    },
    {
      on: /^Dashboard-a-(?:new-task|to-do-being-edited)$/,
      what: /extra +word "(?:Copy in SiYuan|Set it up)|box 674×/,
      why: "The web asks for the list's copy 4 s after a change, so it is not there yet.",
    },
    {
      on: /^(?:The-keys|Settings)$/,
      what: /extra .*word "(?:New app window|Ctrl\+Shift\+N|Switch server|Zoom the app|The app at 100%|Ctrl\+(?:Shift\+=|ADD|-|SUBTRACT|0))"?/,
      why: "Keys of the app's own windows and its size: a browser has its own for these.",
    },
    {
      on: /^Dashboard-a-task-for-a-time$/,
      what: /extra .*(?:icon "chevron"|control "The day (?:before|after)")/,
      why: "The day's ‹ and › stand where a browser draws its own calendar button.",
    },
    {
      on: /./,
      what: /(?:missing {2}box 57\d×42 .* no fill line #1affffff|missing {2}box 57\d×42 .*#ffffffff line #17162121|extra {4}box .* (?:no fill line #ff2e2e30|#ffffffff line #ffeaebeb))$/,
      why: "Code in a message that goes over two lines: the web tells one frame around both, the app one for each line.",
    },
    {
      on: /./,
      what: /extra {4}box [45]×[45] at .* #ff(?:ededed|1b1c20)$/,
      why: "A list's dots: the web's are the browser's own marks, which it does not tell.",
    },
    {
      on: /./,
      what: /extra {4}box 2×\d+ at .* #ff(?:f5a524|5a8cff|7f5300|d98a0b|3d6fff)$/,
      why: "The bar at a row's edge: the web draws it as a shadow, which is not told.",
    },
    {
      on: /^Dialog-(?:models|search-engines)$/,
      what: /extra {4}box .* no fill line #(?:26ffffff|241b1c20)$/,
      why: "The web draws the line of these selects as a shadow, which is not told.",
    },
    {
      on: /./,
      what: /line #1aededed for none|line #(?:3dffffff|805a8cff|ff5a8cff|ff3d6fff|803d6fff) for|line #ffeaebeb for #17162121|box .* no fill line #805a8cff$/,
      why: "Rings (a popup's edge, the field with the keys) are shadows on the web, which are not told.",
    },
    {
      on: /^(?:Thinking-menu|Model-menu)/,
      what: /missing .*word "Message omp"/,
      why: "The menu lies over the box's hint; the app takes all of it as covered.",
    },
    {
      on: /^A-file-s-menu$/,
      what: /missing .*word "(?:src|README\.md)"/,
      why: "The menu lies over these names; the app takes them as covered.",
    },
    {
      on: /^Threads-filter$/,
      what: /extra .*word "2 questions for you"/,
      why: "The menu lies over the last words on the web, which tells the first alone.",
    },
    {
      on: /^Settings-searched$/,
      what: /extra .*icon "x"/,
      why: "A browser draws the × of its own search field itself.",
    },
    {
      on: /^Palette-searched$/,
      what: /word "\/(?:effort|fresh)" .*: y -29$/,
      why: "The phone's tour of Settings is not listed on a computer's app.",
    },
    {
      on: /^Reply-provider_failure_long$/,
      what: /word "400 The fake provider/,
      why: "The error names a log file, another each run.",
    },
    {
      on: /^Questions-panel-asked$/,
      what: /"\/btw answer ready/,
      why: "A passing note of a few seconds: one app's is told, the other's has gone.",
    },
    {
      on: /^A-new-chat-Usage-panel$/,
      what: /extra .*word "Updated/,
      why: "The app's server has read the accounts by then.",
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

/** Where a line more, or a line that breaks elsewhere, moves all that stands under it: from `from` on, by `by` px; left of and above `end` alone where the rest of the window stands still. */
export const ROOM: readonly {
  readonly on: RegExp;
  readonly from: RegExp;
  readonly by: number;
  readonly right?: number;
  readonly end?: readonly [number, number];
  readonly why: string;
}[] = [
  {
    on: /^Settings$/,
    from: /^For an iPhone app that cannot get/,
    by: -36,
    right: 440,
    why: "The app says how it notifies instead of asking the browser for leave.",
  },
  {
    on: /^Settings$/,
    from: /^Type its address: this page/,
    by: 74,
    right: 440,
    why: "The app keeps several servers and pairs with a code: its Server section is taller.",
  },
  {
    on: /Usage-panel$|^Two-chats-and-a-panel$/,
    from: /^Its part is an estimate/,
    by: -8,
    right: 1240,
    why: "The browser's scroll bar takes 6 px, so two rows' words break into two lines.",
  },
  {
    on: /^Palette-searched$/,
    from: /^Tour: Presets and roles/,
    by: -30.2,
    end: [1300, 745],
    why: "The phone's tour of Settings is not listed on a computer's app.",
  },
  {
    on: /^Settings$/,
    from: /^Sharing$/,
    by: 40,
    why: "The app's own device is in its Devices section, with its buttons and its release; the web's test pages are not paired.",
  },
  {
    on: /^Settings-Model$/,
    from: /^Image URL Public Base$/,
    by: -18.4,
    why: "The long words above it break before a slash in Qt, and take a line less.",
  },
  {
    on: /^Reply-stream_math$/,
    from: /^The wave function in display form/,
    by: 8,
    end: [1300, 780],
    why: "Another engine draws the equations: one in the words above is taller than the browser's.",
  },
  {
    on: /^Reply-math_shapes$/,
    from: /^That is all of the shapes/,
    by: 11,
    end: [1300, 780],
    why: "Another engine draws the equations: the box round one is taller than the browser's.",
  },
  {
    on: /^Settings-Shell$/,
    from: /^Bash Approval Patterns$/,
    by: -19,
    right: 440,
    why: "The description of Git Guard breaks into seven lines, a browser's into eight.",
  },
  {
    on: /^Settings$/,
    from: /^(?:The newest release|This is the newest release)/,
    by: 22,
    right: 440,
    why: "The line with the desktop app's own release.",
  },
  {
    on: /^Settings-Model$/,
    from: /^Advisor$/,
    by: 20,
    right: 440,
    why: "The description of Anthropic Cache Keepalive breaks into five lines, a browser's into four.",
  },
];

/** What is each app's own from a line down (at the right of `right`): not held to the other's. */
export const OWN: readonly {
  readonly on: RegExp;
  readonly below: RegExp;
  readonly right: number;
  readonly why: string;
}[] = [
  {
    on: /^Dashboard-(?!tab-Speed)/,
    below: /^The slow moments you could notice/,
    right: 960,
    why: "The slow moments are those of the app itself, read when its page comes into sight.",
  },
];

/** A page scrolled to a part of it stands where the parts under that let it: it is held from this title. */
export const HELD: readonly { readonly on: RegExp; readonly from: RegExp; readonly why: string }[] =
  [
    {
      on: /^Dashboard-tab-Statistics$/,
      from: /^omp's own statistics, as/,
      why: "In a large window the page ends before the part is at the top, and how long it is differs with each run.",
    },
    {
      on: /^Dashboard-a-to-do$/,
      from: /^For you and your chats' agents/,
      why: "The same: the page's end holds it.",
    },
    {
      on: /^Dashboard-tab-Speed$/,
      from: /^The slow moments you could notice/,
      why: "How long the list of slow moments is differs with each run.",
    },
  ];
