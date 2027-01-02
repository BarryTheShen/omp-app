import type { AppClient } from "@omp-app/client";
import { asSentence } from "@omp-app/contracts";
import {
  type ApproveDialog,
  type HostDialogAnswer,
  type HostDialogRequest,
  type OmpQuestionRequest,
  signInWord,
} from "@omp-app/contracts/chat-host";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { approvalChoices, approvalDetails } from "./asks";
import type { ChatController } from "./controller";
import { FormDialog } from "./FormDialog";
import { type HalfAnswer, halfAnswers, writtenText } from "./keptAnswers";
import { CHOICE_ROW, OptionText, QuestionsDialog } from "./QuestionsDialog";
import { SignInPage } from "./SignInPage";

type Answer = (answer: HostDialogAnswer) => void;

/**
 * What omp waits on, above the message box: the oldest open dialog (a tool approval, questions, a choice, a text), one
 * at a time; the count of the others shows under it. It takes at most about half the chat's height (most of a phone's
 * screen) and scrolls inside, so the conversation stays in view above it (#2795).
 */
export function HostRequests({
  controller,
  requests,
}: {
  readonly controller: ChatController;
  readonly requests: readonly HostDialogRequest[];
}): ReactNode {
  const request = requests[0];
  if (request === undefined) return null;
  return (
    <div className="flex max-h-[55%] min-h-0 flex-col px-4 pt-2 max-sm:max-h-[70%]">
      <div className="mx-auto flex min-h-0 w-full max-w-[720px] flex-col">
        <RequestCard
          key={request.id}
          request={request}
          waiting={requests.length - 1}
          client={controller.client}
          chat={controller.threadId}
          answerWith={(value) => controller.answer(request.id, value)}
        />
      </div>
    </div>
  );
}

/**
 * omp's question that stops its chat until you answer, in the Questions panel or on the dashboard: the chat's own card,
 * answered there as in the chat (`answerWith`), and the chat's card closes with it.
 */
export function OmpQuestionCard({
  request,
  client,
  chat,
  answerWith,
}: {
  readonly request: OmpQuestionRequest;
  readonly client: AppClient;
  /**
   * The chat it stops: what is half given is kept for it, as on the chat's own card. Left out where the card stays drawn
   * out of sight (the dashboard): shown again, it would keep its older answer over the one given in the chat since.
   */
  readonly chat?: string | null;
  readonly answerWith: (answer: HostDialogAnswer) => Promise<unknown>;
}): ReactNode {
  return (
    <RequestCard
      request={request}
      client={client}
      chat={chat ?? null}
      waiting={0}
      answerWith={answerWith}
      inPanel
    />
  );
}

