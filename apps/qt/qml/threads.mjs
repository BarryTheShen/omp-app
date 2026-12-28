// Workbench's rules as the web app's panel follows them: the list's tabs and order (`panels/workbench/threads.ts`), its
// search (`search.ts`), its words (`words.ts`) and a thread's question card (`panels/btw/QuestionCard.tsx`, the
// answered card of `WorkbenchPanel.tsx`). `tools/threads.test.ts` holds each function to the web app's on the same
// inputs. (No spread syntax: Qt's compiler for QML modules does not take it.)

/** Whether a thread waits on the person: it is open and holds a question with no answer. */
export function waitsOnYou(thread) {
  return thread.state === "open" && thread.unanswered > 0;
}

/** Whether a thread is open: work on it goes on; a closed one is done or dropped. */
export function isOpen(thread) {
  return thread.state === "open";
}

/** Whether a chat or the app added something to a thread since the person last read it (on any device). */
export function isNew(thread) {
  return thread.heardAt != null && thread.heardAt > (thread.seenAt ?? 0);
}

// Threads chats share (`shares.ts`); `shares` is the status hub's `thread-shares`: `{id: {with: [chat], steps?: {name: chat}}}`.

/** The most chats a thread is shared with, the one that owns it aside (the contracts' `WORK_THREAD_SHARES_MAX`). */
export const SHARES_MAX = 3;

/** Whether a thread stands in a chat's Workbench: its own, or one shared with it. */
export function isOf(thread, chat, shares) {
  return thread.owner === chat || (shares[thread.id]?.with ?? []).includes(chat);
}

/**
 * The chats of a shared thread, the one that owns it first, but for `here`, the chat whose Workbench or group names them;
 * none for a thread one chat works in.
 */
export function sharedWith(thread, shares, here) {
  const others = shares[thread.id]?.with ?? [];
  if (others.length === 0) return [];
  return (thread.owner === null ? [] : [thread.owner]).concat(others).filter((one) => one !== here);
}

/**
 * The chat a thread's entries call "This chat": the one that owns it, or in a shared thread (`shared`: the chats beside
 * its owner) the one whose Workbench it is open in.
 */
export const hereOf = (owner, shared, chat) => (shared.length === 0 ? owner : chat);

/** A chat's name as Workbench's list has it. */
export function chatName(list, chat) {
  return (list?.chats ?? []).find((one) => one.threadId === chat)?.title ?? "A chat";
}

/** What a row says of the chats that share its thread: "with Research", "with Research and Mail". */
export function withWords(names) {
  const last = names.length - 1;
  return `with ${last < 1 ? names.join("") : `${names.slice(0, last).join(", ")} and ${names[last]}`}`;
}

/**
 * The chats (`{id, name}`) a thread can be shared with: the newest ones given, then every other chat with threads, by
 * name; none of `without`.
 */
export function chatsToShare(newest, list, without) {
  const taken = new Set(without);
  const first = newest.filter((chat) => !taken.has(chat.id));
  for (const chat of first) taken.add(chat.id);
  const others = (list?.chats ?? [])
    .filter((chat) => !taken.has(chat.threadId) && chat.title !== null)
    .map((chat) => ({ id: chat.threadId, name: chat.title }))
    .sort((left, right) => left.name.localeCompare(right.name));
  return first.concat(others);
}

/** How many of a chat's threads have something new for the person: Workbench's button lights up for them. */
export function newIn(here, threads, shares) {
  if (here === null) return 0;
  return (threads ?? []).filter((thread) => isOf(thread, here, shares) && isNew(thread)).length;
}

/** `waits` (amber: a question waits on you) wins over `news` (the accent: new from its chat), else `quiet`. */
export function litOf(waiting, fresh) {
  return waiting ? "waits" : fresh ? "news" : "quiet";
}

/** What of a chat waits on you on Workbench's button: what stops the chat, and its threads with something to answer. */
export function workbenchWaiting(here, stops, threads, shares, types) {
  if (here === null) return 0;
  return stops + (threads ?? []).filter((thread) => isOf(thread, here, shares) && toAnswer(thread, types)).length;
}

// What a question that waits needs of the person (`questionTypes.ts`); `types` is the session's `questionTypes`: `{thread:
// {"ask/question": type}}`, null on a server that does not sort them.

