import type { AppClient } from "@omp-app/client";
import type { ThreadId } from "@omp-app/contracts";
import { type ReactNode, Suspense, useState } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Boundary } from "../../Boundary";
import type { ChatTarget } from "../../chat/controller";
import { loadable } from "../../loadable";
import { useWaitProbe } from "../../perf/waits";

/** The round's window, loaded a little after the app is ready (`preloadPages`), or when it is first opened. */
export const questionRound = loadable("questions one at a time", () =>
  import("./QuestionRound").then((module) => module.QuestionRound),
);
const QuestionRound = questionRound.Component;

/** What a round asks: what the person can answer, or what they have to do themselves. */
export type Asks = "answer" | "toDo";

/**
 * The questions that wait, one at a time in a window over the app, while `asks` says which. It stands beside the button
 * that opens it, not inside: the button goes with the last question, and the round's end is still to be seen.
 */
export function RoundDialog({
  client,
  chat,
  asks,
  onClose,
  onOpenChat,
}: {
  readonly client: AppClient;
  /** Only this chat's questions; null: every chat's. */
  readonly chat: ThreadId | null;
  /** Null: it is closed. */
  readonly asks: Asks | null;
  readonly onClose: () => void;
  readonly onOpenChat?: ((target: ChatTarget) => void) | undefined;
}): ReactNode {
  const [drawn, setDrawn] = useState(false);
  useWaitProbe(client, "questions: one at a time", asks !== null && !drawn, "questions");
  /** Why an answer did not go through after the round was left. */
  const [lost, setLost] = useState<string | null>(null);
  const close = (): void => {
    setDrawn(false);
    onClose();
  };
  return (
    <>
      {asks !== null && (
        <Boundary onClose={close}>
          <Suspense fallback={null}>
            <QuestionRound
              client={client}
              chat={chat}
              asks={asks}
              onDrawn={() => setDrawn(true)}
              onLost={setLost}
              onClose={close}
              onOpenChat={onOpenChat}
            />
          </Suspense>
        </Boundary>
      )}
      <AlertDialog
        open={lost !== null}
        onOpenChange={(open) => {
          if (!open) setLost(null);
        }}
      >
        {lost !== null && (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Not sent</AlertDialogTitle>
              <AlertDialogDescription>
                An answer did not go through: {lost}. Its question still waits for you.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <Button className="justify-self-end max-sm:h-11" onClick={() => setLost(null)}>
              OK
            </Button>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </>
  );
}
