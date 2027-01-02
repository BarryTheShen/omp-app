import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  BROADCAST_HOURS,
  BROADCAST_TEXT_MAX,
  type Broadcast,
  isBroadcastOver,
} from "@omp-app/contracts";
import { type Dispatch, type ReactNode, type SetStateAction, use, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { ChatTarget } from "../chat/controller";
import { EntryQuotes } from "../panels/workbench/EntryQuotes";
import { useMinute } from "../panels/workbench/threads";
import { Markdown, ThreadLinkContext } from "../vendor/collab-web/components/transcript/Markdown";
import {
  backInForm,
  changedToAll,
  countsLine,
  hoursWords,
  newToAll,
  readBy,
  sentLine,
  TO_ALL,
  type ToAllTyped,
  toAllLacks,
} from "./toAll";
import { agentNamed } from "./useAgents";
import { useLeftToAll, useToAll } from "./useToAll";
import { Field } from "./Wakes";

/** One message to all agents and chats: a box that sends it, and under it the ones that were sent. */
export function MessageToAll({
  client,
  open,
  onOpenChange,
  onChat,
}: {
  readonly client: AppClient;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onChat: (target: ChatTarget) => void;
}): ReactNode {
  const openThread = use(ThreadLinkContext);
  // Out of the dialog, which a click beside it closes: what was typed, and why something was not done.
  const [typed, setTyped] = useState(newToAll);
  const [problem, setProblem] = useState<string | null>(null);
  const tell = (why: string | null): void => {
    setProblem(why);
    // Closed since: it comes back, or nobody would know.
    if (why !== null) onOpenChange(true);
  };
  useLeftToAll(client, (left, why) => {
    setTyped((now) => backInForm(left, now));
    tell(`Could not send the message. ${asSentence(why)}`);
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <DialogContent className="grid-rows-[auto_minmax(0,1fr)] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{TO_ALL.title}</DialogTitle>
            <DialogDescription>{TO_ALL.about}</DialogDescription>
          </DialogHeader>
          <ThreadLinkContext
            value={(thread) => {
              onOpenChange(false);
              openThread?.(thread);
            }}
          >
            <Body
              client={client}
              typed={typed}
              onType={setTyped}
              problem={problem}
              onProblem={tell}
              onChat={(target) => {
                onOpenChange(false);
                onChat(target);
              }}
            />
          </ThreadLinkContext>
        </DialogContent>
      )}
    </Dialog>
  );
}

const messageOf = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

