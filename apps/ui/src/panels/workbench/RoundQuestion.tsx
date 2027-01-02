/**
 * One question of a round (`QuestionRound.tsx`): whose it is, the question, why it is asked, and its answers as wide
 * cards. A click marks an answer, and Next gives what is marked. Words (Other…, a question without choices, a note) are
 * written in a field under them. The keys 1 to 9 mark as a click does; Enter is Next.
 */
import type { AppClient } from "@omp-app/client";
import { asSentence, type WorkThreadQuestionType } from "@omp-app/contracts";
import { cn } from "cn";
import { ChevronRight, Circle, CircleCheck } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { isImeEnter } from "../../keys/ime";
import { usePhone } from "../../phone";
import { Markdown } from "../../vendor/collab-web/components/transcript/Markdown";
import { useThreadsNamed } from "../../vendor/collab-web/components/transcript/threadNames";
import { onScreenKeyboard } from "../../viewport";
import { GoesAhead } from "./GoesAhead";
import { isOtherLabel, withChoice, withOther } from "./keptForms";
import { waitForMe } from "./questionClocks";
import {
  answerOf,
  EMPTY_DRAFT,
  type Reminder,
  type Round,
  reminderDays,
  reminders,
  type ThreadItem,
} from "./round";
import type { RoundRun } from "./roundRun";
import { TypeMark } from "./TypeMark";

/** A question that just came takes no press yet: the second of a double click was meant for the one before. */
const SETTLES_MS = 300;
/** The lines of the reason before More. */
const REASON_LINES = 10;

const failureText = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

