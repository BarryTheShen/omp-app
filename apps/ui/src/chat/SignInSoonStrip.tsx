import { asSentence } from "@omp-app/contracts";
import { memo, type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ChatController } from "./controller";
import { useSignInSoon } from "./signInSoon";

/**
 * Over the message box: the sign-in the chat's model needs ends within days, and can be made again now, with nothing
 * stopped. `hidden` while the chat asks something, the sign-in's own page among it, and for a chat whose accounts are not
 * omp's.
 */
export const SignInSoonStrip = memo(function SignInSoonStrip({
  controller,
  provider,
  hidden,
}: {
  readonly controller: ChatController;
  /** omp's id of the provider the chat's model is of. */
  readonly provider: string | undefined;
  readonly hidden: boolean;
}): ReactNode {
  const soon = useSignInSoon(controller.client, provider);
  const [signingIn, setSigningIn] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (soon === null || hidden) return null;
  const signIn = (): void => {
    setSigningIn(true);
    setProblem(null);
    controller
      .signBackIn(soon.name)
      .then((signedIn) => {
        if (signedIn) soon.done();
      })
      .catch((failure: unknown) =>
        setProblem(
          `Could not sign in. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
        ),
      )
      .finally(() => setSigningIn(false));
  };
  return (
    <div className="px-4 pb-2 max-sm:px-2">
      <section
        aria-label={`${soon.name}'s sign-in`}
        className="mx-auto flex max-w-[720px] flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-[color-mix(in_srgb,var(--warn)_35%,transparent)] bg-[color-mix(in_srgb,var(--warn)_6%,transparent)] py-2 pr-2 pl-3"
      >
        <p className="min-w-0 flex-1 basis-56 text-[0.8125rem] text-pretty text-t2">
          <span className="font-medium text-t1">{`${soon.name}'s sign-in expires ${soon.left}.`}</span>
          {" Chats that use it then stop."}
        </p>
        <span className="flex gap-1">
          <Button size="sm" disabled={signingIn} onClick={signIn}>
            {signingIn ? "Signing in…" : "Sign in again"}
          </Button>
          <Button size="sm" variant="ghost" className="text-t2" onClick={soon.later}>
            Later
          </Button>
        </span>
        {problem !== null && (
          <p role="alert" className="basis-full text-[0.8125rem] text-err">
            {problem}
          </p>
        )}
      </section>
    </div>
  );
});
