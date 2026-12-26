// How smoothly the person's apps ran (`A0.moments`), in the words of the web's Speed part (`apps/ui/src/dashboard/
// speed.ts`, which `tools/speed.test.ts` holds this to). Qt's engine has no `Intl`: days and times are written here as
// en-US writes them, days in this computer's own time zone.

/** How many days the graph looks back. */
export const SPEED_DAYS = 14;
/** How many of a kind's newest moments are shown. */
export const RECENT_SHOWN = 12;

/** Whose a slow moment was, in the order the graph stacks them. */
export const BLAMES = [
  { id: "network", label: "Network", words: "The connection was slow, lost data or was gone." },
  {
    id: "design",
    label: "App's data",
    words: "The app sent too much, or needed too many trips, while the connection was fine.",
  },
  { id: "app", label: "App busy", words: "The app itself was busy drawing or working things out." },
  { id: "server", label: "Server", words: "The server took that long to answer." },
  { id: "unexplained", label: "Not known", words: "The app's recording does not say why." },
];

/** Why a read failed: a server older than this part says so in its own words, any other failure in the call's. */
export function problemWords(words, action) {
  return /Unknown (method|port)/.test(words)
    ? "How smoothly your apps run comes with the next server update."
    : `Could not ${action}: ${words}`;
}

/** Less use than this says nothing of a rate. */
const LEAST_USE_MS = 60000;
/** Two versions are compared once each was used this long. */
const COMPARED_MS = 10 * 60000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n) => (n < 10 ? "0" : "") + n;

/** Slow moments in a minute of use; null for too little use to say. */
export function rateOf(used) {
  return used.useMs < LEAST_USE_MS ? null : used.moments / (used.useMs / 60000);
}

/** A rate as a person reads it: `12`, `2.2`, `0.05`, `0`. */
export function rateWords(rate) {
  if (rate === 0) return "0";
  if (rate >= 9.95) return String(Math.round(rate));
  return rate >= 0.095 ? rate.toFixed(1) : rate.toFixed(2);
}

/** Whether a version runs worse or better than the one before it; null when neither, or when it is too soon to say. */
export function against(before, now) {
  if (!before || before.useMs < COMPARED_MS || now.useMs < COMPARED_MS) return null;
  const was = rateOf(before);
  const is = rateOf(now);
  if (Math.max(before.moments, now.moments) < 5) return null;
  if (is >= was * 1.5) return "worse";
  return is <= was / 1.5 ? "better" : null;
}

const dayOf = (at) => {
  const date = new Date(at);
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`;
};

/** `2026-12-22` as `Dec 22`. */
export function dayWords(name) {
  const [, month, day] = name.split("-");
  return `${MONTHS[Number(month) - 1]} ${Number(day)}`;
}

/** `Dec 22, 5:18 PM`, here. */
export function timeWords(at) {
  const date = new Date(at);
  const hours = date.getHours();
  return `${dayOf(at)}, ${hours % 12 || 12}:${two(date.getMinutes())} ${hours < 12 ? "AM" : "PM"}`;
}

/** A version as its person knows it: an iPhone's by its update's time, any other by the server it came with. */
export function versionWords(version) {
  const update = /^\S+ (\d{13})$/.exec(version.app);
  if (update !== null) return `Update of ${timeWords(Number(update[1]))}`;
  // The desktop app has versions of its own.
  if (/^\d+\.\d+\.\d+$/.test(version.app)) return `Version ${version.app}`;
  return version.server === null ? "An older version" : `Version ${version.server}`;
}

/** How long, or how far, something was: `240 ms`, `2.9 s`, `340 pt`. */
export function amountWords(amount, unit) {
  if (unit === "pt") return `${Math.round(amount)} pt`;
  if (amount < 1000) return `${Math.round(amount)} ms`;
  return `${(amount / 1000).toFixed(amount < 9950 ? 1 : 0)} s`;
}

/** How long the app was used: `under a minute`, `23 min`, `1 h 5 min`. */
export function usedWords(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return "under a minute";
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${minutes} min` : `${hours} h ${minutes % 60} min`;
}

