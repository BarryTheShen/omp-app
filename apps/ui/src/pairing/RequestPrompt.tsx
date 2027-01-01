import type { AppClient } from "@omp-app/client";
import { DevicesPort, type PairingRequest } from "@omp-app/contracts";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { notifyDesktop } from "../desktop/bridge";
import { useGone } from "../useAtPress";
import { askTitle, SEVERAL_ASK, useAskedFrom } from "./askedFrom";
import { DEVICE_KIND_WORDS } from "./deviceKinds";
import { panelWarning } from "./panelWords";
import { usePairingRequests } from "./requests";

const failureText = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/**
 * On every paired page: a device asking to pair opens a prompt with its name, where it asks from and the 6 digits it
 * shows, to allow or deny; in the desktop window a notification says so too. All that wait stand in it side by side: with
 * one at a time, a stranger who asked first was taken for the person's own. Esc puts the prompt away (the requests stay
 * in Settings → Devices); it closes by itself when they are answered elsewhere or end.
 */
export function RequestPrompt({ client }: { readonly client: AppClient }): ReactNode {
  const requests = usePairingRequests(client);
  const [putAway, setPutAway] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);
  // Answered, it goes at the press; refused by the server, it is back with why. The others take no press until this one's
  // answer is in: a double click never answers one that moved under it.
  const { gone: answered, away } = useGone<string>();
  const fromOf = useAskedFrom(client, requests);
  const told = useRef(new Set<string>());

  useEffect(() => {
    for (const request of requests) {
      if (told.current.has(request.id)) continue;
      told.current.add(request.id);
      if (!document.hasFocus()) {
        const notice = panelWarning(request);
        notifyDesktop(
          "A device wants to pair",
          `${request.name} shows ${request.code}${notice === null ? "" : `. ${notice}`}`,
        );
      }
    }
  }, [requests]);

  const shown = requests.filter((each) => !putAway.has(each.id) && !answered.has(each.id));
  const answer = (request: PairingRequest, allow: boolean): void => {
    setProblem(null);
    const devices = client.port(DevicesPort);
    const requestId = request.id;
    away(requestId, () =>
      allow ? devices.allow({ requestId }) : devices.deny({ requestId }),
    ).catch((failure: unknown) => setProblem(failureText(failure)));
  };

  return (
    <AlertDialog
      open={shown.length > 0}
      onOpenChange={(open) => {
        if (!open) setPutAway((now) => new Set([...now, ...shown.map(({ id }) => id)]));
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{askTitle(shown.length)}</AlertDialogTitle>
          <AlertDialogDescription>
            {shown.length > 1 && <b className="font-medium text-t1">{SEVERAL_ASK} </b>}A paired
            device can use the app as you, including your chats, files and settings.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="-mx-1 grid max-h-[55dvh] gap-4 overflow-y-auto px-1">
          {shown.map((request) => (
            <li key={request.id} aria-label={request.name} className="grid gap-2">
              <p className="text-sm text-t2">
                <b className="font-medium text-t1">{request.name}</b> (
                {DEVICE_KIND_WORDS[request.kind]}) asks to pair. {fromOf(request)}
              </p>
              {panelWarning(request) !== null && (
                <p className="text-sm font-medium text-t1">{panelWarning(request)}</p>
              )}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-l2 px-3 py-2">
                <div className="grid flex-1 gap-1">
                  <span className="text-xs text-t3">The device should show the same digits:</span>
                  <span className="text-3xl font-medium tracking-wider whitespace-nowrap text-t1 tabular-nums">
                    {request.code.slice(0, 3)} {request.code.slice(3)}
                  </span>
                </div>
                <div className="ml-auto flex gap-2">
                  <Button
                    variant="outline"
                    disabled={answered.size > 0}
                    onClick={() => answer(request, false)}
                  >
                    Deny
                  </Button>
                  <Button disabled={answered.size > 0} onClick={() => answer(request, true)}>
                    Allow
                  </Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
        <p className="text-xs text-t3">
          <b className="font-medium">Allow</b> only if the digits match and you just asked on that
          device. <b className="font-medium">Deny</b> rejects the request, and the device can ask
          again. Esc closes this window. The request stays in Settings → App → Devices.
        </p>
        {problem !== null && (
          <p role="alert" className="text-sm text-bad-ink">
            {problem}
          </p>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
