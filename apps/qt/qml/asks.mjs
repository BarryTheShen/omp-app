// The rules of omp's questions as the web app's card follows them (`apps/ui/src/chat/asks.ts`): what counts as an
// answer, what Submit sends, when it may, and what the button to go on says. `tools/asks.test.ts` holds each function
// to the web app's on the same inputs.

/** What is chosen for one question: its options, a typed answer (Other…), and a note on the answer. */
export const NOTHING_CHOSEN = { picked: [], typed: undefined, note: undefined };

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

/** Seconds as the countdown shows them: `m:ss`. */
export function clock(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
