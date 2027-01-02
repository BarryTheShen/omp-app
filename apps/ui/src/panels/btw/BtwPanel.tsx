import { asSentence } from "@omp-app/contracts";
import { ArrowUp, X } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type BtwRecord, type BtwTurn, copyText, latestTurn, turnsOf } from "../../btw/btw";
import type { ChatController } from "../../chat/controller";
import { writeClipboard } from "../../clipboard";
import { begun, moment } from "../../clock";
import { isImeEnter } from "../../keys/ime";
import { useTyped } from "../../standing/typed";
import { readFromHere, useStillText } from "../../stillText";
import { Markdown } from "../../vendor/collab-web/components/transcript/Markdown";
import { useThreadsNamed } from "../../vendor/collab-web/components/transcript/threadNames";

const failureText = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

const isRunning = (record: BtwRecord): boolean => latestTurn(record).status === "running";

/** A status worth naming next to an answer, in omp's words; an answered question needs none. */
function Status({ status }: { readonly status: BtwTurn["status"] }): ReactNode {
  switch (status) {
    case "running":
      return (
        <span className="inline-flex items-center gap-1 text-accent-ink">
          <span aria-hidden className="size-1.5 rounded-full bg-current" />
          Answering
        </span>
      );
    case "cancelled":
      return <span className="text-warn-ink">Canceled</span>;
    case "error":
      return <span className="text-bad-ink">Failed</span>;
    case "interrupted":
      return <span className="text-warn-ink">Interrupted</span>;
    case "complete":
      return null;
  }
}

