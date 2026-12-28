// The rules of omp's questions as the web app's card follows them (`apps/ui/src/chat/asks.ts`): what counts as an
// answer, what Submit sends, when it may, and what the button to go on says. `tools/asks.test.ts` holds each function
// to the web app's on the same inputs.

/** What is chosen for one question: its options, a typed answer (Other…), and a note on the answer. */
export const NOTHING_CHOSEN = { picked: [], typed: undefined, note: undefined };

/**
 * Other… chosen (`on`) or let go of, with the options that are picked then. What was typed stays with the card (`own`)
 * while Other… is not chosen: a click on an option beside the field took the words typed into it away for good.
 */
export function withOther(now, on, picked) {
  const own = now.typed ?? now.own;
  return { picked, typed: on ? (own ?? "") : undefined, note: now.note, own };
}

export function isAnswered(chosen) {
  return chosen !== undefined && (chosen.picked.length > 0 || (chosen.typed ?? "").trim() !== "");
}

/** A question's name on its tab and in Review: its header, else its id, else Q1, Q2… */
export function questionName(question, index) {
  return question.header?.trim() || question.id.trim() || `Q${index + 1}`;
}

/** An answer in a few words for Review: the options chosen and the typed answer, or Unanswered. */
export function answerSummary(chosen) {
  const parts = chosen.picked.slice();
  const typed = chosen.typed?.trim();
  if (typed) parts.push(typed);
  return parts.length === 0 ? "Unanswered" : parts.join(", ");
}

/** A question's line in Review: its answer, and the note on it. */
export function reviewAnswer(chosen) {
  const note = chosen.note?.trim();
  return answerSummary(chosen) + (note ? ` · note: ${note}` : "");
}

/** Review's first line: how many are unanswered, and the words after it. */
export function reviewLine(questions, chosen) {
  const unanswered = questions.filter((_, index) => !isAnswered(chosen[index])).length;
  return {
    unanswered,
    words:
      unanswered === 0
        ? "All answered · Submit sends them"
        : `Submit still sends ${unanswered === questions.length ? "the questions" : "the rest"}`,
  };
}

/** The answers as omp takes them: each question's options, its typed answer and its note, trimmed. */
// (No spread syntax: Qt's ahead-of-time JavaScript compiler does not read it.)
export function askAnswer(questions, chosen) {
  return {
    answers: questions.map((question, index) => {
      const current = chosen[index] ?? NOTHING_CHOSEN;
      const typed = current.typed?.trim();
      const note = current.note?.trim();
      const answer = { id: question.id, selectedOptions: current.picked.slice() };
      if (typed) answer.customInput = typed;
      if (note) answer.note = note;
      return answer;
    }),
  };
}

/** A lone single-answer question needs an answer: sent empty, omp reads it as skipped. */
export function canSubmitAsk(questions, chosen) {
  const only = questions[0];
  return !(questions.length === 1 && only !== undefined && only.multi !== true && !isAnswered(chosen[0]));
}

/** The button to go on from tab `tab` (the questions, then Review when there are two or more). */
export function goOnStep(questions, chosen, tab) {
  const count = questions.length;
  const reviewTab = count > 1 ? count : null;
  const last = tab === reviewTab || (reviewTab === null && tab === count - 1);
  const skips = tab < count && !isAnswered(chosen[tab]);
  return { label: skips ? "Skip" : last ? "Submit" : "Next", last };
}

// omp's form, as the web app's card fills, checks and answers it (`apps/ui/src/chat/form-answer.ts`).

/** What each field holds when the form opens: the options it ticks and the text it fills in. */
export function initialValues(fields) {
  return fields.map((field) => {
    if (field.kind === "text") return { text: field.value };
    const checked = field.options.map((option, index) => (option.checked ? index : -1)).filter((index) => index >= 0);
    // A round mark takes one: omp's value is the first ticked.
    return { checked: field.multi ? checked : checked.slice(0, 1), other: undefined };
  });
}

// Anchored as HTML anchors it; a pattern that is not valid checks nothing. Qt's engine has no `v` flag, so `u` stands in.
function matchesPattern(pattern, text) {
  for (const flags of ["v", "u"]) {
    try {
      return new RegExp(`^(?:${pattern})$`, flags).test(text);
    } catch (error) {
      // Not with this flag.
    }
  }
  return true;
}