/** The types in the order the person goes through them, by the words they read. */
export const QUESTION_TYPES = [
  { type: "decide", name: "Decide", says: "A choice or an opinion, given right here." },
  { type: "tell", name: "Tell", says: "Something only you know." },
  {
    type: "do",
    name: "Do yourself",
    says: "You have to do something first. Not asked one by one.",
  },
];
export const typeName = (type) => QUESTION_TYPES.find((each) => each.type === type)?.name ?? type;

/** A question's type; null for one that has none: it does not wait, or the server does not sort them. */
export const typeOf = (types, place) =>
  types?.[place.thread]?.[`${place.ask}/${place.question}`] ?? null;

/** How many of a thread's questions wait, of each type; one without a type yet is to decide. */
export function asksOf(thread, types) {
  const those = Object.values(types?.[thread.id] ?? {});
  // The count comes with the thread, the types a moment later: together they are never more than wait.
  const toDo = Math.min(thread.unanswered, those.filter((type) => type === "do").length);
  const tell = Math.min(thread.unanswered - toDo, those.filter((type) => type === "tell").length);
  return { decide: thread.unanswered - toDo - tell, tell: tell, do: toDo };
}

/** How many of a thread's questions the person can answer, and how many things they have to do themselves. */
export function waitsFor(thread, types) {
  const { decide, tell, do: toDo } = asksOf(thread, types);
  return { answer: decide + tell, toDo: toDo };
}

/** How many questions of a chat's open threads wait, of each type (the web's `asksIn`); with null, of every chat's. */
export function questionsIn(here, threads, shares, types) {
  const counts = { decide: 0, tell: 0, do: 0 };
  for (const thread of threads ?? []) {
    if (!isOpen(thread) || (here !== null && !isOf(thread, here, shares))) continue;
    const asks = asksOf(thread, types);
    counts.decide += asks.decide;
    counts.tell += asks.tell;
    counts.do += asks.do;
  }
  return counts;
}

/**
 * Whether an open thread holds something the person can answer: what the counters count. While the types are on their way
 * (undefined) it is none, so that a number never shrinks as they come.
 */
export const toAnswer = (thread, types) => types !== undefined && isOpen(thread) && waitsFor(thread, types).answer > 0;

/** What a thread's row says of them: "2 questions", "1 to do yourself"; null for none. */
export const answerWords = (count) =>
  count === 0 ? null : `${count} question${count === 1 ? "" : "s"}`;
export const toDoWords = (count) => (count === 0 ? null : `${count} to do yourself`);

// The questions that go ahead by themselves (`questionClocks.ts`); `clocks` is the session's `questionClocks`: `{thread:
// {"ask/question": {at, pick, undo}}}`.

/** A question's clock; null for one that waits for the person. */
export const clockOf = (clocks, place) => clocks[place.thread]?.[`${place.ask}/${place.question}`] ?? null;

/** "at 2:00 PM", "tomorrow 2:00 PM", "Sat 2:00 PM"; "now" once its time is over. */
export function aheadAt(clock, now) {
  if (clock.at <= now) return "now";
  const when = momentText(clock.at, now);
  return /^\d/.test(when) ? `at ${when}` : when;
}

/** Under a question: when it goes ahead, and with what. */
export const clockWords = (clock, now) => `Goes ahead with “${clock.pick}” ${aheadAt(clock, now)} if you say nothing.`;

/** What is said when a question kept its type, or its clock. */
export const notChanged = (words) => `Not changed: ${words}`;

/** Names a question of the dashboard's list (`A0.threads.waiting`) by its place. */
export const placeOf = (asked) => `${asked.thread}:${asked.ask}/${asked.question.id}`;
const placed = (asked) => ({ thread: asked.thread, ask: asked.ask, question: asked.question.id });
/** The clock of one of them. */
export const clockAsked = (asked, clocks) => clockOf(clocks, placed(asked));

/** How many questions of a group the dashboard shows until asked for more. */
export const GROUP_SHOWN = 5;

/**
 * The dashboard's questions by what they need, in the server's order, empty groups left out; one with no type waits no
 * more: it was answered or put away since they were read. Those that go ahead by themselves come after all that wait for
 * the person; of what the person does themselves none does.
 */
