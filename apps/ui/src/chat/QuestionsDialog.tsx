import type { AskDialog, HostDialogAnswer } from "@omp-app/contracts/chat-host";
import { cn } from "cn";
import { Check, ChevronRight, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { isImeEnter } from "../keys/ime";
import { KEYS, keycap } from "../keys/table";
import { useSidewaysRow } from "../sidewaysRow";
import { Markdown } from "../vendor/collab-web/components/transcript/Markdown";
import { useThreadsNamed } from "../vendor/collab-web/components/transcript/threadNames";
import {
  type AskQuestion,
  answerSummary,
  askAnswer,
  type Chosen,
  canSubmitAsk,
  clock,
  goesOnByItself,
  goOnStep,
  isAnswered,
  type KeptChosen,
  NOTHING_CHOSEN,
  questionName,
  reviewLine,
  SECOND_TAP_MS,
  stepFrom,
  useSecondsLeft,
  withOther,
  YOUR_ANSWERS,
} from "./asks";
import { type HalfAnswer, writtenText } from "./keptAnswers";
import { useCardHidden } from "./useCardHidden";

/** The radio value of Other…: no option of omp's can have it, as omp reserves its own rows' labels. */
const OTHER = "\u0000other";

/** A choice's row, all of it its target: on a phone 44 px for one line (#2816), the mark beside its first line. */
export const CHOICE_ROW = "flex items-start gap-2.5 max-sm:py-[13px]";

/** The answers half given, and the question on screen. */
interface GivenAsk {
  readonly tab: number;
  readonly chosen: readonly KeptChosen[];
}

/**
 * omp's questions (#2795), as omp's own question dialog asks them: one question at a time, a tab for each and "Your
 * answers" when there are two or more; answers with their descriptions, the recommended one marked, Other… for a typed
 * answer, and the highlighted answer's preview; Hide, Note, and one button to go on: Skip while the question has no
 * answer, Next once it has one (#2804), Submit at the end; and omp's keys. Where only one answer fits, a pick goes on by
 * itself; nothing is sent before Submit. Hide and Esc fold it to one line above the message box, with what was picked,
 * until Show; only "Skip all" ends it. In the Questions panel and on the dashboard (`inPanel`) the same card lists them,
 * without Hide, which is the chat's own.
 */
export function QuestionsDialog({
  dialog,
  busy,
  error,
  waiting,
  onAnswer,
  half = null,
  inPanel = false,
}: {
  readonly dialog: AskDialog;
  /** What was given before the card was drawn anew, and its keeper. */
  readonly half?: HalfAnswer<GivenAsk> | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly waiting: number;
  readonly onAnswer: (answer: HostDialogAnswer) => void;
  readonly inPanel?: boolean;
}): ReactNode {
  const { questions } = dialog;
  const count = questions.length;
  /** The Review tab's index; with one question there is none. */
  const reviewTab = count > 1 ? count : null;
  const [before] = useState(half?.given);
  const [tab, setTab] = useState(before?.tab ?? 0);
  const [chosen, setChosen] = useState<readonly KeptChosen[]>(
    () =>
      // Read back from storage, what was left undefined is not there.
      before?.chosen.map((each) => ({ ...NOTHING_CHOSEN, ...each })) ??
      questions.map(() => NOTHING_CHOSEN),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: at each change of the answers, not of who keeps them
  useEffect(() => {
    half?.keep(
      { tab, chosen },
      {
        tab,
        chosen: chosen.map(({ picked, typed, note, own }) => ({
          picked,
          typed: writtenText(typed),
          note: writtenText(note),
          own: writtenText(own),
        })),
      },
    );
  }, [tab, chosen]);
  const [highlight, setHighlight] = useState<readonly number[]>(() =>
    questions.map((question) => question.recommended ?? 0),
  );
  const tabRow = useSidewaysRow(tab);
  const root = useRef<HTMLDivElement | null>(null);
  const [hidden, setHidden] = useCardHidden(root, inPanel);
  /** What to focus once the next render is on screen: a row, the typed answer, or the note. */
  const focusNext = useRef<string | null>(null);
  const secondsLeft = useSecondsLeft(dialog.timeout);

  useEffect(() => {
    const selector = focusNext.current;
    if (selector === null) return;
    focusNext.current = null;
    root.current?.querySelector<HTMLElement>(selector)?.focus();
  });

  const update = (index: number, next: (current: KeptChosen) => KeptChosen): void =>
    setChosen((all) => all.map((current, at) => (at === index ? next(current) : current)));

  const goTo = (next: number): void => {
    setTab(next);
    if (next < count) focusNext.current = `[data-row="${highlight[next] ?? 0}"]`;
  };

  /** Sends `all`: the answers as chosen, or as a keystroke has just chosen them (state not yet on screen). */
  const submit = (all: readonly Chosen[] = chosen): void => onAnswer(askAnswer(questions, all));

  const skip = (): void => onAnswer({ cancelled: true });

  const { last: onLastStep, label: goOnLabel } = goOnStep(questions, chosen, tab);
  /** A lone single-answer question needs an answer: sent empty, omp reads it as skipped. */
  const canSubmit = (all: readonly Chosen[] = chosen): boolean => canSubmitAsk(questions, all);

  /** Skip or Next, or Submit on a lone question and on the last step. */
  const goOn = (all: readonly Chosen[] = chosen): void => {
    if (!onLastStep) goTo(stepFrom(questions, all, tab));
    else if (canSubmit(all)) submit(all);
  };
  /** When a question last opened by itself. */
  const openedAt = useRef(Number.NEGATIVE_INFINITY);
  /** An answer picked by mouse or finger: where only one fits, it goes on to the next question. */
  const press = (index: number, label: string): void => {
    const question = questions[index];
    if (reviewTab === null || question === undefined || !goesOnByItself(question)) return;
    openedAt.current = performance.now();
    goTo(stepFrom(questions, choose(index, label), index));
  };

  /** A single answer's option chosen: the answers with it, which the caller may send at once. */
  const choose = (index: number, label: string): readonly Chosen[] => {
    const all = chosen.map((current, at) =>
      at === index ? withOther(current, false, [label]) : current,
    );
    setChosen(all);
    const at = questions[index]?.options.findIndex((option) => option.label === label) ?? -1;
    if (at >= 0) setHighlight((marks) => marks.map((value, i) => (i === index ? at : value)));
    return all;
  };

  const openOther = (index: number): void => {
    update(index, (current) =>
      withOther(current, true, questions[index]?.multi === true ? current.picked : []),
    );
    focusNext.current = "[data-typed]";
  };

  const openNote = (index: number): void => {
    update(index, (current) => ({ ...current, note: current.note ?? "" }));
    focusNext.current = "[data-note]";
  };

  /** × beside the note (#2803): the note goes, and the highlighted answer has the keyboard again. */
  const removeNote = (index: number): void => {
    update(index, (current) => ({ ...current, note: undefined }));
    focusNext.current = `[data-row="${highlight[index] ?? 0}"]`;
  };

  // omp's keys in the dialog: Enter chooses and moves on, Tab and Shift+Tab change question, N adds a note; Esc puts the
  // questions away with what was picked; Arrow keys move between tick boxes (round marks move by themselves). In a text box, its own keys win, except
  // Enter in the box for your own answer, which moves on as everywhere else; Shift+Enter starts a new line there. Held
  // down, Enter and Esc act once: the repeats fell on the questions after, and gave each its first answer.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target === null) return;
    const typing = target.matches("textarea, input:not([type='checkbox']):not([type='radio'])");
    const row = target.closest<HTMLElement>("[data-row]");
    const question = tab < count ? questions[tab] : undefined;
    const stop = (): void => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (event.key === "Escape") {
      if (inPanel && !target.matches("[data-typed], [data-note]")) return;
      stop();
      if (event.repeat) return;
      if (target.matches("[data-typed]") && question !== undefined) {
        update(tab, (current) => withOther(current, false, current.picked));
        focusNext.current = `[data-row="other"]`;
      } else if (target.matches("[data-note]")) {
        if ((chosen[tab]?.note ?? "").trim() === "")
          update(tab, (current) => ({ ...current, note: undefined }));
        focusNext.current = `[data-row="${highlight[tab] ?? 0}"]`;
      } else setHidden(true);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !isImeEnter(event)) {
      if (target.matches("textarea:not([data-typed])")) return;
      if (event.repeat) {
        stop();
        return;
      }
      if (target.matches("button:not([data-row]), a")) return;
      stop();
      let all = chosen;
      if (row !== null && question !== undefined && question.multi !== true) {
        const label = row.dataset.option;
        if (label !== undefined) all = choose(tab, label);
        else if (row.dataset.row === "other" && chosen[tab]?.typed === undefined) {
          openOther(tab);
          return;
        }
      }
      goOn(all);
      return;
    }
    if (typing) return;
    if (event.key === "Tab" && reviewTab !== null) {
      const next = tab + (event.shiftKey ? -1 : 1);
      if (next < 0 || next > reviewTab) return;
      stop();
      goTo(next);
      return;
    }
    if ((event.key === "n" || event.key === "N") && !event.shiftKey && question !== undefined) {
      stop();
      openNote(tab);
      return;
    }
    if (
      (event.key === "ArrowDown" || event.key === "ArrowUp") &&
      row !== null &&
      question?.multi === true
    ) {
      const rows = [
        ...(root.current?.querySelectorAll<HTMLElement>("[role='tabpanel'] [data-row]") ?? []),
      ];
      const at = rows.indexOf(row);
      const next = rows[at + (event.key === "ArrowDown" ? 1 : -1)];
      if (next === undefined) return;
      stop();
      next.focus();
    }
  };

  const current = questions[tab];
  const shownQuestion = current ?? questions[0];
  const timer =
    secondsLeft === undefined ? null : (
      <span
        className="font-mono text-xs text-t3 tabular-nums"
        title="The recommended options are submitted when the time runs out"
      >
        {clock(secondsLeft)}
      </span>
    );

  if (hidden)
    return (
      <div ref={root} className="flex min-h-0 flex-col">
        <section
          data-tour="questions-hidden"
          aria-label="The chat's questions, hidden"
          className="flex items-center gap-2 rounded-xl border border-l3 bg-card px-3 py-1.5 shadow-md"
        >
          {timer}
          <p className="min-w-0 flex-1 truncate text-sm">
            <span className="text-t3">Question </span>
            <span className="text-t1">{shownQuestion?.question}</span>
            {count > 1 && <span className="text-t3"> +{count - 1} more</span>}
          </p>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={skip}
            title="Skip without answering"
          >
            {count > 1 ? "Skip all" : "Skip"}
          </Button>
          <Button
            data-show
            size="sm"
            onClick={() => setHidden(false)}
            title={`Show the questions  ${keycap(KEYS.askHide)}`}
          >
            Show
          </Button>
        </section>
      </div>
    );

  return (
    <div ref={root} className="flex min-h-0 flex-col">
      <section
        role={inPanel ? undefined : "dialog"}
        data-tour={inPanel ? undefined : "questions"}
        aria-label="The chat's questions"
        className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-l3 bg-card shadow-md"
        onKeyDownCapture={onKeyDownCapture}
      >
        {reviewTab !== null && (
          <div
            ref={tabRow}
            role="tablist"
            aria-label="Questions"
            className="row-scroll flex shrink-0 gap-1 border-b border-l2 px-2 pt-1.5"
          >
            {[
              ...questions.map((question, index) => questionName(question, index)),
              YOUR_ANSWERS,
            ].map((name, index) => {
              const selected = index === tab;
              const done = index < count && isAnswered(chosen[index]);
              return (
                <button
                  // biome-ignore lint/suspicious/noArrayIndexKey: the questions' order is their identity
                  key={index}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={cn(
                    "flex shrink-0 items-center gap-1 rounded-t-md px-2.5 py-1.5 text-xs",
                    selected ? "bg-l2 text-t1" : "text-t3 hover:text-t1",
                  )}
                  onClick={() => goTo(index)}
                >
                  {done && <Check aria-hidden className="size-3 text-accent-ink" />}
                  {name}
                  {done && <span className="sr-only"> (answered)</span>}
                </button>
              );
            })}
          </div>
        )}
        <div
          role="tabpanel"
          aria-label={current === undefined ? YOUR_ANSWERS : questionName(current, tab)}
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 py-3"
          // The second click of a double one picks nothing in the question that came under it.
          onClickCapture={(event) => {
            if (performance.now() - openedAt.current > SECOND_TAP_MS) return;
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {current === undefined ? (
            <YourAnswers questions={questions} chosen={chosen} onOpen={(index) => goTo(index)} />
          ) : (
            <QuestionBody
              key={tab}
              question={current}
              chosen={chosen[tab] ?? NOTHING_CHOSEN}
              highlight={highlight[tab] ?? 0}
              lone={reviewTab === null}
              onHighlight={(at) =>
                setHighlight((all) => all.map((value, i) => (i === tab ? at : value)))
              }
              onChoose={(label) => choose(tab, label)}
              onPress={(label) => press(tab, label)}
              onToggle={(label, on) =>
                update(tab, (now) => ({
                  ...now,
                  picked: on
                    ? [...now.picked, label]
                    : now.picked.filter((value) => value !== label),
                }))
              }
              onOther={(on) =>
                on ? openOther(tab) : update(tab, (now) => withOther(now, false, now.picked))
              }
              onTyped={(text) => update(tab, (now) => ({ ...now, typed: text }))}
              onNote={(text) => update(tab, (now) => ({ ...now, note: text }))}
              onRemoveNote={() => removeNote(tab)}
            />
          )}
        </div>
        {error !== null && <p className="shrink-0 px-3.5 pb-1 text-xs text-bad-ink">{error}</p>}
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-l2 px-3.5 py-2">
          {timer}
          {!inPanel && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setHidden(true)}
              title="Hide until you are ready to answer. Your answers are kept.  Esc"
            >
              Hide
            </Button>
          )}
          {waiting > 0 && (
            <span className="text-xs text-t3">
              {waiting === 1 ? "1 more is waiting." : `${waiting} more are waiting.`}
            </span>
          )}
          {(reviewTab === null || inPanel) && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={skip}
              title="Skip without answering"
            >
              {reviewTab === null ? "Skip" : "Skip all"}
            </Button>
          )}
          <span className="flex-1" />
          {current !== undefined && (
            <Button
              size="sm"
              variant="ghost"
              title="Add a note to your answer  N"
              onClick={() => openNote(tab)}
            >
              Note
            </Button>
          )}
          <Button
            size="sm"
            disabled={busy || (goOnLabel === "Submit" && !canSubmit())}
            onClick={() => goOn()}
            title={goOnLabel === "Skip" ? "Skip this question" : `${goOnLabel}  Enter`}
          >
            {goOnLabel}
          </Button>
        </div>
      </section>
    </div>
  );
}