export function RoundQuestion({
  client,
  run,
  round,
  item,
  oneChat,
  slides,
  toDo,
  onOpenThread,
}: {
  readonly client: AppClient;
  readonly run: RoundRun;
  readonly round: Round;
  readonly item: ThreadItem;
  /** The round asks one chat's questions, so its name says nothing. */
  readonly oneChat: boolean;
  /** It takes another's place, and comes in from its side. */
  readonly slides: boolean;
  /** The round asks what the person has to do themselves. */
  readonly toDo: boolean;
  readonly onOpenThread: () => void;
}): ReactNode {
  const { thread, ask, question, chatTitle, title, words } = item.asked;
  const draft = round.drafts[item.key] ?? EMPTY_DRAFT;
  const refused = round.refused?.key === item.key ? round.refused.reason : null;
  const { multi } = question;
  const phone = usePhone();
  const [problem, setProblem] = useState<string | null>(null);
  const [shownAt] = useState(Date.now);
  const [way] = useState(() => (slides ? round.way : null));
  /** The second press of a double one does nothing. */
  const settled = (act: () => void) => (): void => {
    if (Date.now() - shownAt >= SETTLES_MS) act();
  };

  const writing = question.options.length === 0 || draft.typed !== undefined;
  const noting = draft.note !== undefined && !writing;
  const field = useRef<HTMLTextAreaElement>(null);
  const section = useRef<HTMLElement>(null);
  /** The field takes the caret as it opens by a press, and at once where a keyboard is not a part of the screen. */
  const [writesAtOnce] = useState(() => writing && !matchMedia("(pointer: coarse)").matches);
  const focuses = useRef(false);
  useEffect(() => {
    if (!writesAtOnce) section.current?.focus({ preventScroll: true });
  }, [writesAtOnce]);
  useEffect(() => {
    if (!(writing || noting) || !(focuses.current || writesAtOnce)) return;
    focuses.current = false;
    field.current?.focus({ preventScroll: true });
  }, [writing, noting, writesAtOnce]);

  /** What Other… held when an answer took its place: marked by mistake, the words are there again. */
  const wrote = useRef("");
  if (draft.typed !== undefined) wrote.current = draft.typed;
  const pick = (label: string): void => run.change(withChoice(draft, label, multi));
  const other = (): void => {
    // The one answer to give stays on when it is pressed again; its field is the thing to go to.
    if (draft.typed !== undefined && !multi) {
      field.current?.focus();
      return;
    }
    focuses.current = draft.typed === undefined;
    run.change(withOther(draft, draft.typed === undefined ? wrote.current : undefined, multi));
  };
  const addNote = (): void => {
    focuses.current = true;
    run.change({ ...draft, note: "" });
  };
  const options = question.options.filter(({ label }) => !isOtherLabel(label));
  const recommended =
    question.recommended === undefined ? undefined : question.options[question.recommended]?.label;
  /** The answers in the order of their keys, Other… the last. */
  const presses = [
    ...options.map(
      ({ label }) =>
        () =>
          pick(label),
    ),
    other,
  ];

  const answer = answerOf(draft);
  const goOn = settled(() => {
    if (answer !== null) run.answer(answer);
  });
  const onKey = (event: KeyboardEvent<HTMLElement>): void => {
    const from = event.target;
    // A menu's keys come through here too; a field's are its own.
    if (!(from instanceof Element) || !event.currentTarget.contains(from)) return;
    if (from instanceof HTMLTextAreaElement || from instanceof HTMLInputElement) return;
    if (event.ctrlKey || event.metaKey || event.altKey || question.options.length === 0) return;
    if (event.key === "Enter") {
      if (event.repeat) {
        event.preventDefault();
        return;
      }
      // On an answer not marked yet, and on any other button, it presses that.
      const button = from.closest("button");
      if (button !== null && button.getAttribute("aria-pressed") !== "true") return;
      event.preventDefault();
      goOn();
      return;
    }
    const press = /^[1-9]$/.test(event.key) ? presses[Number(event.key) - 1] : undefined;
    if (press === undefined) return;
    event.preventDefault();
    // Left on the answer clicked before, the focus would have Enter press that one.
    section.current?.focus({ preventScroll: true });
    settled(press)();
  };
  /** Enter goes on, as it sends in a message box; where the keyboard is on the screen it starts a line. */
  const onFieldKey = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== "Enter" || event.shiftKey || event.altKey || isImeEnter(event)) return;
    if (!(event.ctrlKey || event.metaKey) && (phone || onScreenKeyboard())) return;
    event.preventDefault();
    if (!event.repeat) goOn();
  };
  const move = (type: WorkThreadQuestionType): void => {
    setProblem(null);
    run
      .move(type, toDo === (type === "do"))
      .catch((failure: unknown) =>
        setProblem(`Could not change the question. ${asSentence(failureText(failure))}`),
      );
  };

  const reason = question.context?.trim() || words?.trim() || null;
  const from = oneChat || chatTitle === null ? title : `${chatTitle} · ${title}`;
  const last = round.left.length < 2;
  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-label={`Question: ${question.header ?? question.question}`}
      {...(writesAtOnce ? {} : { "data-round-focus": "" })}
      onKeyDown={onKey}
      className="flex min-h-0 flex-1 flex-col outline-none"
    >
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 pb-5 max-sm:px-4",
          way !== null && "duration-200 animate-in fade-in-0",
          way === "on" && "slide-in-from-right-8",
          way === "back" && "slide-in-from-left-8",
        )}
      >
        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            aria-label={`Open the thread ${title}`}
            onClick={onOpenThread}
            className="flex min-w-0 items-center gap-1 rounded-sm text-[0.8125rem] text-t3 outline-none hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11 tablet:min-h-11"
          >
            <span className="truncate">{from}</span>
            <ChevronRight aria-hidden className="size-3.5 shrink-0" />
          </button>
          <span className="flex-1" />
          {item.type !== null && <TypeMark type={item.type} onPick={move} />}
        </div>
        {(refused !== null || problem !== null) && (
          <p role="alert" className="shrink-0 text-sm text-bad-ink">
            {problem ?? `Could not send the answer. ${asSentence(refused ?? "")}`}
          </p>
        )}
        <div className="shrink-0 text-lg leading-snug font-medium text-t1">
          <Markdown text={question.question} />
        </div>
        {item.clock !== null && (
          <GoesAhead
            clock={item.clock}
            onWait={() => {
              setProblem(null);
              waitForMe(client, { thread, ask, question: question.id }).catch((failure: unknown) =>
                setProblem(`Could not change the question. ${asSentence(failureText(failure))}`),
              );
            }}
          />
        )}
        {reason !== null && <Reason text={reason} />}
        {question.options.length > 0 && (
          <fieldset
            aria-label={question.question}
            className="flex min-w-0 shrink-0 flex-col gap-2 pt-1"
          >
            {options.map(({ label, description }, at) => (
              <Choice
                key={label}
                label={label}
                description={description}
                recommended={label === recommended}
                multi={multi}
                on={draft.picked.includes(label)}
                at={at + 1}
                onPress={settled(() => pick(label))}
              />
            ))}
            <Choice
              label="Other…"
              multi={multi}
              on={draft.typed !== undefined}
              quiet
              at={presses.length}
              onPress={settled(other)}
            />
          </fieldset>
        )}
        {writing || noting ? (
          <Textarea
            ref={field}
            {...(writesAtOnce ? { "data-round-focus": "" } : {})}
            aria-label={noting ? "Your note" : "Your answer"}
            placeholder={noting ? "Add a note to your answer…" : "Enter your answer…"}
            rows={3}
            className="max-h-[40dvh] shrink-0 resize-none"
            value={(noting ? draft.note : draft.typed) ?? ""}
            onChange={({ target }) =>
              run.change(
                noting ? { ...draft, note: target.value } : withOther(draft, target.value, multi),
              )
            }
            onKeyDown={onFieldKey}
          />
        ) : (
          <Button
            variant="ghost"
            className="self-start text-t2 max-sm:h-11 tablet:h-11"
            onClick={addNote}
          >
            Add note
          </Button>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1 border-t border-l2 px-3 py-2">
        {!last && <FootKey label="Ask at the end" onPress={settled(() => run.toTheEnd())} />}
        <RemindMe onPick={(until) => run.putAway(until)} />
        <FootKey label="Skip" onPress={settled(() => run.skip())} />
        <span className="flex-1" />
        <Button disabled={answer === null} className="px-5 max-sm:h-11 tablet:h-11" onClick={goOn}>
          {last ? "Send" : "Next"}
        </Button>
      </div>
    </section>
  );
}

