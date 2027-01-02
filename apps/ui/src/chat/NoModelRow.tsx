import { asSentence } from "@omp-app/contracts";
import type { NoModel } from "@omp-app/contracts/chat-host";
import { LogIn, Play, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

/**
 * A chat with no model, as nobody is signed in to a provider for its program: Sign in, which opens Settings at that
 * program's sign-in. Once the chat has a model, a turn that stopped for want of one (`onRetry`) has Continue instead, and a
 * notice (`onDismiss`) goes. Without `onSignIn` it is one dim line: an older one, or a subagent's.
 */
export function NoModelRow({
  what,
  tries = 1,
  missing,
  onSignIn,
  onRetry,
  onDismiss,
}: {
  readonly what: NoModel;
  readonly tries?: number;
  /** Whether the chat has none still; null until that is known. */
  readonly missing: boolean | null;
  readonly onSignIn?: (() => void) | undefined;
  readonly onRetry?: (() => Promise<void>) | undefined;
  readonly onDismiss?: (() => void) | undefined;
}): ReactNode {
  const [problem, setProblem] = useState<string | null>(null);
  const over = missing === false && onRetry === undefined;
  useEffect(() => {
    if (over) onDismiss?.();
  }, [over, onDismiss]);
  if (onSignIn === undefined)
    return (
      <p className="text-xs text-t3">
        The chat stopped here{tries > 1 && ` ${tries} times`}: {what.title}.
      </p>
    );
  // One from before a sign-in comes again as the chat opens.
  if (onRetry === undefined && missing !== true) return null;
  return (
    <div
      role="alert"
      className="relative flex flex-col gap-2 rounded-lg border border-[color-mix(in_srgb,var(--warn)_35%,transparent)] bg-[color-mix(in_srgb,var(--warn)_6%,transparent)] p-3"
    >
      <p className={`text-[0.8125rem] font-medium text-t1 ${onDismiss ? "pr-8" : ""}`}>
        {missing === false ? "This chat stopped because it had no model" : what.title}
      </p>
      {missing !== false && (
        <p className="max-w-[75ch] text-[0.8125rem] text-pretty text-t2">{what.text}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {missing === false ? (
          <Button
            size="sm"
            onClick={() => {
              setProblem(null);
              onRetry?.().catch((failure: unknown) =>
                setProblem(
                  `Could not continue. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
                ),
              );
            }}
          >
            <Play />
            Continue
          </Button>
        ) : (
          <Button size="sm" onClick={onSignIn}>
            <LogIn />
            Sign in
          </Button>
        )}
      </div>
      {problem !== null && <p className="text-[0.8125rem] text-bad-ink">{problem}</p>}
      {onDismiss !== undefined && (
        <button
          type="button"
          aria-label="Dismiss"
          className="absolute top-2 right-2 rounded p-1 text-t3 hover:text-t1"
          onClick={onDismiss}
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}
