/**
 * One question at a time, in a window over the app: what every chat asks, or what one chat asks, one after another. A
 * click answers and brings the next; for five seconds it can be taken back, and only then does it go. A question can wait
 * until the end, or until later, or be skipped. The rules are `round.ts`, what goes to the server and when `roundRun.ts`;
 * here is what one sees in a browser, as the phone's `QuestionRound.tsx` shows it there.
 *
 * The window is as tall for a short question as for a long one, so its keys stay where they are. A question's thread
 * opens in it, and going back comes to the same question.
 */
import type { AppClient } from "@omp-app/client";
import type { ThreadId, WorkThreadId } from "@omp-app/contracts";
import { X } from "lucide-react";
import {
  type ReactNode,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { ChatTarget } from "../../chat/controller";
import { OmpQuestionCard } from "../../chat/HostRequests";
import { FileOpenerScope } from "../../links/LinkEngine";
import { LiteContext } from "../../lite/LiteContext";
import type { FileOver } from "../../place/places";
import { ThreadLinkContext } from "../../vendor/collab-web/components/transcript/Markdown";
import { FileDialog } from "../files/FileDialog";
import { useWaitingOf } from "./chatAsks";
import type { Asks } from "./RoundDialog";
import { RoundEnd } from "./RoundEnd";
import { RoundQuestion } from "./RoundQuestion";
import { heldWords, type OmpItem, placeIn, type Round } from "./round";
import { RoundRun } from "./roundRun";
import { OwnerLinks, ThreadView } from "./WorkbenchPanel";

/** A question's thread, opened in the round's place: at the entry that asks it. */
interface OpenThread {
  readonly id: WorkThreadId;
  readonly at?: string;
}

const WINDOW =
  "flex h-[min(44rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[40rem] max-sm:fixed max-sm:inset-x-0 max-sm:top-0 max-sm:bottom-[calc(100%-var(--app-height,100%))] max-sm:h-auto max-sm:max-h-none max-sm:w-auto max-sm:max-w-none max-sm:rounded-none max-sm:pt-(--safe-top) max-sm:pr-(--safe-right) max-sm:pb-(--app-bottom,var(--safe-bottom)) max-sm:pl-(--safe-left) max-sm:ring-0";

/** A field someone wrote in: Esc gives up its caret before it closes anything. */
const writtenIn = (target: EventTarget | null): boolean =>
  (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) &&
  target.value !== "";

export function QuestionRound({
  client,
  chat,
  asks,
  onDrawn,
  onLost,
  onClose,
  onOpenChat,
}: {
  readonly client: AppClient;
  /** Only this chat's questions; null: every chat's. */
  readonly chat: ThreadId | null;
  /** What it begins with. */
  readonly asks: Asks;
  /** Its first question, or its end, is there. */
  readonly onDrawn: () => void;
  /** An answer did not go through after the round was left. */
  readonly onLost: (reason: string) => void;
  readonly onClose: () => void;
  /** Opens a chat a thread names; the round is left for it. */
  readonly onOpenChat: ((target: ChatTarget) => void) | undefined;
}): ReactNode {
  const [what, setWhat] = useState(asks);
  const [thread, setThread] = useState<OpenThread | null>(null);
  const [file, setFile] = useState<FileOver | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open, { reason, event }) => {
        if (open) return;
        if (reason === "escape-key" && writtenIn(event.target)) popup.current?.focus();
        else if (reason === "escape-key" && thread !== null) setThread(null);
        else onClose();
      }}
    >
      <DialogContent
        ref={popup}
        showCloseButton={false}
        initialFocus={() => popup.current?.querySelector<HTMLElement>("[data-round-focus]") ?? null}
        className={WINDOW}
      >
        <DialogTitle className="sr-only">Questions, one at a time</DialogTitle>
        <FileOpenerScope open={setFile}>
          <Asked
            key={what}
            client={client}
            chat={chat}
            what={what}
            thread={thread}
            onThread={setThread}
            onDrawn={onDrawn}
            onLost={onLost}
            onToDo={() => setWhat("toDo")}
            onClose={onClose}
            onOpenChat={
              onOpenChat &&
              ((target) => {
                onClose();
                onOpenChat(target);
              })
            }
          />
        </FileOpenerScope>
      </DialogContent>
      {file !== null && (
        <FileDialog client={client} {...file} back="Questions" onClose={() => setFile(null)} />
      )}
    </Dialog>
  );
}

