import type { AppClient } from "@omp-app/client";
import { YOUR_YES_LINE_MAX, YOUR_YES_LINES_MAX, YourYes, YourYesPort } from "@omp-app/contracts";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { afterOutage, follow } from "../follow";
import { checkedBy, lastSeen, useLastSeen } from "../lastSeen";

const kept = lastSeen("your-yes", checkedBy(YourYes));

const failureText = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/** The list typed as text, one line each; blank ones are left out. */
export const linesFrom = (text: string): string[] =>
  text.split("\n").flatMap((line) => line.trim() || []);

/** Why the server would not take this list; null: it does. */
export function listProblem(lines: readonly string[]): string | null {
  if (lines.length > YOUR_YES_LINES_MAX) return `At most ${YOUR_YES_LINES_MAX} lines.`;
  const long = lines.find((line) => line.length > YOUR_YES_LINE_MAX);
  return long === undefined
    ? null
    : `“${long.slice(0, 30)}…” is longer than ${YOUR_YES_LINE_MAX} letters.`;
}

/** Settings → App → What needs your yes: what chats and agents ask you about first (`A0.yourYes`), one a line. */
export function YourYesSection({ client }: { readonly client: AppClient }): ReactNode {
  const [list, setList] = useLastSeen(kept);
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!client.hasCapability("host.your-yes")) return;
    let alive = true;
    const read = (): void =>
      void client
        .port(YourYesPort)
        .read({})
        .then(
          (now) => alive && setList(now),
          () => undefined,
        );
    read();
    const stopChanges = follow(client.subscribe(YourYesPort, "changed"), setList);
    const stopOutages = afterOutage(client, read);
    return () => {
      alive = false;
      stopChanges();
      stopOutages();
    };
  }, [client, setList]);
  if (list === null || !client.hasCapability("host.your-yes")) return null;
  const saved = list.lines.join("\n");
  const text = typed ?? saved;
  const lines = linesFrom(text);
  const same = lines.join("\n") === saved;
  const save = (next: readonly string[]): void => {
    const wrong = listProblem(next);
    setProblem(wrong);
    if (wrong !== null) return;
    setSaving(true);
    client
      .port(YourYesPort)
      .save({ lines: [...next] })
      .then(
        (now) => {
          setList(now);
          setTyped(null);
        },
        (failure: unknown) => setProblem(`Not saved: ${failureText(failure)}`),
      )
      .finally(() => setSaving(false));
  };
  return (
    <section aria-label="What needs your yes" data-tour="your-yes">
      <h3 className="mt-6 text-xs font-medium text-t3">What needs your yes</h3>
      <div className="border-b border-l1 py-3">
        <p className="text-sm text-t1">What chats and agents ask you about before they do it</p>
        <p className="mt-0.5 text-xs text-t3">
          One a line, in your words. A yes covers the one matter you were asked about. Every chat is
          told this list as it starts; only you can change it, on your own devices.
        </p>
        {list.lost && (
          <p role="alert" className="mt-2 text-xs text-bad-ink">
            Your list was changed by a program on the app's computer. The app's own list holds until
            you save yours again.
          </p>
        )}
        <textarea
          aria-label="What needs your yes, one a line"
          value={text}
          rows={Math.min(12, Math.max(4, text.split("\n").length + 1))}
          onChange={(event) => setTyped(event.target.value)}
          className="mt-2 block w-full resize-y rounded-md border border-l2 bg-transparent px-3 py-2 text-sm leading-relaxed text-t1 outline-none focus:border-l4 max-sm:text-base"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            aria-label="Save what needs your yes"
            disabled={saving || (same && !list.lost)}
            onClick={() => save(lines)}
          >
            Save
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={saving || (same && saved === list.standard.join("\n"))}
            onClick={() => setTyped(list.standard.join("\n"))}
          >
            Use the app's list
          </Button>
          {problem !== null && (
            <span role="alert" className="text-xs text-bad-ink">
              {problem}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
