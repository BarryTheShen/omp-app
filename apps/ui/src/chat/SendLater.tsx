import type { AppClient } from "@omp-app/client";
import { ChevronLeft, ChevronRight, Clock } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { arrowKeys } from "../keys/arrows";
import { type LaterChoice, useLaterChoices } from "./later";
import { SHEET_ROW } from "./PlusMenu";
import { fromLocalInput, inAnHour, localInput } from "./taskTime";
import { WhenPicker } from "./WhenPicker";

/**
 * Send later (#14): beside Send on a computer once something is typed, a row of the ＋ sheet on a phone (its sheet opens
 * over that one). A choice takes effect at once and closes it: after the reply under way, or as a task for this chat,
 * which waits on the dashboard's Tasks until the chat is idle, its provider's 5-hour window resets, or its time comes.
 */
export function SendLater({
  client,
  provider,
  phone,
  disabled,
  working,
  tasks,
  resets,
  onSend,
}: {
  readonly client: AppClient;
  /** The provider of the chat's model: the limit that resets is its own. */
  readonly provider: string | null;
  readonly phone: boolean;
  readonly disabled: boolean;
  readonly working: boolean;
  /** The message can wait as a task (`laterChoices`). */
  readonly tasks: boolean;
  /** The app knows when that limit resets: a chat whose accounts are omp's. */
  readonly resets: boolean;
  readonly onSend: (when: LaterChoice["when"]) => Promise<void>;
}): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          phone ? (
            <Button
              type="button"
              variant="ghost"
              className={SHEET_ROW}
              data-tour="send-later"
              disabled={disabled}
            />
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="tablet:size-11"
              aria-label="Send later"
              data-tour="send-later"
              disabled={disabled}
            />
          )
        }
      >
        <Clock />
        {phone && (
          <>
            <span className="flex-1 text-left">Send later</span>
            <ChevronRight className="text-t3" />
          </>
        )}
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        aria-label="Send later"
        className="flex w-72 max-w-[calc(100vw-1rem)] flex-col gap-0 p-1.5"
        onKeyDown={arrowKeys}
      >
        {/* Drawn anew at each opening: the times are those of now, and a time half picked is gone. */}
        {open && (
          <Choices
            client={client}
            provider={provider}
            phone={phone}
            working={working}
            tasks={tasks}
            resets={resets}
            onSend={async (when) => {
              await onSend(when);
              setOpen(false);
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

const CHOICE = "h-9 w-full justify-start gap-3 px-3 text-[0.8125rem] font-normal text-t1";

export function Choices({
  client,
  provider,
  phone,
  working,
  tasks,
  resets,
  onSend,
}: Omit<Parameters<typeof SendLater>[0], "disabled">): ReactNode {
  const choices = useLaterChoices(client, provider, { working, tasks, resets });
  /** The person's own time, as `WhenPicker` takes it; null while the choices show. */
  const [at, setAt] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** The choice that was pressed, until the server has the message: a second press on a slow line sent it twice. */
  const [sending, setSending] = useState<string | null>(null);
  const send = (label: string, when: LaterChoice["when"]): void => {
    setSending(label);
    setProblem(null);
    onSend(when)
      .catch((failure: unknown) =>
        setProblem(failure instanceof Error ? failure.message : String(failure)),
      )
      .finally(() => setSending(null));
  };
  const row = phone ? SHEET_ROW : `${CHOICE} tablet:h-11`;
  const ms = at === null ? null : fromLocalInput(at);
  return (
    <>
      <p className="px-3 py-1.5 text-xs font-medium text-t3">Send later</p>
      {at === null ? (
        <>
          {choices.map((choice) => (
            <Button
              key={choice.label}
              type="button"
              variant="ghost"
              className={row}
              disabled={sending !== null}
              onClick={() => send(choice.label, choice.when)}
            >
              <span className="flex-1 text-left">{choice.label}</span>
              {(sending === choice.label || choice.detail !== null) && (
                <span className="text-t3 tabular-nums">
                  {sending === choice.label ? "Sending…" : choice.detail}
                </span>
              )}
            </Button>
          ))}
          {tasks ? (
            <Button
              type="button"
              variant="ghost"
              className={row}
              disabled={sending !== null}
              onClick={() => setAt(localInput(inAnHour(Date.now())))}
            >
              <span className="flex-1 text-left">Select a time…</span>
              <ChevronRight className="text-t3" />
            </Button>
          ) : (
            <p className="px-3 py-1.5 text-xs text-t3">
              Other times are available for messages without attachments.
            </p>
          )}
        </>
      ) : (
        <div className="flex flex-col gap-2 px-1.5 pb-1">
          <WhenPicker value={at} onChange={setAt} phone={phone} quick={false} />
          <div className="flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              className={phone ? "h-11" : ""}
              onClick={() => setAt(null)}
            >
              <ChevronLeft />
              Back
            </Button>
            <Button
              type="button"
              className={phone ? "h-11" : ""}
              disabled={sending !== null || ms === null || ms <= Date.now()}
              onClick={() => ms !== null && send("Send at this time", { kind: "at", at: ms })}
            >
              Send at this time
            </Button>
          </div>
        </div>
      )}
      {problem !== null && (
        <p role="alert" className="px-3 py-1 text-xs text-bad-ink">
          {problem}
        </p>
      )}
    </>
  );
}
