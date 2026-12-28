// Made by apps/qt/tools/round-qt.ts from apps/ui/src/panels/workbench (tools/round.ts says which files): do not edit.
if (!Array.prototype.flatMap)
  Object.defineProperty(Array.prototype, "flatMap", {
    value: function (make) { return [].concat(...this.map(make)); },
    writable: true,
    configurable: true,
  });
if (!Object.fromEntries)
  Object.defineProperty(Object, "fromEntries", {
    value: function (pairs) { const made = {}; for (const [name, value] of pairs) made[name] = value; return made; },
    writable: true,
    configurable: true,
  });
var PIECES = 90;
var CONFETTI_S = 3.4;
var FADES_FROM_S = 2.6;
var DRAG = 2.2;
function confetti(screen, colors, random = Math.random) {
  const between = (least, most) => least + (most - least) * random();
  return Array.from({ length: PIECES }, (_, at) => {
    const right = at % 2 === 1;
    const reach = between(0.04, 0.96) * screen.width;
    const size = between(7, 11);
    return {
      x: right ? screen.width : 0,
      y: screen.height,
      lies: {
        x: right ? screen.width - reach : reach,
        y: screen.height * (1 - 0.3 * random() ** 2) - 2 * size
      },
      speedX: (right ? -reach : reach) * DRAG,
      speedY: -between(1.4, 2.6) * screen.height,
      falls: between(0.22, 0.38) * screen.height,
      delay: between(0, 0.18),
      turned: between(0, 360),
      turns: between(-300, 300),
      flips: between(3, 9),
      width: size,
      height: size * between(0.5, 1.7),
      color: colors[at % colors.length]
    };
  });
}
function pieceAt(piece, time) {
  "worklet";
  const t = Math.max(time - piece.delay, 0);
  const spent = (1 - Math.exp(-DRAG * t)) / DRAG;
  return {
    x: piece.x + piece.speedX * spent + Math.sin(t * 2 + piece.turned) * 10 * Math.min(t, 1),
    y: piece.y + piece.falls * t + (piece.speedY - piece.falls) * spent,
    turn: piece.turned + piece.turns * t,
    flip: Math.cos(piece.flips * t),
    opacity: t === 0 ? 0 : 1 - Math.min(Math.max((time - FADES_FROM_S) / (CONFETTI_S - FADES_FROM_S), 0), 1)
  };
}
var isOtherLabel = (label) => /^other[\s.…:]*$/i.test(label.trim());
function withChoice(draft, label, multi) {
  if (!multi)
    return Object.assign(Object.assign({}, draft), { picked: [label], typed: undefined });
  const { picked } = draft;
  return Object.assign(Object.assign({}, draft), { picked: picked.includes(label) ? picked.filter((one) => one !== label) : [...picked, label] });
}
var withOther = (draft, typed, multi) => Object.assign(Object.assign({}, draft), { picked: typed === undefined || multi ? draft.picked : [], typed });
var NO_DRAFTS = {};
var strings = (value) => Array.isArray(value) && value.every((one) => typeof one === "string");
var optionalString = (value) => value === undefined || typeof value === "string";
function keptDrafts(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return null;
  const drafts = {};
  for (const [id, draft] of Object.entries(value)) {
    if (typeof draft !== "object" || draft === null)
      continue;
    const { picked, typed, note, skipped } = draft;
    if (!strings(picked) || !optionalString(typed) || !optionalString(note))
      continue;
    if (typeof skipped !== "boolean")
      continue;
    drafts[id] = { picked, typed, note, skipped };
  }
  return drafts;
}
function withoutAnswers(kept, sent) {
  const left = Object.entries(kept).filter(([question]) => !sent.includes(question));
  return left.length === 0 ? null : Object.fromEntries(left);
}
import { WORK_THREAD_ANSWERED_IN_CHAT, WORK_THREAD_WITHDRAWN } from "../roundlink.mjs";
import { wentAhead } from "../roundlink.mjs";
var withdrawnFor = (answer) => {
  var _a;
  return (answer === null || answer === undefined ? undefined : answer.skipped) === true && ((_a = answer.note) === null || _a === undefined ? undefined : _a.startsWith(WORK_THREAD_WITHDRAWN)) === true ? answer.note.slice(WORK_THREAD_WITHDRAWN.length).trim() : null;
};
var endedWithout = (answer) => withdrawnFor(answer) !== null || wentAhead(answer) || (answer === null || answer === undefined ? undefined : answer.note) === WORK_THREAD_ANSWERED_IN_CHAT;
var hasWords = ({ typed = "", note = "" }) => typed.trim() !== "" || note.trim() !== "";
var leftWith = (questions, answers, kept) => questions.flatMap((question) => {
  const draft = kept[question.id];
  return draft !== undefined && hasWords(draft) && endedWithout(answers === null || answers === undefined ? undefined : answers.get(question.id)) ? [{ question, draft }] : [];
});
import { isOmpQuestion } from "../roundlink.mjs";
import { QUESTION_TYPES, typeName } from "../roundlink.mjs";
var __rest = function(s, e) {
  var t = {};
  for (var p in s)
    if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0)
      t[p] = s[p];
  if (s != null && typeof Object.getOwnPropertySymbols === "function")
    for (var i = 0, p = Object.getOwnPropertySymbols(s);i < p.length; i++) {
      if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i]))
        t[p[i]] = s[p[i]];
    }
  return t;
};
var threadKey = (asked) => `${asked.thread}:${asked.ask}:${asked.question.id}`;
function itemsOf(chats, waiting, typeOf, now, clockOf = () => null) {
  const threads = waiting.filter((asked) => !isAway(asked, now)).map((asked) => ({
    kind: "thread",
    key: threadKey(asked),
    chat: asked.chat,
    asked,
    type: typeOf(asked),
    clock: clockOf({ thread: asked.thread, ask: asked.ask, question: asked.question.id })
  }));
  const waits = threads.filter(({ clock }) => clock === null);
  return {
    answer: [
      ...chats.flatMap((chat) => chat.requests.filter(isOmpQuestion).map((request) => ({
        kind: "omp",
        key: `omp:${chat.threadId}:${request.id}`,
        chat: chat.threadId,
        title: chat.title,
        folder: chat.folder,
        request
      }))),
      ...waits.filter(({ type }) => type !== "do" && type !== "tell"),
      ...waits.filter(({ type }) => type === "tell"),
      ...threads.filter(({ clock, type }) => clock !== null && type !== "do")
    ],
    toDo: threads.filter(({ type }) => type === "do")
  };
}
var isAway = (asked, now) => asked.until !== undefined && asked.until > now;
var EMPTY_DRAFT = {
  picked: [],
  typed: undefined,
  note: undefined,
  skipped: false
};
var beginRound = (items, now) => ({
  startedAt: now,
  endedAt: items.length === 0 ? now : null,
  left: items,
  done: [],
  held: null,
  drafts: {},
  refused: null,
  over: [],
  told: null,
  way: "on"
});
function placeIn(round) {
  const done = round.done.length;
  const of = done + round.left.length;
  return { at: Math.min(done + 1, of), of, done };
}
var without = (record, key) => {
  const _a = record, _b = key, _ = _a[_b], rest = __rest(_a, [typeof _b === "symbol" ? _b : _b + ""]);
  return rest;
};
function after(round, done, now) {
  const left = round.left.filter(({ key }) => key !== done.item.key);
  return Object.assign(Object.assign({}, round), { left, done: [...round.done, done], drafts: without(round.drafts, done.item.key), refused: null, over: round.over.filter((key) => key !== done.item.key), told: null, way: "on", endedAt: left.length === 0 ? now : null });
}
function give(round, given, now) {
  var _a;
  const item = round.left[0];
  if ((item === null || item === undefined ? undefined : item.kind) !== "thread")
    return round;
  const done = { item, given, before: (_a = round.drafts[item.key]) !== null && _a !== undefined ? _a : null };
  return Object.assign(Object.assign({}, after(round, done, now)), { held: done });
}
function ompAnswered(round, key, now) {
  const item = round.left.find((each) => each.key === key);
  return (item === null || item === undefined ? undefined : item.kind) === "omp" ? after(round, { item, given: null }, now) : round;
}
function toTheEnd(round) {
  const [first, ...rest] = round.left;
  if (first === undefined || rest.length === 0)
    return round;
  return Object.assign(Object.assign({}, round), { left: [...rest, first], refused: null, told: null, way: "on" });
}
var sent = (round) => round.held === null ? round : Object.assign(Object.assign({}, round), { held: null });
var draftOf = ({ picked, typed, note }) => ({
  picked,
  typed,
  note,
  skipped: false
});
var writtenFor = ({ given, before }) => given.kind === "answer" && !given.answer.skipped ? draftOf(given.answer) : before;
function backInFront(round, thread) {
  var _a;
  const { item } = thread;
  const draft = writtenFor(thread);
  return Object.assign(Object.assign({}, round), { endedAt: null, left: [item, ...round.left.filter(({ key }) => key !== item.key)], done: round.done.filter((each) => each.item.key !== item.key), held: ((_a = round.held) === null || _a === undefined ? undefined : _a.item.key) === item.key ? null : round.held, drafts: draft === null ? without(round.drafts, item.key) : Object.assign(Object.assign({}, round.drafts), { [item.key]: draft }), refused: null, told: null, way: "back" });
}
var takeBack = (round) => round.held === null ? round : backInFront(round, round.held);
var refuse = (round, done, reason) => Object.assign(Object.assign({}, backInFront(round, done)), { refused: { key: done.item.key, reason } });
var ELSEWHERE = "Answered in another place";
var TO_ITS_THREAD = "No longer asked: your words went to its thread";
var IN_ITS_BOX = "No longer asked: your words wait in its thread";
function lineOf(round) {
  const item = round.left[0];
  return item !== undefined && round.over.includes(item.key) ? "No longer asked: your words go to its thread" : round.told;
}
function asMessage({ question }, draft) {
  var _a, _b;
  const written = [draft.picked.join(", "), (_a = draft.typed) !== null && _a !== undefined ? _a : "", (_b = draft.note) !== null && _b !== undefined ? _b : ""].map((each) => each.trim()).filter((each) => each !== "");
  return `${question.replace(/^/gm, "> ")}

${written.join(`
`)}`;
}
function boxed(round, key, now) {
  const left = round.left.filter((item) => item.key !== key);
  return Object.assign(Object.assign({}, round), { left, drafts: without(round.drafts, key), over: round.over.filter((each) => each !== key), told: IN_ITS_BOX, endedAt: left.length === 0 ? now : round.endedAt });
}
function follow(round, items, answering, now) {
  var _a, _b;
  if (round.endedAt !== null)
    return round;
  const known = new Map(items.map((item) => [item.key, item]));
  const written = (item) => {
    const draft = round.drafts[item.key];
    return item.kind === "thread" && draft !== undefined && worthKeeping(draft, item.asked.question);
  };
  const kept = round.left.flatMap((item) => {
    var _a2;
    return (_a2 = known.get(item.key)) !== null && _a2 !== undefined ? _a2 : answering.has(item.key) || written(item) ? [item] : [];
  });
  const over = kept.map(({ key }) => key).filter((key) => !known.has(key) && !answering.has(key));
  const mine = new Set([...round.left, ...round.done.map(({ item }) => item)].map(({ key }) => key));
  const left = [...kept, ...items.filter(({ key }) => !mine.has(key))];
  const gone = ((_a = left[0]) === null || _a === undefined ? undefined : _a.key) !== ((_b = round.left[0]) === null || _b === undefined ? undefined : _b.key);
  if (left.length === round.left.length && left.every((item, at) => item === round.left[at]) && over.length === round.over.length && over.every((key, at) => key === round.over[at]))
    return round;
  return Object.assign(Object.assign(Object.assign({}, round), {
    left,
    over,
    endedAt: left.length === 0 ? now : null
  }), gone ? { refused: null, told: ELSEWHERE, way: "on" } : {});
}
var setDraft = (round, key, draft) => Object.assign(Object.assign({}, round), { drafts: Object.assign(Object.assign({}, round.drafts), { [key]: draft }) });
function answerOf(draft) {
  var _a, _b, _c, _d;
  const typed = (_b = (_a = draft.typed) === null || _a === undefined ? undefined : _a.trim()) !== null && _b !== undefined ? _b : "";
  const note = (_d = (_c = draft.note) === null || _c === undefined ? undefined : _c.trim()) !== null && _d !== undefined ? _d : "";
  if (draft.picked.length === 0 && typed === "")
    return null;
  return Object.assign(Object.assign(Object.assign({ picked: [...draft.picked] }, typed === "" ? {} : { typed }), note === "" ? {} : { note }), { skipped: false });
}
var worthKeeping = (draft, { multi }) => {
  var _a, _b;
  return ((_a = draft.typed) !== null && _a !== undefined ? _a : "").trim() !== "" || ((_b = draft.note) !== null && _b !== undefined ? _b : "").trim() !== "" || multi && draft.picked.length > 0;
};
var count = (number, one) => `${number} ${one}${number === 1 ? "" : "s"}`;
var chatsOf = (items) => `from ${count(new Set(items.map(({ chat }) => chat)).size, "chat")}`;
var thingsToDo = (many) => `${count(many, "thing")} to do yourself`;
var kindWords = (counts) => QUESTION_TYPES.flatMap(({ type }) => counts[type] === 0 ? [] : [`${counts[type]} to ${type}`]);
function chatOffer(counts, sorted) {
  const many = counts.decide + counts.tell + counts.do;
  if (many === 0)
    return null;
  return {
    title: `Answer ${count(many, "question")}`,
    from: sorted ? kindWords(counts).join(", ") : ""
  };
}
function endWords(round, oneChat = false) {
  var _a;
  const ended = (_a = round.endedAt) !== null && _a !== undefined ? _a : round.startedAt;
  const answered = round.done.filter(({ given }) => given === null || given.kind === "answer");
  const untils = round.done.flatMap(({ given }) => (given === null || given === undefined ? undefined : given.kind) === "away" ? [given.until] : []);
  const minutes = Math.round((ended - round.startedAt) / 60000);
  const took = ended - round.startedAt < 60000 ? "in under a minute" : `in ${count(minutes, "minute")}`;
  const cheer = answered.length > 0;
  const from = oneChat ? "" : ` ${chatsOf(answered.map(({ item }) => item))}`;
  return {
    cheer,
    title: cheer ? "All done" : "Nothing left for now",
    line: cheer ? `${count(answered.length, "question")}${from}, ${took}` : null,
    away: awayWords(untils, ended)
  };
}
function awayWords(untils, now) {
  const first = Math.min(...untils);
  if (untils.length === 0)
    return null;
  const when = dayAndTime(first, now);
  const together = untils.every((until) => dayAndTime(until, now) === when);
  return `${untils.length} ${untils.length === 1 ? "comes" : "come"} back${together ? "" : ", the first"} ${when}`;
}
function heldWords({ given }, now) {
  if (given.kind === "away")
    return `Back ${dayAndTime(given.until, now)}`;
  if (given.kind === "moved")
    return `Moved to ${typeName(given.type)}`;
  const { picked, typed, skipped } = given.answer;
  return skipped ? "Skipped" : [...picked, ...typed === undefined ? [] : [typed]].join(", ");
}
var WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
var MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
var clock = (at) => `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
var daysAfter = (at, now) => Math.round((new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400000);
var dayName = (at) => WEEKDAYS[at.getDay()];
var date = (at) => `${at.getDate()} ${MONTHS[at.getMonth()]}`;
function dayAndTime(until, from) {
  const at = new Date(until);
  const days = daysAfter(at, new Date(from));
  const day = days === 0 ? at.getHours() >= 18 ? "tonight" : "today" : days === 1 ? "tomorrow" : `on ${days < 7 ? dayName(at) : date(at)}`;
  return `${day} at ${clock(at)}`;
}
function onDay(now, days, hours) {
  const at = new Date(now);
  at.setDate(at.getDate() + days);
  if (hours !== undefined)
    at.setHours(hours, 0, 0, 0);
  return at;
}
var EVENING = 19;
var MORNING = 9;
function reminders(from) {
  const now = new Date(from);
  const reminder = (label, at) => {
    const days = daysAfter(at, now);
    const day = days === 0 ? "Today" : days === 1 ? "Tomorrow" : `${dayName(at).slice(0, 3)} ${date(at)}`;
    return { label, when: `${day} ${clock(at)}`, until: at.getTime() };
  };
  return [
    now.getHours() >= EVENING ? reminder("In 3 hours", new Date(from + 3 * 3600000)) : reminder("Tonight", onDay(now, 0, 20)),
    reminder("In a day", onDay(now, 1)),
    reminder("Tomorrow morning", onDay(now, 1, MORNING)),
    reminder("In 3 days", onDay(now, 3)),
    reminder("In a week", onDay(now, 7))
  ];
}
function reminderDays(from) {
  const now = new Date(from);
  return Array.from({ length: 14 }, (_, index) => {
    const at = onDay(now, index + 1, MORNING);
    return { label: dayName(at).slice(0, 3), when: date(at), until: at.getTime() };
  });
}
import { clearTimeout, setTimeout } from "../roundlink.mjs";
import { LinkLost } from "../roundlink.mjs";
import { ChatSessionPort, WorkThreadsPort } from "../roundlink.mjs";
import { timedSend } from "../roundlink.mjs";
import { changeKept, keepBack, readKept } from "../roundlink.mjs";
import { begunWith } from "../roundlink.mjs";
import { setQuestionType } from "../roundlink.mjs";
import { outboxOf } from "../roundlink.mjs";
var __awaiter = function(thisArg, _arguments, P, generator) {
  function adopt(value) {
    return value instanceof P ? value : new P(function(resolve) {
      resolve(value);
    });
  }
  return new (P || (P = Promise))(function(resolve, reject) {
    function fulfilled(value) {
      try {
        step(generator.next(value));
      } catch (e) {
        reject(e);
      }
    }
    function rejected(value) {
      try {
        step(generator["throw"](value));
      } catch (e) {
        reject(e);
      }
    }
    function step(result) {
      result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected);
    }
    step((generator = generator.apply(thisArg, _arguments || [])).next());
  });
};
var TAKE_BACK_MS = 5000;
var TOLD_MS = 5000;
var ON_THE_WAY = new Map;
function onTheWay(client) {
  var _a;
  const keys = (_a = ON_THE_WAY.get(client)) !== null && _a !== undefined ? _a : new Set;
  ON_THE_WAY.set(client, keys);
  return keys;
}
var keptAt = ({ asked }) => `answers:${asked.thread}:${asked.ask}`;
var replyBox = ({ asked }) => `reply:${asked.thread}`;
var say = (failure) => (failure instanceof Error ? failure.message : String(failure)).replace(/\.$/, "");

class RoundRun {
  __p_waiting() {
    const going = onTheWay(this.__p_client);
    return going.size === 0 ? this.__p_items : this.__p_items.filter(({ key }) => !going.has(key));
  }
  constructor(client, onLost) {
    this.__p_round = null;
    this.__p_listeners = new Set;
    this.__p_answering = new Set;
    this.__p_read = new Map;
    this.__p_kept = new Set;
    this.__p_closed = false;
    this.__p_lookedAway = false;
    this.__p_items = [];
    this.getSnapshot = () => this.__p_round;
    this.subscribe = (listener) => {
      this.__p_listeners.add(listener);
      return () => void this.__p_listeners.delete(listener);
    };
    this.__p_sendHeld = () => {
      var _a;
      clearTimeout(this.__p_holding);
      const held = (_a = this.__p_round) === null || _a === undefined ? undefined : _a.held;
      if (held == null)
        return;
      this.__p_change(sent);
      const { asked, key } = held.item;
      const { given } = held;
      const written = writtenFor(held);
      if (written !== null)
        this.__p_keep(held.item, written);
      const port = this.__p_client.port(WorkThreadsPort);
      const at = { id: asked.thread, ask: asked.ask, questionId: asked.question.id };
      const going = given.kind === "answer" ? timedSend(this.__p_client, "workbench answer", port.answer(Object.assign(Object.assign({}, at), { answer: given.answer }))) : given.kind === "moved" ? timedSend(this.__p_client, "question moved", this.__p_move(held.item, given.type)) : timedSend(this.__p_client, "question put away", port.putAway(Object.assign(Object.assign({}, at), { until: given.until })));
      const keys = onTheWay(this.__p_client);
      keys.add(key);
      going.then(() => {
        keys.delete(key);
        if (given.kind === "answer")
          this.__p_forget(held.item);
      }, (failure) => {
        keys.delete(key);
        this.__p_refused(held, failure);
      });
    };
    this.__p_client = client;
    this.__p_onLost = onLost;
  }
  heard(items) {
    this.__p_items = items;
    const round = this.__p_round;
    const now = Date.now();
    const waiting = this.__p_waiting();
    this.__p_set(round === null ? beginRound(waiting, now) : follow(round, waiting, this.__p_answering, now));
  }
  answer(answer) {
    this.__p_give({ kind: "answer", answer });
  }
  skip() {
    this.answer({ picked: [], skipped: true });
  }
  putAway(until) {
    this.__p_give({ kind: "away", until });
  }
  move(type, stays) {
    return __awaiter(this, undefined, undefined, function* () {
      var _a;
      const item = (_a = this.__p_round) === null || _a === undefined ? undefined : _a.left[0];
      if ((item === null || item === undefined ? undefined : item.kind) !== "thread" || item.type === type)
        return;
      if (stays)
        yield this.__p_move(item, type);
      else
        this.__p_give({ kind: "moved", type });
    });
  }
  __p_move({ asked }, type) {
    const { thread, ask, question } = asked;
    return setQuestionType(this.__p_client, { thread, ask, question: question.id }, type);
  }
  __p_give(given) {
    var _a;
    this.__p_sendHeld();
    this.__p_begun();
    this.__p_change((round) => give(round, given, Date.now()));
    if (((_a = this.__p_round) === null || _a === undefined ? undefined : _a.held) != null)
      this.__p_holding = setTimeout(this.__p_sendHeld, TAKE_BACK_MS);
  }
  toTheEnd() {
    this.__p_change(toTheEnd);
  }
  takeBack() {
    clearTimeout(this.__p_holding);
    this.__p_change(takeBack);
    this.heard(this.__p_items);
  }
  __p_begun(item) {
    var _a;
    if (item === undefined) {
      item = (_a = this.__p_round) === null || _a === undefined ? undefined : _a.left[0];
    }
    if ((item === null || item === undefined ? undefined : item.kind) !== "thread")
      return;
    const { thread, ask, question } = item.asked;
    begunWith(this.__p_client, { thread, ask, question: question.id }, item.clock);
  }
  change(draft) {
    this.__p_begun();
    this.__p_change((round) => {
      const item = round.left[0];
      return item === undefined ? round : setDraft(round, item.key, draft);
    });
  }
  addWords(item, add) {
    var _a;
    const round = this.__p_round;
    if (round === null || !round.left.some(({ key }) => key === item.key))
      return false;
    this.__p_begun(round.left.find(({ key }) => key === item.key));
    this.__p_set(setDraft(round, item.key, add((_a = round.drafts[item.key]) !== null && _a !== undefined ? _a : EMPTY_DRAFT)));
    if (this.__p_closed)
      this.__p_keepDrafts();
    return true;
  }
  answerOmp(item, id, answer) {
    return __awaiter(this, undefined, undefined, function* () {
      this.__p_sendHeld();
      this.__p_answering.add(item.key);
      try {
        yield this.__p_client.port(ChatSessionPort).answer({ threadId: item.chat, id, answer });
        this.__p_change((round) => ompAnswered(round, item.key, Date.now()));
      } finally {
        this.__p_answering.delete(item.key);
      }
    });
  }
  lookAway() {
    this.__p_lookedAway = true;
    this.__p_sendHeld();
    this.__p_keepDrafts();
  }
  lookBack() {
    if (!this.__p_lookedAway)
      return;
    this.__p_lookedAway = false;
    this.__p_read.clear();
    this.__p_change((round) => Object.assign(Object.assign({}, round), { drafts: {} }));
  }
  close() {
    this.lookAway();
    this.__p_closed = true;
    clearTimeout(this.__p_telling);
  }
  __p_refused(done, failure) {
    return __awaiter(this, undefined, undefined, function* () {
      if (!(yield this.__p_waits(done.item))) {
        if (!(failure instanceof LinkLost))
          this.__p_goesToItsThread(done, say(failure));
        return;
      }
      const reason = say(failure);
      this.__p_change((round) => refuse(round, done, reason));
      if (!this.__p_closed)
        return;
      this.__p_keepDrafts();
      this.__p_onLost(`An answer did not go through: ${reason}. Its question still waits for you.`);
    });
  }
  __p_goesToItsThread(done, reason) {
    const { item, given } = done;
    const draft = writtenFor(done);
    const skipped = given.kind === "answer" && given.answer.skipped;
    if (draft === null || skipped)
      return;
    if (!hasWords(draft) && !reason.includes("went ahead"))
      return;
    if (given.kind !== "answer") {
      this.__p_toItsBox(item, draft);
      return;
    }
    const text = asMessage(item.asked.question, draft);
    const box = replyBox(item);
    this.__p_forget(item);
    outboxOf(this.__p_client).send({ kind: "message", thread: item.asked.thread, text, images: [], box }).then(() => this.__p_change((round) => Object.assign(Object.assign({}, round), { told: TO_ITS_THREAD })), (failure) => {
      keepBack(this.__p_client, box, text);
      this.__p_onLost(`What you wrote in “${item.asked.title}” did not go through: ${say(failure)}. It is in that thread's reply box.`);
    });
  }
  __p_toItsBox(item, draft) {
    this.__p_forget(item);
    keepBack(this.__p_client, replyBox(item), asMessage(item.asked.question, draft));
    this.__p_change((round) => boxed(round, item.key, Date.now()));
  }
  __p_waits(_a) {
    return __awaiter(this, arguments, undefined, function* ({ asked }) {
      try {
        const { questions } = yield this.__p_client.port(WorkThreadsPort).waiting({});
        return questions.some((each) => each.thread === asked.thread && each.ask === asked.ask && each.question.id === asked.question.id);
      } catch (_b) {
        return true;
      }
    });
  }
  __p_readKept(item) {
    if (this.__p_read.has(item.key))
      return;
    const { question } = item.asked;
    let shown;
    const reading = readKept(this.__p_client, keptAt(item), (held) => {
      const draft = this.__p_drafts(held)[question.id];
      if (draft !== undefined)
        this.__p_kept.add(item.key);
      const round = this.__p_round;
      if (round === null || round.drafts[item.key] !== shown)
        return;
      if (!round.left.some(({ key }) => key === item.key))
        return;
      if (draft === undefined ? shown === undefined : !worthKeeping(draft, question))
        return;
      shown = draft !== null && draft !== undefined ? draft : EMPTY_DRAFT;
      this.__p_set(setDraft(round, item.key, shown));
    });
    this.__p_read.set(item.key, reading.catch(() => {
      return;
    }));
  }
  __p_drafts(held) {
    var _a;
    try {
      return (_a = held === "" ? null : keptDrafts(JSON.parse(held))) !== null && _a !== undefined ? _a : NO_DRAFTS;
    } catch (_b) {
      return NO_DRAFTS;
    }
  }
  __p_keepDrafts() {
    var _a;
    const round = this.__p_round;
    for (const item of (_a = round === null || round === undefined ? undefined : round.left) !== null && _a !== undefined ? _a : []) {
      const draft = round === null || round === undefined ? undefined : round.drafts[item.key];
      if (item.kind !== "thread" || draft === undefined)
        continue;
      if (round === null || round === undefined ? undefined : round.over.includes(item.key))
        this.__p_toItsBox(item, draft);
      else
        this.__p_keep(item, draft);
    }
  }
  __p_keep(item, draft) {
    const { question } = item.asked;
    if (!worthKeeping(draft, question) && !this.__p_kept.has(item.key))
      return;
    this.__p_kept.add(item.key);
    changeKept(this.__p_client, keptAt(item), (held) => JSON.stringify(Object.assign(Object.assign({}, this.__p_drafts(held)), { [question.id]: draft })));
  }
  __p_forget(item) {
    return __awaiter(this, undefined, undefined, function* () {
      yield this.__p_read.get(item.key);
      if (!this.__p_kept.delete(item.key))
        return;
      yield changeKept(this.__p_client, keptAt(item), (held) => {
        const left = withoutAnswers(this.__p_drafts(held), [item.asked.question.id]);
        return left === null ? "" : JSON.stringify(left);
      });
    });
  }
  __p_change(next) {
    const round = this.__p_round;
    if (round === null)
      return;
    const changed = next(round);
    const goesOn = round.endedAt !== null && changed.endedAt === null;
    this.__p_set(goesOn ? follow(changed, this.__p_waiting(), this.__p_answering, Date.now()) : changed);
  }
  __p_set(round) {
    if (round === this.__p_round)
      return;
    const was = this.__p_round;
    this.__p_round = round;
    for (const listener of [...this.__p_listeners])
      listener();
    if (round.told !== (was === null || was === undefined ? undefined : was.told))
      clearTimeout(this.__p_telling);
    if (round.told !== null && round.told !== (was === null || was === undefined ? undefined : was.told) && round.told !== IN_ITS_BOX) {
      this.__p_telling = setTimeout(() => this.__p_change((now) => Object.assign(Object.assign({}, now), { told: null })), TOLD_MS);
    }
    const item = round.left[0];
    if ((item === null || item === undefined ? undefined : item.kind) === "thread" && !this.__p_closed)
      this.__p_readKept(item);
  }
}
export {
  withOther,
  withChoice,
  thingsToDo,
  reminders,
  reminderDays,
  placeIn,
  pieceAt,
  lineOf,
  leftWith,
  itemsOf,
  isOtherLabel,
  heldWords,
  endedWithout,
  endWords,
  confetti,
  chatOffer,
  asMessage,
  answerOf,
  RoundRun,
  EMPTY_DRAFT,
  CONFETTI_S
};
