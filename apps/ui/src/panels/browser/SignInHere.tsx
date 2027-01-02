import type { AppClient } from "@omp-app/client";
import { Lock } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SIGN_IN_HERE, siteOf, useSignInHere } from "../../chat/signInHere";
import { LiveView } from "./BrowserPanel";

/** A sign-in's page, live, from the app's own browser (`useSignInHere`); it goes with the question it answers. */
export function SignInHere({
  client,
  url,
  name,
  onClose,
}: {
  readonly client: AppClient;
  readonly url: string;
  readonly name: string;
  readonly onClose: () => void;
}): ReactNode {
  const { page, problem } = useSignInHere(client, url);
  const [failed, setFailed] = useState<string | null>(null);
  const site = page === null ? null : siteOf(page.url);
  const wrong = problem ?? failed;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex h-[min(46rem,100%)] flex-col gap-3 max-sm:h-full max-sm:max-h-full max-sm:w-full max-sm:rounded-none sm:max-w-3xl">
        <DialogHeader className="gap-1 pr-10">
          <DialogTitle>Sign in to {name}</DialogTitle>
          <DialogDescription>{SIGN_IN_HERE.live}</DialogDescription>
          {site !== null && (
            <p className="flex min-w-0 items-center gap-1 text-xs text-t2">
              <Lock aria-hidden="true" className="size-3 shrink-0" />
              <span className="truncate">{site}</span>
            </p>
          )}
        </DialogHeader>
        {wrong !== null && (
          <p role="alert" className="text-xs text-bad-ink">
            {wrong}
          </p>
        )}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-l2">
          {page === null ? (
            <p role="status" className="p-4 text-sm text-t2">
              {problem === null ? "Opening the page…" : "Could not open the page."}
            </p>
          ) : (
            <LiveView
              key={page.id}
              client={client}
              id={page.id}
              title={page.title}
              onFail={setFailed}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