const NONE = {
  useMs: 0,
  moments: 0,
  blames: { network: 0, server: 0, design: 0, app: 0, unexplained: 0 },
};

/** The last `SPEED_DAYS` days' names here, oldest first (`2026-12-22`). */
function lastDays(now) {
  const today = new Date(now);
  const names = [];
  for (let back = SPEED_DAYS - 1; back >= 0; back -= 1) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back);
    names.push(`${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`);
  }
  return names;
}

function barOf(key, label, name, used, before) {
  const rate = rateOf(used);
  const compared = against(before, used);
  const most = BLAMES.filter((blame) => used.blames[blame.id] > 0)
    .sort((a, b) => used.blames[b.id] - used.blames[a.id])
    .map((blame) => `${blame.label} ${used.blames[blame.id]}`);
  const moments = used.moments === 1 ? "1 slow moment" : `${used.moments} slow moments`;
  const said = rate === null ? "" : `${rateWords(rate)} a minute, `;
  const beside = compared === null ? "" : `, ${compared} than the version before`;
  const whose = most.length === 0 ? "" : ` ${most.join(", ")}.`;
  return {
    key,
    label,
    used: used.useMs > 0 || used.moments > 0,
    rate,
    rateWords: rate === null ? "" : rateWords(rate),
    blames: used.blames,
    against: compared,
    words:
      used.useMs === 0 && used.moments === 0
        ? `${name}: not used.`
        : `${name}: ${said}${moments} in ${usedWords(used.useMs)} of use${beside}.${whose}`,
  };
}

/** The graph's bars: the last two weeks' days, unused ones too, or the versions in the order they were used. */
export function speedBars(summary, by, now) {
  if (by === "day") {
    const used = new Map(summary.days.map((each) => [each.day, each]));
    return lastDays(now).map((name) =>
      barOf(name, dayWords(name), dayWords(name), used.get(name) || NONE, undefined),
    );
  }
  return summary.versions.map((version, at) =>
    barOf(
      version.app,
      dayOf(version.from),
      versionWords(version),
      version,
      summary.versions[at - 1],
    ),
  );
}

/** The room a day's name takes under its bar (`Dec 22` in small figures) with the gap to the next, in px. */
export const LABEL_PX = 40;

/** One in how many bars says its day, so that the days stand side by side in a graph this wide: 1 where all fit. */
export function labelEvery(width, bars) {
  return Math.max(1, Math.ceil((LABEL_PX * bars) / Math.max(1, width)));
}

/**
 * The keys of the bars that say their day under them: one in `every` (`labelEvery`) counted back from the last, and the
 * chosen one in place of those it would run into.
 */
export function labelledBars(bars, chosen, every) {
  const at = bars.findIndex((bar) => bar.key === chosen);
  return bars
    .filter(
      (_, index) =>
        index === at ||
        ((bars.length - 1 - index) % every === 0 && (at < 0 || Math.abs(index - at) >= every)),
    )
    .map((bar) => bar.key);
}

/** The bar a part opens on, and falls back to: the one picked while it is there, else the last one used. */
export function chosenBar(bars, picked) {
  const used = bars.filter((bar) => bar.used);
  return used.find((bar) => bar.key === picked) || used[used.length - 1] || null;
}

/** How it runs now, beside how it ran before: today, or the last day the app was used. */
export function speedHeadline(summary, now) {
  const last = summary.days[summary.days.length - 1];
  if (last === undefined) return { rate: "0", words: "slow moments: not used yet." };
  const when = last.day === lastDays(now)[SPEED_DAYS - 1] ? "today" : `on ${dayWords(last.day)}`;
  const rate = rateOf(last);
  const earlier = summary.days.slice(0, -1);
  const before = rateOf({
    useMs: earlier.reduce((sum, each) => sum + each.useMs, 0),
    moments: earlier.reduce((sum, each) => sum + each.moments, 0),
  });
  const was = before === null ? "" : `; ${rateWords(before)} in the days before`;
  if (rate === null)
    return {
      rate: String(last.moments),
      words: `slow ${last.moments === 1 ? "moment" : "moments"} ${when}, in ${usedWords(last.useMs)} of use${was === "" ? "" : `${was} a minute`}.`,
    };
  return {
    rate: rateWords(rate),
    words: `slow moments a minute ${when}, in ${usedWords(last.useMs)} of use${was}.`,
  };
}