/** A question as a row's label: its `code` in the monospace face, without the backticks, as omp shows it. */
function QuestionLabel({ text }: { readonly text: string }): ReactNode {
  const named = useThreadsNamed();
  return text.split(/`([^`]+)`/).map((part, index) => {
    if (part === "") return null;
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed text, in their order
    if (index % 2 === 0) return <span key={index}>{named(part)}</span>;
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed text, in their order
      <code key={index} className="font-mono text-[0.95em]">
        {part}
      </code>
    );
  });
}

/** One of the two things the field can ask. */
function TabChoice({
  on,
  onPress,
  children,
}: {
  readonly on: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <button
      type="button"
      aria-pressed={on}
      className="rounded-md px-2 py-1 text-xs text-t3 outline-none hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-l2 aria-pressed:text-t1 max-sm:min-h-11 max-sm:px-3 tablet:min-h-11 tablet:px-3"
      onClick={onPress}
    >
      {children}
    </button>
  );
}

/** A button that names its key in its tooltip, as omp's history does. */
function KeyButton({
  label,
  keyName,
  ariaKeys,
  onClick,
}: {
  readonly label: string;
  /** The key as the tooltip says it: "X", "C". */
  readonly keyName: string;
  /** The key for `aria-keyshortcuts`: "x", "c". */
  readonly ariaKeys: string;
  readonly onClick: () => void;
}): ReactNode {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-keyshortcuts={ariaKeys}
            onClick={onClick}
          />
        }
      >
        {label}
      </TooltipTrigger>
      <TooltipContent>
        {label} ({keyName})
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * One question of a topic and its answer. The question sits on a card, as your messages do in the chat, under a line
 * that says when you asked it; the answer follows it as plain text, as omp's replies do.
 */
function Turn({ turn, index }: { readonly turn: BtwTurn; readonly index: number }): ReactNode {
  const answered = turn.answer.trim() !== "";
  return (
    <article className="flex flex-col gap-1.5" aria-label={index === 0 ? "Question" : "Follow-up"}>
      <p className="flex items-center gap-1.5 text-xs text-t3">
        <span>
          {index === 0 ? begun(moment(turn.createdAt)) : `Follow-up · ${moment(turn.createdAt)}`}
        </span>
        {turn.status !== "complete" && (
          <>
            <span aria-hidden>·</span>
            <Status status={turn.status} />
          </>
        )}
      </p>
      <section
        aria-label="Your question"
        className="max-w-full self-start rounded-xl border border-border bg-card px-3.5 py-2 text-t1"
      >
        <Markdown text={turn.question} />
      </section>
      <section aria-label="Answer" className="flex flex-col gap-1.5 pt-1">
        {/* A failed turn with no text says only why it failed. */}
        {(answered || turn.error === undefined) &&
          (answered ? (
            <Markdown text={turn.answer} streaming={turn.status === "running"} />
          ) : (
            <p className="text-t3">{turn.status === "running" ? "Thinking…" : "No answer text."}</p>
          ))}
        {turn.error !== undefined && <p className="text-bad-ink">{turn.error}</p>}
        {turn.status === "interrupted" && <p className="text-t3">Not resumed in this view.</p>}
      </section>
    </article>
  );
}

/**
 * The Side questions panel, beside the chat it belongs to: the side questions asked with omp's `/btw`
 * (its BTW history). What stops the chat until you answer, and questions asked in threads, are in its Workbench.
 */
export function BtwPanel({ chat }: { readonly chat: ChatController | null }): ReactNode {
  if (chat === null)
    return <p className="px-4 py-3 text-[0.8125rem] text-t3">Open a chat to see its questions.</p>;
  return <SideQuestions key={chat.threadId ?? "new"} controller={chat} />;
}

function SideQuestions({ controller }: { readonly controller: ChatController }): ReactNode {
  // Read as a yes or no, so the pieces of a side answer do not redraw the panel.
  const sideWanted = useSyncExternalStore(
    controller.btw.subscribe,
    () => controller.btw.getSnapshot().wanted,
  );
  // `/btw` (a side question asked, or the history opened) asked for the panel: it shows, so the ask is met.
  useEffect(() => {
    if (sideWanted) controller.btw.revealed();
  }, [sideWanted, controller]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <BtwHistory controller={controller} />
    </div>
  );
}

/** A tab of a panel's tab row (Workbench's filters); on a phone 44 px tall, a finger's target, as the app's other tabs. */
export function TabButton({
  selected,
  onClick,
  children,
}: {
  readonly selected: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onClick}
      className={`flex shrink-0 items-center rounded-md px-2.5 py-1 text-[0.8125rem] whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11 max-sm:px-3 ${
        selected ? "bg-l2 text-t1" : "text-t3 hover:bg-l1 hover:text-t1"
      }`}
    >
      {children}
    </button>
  );
}

function BtwHistory({ controller }: { readonly controller: ChatController }): ReactNode {
  const { records, selected, session, waiting } = useSyncExternalStore(
    controller.btw.subscribe,
    controller.btw.getSnapshot,
  );
  const [problem, setProblem] = useState<string | null>(null);
  /** Kept while another panel or another chat is shown. */
  const [typed, setDraft] = useTyped<string>(`side-question:${controller.threadId ?? "new"}`);
  const draft = typed ?? "";
  /** The field asks something new, although the topic it could go on in was chosen. */
  const [fresh, setFresh] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLElement>(null);
  useStillText(threadRef);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  /** Whether the thread follows its newest text: until the reader scrolls up. */
  const following = useRef(true);

  // While this is drawn, the chat's side questions are on screen: an answer of the chat's ends without a word.
  useEffect(() => {
    controller.btw.setShown(true);
    return () => controller.btw.setShown(false);
  }, [controller]);

  // omp's history is read each time it is shown (omp's terminal may have asked some), and for a new session.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a move to another session reads that session's side questions
  useEffect(() => {
    let alive = true;
    setProblem(null);
    controller
      .loadBtw()
      .catch(
        (failure: unknown) =>
          alive &&
          setProblem(`Could not load the side questions. ${asSentence(failureText(failure))}`),
      );
    return () => {
      alive = false;
    };
  }, [session, controller]);

  const current = records?.find((record) => record.id === selected) ?? records?.[0];
  const currentId = current?.id;
  // Where the words go: on in the topic that was just asked or chosen, else a topic of its own.
  const topic = fresh || current === undefined || selected !== currentId ? undefined : currentId;
  const copyable = current !== undefined && copyText(current) !== undefined;
  const copied = copiedId !== null && copiedId === currentId;
  const turns = current === undefined ? [] : turnsOf(current);
  const answered = turns.reduce((length, turn) => length + turn.answer.length + 1, 0);

  // A topic that comes forward is gone on in.
  // biome-ignore lint/correctness/useExhaustiveDependencies: at each topic that comes forward
  useEffect(() => setFresh(false), [selected, controller]);

  // A topic opens at its newest turn, and the thread follows the answer as it comes until the reader scrolls up.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when another topic is picked
  useEffect(() => {
    following.current = true;
  }, [currentId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the topic's text grows
  useEffect(() => {
    const thread = threadRef.current;
    if (thread === null || !following.current) return;
    thread.scrollTop = thread.scrollHeight;
    readFromHere(thread);
  }, [currentId, answered]);

  const stop = (): void => {
    if (current === undefined) return;
    controller
      .cancelBtw(current.id)
      .catch((failure: unknown) =>
        setProblem(`Could not stop the answer. ${asSentence(failureText(failure))}`),
      );
  };

  const copy = (): void => {
    if (current === undefined) return;
    const text = copyText(current);
    if (text === undefined) return;
    const id = current.id;
    writeClipboard(text)
      .then(() => setCopiedId(id))
      .catch((failure: unknown) =>
        setProblem(`Could not copy the answer. ${asSentence(failureText(failure))}`),
      );
  };

  const ask = (): void => {
    const question = draft.trim();
    if (question === "") return;
    setDraft(null);
    following.current = true;
    controller.btw.askLater(controller.sendBtw, question, topic);
  };

  /** Moves the list's pick (arrows, Home, End), and the focus with it. */
  const onListKeys = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (records === null || current === undefined) return;
    const at = records.findIndex((record) => record.id === current.id);
    const to =
      event.key === "ArrowDown"
        ? at + 1
        : event.key === "ArrowUp"
          ? at - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? records.length - 1
              : null;
    if (to === null) return;
    event.preventDefault();
    const next = records[Math.max(0, Math.min(records.length - 1, to))];
    if (next === undefined) return;
    controller.btw.select(next.id);
    requestAnimationFrame(() =>
      listRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(next.id)}"]`)?.focus(),
    );
  };

  /** The history's keys, as omp's: X stops the answer, C copies it, F (or Enter in the list) goes to the field. */
  const onKeys = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement;
    if (target.closest("textarea, input") !== null) return;
    const key = event.key.toLowerCase();
    if (key === "x" && current !== undefined && isRunning(current)) {
      event.preventDefault();
      stop();
    } else if (key === "c" && copyable) {
      event.preventDefault();
      copy();
    } else if (
      current !== undefined &&
      (key === "f" || (event.key === "Enter" && target.getAttribute("role") === "option"))
    ) {
      event.preventDefault();
      goOnIn(current.id);
    }
  };

  const goOnIn = (id: string): void => {
    controller.btw.select(id);
    setFresh(false);
    fieldRef.current?.focus();
  };

  const empty = records !== null && records.length === 0;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the history's keys (X, C, F) act anywhere inside it, as omp's
    <div data-tour="btw-panel" onKeyDown={onKeys} className="flex h-full min-h-0 flex-col">
      {records === null ? (
        <p className="px-4 py-3 text-[0.8125rem] text-t3">
          {problem === null ? "Loading the side questions…" : problem}
        </p>
      ) : empty ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 py-6">
          <p className="font-medium text-t1">No side questions yet</p>
          <p className="text-[0.8125rem] text-t3">
            Ask about this chat here. The answer stays out of the main conversation.
          </p>
        </div>
      ) : (
        <>
          <div
            ref={listRef}
            role="listbox"
            aria-label="Side questions"
            onKeyDown={onListKeys}
            className="max-h-[38%] shrink-0 overflow-y-auto border-b border-l2 p-1.5"
          >
            {records.map((record) => {
              const picked = record.id === currentId;
              const followUps = record.followUps?.length ?? 0;
              return (
                <div
                  key={record.id}
                  data-id={record.id}
                  role="option"
                  aria-selected={picked}
                  tabIndex={picked ? 0 : -1}
                  onClick={() => controller.btw.select(record.id)}
                  onKeyDown={(event) => {
                    if (event.key === " ") {
                      event.preventDefault();
                      controller.btw.select(record.id);
                    }
                  }}
                  className={`flex cursor-pointer flex-col gap-0.5 rounded-md px-2.5 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    picked ? "bg-l2" : "hover:bg-l1"
                  }`}
                >
                  <span className="line-clamp-2 text-[0.8125rem] text-t1">
                    <QuestionLabel text={record.question} />
                  </span>
                  <span
                    className={`flex items-center gap-1.5 text-xs ${picked ? "text-t1" : "text-t3"}`}
                  >
                    <span className="tabular-nums">{begun(moment(record.createdAt))}</span>
                    {followUps > 0 && (
                      <span>
                        · {followUps} follow-up{followUps === 1 ? "" : "s"}
                      </span>
                    )}
                    <span className="ml-auto">
                      <Status status={latestTurn(record).status} />
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
          <section
            ref={threadRef}
            aria-label="Side question"
            onScroll={(event) => {
              const thread = event.currentTarget;
              following.current = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 48;
            }}
            className="tr-root flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-3 text-[0.8125rem]"
          >
            {turns.map((turn, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a topic's turns only grow at the end
              <Turn key={index} turn={turn} index={index} />
            ))}
            {(copyable || (current !== undefined && isRunning(current))) && (
              <div className="flex flex-wrap items-center gap-2">
                {current !== undefined && isRunning(current) && (
                  <KeyButton label="Stop answer" keyName="X" ariaKeys="x" onClick={stop} />
                )}
                {copyable && (
                  <KeyButton
                    label={copied ? "Copy again" : "Copy answer"}
                    keyName="C"
                    ariaKeys="c"
                    onClick={copy}
                  />
                )}
                {copyable && copied && <span className="text-xs text-ok-ink">✓ Copied</span>}
              </div>
            )}
          </section>
        </>
      )}
      {records !== null && problem !== null && (
        <p role="alert" className="border-t border-l2 px-4 py-2 text-xs text-bad-ink">
          {problem}
        </p>
      )}
      {records !== null && (
        <footer className="flex shrink-0 flex-col gap-2 border-t border-l2 px-3 py-2.5">
          {waiting.map(({ key, question, state, problem: why }) => (
            <div key={key} className="flex items-start gap-2 text-xs">
              <p className="min-w-0 flex-1 wrap-anywhere text-t2">
                {question}
                {state === "failed" ? (
                  <span role="alert" className="block text-bad-ink">
                    Could not ask the question. {asSentence(why ?? "")}
                  </span>
                ) : (
                  <span className="block text-t3">
                    {state === "sent" ? "Asking…" : "Asked when the answer before it ends."}
                  </span>
                )}
              </p>
              {state === "failed" && (
                <Button size="xs" variant="outline" onClick={() => controller.btw.askAgain(key)}>
                  Ask again
                </Button>
              )}
              {state !== "sent" && (
                <Button
                  size="icon-xs"
                  variant="ghost"
                  className="text-t3 tablet:size-11 max-sm:size-11"
                  aria-label="Remove the question"
                  onClick={() => controller.btw.forget(key)}
                >
                  <X />
                </Button>
              )}
            </div>
          ))}
          {current !== undefined && (
            <fieldset className="flex gap-1" aria-label="What you ask">
              <TabChoice on={topic !== undefined} onPress={() => goOnIn(current.id)}>
                Follow-up
              </TabChoice>
              <TabChoice
                on={topic === undefined}
                onPress={() => {
                  setFresh(true);
                  fieldRef.current?.focus();
                }}
              >
                New question
              </TabChoice>
            </fieldset>
          )}
          <div className="flex items-end gap-2">
            <Textarea
              ref={fieldRef}
              rows={1}
              className="max-h-40 min-h-9 flex-1 max-sm:min-h-11 tablet:min-h-11"
              aria-label={topic === undefined ? "Side question" : "Follow-up question"}
              placeholder={topic === undefined ? "Ask a side question" : "Ask about this answer"}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || isImeEnter(event)) return;
                event.preventDefault();
                ask();
              }}
            />
            <Button
              size="icon"
              className="shrink-0 max-sm:size-11 tablet:size-11"
              aria-label="Ask the question"
              title="Ask the question  Enter"
              disabled={draft.trim() === ""}
              onClick={ask}
            >
              <ArrowUp />
            </Button>
          </div>
        </footer>
      )}
    </div>
  );
}