/** One round, from its first question to its end. */
function Asked({
  client,
  chat,
  what,
  thread,
  onThread,
  onDrawn,
  onLost,
  onToDo,
  onClose,
  onOpenChat,
}: {
  readonly client: AppClient;
  readonly chat: ThreadId | null;
  readonly what: Asks;
  readonly thread: OpenThread | null;
  readonly onThread: (thread: OpenThread | null) => void;
  readonly onDrawn: () => void;
  readonly onLost: (reason: string) => void;
  readonly onToDo: () => void;
  readonly onClose: () => void;
  readonly onOpenChat: ((target: ChatTarget) => void) | undefined;
}): ReactNode {
  const alone = use(LiteContext) !== null;
  const [run] = useState(() => new RoundRun(client, onLost));
  useEffect(() => {
    // A page nobody looks at may be closed any time: what is held goes now.
    const hidden = (): void => {
      if (document.visibilityState === "hidden") run.lookAway();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      run.close();
    };
  }, [run]);
  const waiting = useWaitingOf(client, chat, alone);
  const items = useMemo(() => {
    if (waiting === null) return null;
    return what === "toDo" ? waiting.toDo : waiting.answer;
  }, [waiting, what]);
  useEffect(() => {
    if (items !== null) run.heard(items);
  }, [items, run]);
  const state = useSyncExternalStore(run.subscribe, run.getSnapshot);
  const { round } = state;
  const begun = round !== null;
  /** The first question comes with the window; the others slide in. */
  const first = useRef(true);
  useEffect(() => {
    if (!begun) return;
    first.current = false;
    onDrawn();
  }, [begun, onDrawn]);
  // Back from a thread, where the same question's card may have gone on with what was written.
  const away = thread !== null;
  useEffect(() => (away ? () => run.lookBack() : undefined), [away, run]);
  const openThread = (next: OpenThread): void => {
    run.lookAway();
    onThread(next);
  };

  if (thread !== null)
    return (
      <ThreadView
        key={`${thread.id} ${thread.at ?? ""}`}
        client={client}
        id={thread.id}
        at={thread.at}
        chat={null}
        backTo="Questions"
        {...(onOpenChat === undefined ? {} : { openChat: onOpenChat })}
        onBack={() => onThread(null)}
        onOpenThread={(id, at) => onThread({ id, ...(at === undefined ? {} : { at }) })}
      />
    );
  if (round === null)
    return (
      <>
        <Top round={null} onClose={onClose} />
        {/* Said only when the line is slow: it would flash before the first question. */}
        <p className="fill-mode-backwards px-5 text-sm text-t3 delay-500 animate-in fade-in-0">
          Reading…
        </p>
      </>
    );
  const item = round.left[0];
  if (round.endedAt !== null || item === undefined)
    return (
      <>
        <Held round={round} run={run} />
        <RoundEnd
          key={round.endedAt}
          round={round}
          oneChat={chat !== null}
          toDo={what === "toDo" ? 0 : (waiting?.toDo.length ?? 0)}
          onToDo={onToDo}
          onDone={onClose}
        />
      </>
    );
  const page =
    item.kind === "omp" ? (
      <OmpQuestion key={item.key} client={client} item={item} run={run} />
    ) : (
      <RoundQuestion
        key={item.key}
        client={client}
        run={run}
        state={state}
        item={item}
        oneChat={chat !== null}
        slides={!first.current}
        toDo={what === "toDo"}
        onOpenThread={() => openThread({ id: item.asked.thread, at: item.asked.ask })}
      />
    );
  return (
    <>
      <Top round={round} onClose={onClose} />
      <Held round={round} run={run} />
      <ThreadLinkContext value={(id) => openThread({ id: id as WorkThreadId })}>
        {/* The lite view's page is one chat's: its links start in that chat's folder. */}
        {alone ? (
          page
        ) : (
          <OwnerLinks client={client} owner={item.chat}>
            {page}
          </OwnerLinks>
        )}
      </ThreadLinkContext>
    </>
  );
}