/** What a kind of moment is called, starting as a sentence does. */
export function kindWords(name) {
  if (name === "held") return "Froze for a moment";
  const said = name.replace(/ \(left\)$/, ", left before it was there");
  return said.charAt(0).toUpperCase() + said.slice(1);
}

/** A device's kind as its person calls it: `iphone` is their iPhone, `browser-gecko` a page in a browser. */
export function deviceWords(device) {
  if (device.startsWith("iphone")) return "iPhone";
  if (device.startsWith("ipad")) return "iPad";
  if (device.startsWith("omp-desktop")) return "Desktop";
  // The desktop app from before it, a window with the web page in it.
  if (device.startsWith("desktop")) return "Old desktop app";
  return device.startsWith("browser") ? "Browser" : kindWords(device);
}

/** What the app asks the server for, by the call's name; the first that fits. */
const ASKED = [
  [/readEntryWindows$/, "other chats' new messages"],
  [/readEntryWindow$/, "the chat's messages"],
  [/readEntryOutput$/, "an opened step"],
  [/subagent/i, "the chat's subagents"],
  [/usage/i, "your usage"],
  [/^A1\.session/, "the chat list"],
  [/^A0\.chatSession\.open$/, "the chat to open"],
  [/^A0\.chatSession\.event/, "what happens in the chat"],
  [/^A0\.chatSession/, "the chat's state"],
  [/^A0\.chatSearch/, "the search"],
  [/^A0\.pictures/, "a message's picture"],
  [/^A0\.threads/, "Workbench"],
  [/^A0\.todos/, "the to-do list"],
  [/^A0\.tasks/, "the scheduled tasks"],
  [/^A0\.(stats|moments)/, "the statistics"],
  [/^A0\.(status|runningChats)/, "the running chats"],
  [/^A0\.questions/, "the questions"],
  [/^A0\.shares/, "the shared links"],
  [/^A0\.browser/, "the browser"],
  [/^A0\.deviceAccess/, "agent access"],
  [/^A0\.(devices|push)/, "your devices"],
  [/^A0\.app/, "the app's own state"],
  [/^A1\.(draft|attachment|pasteFile)/, "the text not sent yet"],
  [/^A1\.(fileSearch|workspaceFiles|urlCatalog)/, "the files"],
  [/^A1\.git/, "the folder's changes"],
  [/^A1\.(mcp|extension)/, "the tools"],
  [/^A1\.speech/, "voice input"],
  [/^A1\.secret/, "the saved secrets"],
  [/^A1\./, "the settings"],
];
/** A call in its person's words: `A0.todos.list` is the to-do list. */
export function asked(call) {
  const known = ASKED.find((each) => each[0].test(call));
  return known === undefined ? call : known[1];
}

const sized = (step) =>
  step.kb === undefined || step.kb < 1 ? "" : ` (${Math.round(step.kb)} KB)`;
const PLAIN = {
  tap: "You tapped",
  types: "You typed",
  scrolls: "You scrolled",
  "finger scrolls": "You scrolled",
  "scroll rests": "The scroll came to rest",
  "opens chat": "The chat opened",
  "newest messages landed": "The newest messages were taken in",
  "older messages landed": "Older messages were taken in",
  "drew rows": "Messages were drawn",
  "drew transcript": "The messages were drawn",
  "worked out rows": "The messages were worked out",
  "drew chat": "The chat was drawn",
  "drew chat list": "The chat list was drawn",
  "drew message box": "The message box was drawn",
  "app left the front": "You left the app",
  "app back in front": "You came back to the app",
  "link open": "Connected",
  "link connecting": "Connecting",
  "link reconnecting": "The connection was lost",
  "link lost": "The connection was lost",
  "ping lost": "A test signal to the server never came back",
};