function FootKey({
  label,
  onPress,
}: {
  readonly label: string;
  readonly onPress: () => void;
}): ReactNode {
  return (
    <Button variant="ghost" className="text-t2 max-sm:h-11 tablet:h-11" onClick={onPress}>
      {label}
    </Button>
  );
}

/** Until when a question is put away: a few times, and the next 14 days. */
function RemindMe({ onPick }: { readonly onPick: (until: number) => void }): ReactNode {
  const [now, setNow] = useState(Date.now);
  const row = ({ label, when, until }: Reminder): ReactNode => (
    <DropdownMenuItem
      key={until}
      className="justify-between gap-6 max-sm:min-h-11"
      onClick={() => onPick(until)}
    >
      {label}
      <span className="text-xs text-t3 tabular-nums">{when}</span>
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) setNow(Date.now());
      }}
    >
      <DropdownMenuTrigger
        render={<Button variant="ghost" className="text-t2 max-sm:h-11 tablet:h-11" />}
      >
        Remind me
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Ask me again</DropdownMenuLabel>
          {reminders(now).map(row)}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className="max-sm:min-h-11">Another day</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-56">
            {reminderDays(now).map(row)}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Why it is asked: its first lines, and the rest at a press. */
function Reason({ text }: { readonly text: string }): ReactNode {
  const words = useRef<HTMLDivElement>(null);
  const [whole, setWhole] = useState(false);
  /** How tall its first lines are, when it is longer than them by more than a line. */
  const [cut, setCut] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = words.current;
    if (element === null || whole) return;
    const measure = (): void => {
      const line = Number.parseFloat(getComputedStyle(element).lineHeight);
      const most = Math.round(REASON_LINES * line);
      setCut(element.offsetHeight > most + line ? most : null);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, [whole]);
  const shown = whole ? null : cut;
  return (
    <section
      aria-label="Reason for the question"
      className="flex shrink-0 flex-col rounded-lg border border-l2 bg-l1 px-3.5 py-2.5 text-sm text-t2"
    >
      <div
        className={cn(
          shown !== null &&
            "overflow-hidden [mask-image:linear-gradient(to_bottom,black_70%,transparent)]",
        )}
        style={shown === null ? undefined : { maxHeight: shown }}
      >
        <div ref={words}>
          <Markdown text={text} />
        </div>
      </div>
      {shown !== null && (
        <Button
          variant="link"
          className="self-start px-0 max-sm:h-11"
          onClick={() => setWhole(true)}
        >
          More
        </Button>
      )}
    </section>
  );
}

function Choice({
  label,
  description,
  recommended = false,
  multi,
  on,
  quiet = false,
  at,
  onPress,
}: {
  readonly label: string;
  readonly description?: string | undefined;
  readonly recommended?: boolean;
  readonly multi: boolean;
  readonly on: boolean;
  /** Other…: not one of the asker's answers. */
  readonly quiet?: boolean;
  /** Its number, which its key has. */
  readonly at: number;
  readonly onPress: () => void;
}): ReactNode {
  const named = useThreadsNamed();
  const says = named(description?.trim() ?? "");
  const words = named(label);
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={recommended ? `${words}, recommended` : words}
      {...(says === "" ? {} : { "aria-description": says })}
      onClick={onPress}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-14 tablet:min-h-14",
        on
          ? "border-accent-ink bg-accent-ink/12"
          : cn("border-l2 hover:border-l3 hover:bg-l2", !quiet && "bg-l1"),
      )}
    >
      {at <= 9 && (
        <kbd className="grid size-5 shrink-0 place-items-center rounded-sm border border-l2 font-mono text-[11px] text-t3 max-sm:hidden tablet:hidden">
          {at}
        </kbd>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn("text-[0.9375rem] wrap-anywhere", quiet ? "text-t2" : "text-t1")}>
          {words}
          {recommended && (
            <span className="ml-2 rounded-sm bg-l2 px-1.5 py-0.5 text-[11px] text-accent-ink">
              Recommended
            </span>
          )}
        </span>
        {says !== "" && <span className="text-[0.8125rem] wrap-anywhere text-t3">{says}</span>}
      </span>
      {/* What is marked has its tick; an empty ring says that several can be. */}
      {on ? (
        <CircleCheck aria-hidden className="size-5 shrink-0 text-accent-ink" />
      ) : (
        multi && !quiet && <Circle aria-hidden className="size-5 shrink-0 text-t3" />
      )}
    </button>
  );
}