/** How far the round is, which question of how many this one is, and × to leave. */
function Top({
  round,
  onClose,
}: {
  readonly round: Round | null;
  readonly onClose: () => void;
}): ReactNode {
  const place = round === null ? null : placeIn(round);
  const done = place === null || place.of === 0 ? 0 : (100 * place.done) / place.of;
  return (
    <div className="flex shrink-0 items-center gap-3 pt-2 pr-2 pl-5 max-sm:pl-4">
      <span
        role="progressbar"
        aria-label="Questions done"
        aria-valuemin={0}
        aria-valuemax={place?.of ?? 0}
        aria-valuenow={place?.done ?? 0}
        className="block h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-l2"
      >
        <span
          className="block h-full rounded-full bg-primary transition-[width] duration-300"
          style={{ width: `${done}%` }}
        />
      </span>
      {place !== null && (
        <span className="shrink-0 text-[0.8125rem] text-t3 tabular-nums">
          {place.at} of {place.of}
        </span>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Close"
        className="shrink-0 text-t2 max-sm:size-11 tablet:size-11"
        onClick={onClose}
      >
        <X />
      </Button>
    </div>
  );
}

/** The one line under the bar: what was just answered, and the way back. Its room is always there, so nothing moves. */
function Held({ round, run }: { readonly round: Round; readonly run: RoundRun }): ReactNode {
  const { held } = round;
  const key = (label: string, onPress: () => void): ReactNode => (
    <Button variant="link" className="shrink-0 px-1 max-sm:h-11 tablet:h-11" onClick={onPress}>
      {label}
    </Button>
  );
  return (
    <div
      role="status"
      className="flex h-9 shrink-0 items-center gap-2 px-5 text-[0.8125rem] text-t3 max-sm:h-11 max-sm:px-4 tablet:h-11"
    >
      {held !== null ? (
        <>
          <span className="min-w-0 flex-1 truncate">{heldWords(held, Date.now())}</span>
          {held.given.kind === "answer" &&
            held.given.answer.picked.length > 0 &&
            held.given.answer.note === undefined &&
            key("Add a note", () => run.takeBack(true))}
          {key("Take back", () => run.takeBack())}
        </>
      ) : (
        round.elsewhere && "Answered in another place"
      )}
    </div>
  );
}

/** omp's own question that stops its chat, on the card it has everywhere. */
function OmpQuestion({
  client,
  item,
  run,
}: {
  readonly client: AppClient;
  readonly item: OmpItem;
  readonly run: RoundRun;
}): ReactNode {
  const behind = (run.getSnapshot().round?.left.length ?? 0) > 1;
  return (
    <>
      <div
        tabIndex={-1}
        data-round-focus=""
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 pb-4 outline-none max-sm:px-4"
      >
        <p className="text-[0.8125rem] text-t3">{item.title ?? "A new chat"} waits for this</p>
        <OmpQuestionCard
          client={client}
          request={item.request}
          answerWith={(answer) => run.answerOmp(item, item.request.id, answer)}
        />
      </div>
      {behind && (
        <div className="flex shrink-0 border-t border-l2 px-3 py-2">
          <Button
            variant="ghost"
            className="text-t2 max-sm:h-11 tablet:h-11"
            onClick={() => run.toTheEnd()}
          >
            At the end
          </Button>
        </div>
      )}
    </>
  );
}