// Whether a text is a full address (`URL.canParse`, which Qt's engine has not): a scheme, and a host where the web's have one.
function isAddress(text) {
  const address = text.trim();
  return /^(https?|wss?|ftp):/i.test(address)
    ? /^[a-z]+:[/\\]*[^\s/\\?#:@<>^|%]+(:\d{0,5})?([/\\?#].*)?$/i.test(address.replace(/^([a-z]+:[/\\]*)[^/\\?#]*@/i, "$1"))
    : /^[a-z][a-z0-9+.-]*:/i.test(address);
}

function textError(field, text) {
  if (text.trim() === "") return field.required ? "Required" : undefined;
  if (field.type === "number" || field.type === "range") {
    const number = Number(text);
    if (!Number.isFinite(number)) return "Enter a number";
    if (field.min !== undefined && number < field.min) return `Must be at least ${field.min}`;
    if (field.max !== undefined && number > field.max) return `Must be at most ${field.max}`;
  }
  if (field.minLength !== undefined && text.length < field.minLength) return `Needs at least ${field.minLength} characters`;
  if (field.maxLength !== undefined && text.length > field.maxLength) return `At most ${field.maxLength} characters`;
  if (field.type === "email" && !/^[^\s@]+@[^\s@]+$/.test(text)) return "Enter an email address";
  if (field.type === "url" && !isAddress(text)) return "Enter a full URL";
  if (field.pattern && !matchesPattern(field.pattern, text))
    return `Must match ${field.pattern.length > 40 ? `${field.pattern.slice(0, 39)}…` : field.pattern}`;
  return undefined;
}

/** Why a field's value is not an answer omp takes, in omp's words; undefined when it is. */
export function fieldError(field, value) {
  if (field.kind === "text") return textError(field, value.text);
  const typed = field.other ? (value.other ?? "").trim() : "";
  const answered = typed !== "" || value.checked.some((index) => field.options[index]?.disabled === false);
  if (!field.required || answered) return undefined;
  return field.multi && field.options.length > 1 ? "Select at least one" : "Required";
}

/** Each field's error by its index; empty when the form can be sent. */
export function formErrors(fields, values) {
  const errors = {};
  fields.forEach((field, index) => {
    const error = fieldError(field, values[index]);
    if (error !== undefined) errors[index] = error;
  });
  return errors;
}

/** A form's Other… chosen (`on`), with what it held before, or let go of; `checked`: the options ticked then. */
export function formOther(value, on, checked) {
  const own = value.other ?? value.own;
  return { checked, other: on ? (own ?? "") : undefined, own };
}

/** The form's answer: one entry per field, and each yes/no card's verdict (null: skipped) when it has cards. */
export function formAnswer(fields, values, cards, verdicts) {
  const answer = {
    fields: fields.map((field, index) => {
      const value = values[index];
      if (field.kind === "text") return { text: value.text };
      const choice = { checked: value.checked.slice() };
      if (field.other && value.other !== undefined) choice.other = value.other;
      return choice;
    }),
  };
  if (cards.length > 0) answer.cards = cards.map((_, index) => verdicts[index] ?? null);
  return answer;
}

/** Seconds as the countdown shows them: `m:ss`. */
export function clock(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

// —— Answers half given ——
// For a card made anew: another chat looked at, or the app started again, took them. In the app whole; on this computer
// (`store`, the session) without the texts typed on one line, which may be a key and are never written anywhere.

/** The questions answered last elsewhere are never heard of here: the oldest go. */
const KEPT_ANSWERS = 20;
let inApp = [];

/** A text as it may be written: only one of more than one line. */
export function writtenText(text) {
  return text !== undefined && text.trim().includes("\n") ? text : undefined;
}

function written(store) {
  try {
    return JSON.parse(store.keptAnswers() || "[]");
  } catch (error) {
    return [];
  }
}
const others = (all, one) => all.filter((kept) => kept.chat !== one.chat || kept.id !== one.id);
const withOne = (all, one, given) => others(all, one).concat([Object.assign({}, one, { given })]).slice(-KEPT_ANSWERS);

/**
 * What was given to the question `one`: `{chat, id, asked}`, with all it says in `asked`, as omp numbers its questions
 * from 1 again at each start.
 */
export function halfGiven(store, one) {
  const same = (kept) => kept.chat === one.chat && kept.id === one.id && kept.asked === one.asked;
  return (inApp.find(same) ?? written(store).find(same))?.given;
}

/** Keeps what is given so far; `writes`: the same without what must not be written. */
export function keepHalf(store, one, given, writes) {
  inApp = withOne(inApp, one, given);
  store.keepAnswers(JSON.stringify(withOne(written(store), one, writes)));
}

/** It was answered. */
export function forgetHalf(store, one) {
  inApp = others(inApp, one);
  store.keepAnswers(JSON.stringify(others(written(store), one)));
}
