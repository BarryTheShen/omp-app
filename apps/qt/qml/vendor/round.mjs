// Made by apps/qt/tools/round-qt.ts from apps/ui/src/panels/workbench (round.ts, roundRun.ts, keptForms.ts, confetti.ts): do not edit.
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
  elsewhere: false,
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
  return Object.assign(Object.assign({}, round), { left, done: [...round.done, done], drafts: without(round.drafts, done.item.key), refused: null, elsewhere: false, way: "on", endedAt: left.length === 0 ? now : null });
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
  return Object.assign(Object.assign({}, round), { left: [...rest, first], refused: null, elsewhere: false, way: "on" });
}
var sent = (round) => round.held === null ? round : Object.assign(Object.assign({}, round), { held: null });
var draftOf = ({ picked, typed, note }) => ({
  picked,
  typed,
  note,
  skipped: false
});
function backInFront(round, { item }, draft) {
  var _a;
  return Object.assign(Object.assign({}, round), { endedAt: null, left: [item, ...round.left.filter(({ key }) => key !== item.key)], done: round.done.filter((each) => each.item.key !== item.key), held: ((_a = round.held) === null || _a === undefined ? undefined : _a.item.key) === item.key ? null : round.held, drafts: draft === null ? without(round.drafts, item.key) : Object.assign(Object.assign({}, round.drafts), { [item.key]: draft }), refused: null, elsewhere: false, way: "back" });
}
function takeBack(round, note = false) {
  var _a;
  const { held } = round;
  if (held === null)
    return round;
  const { given, item, before } = held;
  if (given.kind !== "answer" || given.answer.skipped)
    return backInFront(round, held, before);
  const draft = draftOf(given.answer);
  if (note)
    return backInFront(round, held, Object.assign(Object.assign({}, draft), { note: (_a = draft.note) !== null && _a !== undefined ? _a : "" }));
  const oneTap = !item.asked.question.multi && draft.typed === undefined && draft.note === undefined;
  return backInFront(round, held, oneTap ? before : draft);
}
function refuse(round, done, reason) {
  const { given, item, before } = done;
  const draft = given.kind === "answer" && !given.answer.skipped ? draftOf(given.answer) : before;
  return Object.assign(Object.assign({}, backInFront(round, done, draft)), { refused: { key: item.key, reason } });
}
function follow(round, items, answering, now) {
  var _a, _b;
  if (round.endedAt !== null)
    return round;
  const known = new Map(items.map((item) => [item.key, item]));
  const kept = round.left.flatMap((item) => {
    var _a2;
    return (_a2 = known.get(item.key)) !== null && _a2 !== undefined ? _a2 : answering.has(item.key) ? [item] : [];
  });
  const mine = new Set([...round.left, ...round.done.map(({ item }) => item)].map(({ key }) => key));
  const left = [...kept, ...items.filter(({ key }) => !mine.has(key))];
  const gone = ((_a = left[0]) === null || _a === undefined ? undefined : _a.key) !== ((_b = round.left[0]) === null || _b === undefined ? undefined : _b.key);
  const held = round.held !== null && known.has(round.held.item.key) ? round.held : null;
  if (held === round.held && left.length === round.left.length && left.every((item, at) => item === round.left[at]))
    return round;
  return Object.assign(Object.assign(Object.assign({}, round), {
    left,
    held,
    endedAt: left.length === 0 ? now : null
  }), gone ? { refused: null, elsewhere: true, way: "on" } : {});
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
import { ChatSessionPort, WorkThreadsPort } from "../roundlink.mjs";
import { timedSend } from "../roundlink.mjs";
import { changeKept } from "../roundlink.mjs";
import { begunWith } from "../roundlink.mjs";
import { setQuestionType } from "../roundlink.mjs";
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
var __classPrivateFieldGet = function(receiver, state, kind, f) {
  if (kind === "a" && !f)
    throw new TypeError("Private accessor was defined without a getter");
  if (typeof state === "function" ? receiver !== state || !f : !state.has(receiver))
    throw new TypeError("Cannot read private member from an object whose class did not declare it");
  return kind === "m" ? f : kind === "a" ? f.call(receiver) : f ? f.value : state.get(receiver);
};
var __classPrivateFieldSet = function(receiver, state, value, kind, f) {
  if (kind === "m")
    throw new TypeError("Private method is not writable");
  if (kind === "a" && !f)
    throw new TypeError("Private accessor was defined without a setter");
  if (typeof state === "function" ? receiver !== state || !f : !state.has(receiver))
    throw new TypeError("Cannot write private member to an object whose class did not declare it");
  return kind === "a" ? f.call(receiver, value) : f ? f.value = value : state.set(receiver, value), value;
};
var _RoundRun_instances;
var _RoundRun_state;
var _RoundRun_listeners;
var _RoundRun_client;
var _RoundRun_onLost;
var _RoundRun_choosing;
var _RoundRun_holding;
var _RoundRun_telling;
var _RoundRun_answering;
var _RoundRun_read;
var _RoundRun_kept;
var _RoundRun_closed;
var _RoundRun_lookedAway;
var _RoundRun_items;
var _RoundRun_waiting;
var _RoundRun_chosen;
var _RoundRun_move;
var _RoundRun_give;
var _RoundRun_begun;
var _RoundRun_sendHeld;
var _RoundRun_refused;
var _RoundRun_waits;
var _RoundRun_draft;
var _RoundRun_readKept;
var _RoundRun_drafts;
var _RoundRun_keepDrafts;
var _RoundRun_keep;
var _RoundRun_forget;
var _RoundRun_change;
var _RoundRun_set;
var _RoundRun_show;
var TAKE_BACK_MS = 5000;
var CHOSEN_MS = 200;
var ON_THE_WAY = new WeakMap;
function onTheWay(client) {
  var _a;
  const keys = (_a = ON_THE_WAY.get(client)) !== null && _a !== undefined ? _a : new Set;
  ON_THE_WAY.set(client, keys);
  return keys;
}
var keptAt = ({ asked }) => `answers:${asked.thread}:${asked.ask}`;
var say = (failure) => failure instanceof Error ? failure.message : String(failure);

class RoundRun {
  constructor(client, onLost) {
    _RoundRun_instances.add(this);
    _RoundRun_state.set(this, { round: null, chosen: null });
    _RoundRun_listeners.set(this, new Set);
    _RoundRun_client.set(this, undefined);
    _RoundRun_onLost.set(this, undefined);
    _RoundRun_choosing.set(this, undefined);
    _RoundRun_holding.set(this, undefined);
    _RoundRun_telling.set(this, undefined);
    _RoundRun_answering.set(this, new Set);
    _RoundRun_read.set(this, new Map);
    _RoundRun_kept.set(this, new Set);
    _RoundRun_closed.set(this, false);
    _RoundRun_lookedAway.set(this, false);
    _RoundRun_items.set(this, []);
    this.getSnapshot = () => __classPrivateFieldGet(this, _RoundRun_state, "f");
    this.subscribe = (listener) => {
      __classPrivateFieldGet(this, _RoundRun_listeners, "f").add(listener);
      return () => void __classPrivateFieldGet(this, _RoundRun_listeners, "f").delete(listener);
    };
    _RoundRun_chosen.set(this, () => {
      var _a, _b, _c;
      clearTimeout(__classPrivateFieldGet(this, _RoundRun_choosing, "f"));
      const { chosen, round } = __classPrivateFieldGet(this, _RoundRun_state, "f");
      if (chosen === null)
        return;
      __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_show).call(this, Object.assign(Object.assign({}, __classPrivateFieldGet(this, _RoundRun_state, "f")), { chosen: null }));
      const note = (_c = (_b = (_a = __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_draft).call(this, round)) === null || _a === undefined ? undefined : _a.note) === null || _b === undefined ? undefined : _b.trim()) !== null && _c !== undefined ? _c : "";
      this.answer(Object.assign(Object.assign({ picked: [chosen] }, note === "" ? {} : { note }), { skipped: false }));
    });
    _RoundRun_sendHeld.set(this, () => {
      var _a;
      clearTimeout(__classPrivateFieldGet(this, _RoundRun_holding, "f"));
      const held = (_a = __classPrivateFieldGet(this, _RoundRun_state, "f").round) === null || _a === undefined ? undefined : _a.held;
      if (held == null)
        return;
      __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_change).call(this, sent);
      const { asked, key } = held.item;
      const { given } = held;
      const port = __classPrivateFieldGet(this, _RoundRun_client, "f").port(WorkThreadsPort);
      const at = { id: asked.thread, ask: asked.ask, questionId: asked.question.id };
      const going = given.kind === "answer" ? timedSend(__classPrivateFieldGet(this, _RoundRun_client, "f"), "workbench answer", port.answer(Object.assign(Object.assign({}, at), { answer: given.answer }))) : given.kind === "moved" ? timedSend(__classPrivateFieldGet(this, _RoundRun_client, "f"), "question moved", __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_move).call(this, held.item, given.type)) : timedSend(__classPrivateFieldGet(this, _RoundRun_client, "f"), "question put away", port.putAway(Object.assign(Object.assign({}, at), { until: given.until })));
      const keys = onTheWay(__classPrivateFieldGet(this, _RoundRun_client, "f"));
      keys.add(key);
      going.then(() => {
        keys.delete(key);
        if (given.kind === "answer")
          __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_forget).call(this, held.item);
        else if (held.before !== null)
          __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_keep).call(this, held.item, held.before);
      }, (failure) => {
        keys.delete(key);
        __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_refused).call(this, held, say(failure));
      });
    });
    __classPrivateFieldSet(this, _RoundRun_client, client, "f");
    __classPrivateFieldSet(this, _RoundRun_onLost, onLost, "f");
  }
  heard(items) {
    __classPrivateFieldSet(this, _RoundRun_items, items, "f");
    const { round } = __classPrivateFieldGet(this, _RoundRun_state, "f");
    const now = Date.now();
    const waiting = __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_waiting).call(this);
    __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_set).call(this, round === null ? beginRound(waiting, now) : follow(round, waiting, __classPrivateFieldGet(this, _RoundRun_answering, "f"), now));
  }
  choose(label) {
    if (__classPrivateFieldGet(this, _RoundRun_state, "f").chosen !== null)
      return;
    __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_show).call(this, Object.assign(Object.assign({}, __classPrivateFieldGet(this, _RoundRun_state, "f")), { chosen: label }));
    __classPrivateFieldSet(this, _RoundRun_choosing, setTimeout(__classPrivateFieldGet(this, _RoundRun_chosen, "f"), CHOSEN_MS), "f");
  }
  answer(answer) {
    __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_give).call(this, { kind: "answer", answer });
  }
  skip() {
    this.answer({ picked: [], skipped: true });
  }
  putAway(until) {
    __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_give).call(this, { kind: "away", until });
  }
  move(type, stays) {
    return __awaiter(this, undefined, undefined, function* () {
      var _a;
      const item = (_a = __classPrivateFieldGet(this, _RoundRun_state, "f").round) === null || _a === undefined ? undefined : _a.left[0];
      if ((item === null || item === undefined ? undefined : item.kind) !== "thread" || item.type === type)
        return;
      if (stays)
        yield __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_move).call(this, item, type);
      else
        __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_give).call(this, { kind: "moved", type });
    });
  }
  toTheEnd() {
    __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_change).call(this, toTheEnd);
  }
  takeBack(note = false) {
    clearTimeout(__classPrivateFieldGet(this, _RoundRun_holding, "f"));
    __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_change).call(this, (round) => takeBack(round, note));
  }
  change(draft) {
    __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_begun).call(this);
    __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_change).call(this, (round) => {
      const item = round.left[0];
      return item === undefined ? round : setDraft(round, item.key, draft);
    });
  }
  addWords(item, add) {
    var _a;
    const { round } = __classPrivateFieldGet(this, _RoundRun_state, "f");
    if (round === null || !round.left.some(({ key }) => key === item.key))
      return false;
    __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_begun).call(this, round.left.find(({ key }) => key === item.key));
    __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_set).call(this, setDraft(round, item.key, add((_a = round.drafts[item.key]) !== null && _a !== undefined ? _a : EMPTY_DRAFT)));
    if (__classPrivateFieldGet(this, _RoundRun_closed, "f"))
      __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_keepDrafts).call(this);
    return true;
  }
  answerOmp(item, id, answer) {
    return __awaiter(this, undefined, undefined, function* () {
      __classPrivateFieldGet(this, _RoundRun_sendHeld, "f").call(this);
      __classPrivateFieldGet(this, _RoundRun_answering, "f").add(item.key);
      try {
        yield __classPrivateFieldGet(this, _RoundRun_client, "f").port(ChatSessionPort).answer({ threadId: item.chat, id, answer });
        __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_change).call(this, (round) => ompAnswered(round, item.key, Date.now()));
      } finally {
        __classPrivateFieldGet(this, _RoundRun_answering, "f").delete(item.key);
      }
    });
  }
  lookAway() {
    __classPrivateFieldSet(this, _RoundRun_lookedAway, true, "f");
    __classPrivateFieldGet(this, _RoundRun_chosen, "f").call(this);
    __classPrivateFieldGet(this, _RoundRun_sendHeld, "f").call(this);
    __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_keepDrafts).call(this);
  }
  lookBack() {
    if (!__classPrivateFieldGet(this, _RoundRun_lookedAway, "f"))
      return;
    __classPrivateFieldSet(this, _RoundRun_lookedAway, false, "f");
    __classPrivateFieldGet(this, _RoundRun_read, "f").clear();
    __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_change).call(this, (round) => Object.assign(Object.assign({}, round), { drafts: {} }));
  }
  close() {
    this.lookAway();
    __classPrivateFieldSet(this, _RoundRun_closed, true, "f");
    clearTimeout(__classPrivateFieldGet(this, _RoundRun_telling, "f"));
  }
}
_RoundRun_state = new WeakMap, _RoundRun_listeners = new WeakMap, _RoundRun_client = new WeakMap, _RoundRun_onLost = new WeakMap, _RoundRun_choosing = new WeakMap, _RoundRun_holding = new WeakMap, _RoundRun_telling = new WeakMap, _RoundRun_answering = new WeakMap, _RoundRun_read = new WeakMap, _RoundRun_kept = new WeakMap, _RoundRun_closed = new WeakMap, _RoundRun_lookedAway = new WeakMap, _RoundRun_items = new WeakMap, _RoundRun_chosen = new WeakMap, _RoundRun_sendHeld = new WeakMap, _RoundRun_instances = new WeakSet, _RoundRun_waiting = function _RoundRun_waiting2() {
  const going = onTheWay(__classPrivateFieldGet(this, _RoundRun_client, "f"));
  return going.size === 0 ? __classPrivateFieldGet(this, _RoundRun_items, "f") : __classPrivateFieldGet(this, _RoundRun_items, "f").filter(({ key }) => !going.has(key));
}, _RoundRun_move = function _RoundRun_move2({ asked }, type) {
  const { thread, ask, question } = asked;
  return setQuestionType(__classPrivateFieldGet(this, _RoundRun_client, "f"), { thread, ask, question: question.id }, type);
}, _RoundRun_give = function _RoundRun_give2(given) {
  var _a;
  __classPrivateFieldGet(this, _RoundRun_sendHeld, "f").call(this);
  __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_begun).call(this);
  __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_change).call(this, (round) => give(round, given, Date.now()));
  if (((_a = __classPrivateFieldGet(this, _RoundRun_state, "f").round) === null || _a === undefined ? undefined : _a.held) != null)
    __classPrivateFieldSet(this, _RoundRun_holding, setTimeout(__classPrivateFieldGet(this, _RoundRun_sendHeld, "f"), TAKE_BACK_MS), "f");
}, _RoundRun_begun = function _RoundRun_begun2(item) {
  var _a;
  if (item === undefined) {
    item = (_a = __classPrivateFieldGet(this, _RoundRun_state, "f").round) === null || _a === undefined ? undefined : _a.left[0];
  }
  if ((item === null || item === undefined ? undefined : item.kind) !== "thread")
    return;
  const { thread, ask, question } = item.asked;
  begunWith(__classPrivateFieldGet(this, _RoundRun_client, "f"), { thread, ask, question: question.id }, item.clock);
}, _RoundRun_refused = function _RoundRun_refused2(done, reason) {
  return __awaiter(this, undefined, undefined, function* () {
    if (!(yield __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_waits).call(this, done.item)))
      return;
    __classPrivateFieldGet(this, _RoundRun_chosen, "f").call(this);
    __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_change).call(this, (round) => refuse(round, done, reason));
    if (!__classPrivateFieldGet(this, _RoundRun_closed, "f"))
      return;
    __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_keepDrafts).call(this);
    __classPrivateFieldGet(this, _RoundRun_onLost, "f").call(this, reason);
  });
}, _RoundRun_waits = function _RoundRun_waits2(_a) {
  return __awaiter(this, arguments, undefined, function* ({ asked }) {
    try {
      const { questions } = yield __classPrivateFieldGet(this, _RoundRun_client, "f").port(WorkThreadsPort).waiting({});
      return questions.some((each) => each.thread === asked.thread && each.ask === asked.ask && each.question.id === asked.question.id);
    } catch (_b) {
      return true;
    }
  });
}, _RoundRun_draft = function _RoundRun_draft2(round) {
  const item = round === null || round === undefined ? undefined : round.left[0];
  return item === undefined ? undefined : round === null || round === undefined ? undefined : round.drafts[item.key];
}, _RoundRun_readKept = function _RoundRun_readKept2(item) {
  if (__classPrivateFieldGet(this, _RoundRun_read, "f").has(item.key))
    return;
  const { question } = item.asked;
  const reading = changeKept(__classPrivateFieldGet(this, _RoundRun_client, "f"), keptAt(item), (held) => {
    const draft = __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_drafts).call(this, held)[question.id];
    if (draft === undefined)
      return held;
    __classPrivateFieldGet(this, _RoundRun_kept, "f").add(item.key);
    const { round } = __classPrivateFieldGet(this, _RoundRun_state, "f");
    if (round === null || round.drafts[item.key] !== undefined)
      return held;
    if (round.left.some(({ key }) => key === item.key) && worthKeeping(draft, question))
      __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_set).call(this, setDraft(round, item.key, draft));
    return held;
  });
  __classPrivateFieldGet(this, _RoundRun_read, "f").set(item.key, reading.catch(() => {
    return;
  }));
}, _RoundRun_drafts = function _RoundRun_drafts2(held) {
  var _a;
  try {
    return (_a = held === "" ? null : keptDrafts(JSON.parse(held))) !== null && _a !== undefined ? _a : NO_DRAFTS;
  } catch (_b) {
    return NO_DRAFTS;
  }
}, _RoundRun_keepDrafts = function _RoundRun_keepDrafts2() {
  var _a;
  const { round } = __classPrivateFieldGet(this, _RoundRun_state, "f");
  for (const item of (_a = round === null || round === undefined ? undefined : round.left) !== null && _a !== undefined ? _a : []) {
    const draft = round === null || round === undefined ? undefined : round.drafts[item.key];
    if (item.kind === "thread" && draft !== undefined)
      __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_keep).call(this, item, draft);
  }
}, _RoundRun_keep = function _RoundRun_keep2(item, draft) {
  const { question } = item.asked;
  if (!worthKeeping(draft, question) && !__classPrivateFieldGet(this, _RoundRun_kept, "f").has(item.key))
    return;
  __classPrivateFieldGet(this, _RoundRun_kept, "f").add(item.key);
  changeKept(__classPrivateFieldGet(this, _RoundRun_client, "f"), keptAt(item), (held) => JSON.stringify(Object.assign(Object.assign({}, __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_drafts).call(this, held)), { [question.id]: draft })));
}, _RoundRun_forget = function _RoundRun_forget2(item) {
  return __awaiter(this, undefined, undefined, function* () {
    yield __classPrivateFieldGet(this, _RoundRun_read, "f").get(item.key);
    if (!__classPrivateFieldGet(this, _RoundRun_kept, "f").delete(item.key))
      return;
    yield changeKept(__classPrivateFieldGet(this, _RoundRun_client, "f"), keptAt(item), (held) => {
      const left = withoutAnswers(__classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_drafts).call(this, held), [item.asked.question.id]);
      return left === null ? "" : JSON.stringify(left);
    });
  });
}, _RoundRun_change = function _RoundRun_change2(next) {
  const { round } = __classPrivateFieldGet(this, _RoundRun_state, "f");
  if (round === null)
    return;
  const changed = next(round);
  const goesOn = round.endedAt !== null && changed.endedAt === null;
  __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_set).call(this, goesOn ? follow(changed, __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_waiting).call(this), __classPrivateFieldGet(this, _RoundRun_answering, "f"), Date.now()) : changed);
}, _RoundRun_set = function _RoundRun_set2(round) {
  var _a, _b;
  if (round === __classPrivateFieldGet(this, _RoundRun_state, "f").round)
    return;
  const was = __classPrivateFieldGet(this, _RoundRun_state, "f").round;
  const same = ((_a = was === null || was === undefined ? undefined : was.left[0]) === null || _a === undefined ? undefined : _a.key) === ((_b = round.left[0]) === null || _b === undefined ? undefined : _b.key);
  if (!same)
    clearTimeout(__classPrivateFieldGet(this, _RoundRun_choosing, "f"));
  __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_show).call(this, { round, chosen: same ? __classPrivateFieldGet(this, _RoundRun_state, "f").chosen : null });
  if (round.elsewhere && (was === null || was === undefined ? undefined : was.elsewhere) !== true) {
    clearTimeout(__classPrivateFieldGet(this, _RoundRun_telling, "f"));
    __classPrivateFieldSet(this, _RoundRun_telling, setTimeout(() => __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_change).call(this, (now) => Object.assign(Object.assign({}, now), { elsewhere: false })), TAKE_BACK_MS), "f");
  }
  const item = round.left[0];
  if ((item === null || item === undefined ? undefined : item.kind) === "thread" && !__classPrivateFieldGet(this, _RoundRun_closed, "f"))
    __classPrivateFieldGet(this, _RoundRun_instances, "m", _RoundRun_readKept).call(this, item);
}, _RoundRun_show = function _RoundRun_show2(state) {
  __classPrivateFieldSet(this, _RoundRun_state, state, "f");
  for (const listener of [...__classPrivateFieldGet(this, _RoundRun_listeners, "f")])
    listener();
};
export {
  withOther,
  withChoice,
  thingsToDo,
  reminders,
  reminderDays,
  placeIn,
  pieceAt,
  itemsOf,
  isOtherLabel,
  heldWords,
  endWords,
  confetti,
  chatOffer,
  answerOf,
  RoundRun,
  EMPTY_DRAFT,
  CONFETTI_S
};