function Body({
  client,
  typed,
  onType,
  problem,
  onProblem,
  onChat,
}: {
  readonly client: AppClient;
  readonly typed: ToAllTyped;
  readonly onType: Dispatch<SetStateAction<ToAllTyped>>;
  readonly problem: string | null;
  readonly onProblem: (why: string | null) => void;
  readonly onChat: (target: ChatTarget) => void;
}): ReactNode {
  const ids = useId();
  const { text, to, hours } = typed;
  const type = (change: Parameters<typeof changedToAll>[1]): void =>
    onType((now) => changedToAll(now, change));
  const { sent, onItsWay, problem: notRead, send, takeBack } = useToAll(client);
  const minute = useMinute();
  const ready = toAllLacks(typed) === null;
  const act = async (): Promise<void> => {
    if (!ready) return;
    onProblem(null);
    onType(newToAll());
    try {
      await send(typed);
    } catch (failure) {
      onType((now) => backInForm(typed, now));
      onProblem(`Not sent: ${messageOf(failure)}`);
    }
  };
  const choices = BROADCAST_HOURS.map((each) => ({
    value: String(each),
    label: hoursWords(each),
    hours: each,
  }));
  return (
    <div className="-mx-4 -mb-4 flex min-h-0 flex-col gap-4 overflow-y-auto px-4 pb-4">
      <form
        className="flex min-w-0 flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void act();
        }}
      >
        <Field id={`${ids}-text`} label={TO_ALL.field}>
          <Textarea
            id={`${ids}-text`}
            autoFocus
            rows={4}
            maxLength={BROADCAST_TEXT_MAX}
            value={text}
            onChange={(event) => type({ text: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
              event.preventDefault();
              void act();
            }}
          />
        </Field>
        <div className="flex flex-wrap items-start gap-x-8 gap-y-3">
          <fieldset className="m-0 flex min-w-0 flex-col border-0 p-0">
            <legend className="mb-1 text-xs text-t2">{TO_ALL.to}</legend>
            <div className="flex gap-4">
              {(["agents", "chats"] as const).map((who) => {
                const label = who === "agents" ? "Agents" : "Chats";
                return (
                  // biome-ignore lint/a11y/noLabelWithoutControl: the box inside is the control
                  <label
                    key={who}
                    className="flex min-h-8 items-center gap-2 text-[0.8125rem] text-t1 max-sm:min-h-11 tablet:min-h-11"
                  >
                    <Checkbox
                      checked={to[who]}
                      aria-label={label}
                      onCheckedChange={(next) => type({ to: { ...to, [who]: next === true } })}
                    />
                    {label}
                  </label>
                );
              })}
            </div>
          </fieldset>
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-xs text-t2">{TO_ALL.counts}</span>
            <Select
              items={choices}
              value={String(hours)}
              onValueChange={(next) => {
                const choice = choices.find(({ value }) => value === next);
                if (choice !== undefined) type({ hours: choice.hours });
              }}
            >
              <SelectTrigger aria-label={TO_ALL.counts} className="w-32 dark:bg-transparent">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {choices.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        {hours === null && to.agents && <p className="text-xs text-t3">{TO_ALL.forGood}</p>}
        {problem !== null && (
          <p role="alert" className="text-xs text-bad-ink">
            {problem}
          </p>
        )}
        <Button type="submit" className="self-start max-sm:h-11 tablet:h-11" disabled={!ready}>
          {TO_ALL.send}
        </Button>
      </form>
      {(sent === null ? notRead !== null : sent.length > 0) && (
        <section aria-label={TO_ALL.sent} className="flex flex-col gap-2">
          <h3 className="text-xs font-medium text-t3">{TO_ALL.sent}</h3>
          {sent === null ? (
            <p className="text-xs text-t3">{notRead}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {sent.map((one) => (
                <Sent
                  key={one.id}
                  sent={one}
                  onItsWay={onItsWay.has(one.id)}
                  now={minute}
                  onTakeBack={() => {
                    onProblem(null);
                    takeBack(one.id).catch((failure: unknown) =>
                      onProblem(
                        `Could not withdraw the message. ${asSentence(messageOf(failure))}`,
                      ),
                    );
                  }}
                  onChat={onChat}
                />
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

/** One that was sent: its words, until when it counts, who has read it, and what takes it back. */
function Sent({
  sent,
  onItsWay,
  now,
  onTakeBack,
  onChat,
}: {
  readonly sent: Broadcast;
  readonly onItsWay: boolean;
  readonly now: number;
  readonly onTakeBack: () => void;
  readonly onChat: (target: ChatTarget) => void;
}): ReactNode {
  const openThread = use(ThreadLinkContext);
  const over = isBroadcastOver(sent, now);
  return (
    <li className="flex flex-col gap-1 rounded-lg border border-l2 px-3 py-2">
      <span className="text-xs text-t3">{sentLine(sent, now)}</span>
      <div className="min-w-0 text-[0.8125rem] break-words text-t1">
        <Markdown text={sent.text} />
      </div>
      {sent.quotes.length > 0 && (
        <EntryQuotes
          quotes={sent.quotes}
          openThread={(thread) => openThread?.(thread)}
          openChat={onChat}
        />
      )}
      <div className="flex min-h-8 items-center gap-2">
        <span className="min-w-0 flex-1 text-xs text-t3">
          {onItsWay ? "Sending…" : `${countsLine(sent, now)} · ${readBy(sent, agentNamed)}`}
        </span>
        {!over && !onItsWay && (
          <Button
            variant="ghost"
            size="sm"
            className="-mr-2 max-sm:h-11 tablet:h-11"
            onClick={onTakeBack}
          >
            {TO_ALL.takeBack}
          </Button>
        )}
      </div>
    </li>
  );
}
