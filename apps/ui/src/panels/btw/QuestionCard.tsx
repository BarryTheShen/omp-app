import type { QuestionAnswer, QuestionRecord } from "@omp-app/contracts/chat-host";
import { type KeyboardEvent, type ReactNode, useId, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { OptionText } from "../../chat/QuestionsDialog";
import { Clamped } from "../../questions/Clamped";
import { Markdown } from "../../vendor/collab-web/components/transcript/Markdown";
import { type Draft, isOtherLabel, withChoice, withOther } from "../workbench/keptForms";

/** The radio value of Other…: no choice can have it, as the host refuses empty labels. */
const OTHER = "\u0000other";

/** A choice's row, all of it its target: on a phone 44 px for one line, the mark beside its first line. */
const CHOICE_ROW = "flex items-start gap-2.5 max-sm:py-[13px]";

/** A question's name: its header, else its text. */
const nameOf = (record: QuestionRecord): string => record.header ?? record.question;

/** Where a question's answer starts: its waiting answer, else the recommended choice already picked. */
export function draftOf(record: QuestionRecord, held: QuestionAnswer | null): Draft {
  const written = record.options.length === 0 ? "" : undefined;
  if (held !== null)
    return {
      picked: held.skipped ? [] : held.picked,
      typed: held.typed ?? written,
      note: held.note,
      skipped: held.skipped,
    };
  const recommended =
    record.recommended === undefined ? undefined : record.options[record.recommended]?.label;
  return {
    picked: recommended === undefined ? [] : [recommended],
    typed: written,
    note: undefined,
    skipped: false,
  };
}

/** A question has what its card needs: a choice, a written answer, or a skip. */
export const decided = (draft: Draft): boolean =>
  draft.skipped || draft.picked.length > 0 || (draft.typed ?? "").trim() !== "";

/**
 * One question of a card: its header and Skip, the agent's context, the question it leads to, then the answer: choices
 * with Other…, or a box to write in; and a note. A skipped question shows only that it is skipped, with Answer to take it back. In
 * the panel (`onReadAll`), a question longer than about 12 lines, or one with a table, shows its start and Read all.
 */
export function QuestionFields({
  record,
  draft,
  mark,
  ahead,
  onChange,
  onEnter,
  onReadAll,
}: {
  readonly record: QuestionRecord;
  readonly draft: Draft;
  /** What stands after its header: what it needs of you (`TypeMark`). */
  readonly mark?: ReactNode;
  /** What stands under the question: that it goes ahead by itself (`GoesAhead`). */
  readonly ahead?: ReactNode;
  readonly onChange: (draft: Draft) => void;
  readonly onEnter: (event: KeyboardEvent<HTMLElement>) => void;
  readonly onReadAll?: () => void;
}): ReactNode {
  const writtenId = useId();
  const choices = record.options.length > 0;
  const { picked, typed, note, skipped } = draft;
  const otherOn = typed !== undefined;
  /** What Other… held last: turned off by a choice pressed by mistake, it comes back with its words. */
  const words = useRef("");
  /** The field a press opens. One that is there as the card opens takes no focus. */
  const opening = useRef<"typed" | "note" | null>(null);
  const opened = (which: "typed" | "note") => (field: HTMLTextAreaElement | null) => {
    if (field === null || opening.current !== which) return;
    opening.current = null;
    // The arrow keys go on among the choices.
    if (!document.activeElement?.matches("[role=radio]:focus-visible"))
      field.focus({ preventScroll: true });
    field.scrollIntoView({ block: "nearest" });
  };
  const open = (which: "typed" | "note", next: Draft): void => {
    opening.current = which;
    onChange(next);
  };
  if (choices && typed !== undefined) words.current = typed;
  const clamp = onReadAll !== undefined;
  const otherRow = (
    <span className="flex min-w-0 flex-col">
      <span className="text-t1">Other…</span>
      <span className="text-xs text-t3">Write your own answer</span>
    </span>
  );
  return (
    <section
      data-id={record.id}
      aria-label={`Question: ${nameOf(record)}`}
      className="flex flex-col gap-2.5 border-l2 border-t pt-2.5 first-of-type:border-t-0 first-of-type:pt-0"
    >
      <div className="flex items-center gap-2">
        {record.header !== undefined && (
          <span className="rounded-sm bg-l2 px-1.5 py-0.5 text-xs text-accent-ink">
            {record.header}
          </span>
        )}
        {mark}
        <span className="flex-1" />
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={skipped}
          onClick={() => onChange({ ...draft, skipped: !skipped })}
        >
          {skipped ? "Answer" : "Skip"}
        </Button>
      </div>
      {!skipped && record.context !== undefined && (
        <section
          aria-label="Context"
          className="rounded-lg border border-l2 bg-l1 px-3 py-2 text-xs text-t2"
        >
          <Markdown text={record.context} />
        </section>
      )}
      <Clamped
        clamp={clamp}
        onReadAll={onReadAll ?? (() => undefined)}
        className={skipped ? "text-t3" : "text-t1"}
      >
        <Markdown text={record.question} />
      </Clamped>
      {!skipped && ahead}
      {skipped ? (
        <p className="text-xs text-t3">Skipped: nothing goes to omp for it.</p>
      ) : (
        <>
          {!choices ? (
            <div className="flex flex-col gap-1">
              <label htmlFor={writtenId} className="text-xs font-medium text-t2">
                Your answer
              </label>
              <Textarea
                id={writtenId}
                rows={2}
                className="max-h-[40dvh] resize-none"
                value={typed ?? ""}
                placeholder="Write your answer"
                onChange={(event) => onChange({ ...draft, typed: event.target.value })}
                onKeyDown={onEnter}
              />
            </div>
          ) : record.multi ? (
            <fieldset
              className="flex min-w-0 flex-col gap-2 max-sm:gap-0"
              aria-label={record.question}
            >
              {record.options.map((option, at) =>
                isOtherLabel(option.label) ? null : (
                  // biome-ignore lint/a11y/noLabelWithoutControl: the tick box inside is the control
                  <label key={option.label} className={CHOICE_ROW}>
                    <Checkbox
                      className="mt-0.5"
                      aria-label={option.label}
                      checked={picked.includes(option.label)}
                      onCheckedChange={() => onChange(withChoice(draft, option.label, true))}
                    />
                    <OptionText
                      label={option.label}
                      description={option.description}
                      recommended={record.recommended === at}
                    />
                  </label>
                ),
              )}
              {/* biome-ignore lint/a11y/noLabelWithoutControl: the tick box inside is the control */}
              <label className={CHOICE_ROW}>
                <Checkbox
                  className="mt-0.5"
                  aria-label="Other…"
                  checked={otherOn}
                  onCheckedChange={(checked) =>
                    checked === true
                      ? open("typed", withOther(draft, words.current, true))
                      : onChange(withOther(draft, undefined, true))
                  }
                />
                {otherRow}
              </label>
            </fieldset>
          ) : (
            <RadioGroup
              className="max-sm:gap-0"
              aria-label={record.question}
              value={otherOn ? OTHER : (picked[0] ?? null)}
              onValueChange={(value) => {
                if (value === OTHER) open("typed", withOther(draft, words.current, false));
                else if (typeof value === "string") onChange(withChoice(draft, value, false));
              }}
            >
              {record.options.map((option, at) =>
                isOtherLabel(option.label) ? null : (
                  // biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control
                  <label key={option.label} className={CHOICE_ROW}>
                    <RadioGroupItem
                      className="mt-0.5"
                      value={option.label}
                      aria-label={option.label}
                    />
                    <OptionText
                      label={option.label}
                      description={option.description}
                      recommended={record.recommended === at}
                    />
                  </label>
                ),
              )}
              {/* biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control */}
              <label className={CHOICE_ROW}>
                <RadioGroupItem className="mt-0.5" value={OTHER} aria-label="Other…" />
                {otherRow}
              </label>
            </RadioGroup>
          )}
          {choices && otherOn && (
            // Several lines, as the written answer above: Enter moves on, Shift+Enter starts a line, Ctrl+Enter sends.
            <Textarea
              ref={opened("typed")}
              aria-label={`Your own answer: ${record.question}`}
              rows={2}
              // Scrolled to, it shows with what stands under it: a note and the button that sends.
              className="scroll-mb-20 max-h-[40dvh] resize-none"
              placeholder="Write your own answer"
              value={typed ?? ""}
              onChange={(event) => onChange({ ...draft, typed: event.target.value })}
              onKeyDown={onEnter}
            />
          )}
          {note === undefined ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="self-start"
              onClick={() => open("note", { ...draft, note: "" })}
            >
              Add a note
            </Button>
          ) : (
            <Textarea
              ref={opened("note")}
              aria-label="Note on your answer"
              placeholder="A note omp gets with your answer"
              className="scroll-mb-12 max-h-[40dvh] min-h-16 resize-none"
              value={note}
              onChange={(event) => onChange({ ...draft, note: event.target.value })}
            />
          )}
        </>
      )}
    </section>
  );
}