export function waitingGroups(questions, types, clocks) {
  return QUESTION_TYPES.map((each) => {
    const own = questions.filter((asked) => typeOf(types, placed(asked)) === each.type);
    const ahead = each.type === "do" ? [] : own.filter((asked) => clockAsked(asked, clocks) !== null);
    return { type: each.type, questions: own.filter((asked) => !ahead.includes(asked)).concat(ahead) };
  }).filter((group) => group.questions.length > 0);
}

/** Whether a question waits that is not among those read. */
export function isMissing(questions, types) {
  const read = new Set(questions.map(placeOf));
  return Object.keys(types).some((thread) =>
    Object.keys(types[thread]).some((key) => !read.has(`${thread}:${key}`)),
  );
}

/** The list's tabs, as a repository's issues have them. */
export const FILTERS = ["Open", "Closed"];

/**
 * The threads a tab shows: pinned ones first, the earliest pinned first; then, on the Open tab, those that wait on you,
 * then newest activity first (the server's order); on the Closed tab newest activity first.
 */
export function filtered(threads, filter) {
  const tab = filter === "Closed" ? threads.filter((thread) => !isOpen(thread)) : threads.filter(isOpen);
  const pinned = tab
    .filter((thread) => thread.pinnedAt !== undefined)
    .sort((left, right) => (left.pinnedAt ?? 0) - (right.pinnedAt ?? 0));
  const rest = tab.filter((thread) => thread.pinnedAt === undefined);
  if (filter === "Closed") return pinned.concat(rest);
  return pinned.concat(rest.filter(waitsOnYou), rest.filter((thread) => !waitsOnYou(thread)));
}

/**
 * A list (as `filtered` orders it) with each sub-thread right under its parent (`under`), in the list's own order among
 * them. A sub-thread whose parent is not in this list keeps its own place.
 */
export function nested(threads) {
  const shown = new Set(threads.map((thread) => thread.id));
  const subs = new Map();
  for (const thread of threads) {
    const parent = thread.parent ?? null;
    if (parent === null || !shown.has(parent)) continue;
    subs.set(parent, (subs.get(parent) ?? []).concat([thread]));
  }
  const rows = [];
  for (const thread of threads) {
    const parent = thread.parent ?? null;
    if (parent !== null && shown.has(parent)) continue;
    rows.push({ thread: thread, under: false });
    for (const sub of subs.get(thread.id) ?? []) rows.push({ thread: sub, under: true });
  }
  return rows;
}

/** Every chat's threads by chat (`{owner, threads}`), in the list's order: a chat stands where its first thread does. */
export function byChat(threads) {
  const groups = [];
  for (const thread of threads) {
    const group = groups.find((one) => one.owner === thread.owner);
    if (group === undefined) groups.push({ owner: thread.owner, threads: [thread] });
    else group.threads.push(thread);
  }
  return groups;
}

/** A thread's sub-threads in the whole list, open or closed: how many there are and how many are closed. */
export function subsOf(threads, id) {
  const subs = threads.filter((thread) => thread.parent === id);
  return { total: subs.length, closed: subs.filter((thread) => !isOpen(thread)).length };
}

/**
 * The same for every thread that has some, by its id, read once for a whole list: each row walked all threads for itself.
 */
export function allSubs(threads) {
  const subs = {};
  for (const thread of threads) {
    if (thread.parent == null) continue;
    const of = subs[thread.parent] ?? { total: 0, closed: 0 };
    of.total += 1;
    if (!isOpen(thread)) of.closed += 1;
    subs[thread.parent] = of;
  }
  return subs;
}

/**
 * A tab's name with its count: "Open 5", "Closed 3". `leftOut`: the closed threads the start list names only by id
 * (`leftOf`), counted on the Closed tab.
 */
export function tabName(filter, threads, leftOut = 0) {
  return `${filter} ${filtered(threads, filter).length + (filter === "Closed" ? leftOut : 0)}`;
}