/** One question: its text, its answers (round marks for one, tick boxes for several), Other…, a preview and a note. */
function QuestionBody({
  question,
  chosen,
  highlight,
  lone,
  onHighlight,
  onChoose,
  onPress,
  onToggle,
  onOther,
  onTyped,
  onNote,
  onRemoveNote,
}: {
  readonly question: AskQuestion;
  readonly chosen: Chosen;
  readonly highlight: number;
  /** The only question: its header shows above it, as there are no tabs. */
  readonly lone: boolean;
  readonly onHighlight: (at: number) => void;
  /** A value change: a click, or an arrow key in the round marks. */
  readonly onChoose: (label: string) => void;
  /** An answer of a single-answer question, clicked. */
  readonly onPress: (label: string) => void;
  readonly onToggle: (label: string, on: boolean) => void;
  readonly onOther: (on: boolean) => void;
  readonly onTyped: (text: string) => void;
  readonly onNote: (text: string) => void;
  /** × beside the note: no note at all. */
  readonly onRemoveNote: () => void;
}): ReactNode {
  const multi = question.multi === true;
  const preview = question.options[highlight]?.preview?.trim();
  const otherOn = chosen.typed !== undefined;
  const otherRow = (
    <span className="flex min-w-0 flex-col">
      <span className="text-t1">Other…</span>
      <span className="text-xs text-t3">Enter your own answer</span>
    </span>
  );
  return (
    <>
      {lone && question.header?.trim() && (
        <p className="text-xs text-t3">{question.header.trim()}</p>
      )}
      <div className="text-t1">
        <Markdown text={question.question} />
      </div>
      {multi ? (
        <fieldset
          className="flex min-w-0 flex-col gap-2 max-sm:gap-0"
          aria-label={question.question}
        >
          {question.options.map((option, at) => (
            // biome-ignore lint/a11y/noLabelWithoutControl: the tick box inside is the control
            <label key={option.label} className={CHOICE_ROW} onMouseEnter={() => onHighlight(at)}>
              <Checkbox
                className="mt-0.5"
                data-row={at}
                aria-label={option.label}
                checked={chosen.picked.includes(option.label)}
                onFocus={() => onHighlight(at)}
                onCheckedChange={(checked) => onToggle(option.label, checked === true)}
              />
              <OptionText
                label={option.label}
                description={option.description}
                recommended={question.recommended === at}
              />
            </label>
          ))}
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the tick box inside is the control */}
          <label className={CHOICE_ROW}>
            <Checkbox
              className="mt-0.5"
              data-row="other"
              aria-label="Other…"
              checked={otherOn}
              onCheckedChange={(checked) => onOther(checked === true)}
            />
            {otherRow}
          </label>
        </fieldset>
      ) : (
        <RadioGroup
          className="max-sm:gap-0"
          aria-label={question.question}
          value={otherOn ? OTHER : (chosen.picked[0] ?? null)}
          onValueChange={(value) => {
            if (value === OTHER) onOther(true);
            else if (typeof value === "string") onChoose(value);
          }}
        >
          {question.options.map((option, at) => (
            // biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control
            // biome-ignore lint/a11y/useKeyWithClickEvents: Enter on the round mark goes on too
            <label
              key={option.label}
              className={CHOICE_ROW}
              onMouseEnter={() => onHighlight(at)}
              // A click an arrow key or a screen reader makes of a pick has no press in it.
              onClick={(event) => {
                if (event.detail > 0) onPress(option.label);
              }}
            >
              <RadioGroupItem
                className="mt-0.5"
                value={option.label}
                data-row={at}
                data-option={option.label}
                aria-label={option.label}
                onFocus={() => onHighlight(at)}
              />
              <OptionText
                label={option.label}
                description={option.description}
                recommended={question.recommended === at}
              />
            </label>
          ))}
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control */}
          <label className={CHOICE_ROW}>
            <RadioGroupItem className="mt-0.5" value={OTHER} data-row="other" aria-label="Other…" />
            {otherRow}
          </label>
        </RadioGroup>
      )}
      {!lone && goesOnByItself(question) && (
        <p className="text-xs text-t3">Selecting an answer opens the next question.</p>
      )}
      {otherOn && (
        <Textarea
          data-typed
          rows={2}
          aria-label={`Your own answer: ${question.question}`}
          placeholder="Enter your own answer"
          value={chosen.typed ?? ""}
          onChange={(event) => onTyped(event.target.value)}
        />
      )}
      {preview && (
        <section
          aria-label="Preview"
          className="max-h-48 shrink-0 overflow-auto rounded-lg border border-l2 bg-(--code-bg) px-3 py-2 text-xs"
        >
          <Markdown text={preview} />
        </section>
      )}
      {chosen.note !== undefined && (
        <div className="flex items-start gap-2">
          <Textarea
            data-note
            aria-label="Note on your answer"
            placeholder="Note for the agent about your answer"
            className="min-h-16"
            value={chosen.note}
            onChange={(event) => onNote(event.target.value)}
          />
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Remove the note"
            onClick={onRemoveNote}
          >
            <X />
          </Button>
        </div>
      )}
    </>
  );
}

