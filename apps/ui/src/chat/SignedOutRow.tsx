import { asSentence } from "@omp-app/contracts";
import type { SignedOut } from "@omp-app/contracts/chat-host";
import { LogIn, Play, Replace, RotateCcw, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useStillSignedOut } from "./useStillSignedOut";

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/**
 * A chat nobody is signed in for: what is missing, and Sign in, which signs in through this chat (its page comes as the
 * chat's question). `onRetry`: a turn ended for it, which then goes on by itself. Signed in from anywhere else, a stopped
 * turn has Continue instead, and a notice (`onDismiss`) goes. Without `onSignIn` it is one dim line: an older one, or a
 * subagent's. `tries`: how often a turn stopped for it, one try after the other.
 */
export function SignedOutRow({
  what,
  tries = 1,
  isMissing,
  onSignIn,
  onRetry,
  onSwitchModel,
  onDismiss,
}: {
  readonly what: SignedOut;
  readonly tries?: number | undefined;
  /** Whether that sign-in still is missing. */
  readonly isMissing?: ((what: SignedOut) => Promise<boolean>) | undefined;
  /** Signs in to the provider of that name, or the MCP server (`mcp`); answers whether it is signed in now. */
  readonly onSignIn?: ((name: string, mcp?: boolean) => Promise<boolean>) | undefined;
  readonly onRetry?: (() => Promise<void>) | undefined;
  readonly onSwitchModel?: (() => void) | undefined;
  readonly onDismiss?: (() => void) | undefined;
}): ReactNode {
  const [signingIn, setSigningIn] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const missing = useStillSignedOut(isMissing, what);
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
  // A notice says nothing until it is known to hold: one from before a sign-in comes again as the chat opens.
  if (onRetry === undefined && missing !== true) return null;
  const retry = (): Promise<void> | undefined =>
    onRetry?.().catch((failure: unknown) =>
      setProblem(`Could not retry. ${asSentence(say(failure))}`),
    );
  const back = missing === false && !signingIn;
  return (
    <div
      role="alert"
      data-tour="signed-out"
      className="relative flex flex-col gap-2 rounded-lg border border-[color-mix(in_srgb,var(--warn)_35%,transparent)] bg-[color-mix(in_srgb,var(--warn)_6%,transparent)] p-3"
    >
      <p className={`text-[0.8125rem] font-medium text-t1 ${onDismiss ? "pr-8" : ""}`}>
        {back ? `This chat stopped while ${what.name} was signed out` : what.title}
      </p>
      {!back && (
        <p className="max-w-[75ch] text-[0.8125rem] text-pretty text-t2">
          {what.text}
          {tries > 1 && ` Tried ${tries} times.`}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {back ? (
          <Button size="sm" onClick={() => void retry()}>
            <Play />
            Continue
          </Button>
        ) : (
          <>
            <Button
              size="sm"
              disabled={signingIn}
              onClick={() => {
                setSigningIn(true);
                setProblem(null);
                onSignIn(what.name, what.mcp)
                  .then((signedIn) => (signedIn ? retry() : undefined))
                  .catch((failure: unknown) =>
                    setProblem(`Could not sign in. ${asSentence(say(failure))}`),
                  )
                  .finally(() => setSigningIn(false));
              }}
            >
              <LogIn />
              {signingIn ? "Signing in…" : "Sign in"}
            </Button>
            {onRetry !== undefined && (
              <Button size="sm" variant="secondary" onClick={() => void retry()}>
                <RotateCcw />
                Retry
              </Button>
            )}
          </>
        )}
        {onSwitchModel !== undefined && what.mcp !== true && (
          <Button size="sm" variant="ghost" className="text-t2" onClick={onSwitchModel}>
            <Replace />
            Switch model
          </Button>
        )}
      </div>
      {problem !== null && <p className="text-[0.8125rem] text-err">{problem}</p>}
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
