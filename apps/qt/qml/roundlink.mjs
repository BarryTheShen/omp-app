// What the web's round of questions (`vendor/round.mjs`, made by `tools/round-qt.ts`) asks of the app around it, by the
// web's names: the server's ports, the kept answers and the clock, which Qt's engine has none of.
import { isOf } from "./threads.mjs";

export {
  ANSWERED_IN_CHAT as WORK_THREAD_ANSWERED_IN_CHAT,
  QUESTION_TYPES,
  typeName,
  WITHDRAWN as WORK_THREAD_WITHDRAWN,
  wentAhead,
} from "./threads.mjs";

export const WorkThreadsPort = "A0.threads";
export const ChatSessionPort = "A0.chatSession";

/** What starts and stops a wait (`Later.qml`): `{start(ms, act), stop(wait)}`. */
let clock = null;
export function runOn(waits) {
  clock = waits;
}
export const setTimeout = (act, ms) => clock.start(ms, act);
export function clearTimeout(wait) {
  if (wait != null) clock.stop(wait);
}

/**
 * The server and the kept answers, as a round takes them. `call(port, method, args, then, fail)` asks the server;
 * `post(method, args, then, fail)` sends what the person gave a question, which goes on after a restart of the app too;
 * `keep(key, change)` changes what a card's box holds, `look(key, hear)` reads it, and `before(key, text)` puts a text in
 * front of it; `message(thread, text)` writes in a thread.
 */
export function clientOf({ call, post, keep, look, before, message }) {
  const asks = (port, method) => (args) =>
    new Promise((resolve, reject) =>
      call(port, method, args, resolve, (words) => reject(new Error(words))),
    );
  const posts = (method) => (args) =>
    new Promise((resolve, reject) =>
      post(method, args, resolve, (words) => reject(new Error(words))),
    );
  const ports = {
    [WorkThreadsPort]: {
      answer: posts("answer"),
      putAway: posts("putAway"),
      setQuestionType: asks(WorkThreadsPort, "setQuestionType"),
      stopQuestionClock: asks(WorkThreadsPort, "stopQuestionClock"),
      waiting: asks(WorkThreadsPort, "waiting"),
    },
    [ChatSessionPort]: { answer: asks(ChatSessionPort, "answer") },
  };
  return { port: (name) => ports[name], keep: keep, look: look, before: before, message: message };
}

/** Never told here: over a line that broke, the core sends what is on its way once more (`outbox.rs`). */
export class LinkLost {}

/** The core times what it sends itself (`session.rs`, `once`). */
export const timedSend = (_client, _name, going) => going;

/** Changes what the box `key` keeps, whether it shows or not. */
export function changeKept(client, key, change) {
  client.keep(key, change);
  return Promise.resolve();
}

/** Reads what the box `key` keeps: this computer's copy at once, then the server's when that holds something else. */
export function readKept(client, key, hear) {
  client.look(key, hear);
  return Promise.resolve();
}

/** Puts `text` in front of what the box `key` keeps, whether it shows or not. */
export function keepBack(client, key, text) {
  client.before(key, text);
  return Promise.resolve();
}

/** A message to a thread is the core's from here on: one that does not go comes back into the box by itself (`Boxes.qml`). */
export const outboxOf = (client) => ({
  send: ({ thread, text }) => {
    client.message(thread, text);
    return Promise.resolve();
  },
});

const named = ({ thread, ask, question }) => ({ id: thread, ask: ask, questionId: question });

export const setQuestionType = (client, place, type) =>
  client.port(WorkThreadsPort).setQuestionType(Object.assign(named(place), { type: type }));

/** The person began to answer: a question that would go ahead by itself waits from then on. */
export function begunWith(client, place, clockOfIt) {
  if (clockOfIt === null) return;
  // Without a line the answer itself says what becomes of it.
  client
    .port(WorkThreadsPort)
    .stopQuestionClock(named(place))
    .catch(() => undefined);
}

/** omp's questions that stop a chat until they are answered (the contracts' `isOmpQuestion`). */
export const isOmpQuestion = (request) =>
  request.method === "ui.ask" ||
  request.method === "ui.form" ||
  request.method === "ui.confirm" ||
  request.method === "ui.select";

/** What of it waits in one chat's Workbench, its own threads and those shared with it, and what stops the chat. */
export function waitingIn(chat, { answer, toDo }, shares) {
  const here = (item) =>
    item.kind === "omp"
      ? item.chat === chat
      : isOf({ id: item.asked.thread, owner: item.chat }, chat, shares);
  return { answer: answer.filter(here), toDo: toDo.filter(here) };
}