/** One step of a recording in words: what happened, how much of it, how long it took. */
export function stepWords(step) {
  const what = step.what;
  const took = step.took === undefined ? "" : amountWords(step.took, "ms");
  const held =
    step.ms === undefined || step.ms < 8 ? "" : `, busy for ${amountWords(step.ms, "ms")}`;
  const times = (step.times || 1) > 1 ? `, ${step.times} times` : "";
  if (what === "ping" || what === "waiting for ping")
    return `A test signal to the server took ${took}${what === "ping" ? "" : " and was not back yet"}`;
  if (what.startsWith("answer subscribe "))
    return `Began to follow ${asked(what.slice(17))} after ${took}${held}`;
  if (what.startsWith("answer unsubscribe "))
    return `Stopped following ${asked(what.slice(19))} after ${took}${held}`;
  if (what.startsWith("answer "))
    return `Got ${asked(what.slice(7))} after ${took}${sized(step)}${held}`;
  if (what.startsWith("waiting for "))
    return `Still waiting for ${asked(what.slice(12))} after ${took}`;
  if (what.startsWith("news ")) return `News from the server came${sized(step)}${times}${held}`;
  if (what.startsWith("click ")) return `You clicked ${what.slice(6)}${times}`;
  if (what.startsWith("key ")) return `You pressed ${what.slice(4)}${times}`;
  if (what.startsWith("screen ")) return `The ${what.slice(7)} screen opened`;
  if (what.startsWith("drew ") && PLAIN[what] === undefined)
    return `${kindWords(what.slice(5))} was drawn${times}${held}`;
  const count = step.n === undefined ? "" : ` (${step.n})`;
  return `${PLAIN[what] || kindWords(what)}${count}${times}${held}`;
}

/** The app's own names for its work and its link, as its person would say them within a sentence. */
const DOING = [
  [/\bdrew transcript\b/g, "drawing the messages"],
  [/\bdrew rows\b/g, "drawing messages"],
  [/\bdrew chat list\b/g, "drawing the chat list"],
  [/\bdrew message box\b/g, "drawing the message box"],
  [/\bdrew chat\b/g, "drawing the chat"],
  [/\bdrew /g, "drawing "],
  [/\bworked out rows\b/g, "working out the messages"],
  [/\bnewest messages landed\b/g, "taking in the newest messages"],
  [/\bolder messages landed\b/g, "taking in older messages"],
  [/\bscreen ([^,;]+)/g, "opening the $1 screen"],
  [/\blink open\b/g, "connecting again"],
  [/\blink (?:(?:re)?connecting|lost)\b/g, "losing the connection"],
  [/\b(?:un)?subscribe (?=A[01]\.)/g, ""],
  [/\breading (?=A[01]\.)/g, "taking in "],
  [/\bnews (?=A[01]\.)/g, "news of "],
  [/\ba ping beside it took\b/g, "a test signal took"],
  [/\bno ping beside it\b/g, "no test signal was sent"],
  [/\b(\d+) of (\d+) pings lost\b/g, "$1 of $2 test signals were lost"],
  [/\bthe link was down\b/g, "the connection was gone for"],
  [/\bthe link\b/g, "the connection"],
];

/** Why a moment came, from the server's sentence about it (`verdict.ts`), in its person's words. */
export function whyWords(why) {
  const plain = DOING.reduce((text, each) => text.replace(each[0], each[1]), why).replace(
    /\bA[01]\.[\w.:]*\w/g,
    asked,
  );
  // "as drew chat, drew chat, drew chat": what came just before something moved, once each.
  if (!plain.startsWith("as ")) return kindWords(plain);
  const steps = plain
    .slice(3)
    .split(", ")
    .map((step) => step.replace(/ \(\d+\)$/, ""));
  return `While ${Array.from(new Set(steps)).join(", ")}`;
}

/** When a step began, from the moment's start: `-1.2 s`, `0 s`, `+2.9 s`. */
export function stepTime(at) {
  const seconds = (Math.abs(at) / 1000).toFixed(1);
  return seconds === "0.0" ? "0 s" : `${at < 0 ? "-" : "+"}${seconds} s`;
}