/** How many closed threads the list names only by id: one chat's (`owner`), or every chat's (undefined). */
export function leftOf(list, owner) {
  if (list === null || list.left === undefined) return 0;
  return list.left
    .filter((group) => owner === undefined || group.owner === owner)
    .reduce((sum, group) => sum + group.ids.length, 0);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The day, as "Nov 3" (the web's `Intl.DateTimeFormat("en", {month: "short", day: "numeric"})`). */
export function dayText(at) {
  const date = new Date(at);
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`;
}

/** The day and time, as "Nov 3, 09:05 PM" (the web's `WHEN`: month short, day, hour and minute two digits). */
export function whenText(at) {
  const date = new Date(at);
  const hours = date.getHours();
  const twelve = hours % 12 === 0 ? 12 : hours % 12;
  const two = (value) => (value < 10 ? `0${value}` : `${value}`);
  return `${dayText(at)}, ${two(twelve)}:${two(date.getMinutes())} ${hours < 12 ? "AM" : "PM"}`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A time of day, as "8:00 PM". */
export function clockText(at) {
  const date = new Date(at);
  const hours = date.getHours();
  const minutes = date.getMinutes();
  return `${hours % 12 === 0 ? 12 : hours % 12}:${minutes < 10 ? "0" : ""}${minutes} ${hours < 12 ? "AM" : "PM"}`;
}

/** Calendar days from `now` to `at`, where the reader is. */
function daysTo(at, now) {
  const midnight = (time) => new Date(time).setHours(0, 0, 0, 0);
  return Math.round((midnight(at) - midnight(now)) / 86400000);
}

/** A moment in the fewest words that name it from today: its time, with the day unless it is today's. */
export function momentText(at, now) {
  const days = daysTo(at, now);
  if (days === 0) return clockText(at);
  if (days === 1) return `tomorrow ${clockText(at)}`;
  if (days === -1) return `yesterday ${clockText(at)}`;
  return Math.abs(days) < 7 ? `${WEEKDAYS[new Date(at).getDay()]} ${clockText(at)}` : dayText(at);
}

/**
 * What an open thread says of its time (the web's `etas.ts`): "by 12:30 PM", "by Sat 8:00 PM, was 12:30 PM" once it
 * moved, "due 12:30 PM" once it passed (`late`). Null without one, closed, or while it waits on the reader.
 */
export function dueOf(thread, etas, now) {
  const eta = etas[thread.id];
  if (eta === undefined || thread.state !== "open" || waitsOnYou(thread)) return null;
  const late = now > eta.at;
  const was = eta.was === undefined ? "" : `, was ${daysTo(eta.was, eta.at) === 0 ? clockText(eta.was) : momentText(eta.was, now)}`;
  return { text: `${late ? "due" : "by"} ${momentText(eta.at, now)}${was}`, late };
}

/** In place of the time of what the server does not have yet (the web's `SENDING`). */
export const SENDING = "Sending…";
/** An entry's time, or that it is on its way. */
export const entryTime = (entry, now) => (entry.sending === true ? SENDING : sinceText(entry.at, now));

/** How long ago something moved, as a list row says it: "now", "5m", "3h", "2d", then the day ("Nov 3"). */
export function sinceText(at, now) {
  const minutes = Math.floor((now - at) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days}d` : dayText(at);
}

/** What stays in a box once its text was sent: what was typed after it meanwhile, else the box as it is, else nothing. */
export function afterSend(now, sent) {
  if (now === sent) return "";
  return now.startsWith(sent) ? now.slice(sent.length).replace(/^\s+/, "") : now;
}

/** How long a title taken from a message may be. */
export const MESSAGE_TITLE_MAX = 80;

const SPACED_MARKER = / ?\[Image #([1-9]\d*)(?:,[^\]\n]*)?\]/g;

/**
 * A thread from what was typed in a Workbench's message box: its first line with words is the title (cut at a word,
 * with "…", when longer than 80 characters; pictures' markers left out), the text the whole message unless the title
 * says it all. Null for a message of nothing but spaces and markers.
 */
export function threadFromMessage(message) {
  const whole = message.trim();
  if (whole === "") return null;
  const first =
    whole
      .replace(SPACED_MARKER, "")
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .find((line) => line !== "") ?? "";
  if (first === "") return null;
  let title = first;
  if (first.length > MESSAGE_TITLE_MAX) {
    const room = first.slice(0, MESSAGE_TITLE_MAX - 1);
    const space = room.lastIndexOf(" ");
    title = `${(space > MESSAGE_TITLE_MAX / 2 ? room.slice(0, space) : room).replace(/\s+$/, "")}…`;
  }
  return { title: title, text: title === whole ? "" : whole };
}

/**
 * The thread a message opens, by its words, its files (`{name, size}`) and how many pictures it has: its first words are
 * the title, or what came with it when there are none.
 */
export function threadOpened(words, files, images) {
  const made = threadFromMessage(words);
  if (made !== null) return made;
  const named =
    files.length === 0
      ? images === 1
        ? "An image"
        : `${images} images`
      : files.length === 1
        ? // Cut as first words are.
          (threadFromMessage(files[0].name)?.title ?? "A file")
        : `${files.length} files`;
  return { title: named, text: words.trim() };
}

// The search (#146): words, and filters typed among them, `kind:bug`, `tag:ios`, `is:waiting`.

const FILTER = /^(kind|tag|is):(\S+)$/i;

export function parseQuery(text) {
  const kinds = [];
  const tags = [];
  const words = [];
  let waiting = false;
  for (const token of text.split(/\s+/).filter((one) => one !== "")) {
    const filter = FILTER.exec(token);
    const value = filter?.[2]?.toLowerCase() ?? "";
    const name = filter?.[1]?.toLowerCase();
    if (name === "kind") kinds.push(value);
    else if (name === "tag") tags.push(value);
    else if (name === "is" && value === "waiting") waiting = true;
    else words.push(token);
  }
  return { words: words.join(" "), kinds: kinds, tags: tags, waiting: waiting };
}

/** Whether nothing is asked: the list shows as without a search. */
export function emptyQuery(query) {
  return query.words === "" && query.kinds.length === 0 && query.tags.length === 0 && !query.waiting;
}

/**
 * Whether a thread is one the query asks for. `found`: the ids the server found for the words (a Set); null while it
 * has not answered, when the title, the tags and the latest words stand in.
 */
export function matchesQuery(thread, query, found) {
  if (query.kinds.length > 0 && !query.kinds.includes(thread.kind)) return false;
  const tags = thread.tags ?? [];
  if (!query.tags.every((tag) => tags.includes(tag))) return false;
  if (query.waiting && !waitsOnYou(thread)) return false;
  if (query.words === "") return true;
  if (found !== null) return found.has(thread.id);
  const text = [thread.title].concat(tags, [thread.last?.text ?? ""]).join("\n").toLowerCase();
  return query.words
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/** The text with a filter word added, or taken out when it is there (the Filter menu's checkboxes). */
export function toggleFilter(text, token) {
  const tokens = text.split(/\s+/).filter((one) => one !== "");
  const at = tokens.findIndex((one) => one.toLowerCase() === token.toLowerCase());
  const next = at === -1 ? tokens.concat([token]) : tokens.filter((_, index) => index !== at);
  return next.join(" ") + (next.length > 0 && at === -1 ? " " : "");
}

/** Whether the text holds a filter word. */
export function hasFilter(text, token) {
  return text.split(/\s+/).some((one) => one.toLowerCase() === token.toLowerCase());
}

// Workbench's words.

/** The kinds a person picks from; New (not sorted yet) first. */
export const KINDS = [
  { kind: "new", label: "New" },
  { kind: "bug", label: "Bug" },
  { kind: "feature", label: "Feature" },
  { kind: "task", label: "Task" },
  { kind: "question", label: "Question" },
];

export const STATE_LABELS = { open: "Open", closed: "Closed" };

export function kindLabel(kind) {
  return kind === "briefing" ? "Briefing" : (KINDS.find((one) => one.kind === kind)?.label ?? kind);
}

/** The kinds a thread can be given once opened (not New again). */
export const SORTED_KINDS = ["bug", "feature", "task", "question"];

/** A thread's title by its id in the list, or null (none, or not in it). */
export function titleOf(threads, id) {
  return id == null ? null : (threads.find((one) => one.id === id)?.title ?? null);
}

/** Who wrote something, as the person reads it: You, The app, This chat (`here`, `hereOf`), or a chat by name. */
export function authorName(author, here) {
  if (author.kind === "person") return "You";
  if (author.kind === "app") return "The app";
  if (author.threadId === here) return "This chat";
  return author.title ?? "A chat";
}

/** Every tag the threads carry, the most used first, then by name. */
export function tagsInUse(threads) {
  const counts = new Map();
  for (const thread of threads) for (const tag of thread.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return Array.from(counts.entries())
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map((pair) => pair[0]);
}

/** Each ask's latest answers and the questions already sent, read from the timeline (Maps and Sets by id). */
export function asksIn(entries) {
  const asks = new Map();
  for (const entry of entries) {
    if (entry.type === "question") asks.set(entry.id, { answers: new Map(), sent: new Set() });
    else if (entry.type === "answer") asks.get(entry.ask)?.answers.set(entry.questionId, entry.answer);
    else if (entry.type === "sent") for (const id of entry.questionIds) asks.get(entry.ask)?.sent.add(id);
  }
  return asks;
}

/** A chat's text that lands this soon after its question went out in one go with it (the web's `words.ts`). */
const TOGETHER_MS = 5000;

/**
 * A thread's entries as they are read: in the order they were posted, what was written last at the end, but a text that
 * a chat posted together with its question before that question. Answers and their sending show in their ask's card, not
 * as entries of their own.
 */
export function readingOrder(entries) {
  const read = [];
  for (const entry of entries)
    if (entry.type === "update") read.splice(beforeItsQuestion(read, entry), 0, entry);
    else if (entry.type !== "answer" && entry.type !== "sent") read.push(entry);
  return read;
}

const sameChat = (one, other) => one.kind === "chat" && other.kind === "chat" && one.threadId === other.threadId;

/** Where a chat's `text` goes in what was `read` before it: ahead of the question it was posted together with, or last. */
function beforeItsQuestion(read, text) {
  let place = read.length;
  for (let at = read.length - 1; at >= 0; at -= 1) {
    const before = read[at];
    if (text.at - before.at > TOGETHER_MS || !sameChat(before.by, text.by)) break;
    if (before.type === "question") place = at;
  }
  return place;
}

/** What a thread still asks the person: the asks with a question not answered yet, in reading order, and how many. */
export function waitingIn(shown, asks) {
  const waiting = [];
  let questions = 0;
  for (const entry of shown) {
    if (entry.type !== "question") continue;
    const open = entry.questions.filter((question) => asks.get(entry.id)?.sent.has(question.id) !== true);
    questions += open.length;
    if (open.length > 0) waiting.push(entry.id);
  }
  return { asks: waiting, questions: questions };
}

export const questionsWait = (count) => (count === 1 ? "1 question waits for you" : `${count} questions wait for you`);

/** The entries that hold words to read, not one line about what changed. */
const WORDS = ["created", "update", "message", "question"];

/**
 * Where a thread opens, of its entries in reading order: while it waits on the person, at the first words they have not
 * read (`seenAt`: when they last looked), so they read before they answer, else at what it asks, unless they wrote since.
 * Null: at its end.
 */
export function opensAt(shown, asks, seenAt) {
  const waits = waitingIn(shown, asks).asks[0];
  if (waits === undefined) return null;
  const at = shown.findIndex((entry) => entry.id === waits);
  const unread = firstUnread(shown, seenAt);
  if (unread !== undefined) return unread;
  return shown.slice(at + 1).some((entry) => entry.type === "message") ? null : shown[at];
}

function firstUnread(shown, seenAt) {
  return shown.find((entry) => entry.at > seenAt && entry.by.kind !== "person" && WORDS.includes(entry.type));
}

/**
 * Whether a thread opens where it was left (`place`: the first entry in view, and how far under the view's top it began,
 * less than 0 above it): the entry is still there, and there are no new words to read instead.
 */
export function opensWhereLeft(shown, seenAt, place) {
  return place !== undefined && shown.some((entry) => entry.id === place.entry) && firstUnread(shown, seenAt) === undefined;
}

/** Where each thread was left, unless at its end; kept while the app runs, for every place that shows threads. */
const PLACES = new Map();
export function leftAt(id) {
  return PLACES.get(id);
}
export function leave(id, place) {
  if (place === null) PLACES.delete(id);
  else PLACES.set(id, place);
}

/** The thread a page shows by itself: the one it shows already while the list has it, else the list's first; "" for none. */
export function stillFirst(shown, groups) {
  if (groups.some((group) => group.threads.some((thread) => thread.id === shown))) return shown;
  return groups[0]?.threads[0]?.id ?? "";
}

/** A link as words: a page by its title, a commit by its short sha, a release by its version, a chat by its name. */
export function linkText(link) {
  switch (link.kind) {
    case "issue":
    case "url":
      return link.title ?? link.url;
    case "commit":
      return link.sha.slice(0, 9);
    case "release":
      return `Release ${link.version}`;
    case "chat":
      return link.title ?? "A chat";
    case "thread":
      return link.title ?? "Open the thread";
  }
  return "";
}

/** A fenced code block, kept whole. */
const FENCE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\1[^\n]*(?:\n|$)|$)/gm;
/** A code span, a link (or image) already written, or a word that could be an id (with what is before it). */
const INLINE = /(`+)([^`]*?)\1|!?\[[^\]]*\]\([^)]*\)|(^|[^A-Za-z0-9_])([a-z0-9]{6,32})(?![A-Za-z0-9_])/g;

function linkInline(text, known) {
  return text.replace(INLINE, (match, ticks, code, before, word) => {
    if (ticks !== undefined) return known[code] === true ? `[${match}](omp-thread:${code})` : match;
    if (word !== undefined) return known[word] === true ? `${before}[${word}](omp-thread:${word})` : match;
    return match;
  });
}

/**
 * A Workbench thread's id written in a text (a reply's "thread mx7y5amsdbdvu2", an id in code) as a link to it
 * (`omp-thread:<id>`, which the text's link handler opens in Workbench), as the web app's Markdown does. Only the ids
 * in `known` (an object of id → true; null for none): any other word stays text. Code blocks, and the words of links
 * already there, are left as they are.
 */
export function linkThreadIds(text, known) {
  if (known === null || text === "") return text;
  let out = "";
  let at = 0;
  FENCE.lastIndex = 0;
  let fence = FENCE.exec(text);
  while (fence !== null) {
    out += linkInline(text.slice(at, fence.index), known) + fence[0];
    at = fence.index + fence[0].length;
    if (fence[0].length === 0) FENCE.lastIndex += 1;
    fence = FENCE.exec(text);
  }
  return out + linkInline(text.slice(at), known);
}

/**
 * The ids of Workbench's threads as `linkThreadIds` takes them; null for none. `ids` is the session's `threadIds`, which stays
 * the same string while only the threads change: every message that may name one is read again only when there is a new
 * one (the list changes with each entry of any thread, and reading them all again held the window for up to 1.7 s).
 */
export function knownIds(ids) {
  if (ids === "") return null;
  const known = {};
  for (const id of ids.split(" ")) known[id] = true;
  return known;
}

/** The thread an `omp-thread:<id>` address opens, or "" for any other address. */
export function threadOfLink(link) {
  const match = /^omp-thread:([a-z0-9]{6,32})$/.exec(link);
  return match === null ? "" : match[1];
}

/**
 * What an event entry says after who did it, as one muted line (`icon` names its mark), or null for an entry with
 * words (the opening with words or images, messages, updates, asks).
 */
export function eventText(entry) {
  switch (entry.type) {
    case "created":
      return entry.text === "" && (entry.images?.length ?? 0) === 0 ? { icon: "open", text: "opened it" } : null;
    case "state":
      return entry.state === "open" ? { icon: "open", text: "reopened it" } : { icon: "closed", text: "closed it" };
    case "progress":
      return {
        icon: "steps",
        text: `moved it to step ${Math.min(entry.progress.done + 1, entry.progress.total)} of ${entry.progress.total}`,
      };
    case "link":
      return { icon: "link", text: `linked ${linkText(entry.link)}` };
    case "owner":
      return { icon: "link", text: entry.owner === null ? "left it to no chat" : "handed it to a chat" };
    case "kind":
      return { icon: "tag", text: `made it a ${kindLabel(entry.kind)}` };
    case "tags":
      return { icon: "tag", text: entry.tags.length === 0 ? "took its tags off" : `tagged it ${entry.tags.join(", ")}` };
    case "title":
      return { icon: "title", text: `named it “${entry.title}”` };
  }
  return null;
}

/** The step line of a thread's steps: "Step 3 of 5" with the next step's name, or "All 5 steps done". */
export function stepLine(progress) {
  const done = progress.done;
  const total = progress.total;
  return {
    count: done === total ? `All ${total} steps done` : `Step ${done + 1} of ${total}`,
    next: progress.steps?.[done] ?? null,
  };
}

// A thread's question card.

/** Whether an option is the Other… choice the card adds itself. */
export function isOtherLabel(label) {
  return /^other[\s.…:]*$/i.test(label.trim());
}

/** Where a question's answer starts: its waiting answer, else the recommended choice already picked. */
export function draftOf(question, held) {
  const written = question.options.length === 0 ? "" : undefined;
  if (held !== null)
    return {
      picked: held.skipped ? [] : held.picked,
      typed: held.typed ?? written,
      note: held.note,
      skipped: held.skipped,
    };
  const recommended = question.recommended === undefined ? undefined : question.options[question.recommended]?.label;
  return { picked: recommended === undefined ? [] : [recommended], typed: written, note: undefined, skipped: false };
}

const isWords = (value) => value === undefined || typeof value === "string";

/** What is kept once the answers of `sent` are with the server: the other questions' stay; null when none is left. */
export function withoutAnswers(kept, sent) {
  const left = {};
  for (const question of Object.keys(kept)) if (!sent.includes(question)) left[question] = kept[question];
  return Object.keys(left).length === 0 ? null : left;
}

/**
 * A card's kept answers read back (the web's `keptDrafts`): only well-formed ones, by their question, since what is kept
 * may come from another device and another version.
 */
export function keptAnswers(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const answers = {};
  for (const [id, draft] of Object.entries(value)) {
    if (typeof draft !== "object" || draft === null) continue;
    const { picked, typed, note, skipped } = draft;
    if (!Array.isArray(picked) || !picked.every((one) => typeof one === "string")) continue;
    if (!isWords(typed) || !isWords(note) || typeof skipped !== "boolean") continue;
    answers[id] = { picked, typed, note, skipped };
  }
  return answers;
}

/** The New thread form as it is kept (the web's `keptForm`), or an empty one. */
export function keptForm(value) {
  const { title, kind, text } = typeof value === "object" && value !== null ? value : {};
  if (typeof title !== "string" || typeof text !== "string" || !KINDS.some((one) => one.kind === kind))
    return { title: "", kind: "new", text: "" };
  return { title, kind, text };
}

/** A question has what its card needs: a choice, a written answer, or a skip. */
export function decided(draft) {
  return draft.skipped || draft.picked.length > 0 || (draft.typed ?? "").trim() !== "";
}

/** The answer a draft sends (`answer`'s `answer`): a skip, or the choices with the written answer and note trimmed. */
export function answerOf(draft) {
  if (draft.skipped) return { picked: [], skipped: true };
  const answer = { picked: draft.picked.slice() };
  if (draft.typed !== undefined && draft.typed.trim() !== "") answer.typed = draft.typed.trim();
  if (draft.note !== undefined && draft.note.trim() !== "") answer.note = draft.note.trim();
  answer.skipped = false;
  return answer;
}

/** The note on an answer the chat recorded for the person, and how a withdrawn question's note starts (contracts). */
export const ANSWERED_IN_CHAT = "Answered in the chat";
export const WITHDRAWN = "Withdrawn by the chat:";
export const WENT_AHEAD = "Nobody had answered in time, so it went ahead. To take it back:";

/** Whether nobody gave an answer: the question went ahead, and its note says how that is taken back. */
export const wentAhead = (answer) => answer?.note?.startsWith(WENT_AHEAD) === true;

/** A withdrawn question's reason, or null. */
export function reasonOf(answer) {
  return answer?.skipped === true && answer.note?.startsWith(WITHDRAWN) === true
    ? answer.note.slice(WITHDRAWN.length).trim()
    : null;
}

/**
 * An ask whose every question went to the chat, as its folded card says it: the heading (Answered, Answered (in the
 * chat), Withdrawn, Went ahead) and each question with what was said and its note.
 */
export function answeredCard(questions, answers) {
  const inChat = questions.some((question) => answers.get(question.id)?.note === ANSWERED_IN_CHAT);
  const allWithdrawn = questions.every((question) => reasonOf(answers.get(question.id)) !== null);
  return {
    heading: allWithdrawn ? "Withdrawn" : questions.every((question) => wentAhead(answers.get(question.id))) ? "Went ahead" : inChat ? "Answered (in the chat)" : "Answered",
    lines: questions.map((question) => {
      const answer = answers.get(question.id);
      const reason = reasonOf(answer);
      const said =
        reason !== null
          ? "Withdrawn"
          : answer === undefined || answer.skipped
            ? "Skipped"
            : answer.picked.concat(answer.typed === undefined ? [] : [answer.typed]).join("; ");
      const note =
        reason !== null
          ? reason
          : answer === undefined || answer.skipped || answer.note === ANSWERED_IN_CHAT
            ? null
            : (answer.note ?? null);
      return { question: question.question, said: said, note: note, ahead: wentAhead(answer) };
    }),
  };
}