/** What is still unanswered, then each question with its answer; a row opens its question. */
function YourAnswers({
  questions,
  chosen,
  onOpen,
}: {
  readonly questions: AskDialog["questions"];
  readonly chosen: readonly Chosen[];
  readonly onOpen: (index: number) => void;
}): ReactNode {
  const missing = reviewLine(questions, chosen);
  return (
    <>
      {missing !== null && (
        <p className="text-sm">
          <span className="text-warn-ink">{missing.unanswered} unanswered</span>
          <span className="text-t2"> · {missing.words}</span>
        </p>
      )}
      <ul className="flex flex-col divide-y divide-l2">
        {questions.map((question, index) => {
          const current = chosen[index] ?? NOTHING_CHOSEN;
          const note = current.note?.trim();
          return (
            <li key={question.id}>
              <button
                type="button"
                className="flex min-h-9 w-full min-w-0 items-center gap-3 rounded-sm text-left text-sm outline-none hover:bg-l2 focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11 tablet:min-h-11"
                title={question.question}
                onClick={() => onOpen(index)}
              >
                <span className="min-w-0 flex-1 wrap-anywhere text-t3">
                  {questionName(question, index)}
                </span>
                <span
                  className={cn(
                    "max-w-[65%] text-right wrap-anywhere",
                    isAnswered(current) ? "text-t1" : "text-t3",
                  )}
                >
                  {answerSummary(current)}
                  {note && <span className="text-t3"> · note: {note}</span>}
                </span>
                <ChevronRight aria-hidden className="size-4 shrink-0 text-t3" />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** An answer's label with its description, and omp's Recommended mark. */
export function OptionText({
  label,
  description,
  recommended,
}: {
  readonly label: string;
  readonly description: string | undefined;
  readonly recommended: boolean;
}): ReactNode {
  const named = useThreadsNamed();
  return (
    <span className="flex min-w-0 flex-col">
      <span className="wrap-anywhere text-t1">
        {named(label)}
        {recommended && (
          <span className="ml-2 rounded-sm bg-l2 px-1.5 py-0.5 text-[11px] text-accent-ink">
            Recommended
          </span>
        )}
      </span>
      {description !== undefined && (
        <span className="wrap-anywhere text-xs text-t3">{named(description)}</span>
      )}
    </span>
  );
}