function RequestCard({
  request,
  client,
  waiting,
  answerWith,
  chat = null,
  inPanel = false,
}: {
  readonly request: HostDialogRequest;
  readonly client: AppClient;
  /** The chat whose half-given answers are kept (`keptAnswers`). */
  readonly chat?: string | null;
  readonly waiting: number;
  readonly answerWith: (answer: HostDialogAnswer) => Promise<unknown>;
  /** In the Questions panel or on the dashboard: not a dialog, and without the chat card's Hide. */
  readonly inPanel?: boolean;
}): ReactNode {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const answer: Answer = (value) => {
    setBusy(true);
    setError(null);
    answerWith(value)
      .then(() => {
        if (chat !== null) halfAnswers.forget(chat, request.id);
      })
      .catch((failure: unknown) =>
        setError(
          `Could not send the answer. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
        ),
      )
      .finally(() => setBusy(false));
  };
  const half = <T,>(): HalfAnswer<T> | null => {
    if (chat === null) return null;
    const asked = JSON.stringify(request.params);
    return {
      given: halfAnswers.read(chat, request.id, asked) as T | undefined,
      keep: (given, written) => halfAnswers.keep({ chat, id: request.id, asked }, given, written),
    };
  };
  if (request.method === "ui.ask")
    return (
      <QuestionsDialog
        half={half()}
        dialog={request.params}
        busy={busy}
        error={error}
        waiting={waiting}
        onAnswer={answer}
        inPanel={inPanel}
      />
    );
  if (request.method === "ui.form")
    return (
      <FormDialog
        half={half()}
        dialog={request.params}
        busy={busy}
        error={error}
        waiting={waiting}
        onAnswer={answer}
        inPanel={inPanel}
      />
    );
  let title: string;
  let body: ReactNode;
  switch (request.method) {
    case "ui.approve": {
      title = request.params.prompt.compact.split("\n")[0] ?? "Allow this tool?";
      body = <Approval dialog={request.params} busy={busy} onAnswer={answer} />;
      break;
    }
    case "ui.select":
      title = request.params.title;
      body = (
        <Choices
          title={title}
          options={request.params.options}
          details={request.params.optionDetails}
          busy={busy}
          onAnswer={answer}
        />
      );
      break;
    case "ui.confirm":
      title = request.params.title;
      body = (
        <>
          <p className="whitespace-pre-wrap text-t2">{request.params.message}</p>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => answer({ confirmed: true })}>
              Yes
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => answer({ confirmed: false })}
            >
              No
            </Button>
          </div>
        </>
      );
      break;
    case "ui.input": {
      const { signIn, placeholder, secret = false } = request.params;
      const box = (
        <TextAnswer
          half={secret ? null : half()}
          secret={secret}
          initial=""
          placeholder={placeholder}
          multiline={false}
          busy={busy}
          onAnswer={answer}
        />
      );
      if (signIn === undefined) {
        title = request.params.title;
        body = box;
        break;
      }
      // A sign-in's question (#2784): its page, and what omp asks for only on the way that needs it.
      title = `Sign in to ${signInWord(signIn.name)}`;
      body = (
        <SignInPage
          key={signIn.url}
          link={signIn}
          client={client}
          onCancel={busy ? undefined : () => answer({ cancelled: true })}
        >
          <p className="text-sm text-t1">{request.params.title}</p>
          {box}
        </SignInPage>
      );
      break;
    }
    case "ui.editor":
      title = request.params.title;
      body = (
        <TextAnswer
          half={half()}
          initial={request.params.prefill ?? ""}
          multiline
          busy={busy}
          onAnswer={answer}
        />
      );
      break;
  }
  return (
    <section
      role={inPanel ? undefined : "dialog"}
      aria-label={title}
      className="flex min-h-0 flex-col gap-3 overflow-y-auto rounded-xl border border-l3 bg-card p-3.5 shadow-md"
    >
      <p className="font-medium text-t1">{title}</p>
      {body}
      {error !== null && <p className="text-xs text-bad-ink">{error}</p>}
      {waiting > 0 && (
        <p className="text-xs text-t3">
          {waiting === 1 ? "1 more is waiting." : `${waiting} more are waiting.`}
        </p>
      )}
    </section>
  );
}

/** omp's tool approval, with omp's own choices in omp's order (`tools/approval.ts`, `approvalChoiceLabels`). */
function Approval({
  dialog,
  busy,
  onAnswer,
}: {
  readonly dialog: ApproveDialog;
  readonly busy: boolean;
  readonly onAnswer: Answer;
}): ReactNode {
  const { prompt, access } = dialog;
  const [full, setFull] = useState(false);
  const details = approvalDetails(prompt, full);
  const grants = prompt.grants ?? [];
  const choices = approvalChoices(dialog);
  return (
    <>
      {access && <p className="text-[0.8125rem] whitespace-pre-line text-t2">{details}</p>}
      {!access && details !== "" && (
        <pre className="max-h-56 overflow-auto rounded-lg bg-(--code-bg) p-2.5 font-mono text-xs whitespace-pre-wrap break-words text-t2">
          {details}
        </pre>
      )}
      {prompt.full !== prompt.compact && (
        <Button variant="link" size="xs" className="self-start px-0" onClick={() => setFull(!full)}>
          {full ? "Show less" : "Show everything that was sent"}
        </Button>
      )}
      <fieldset className="flex min-w-0 flex-wrap gap-2">
        <legend className="sr-only">Choices</legend>
        {choices.map((choice) => (
          <Button
            key={choice.label}
            size="sm"
            variant={
              choice.kind === "once" ? "default" : choice.kind === "deny" ? "outline" : "secondary"
            }
            disabled={busy}
            onClick={() => onAnswer(choice.answer)}
          >
            {choice.label}
          </Button>
        ))}
      </fieldset>
      {/* A phone has neither key. */}
      <p className="text-xs text-t3 max-sm:hidden tablet:hidden">
        In the message box, <Keycap>Ctrl</Keycap> <Keycap>Enter</Keycap>{" "}
        {access ? "allows" : grants.length > 0 ? "approves once" : "approves"}, <Keycap>Esc</Keycap>{" "}
        denies.
      </p>
    </>
  );
}

function Keycap({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <kbd className="rounded-sm border border-l2 px-1 font-mono text-[11px] text-t2">{children}</kbd>
  );
}

/** One of omp's options: a click marks it, Send (or Enter) gives it. */
function Choices({
  title,
  options,
  details,
  busy,
  onAnswer,
}: {
  readonly title: string;
  readonly options: readonly string[];
  readonly details: readonly { readonly description?: string }[] | undefined;
  readonly busy: boolean;
  readonly onAnswer: Answer;
}): ReactNode {
  /** By its place: omp's options can repeat a label. */
  const [marked, setMarked] = useState<number | null>(null);
  const value = marked === null ? undefined : options[marked];
  const send = (): void => {
    if (value !== undefined && !busy) onAnswer({ value });
  };
  return (
    <>
      <RadioGroup
        className="max-sm:gap-0"
        aria-label={title}
        value={marked}
        onValueChange={(place) => setMarked(Number(place))}
        onKeyDownCapture={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          send();
        }}
      >
        {options.map((option, index) => (
          // biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control
          // biome-ignore lint/suspicious/noArrayIndexKey: their order is their identity, as above
          <label key={index} className={CHOICE_ROW}>
            <RadioGroupItem className="mt-0.5" value={index} />
            <OptionText
              label={option}
              description={details?.[index]?.description}
              recommended={false}
            />
          </label>
        ))}
      </RadioGroup>
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || value === undefined} onClick={send}>
          Send
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => onAnswer({ cancelled: true })}
        >
          Cancel
        </Button>
      </div>
    </>
  );
}

/** A text omp asks for: one line, or a longer text in an editor, filled with omp's draft. */
function TextAnswer({
  half,
  initial,
  placeholder,
  multiline,
  secret = false,
  busy,
  onAnswer,
}: {
  /** What was typed before the card was drawn anew, and its keeper. */
  readonly half: HalfAnswer<string | undefined> | null;
  readonly initial: string;
  readonly placeholder?: string | undefined;
  readonly multiline: boolean;
  /** A key or a password: hidden as it is typed. */
  readonly secret?: boolean;
  readonly busy: boolean;
  readonly onAnswer: Answer;
}): ReactNode {
  const [text, setText] = useState(half?.given ?? initial);
  const type = (next: string): void => {
    setText(next);
    half?.keep(next, writtenText(next));
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onAnswer({ value: text });
      }}
    >
      {multiline ? (
        <Textarea
          aria-label="Your answer"
          className="max-h-72 min-h-24"
          value={text}
          onChange={(event) => type(event.target.value)}
        />
      ) : (
        <Input
          aria-label="Your answer"
          {...(secret ? { type: "password", autoComplete: "new-password" } : {})}
          placeholder={placeholder}
          value={text}
          onChange={(event) => type(event.target.value)}
        />
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          Send
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => onAnswer({ cancelled: true })}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
