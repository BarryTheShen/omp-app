import { asSentence } from "@omp-app/contracts";
import { type InputDialog, type SelectDialog, signInWord } from "@omp-app/contracts/chat-host";
import { type ReactNode, useId, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SignInPage } from "../chat/SignInPage";
import { type SignsIn, signInQuestion } from "./programSignIn";

const words = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/**
 * A sign-in started from Settings, while it runs (#2784): its page to open or copy, omp's question answered here as well
 * as in the chat (it is the chat's own question, behind Settings), and Cancel, which stops it in omp. `own`: it runs in
 * a chat of Settings' own, whose every question is the sign-in's.
 */
export function SignInProgress({
  controller,
  name,
  own = false,
}: {
  readonly controller: SignsIn;
  readonly name: string;
  readonly own?: boolean;
}): ReactNode {
  const { signIn, requests, toast } = useSyncExternalStore(
    controller.store.subscribe,
    controller.store.getSnapshot,
  );
  const question = signInQuestion(requests, own);
  const asked = question !== undefined && (
    <Asked key={question.id} controller={controller} question={question} />
  );
  /** A page's own question goes with the page. */
  const ofPage = question?.method === "ui.input" && question.params.signIn !== undefined;
  const [cancelling, setCancelling] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <fieldset className="mt-2 flex min-w-0 flex-col gap-2">
      <legend className="sr-only">Signing in to {name}</legend>
      {signIn === null && !asked ? (
        <p role="status" className="text-sm text-t2">
          Starting the sign-in to {name}…
        </p>
      ) : (
        <p className="text-sm font-medium text-t1">Sign in to {signInWord(name)}</p>
      )}
      {signIn !== null && (
        <SignInPage
          key={signIn.url}
          link={{ url: signIn.url, name }}
          instructions={signIn.instructions}
          client={controller.client}
        >
          {ofPage && asked}
        </SignInPage>
      )}
      {!(signIn !== null && ofPage) && asked}
      {own && toast?.tone === "info" && (
        <p role="status" className="text-sm text-pretty text-t2">
          {toast.text}
        </p>
      )}
      <div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={cancelling}
          onClick={() => {
            setCancelling(true);
            setProblem(null);
            controller
              .cancelSignIn()
              .catch((failure: unknown) =>
                setProblem(`Could not cancel the sign-in. ${asSentence(words(failure))}`),
              )
              .finally(() => setCancelling(false));
          }}
        >
          Cancel sign-in
        </Button>
      </div>
      {problem !== null && <p className="text-xs text-bad-ink">{problem}</p>}
    </fieldset>
  );
}

/** The sign-in's question: a choice, answered by a press, or a box. */
function Asked({
  controller,
  question,
}: {
  readonly controller: SignsIn;
  readonly question: NonNullable<ReturnType<typeof signInQuestion>>;
}): ReactNode {
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const answer = (value: string): void => {
    setSending(true);
    setProblem(null);
    controller
      .answer(question.id, { value })
      .catch((failure: unknown) =>
        setProblem(`Could not send your answer. ${asSentence(words(failure))}`),
      )
      .finally(() => setSending(false));
  };
  return (
    <>
      {question.method === "ui.select" ? (
        <Choices asked={question.params} sending={sending} onAnswer={answer} />
      ) : (
        <Box asked={question.params} sending={sending} onAnswer={answer} />
      )}
      {problem !== null && <p className="text-xs text-bad-ink">{problem}</p>}
    </>
  );
}

function Choices({
  asked: { title, options, optionDetails },
  sending,
  onAnswer,
}: {
  readonly asked: SelectDialog;
  readonly sending: boolean;
  readonly onAnswer: (value: string) => void;
}): ReactNode {
  return (
    <fieldset className="flex min-w-0 flex-col items-start gap-1.5">
      <legend className="mb-1.5 text-sm text-t1">{title}</legend>
      {options.map((option, at) => {
        const description = optionDetails?.[at]?.description;
        return (
          <Button
            key={option}
            type="button"
            size="sm"
            variant="outline"
            disabled={sending}
            className="h-auto min-h-8 max-w-full flex-col items-start gap-0 py-1.5 text-left whitespace-normal tablet:min-h-11"
            onClick={() => onAnswer(option)}
          >
            {option}
            {description !== undefined && (
              <span className="text-xs font-normal text-t3">{description}</span>
            )}
          </Button>
        );
      })}
    </fieldset>
  );
}

/** What it asks, a box, and Finish sign-in. */
function Box({
  asked: { title, placeholder, signIn, secret },
  sending,
  onAnswer,
}: {
  readonly asked: InputDialog;
  readonly sending: boolean;
  readonly onAnswer: (value: string) => void;
}): ReactNode {
  const id = useId();
  const [text, setText] = useState("");
  // One that comes before any page may say what leaving it empty stands for.
  const needed = signIn !== undefined || secret === true;
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        onAnswer(text.trim());
      }}
    >
      <label htmlFor={id} className="text-sm text-t1">
        {title}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          type={secret === true ? "password" : "text"}
          autoComplete={secret === true ? "new-password" : "off"}
          spellCheck={false}
          placeholder={placeholder}
          className="min-w-64 flex-1"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit" size="sm" disabled={sending || (needed && text.trim() === "")}>
          {signIn === undefined && secret !== true ? "Continue" : "Finish sign-in"}
        </Button>
      </div>
    </form>
  );
}
