import { asSentence } from "@omp-app/contracts";
import { Clock, Copy, Replace, RotateCcw } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { writeClipboard } from "../clipboard";
import { atMoment } from "../clock";

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/**
 * A request that failed, as one strip (Tern's error frame): what omp said, once, and what to do about it. Retry and
 * Switch model are offered on the chat's last word only, and where they do something: a subagent's log has neither.
 * When the app continues the chat by itself (#2781), the strip says when, and no reason: the last failure may be another
 * than the limit it waits for. Retry becomes Continue now then, and Don't continue leaves the chat stopped. `tries`: how
 * often it failed, one try after the other.
 */
export function FailureRow({
  error,
  latest,
  tries,
  continuesAt,
  onRetry,
  onSwitchModel,
  onDontContinue,
}: {
  readonly error: string;
  readonly latest: boolean;
  readonly tries: number;
  /** When the app continues the chat by itself (epoch ms); null when it will not. */
  readonly continuesAt: number | null;
  readonly onRetry: (() => Promise<void>) | undefined;
  readonly onSwitchModel: (() => void) | undefined;
  readonly onDontContinue: () => Promise<void>;
}): ReactNode {
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [whole, setWhole] = useState(false);
  const long = error.length > 280;
  const continuing = latest && continuesAt !== null;
  const copy = (): void => {
    writeClipboard(error).then(
      () => setCopied("copied"),
      () => setCopied("failed"),
    );
  };
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-lg border border-[color-mix(in_srgb,var(--bad)_35%,transparent)] bg-[color-mix(in_srgb,var(--bad)_6%,transparent)] p-3"
    >
      <span className="text-xs font-medium text-bad-ink">
        The request failed{tries > 1 && ` ${tries} times`}
      </span>
      <p
        className={`max-w-[75ch] text-[0.8125rem] whitespace-pre-wrap break-words text-t1 ${long && !whole ? "line-clamp-4" : ""}`}
      >
        {error}
      </p>
      {long && (
        <Button
          variant="link"
          size="xs"
          className="self-start px-0"
          onClick={() => setWhole(!whole)}
        >
          {whole ? "Show less" : "Show all"}
        </Button>
      )}
      {latest && continuesAt !== null && (
        <p data-tour="continues-at" className="flex items-center gap-1.5 text-xs text-t2">
          <Clock aria-hidden="true" className="size-3.5 shrink-0" />
          Continues automatically {atMoment(continuesAt)}.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {latest && onRetry !== undefined && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setRetryError(null);
              onRetry().catch((failure: unknown) => setRetryError(say(failure)));
            }}
          >
            <RotateCcw />
            {continuing ? "Continue now" : "Retry"}
          </Button>
        )}
        {continuing && (
          <Button
            size="sm"
            variant="ghost"
            className="text-t2"
            onClick={() => {
              setCancelError(null);
              onDontContinue().catch((failure: unknown) => setCancelError(say(failure)));
            }}
          >
            Do not continue
          </Button>
        )}
        {latest && onSwitchModel !== undefined && (
          <Button size="sm" variant="ghost" className="text-t2" onClick={onSwitchModel}>
            <Replace />
            Switch model
          </Button>
        )}
        <Button size="sm" variant="ghost" className="text-t2" onClick={copy}>
          <Copy />
          {copied === "copied" ? "Copied" : copied === "failed" ? "Could not copy" : "Copy error"}
        </Button>
      </div>
      {retryError !== null && (
        <p className="text-xs text-bad-ink">Could not retry. {asSentence(retryError)}</p>
      )}
      {cancelError !== null && (
        <p className="text-xs text-bad-ink">
          The chat will still continue. {asSentence(cancelError)}
        </p>
      )}
    </div>
  );
}
