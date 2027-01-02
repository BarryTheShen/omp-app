import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  YOUR_YES_LINE_MAX,
  YOUR_YES_LINES_MAX,
  YourYes,
  YourYesPort,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { afterOutage, follow } from "../follow";
import { checkedBy, lastSeen, useLastSeen } from "../lastSeen";
import { useTyped } from "../standing/typed";

const kept = lastSeen("your-yes", checkedBy(YourYes));

/** What the page says, on the phone too. */
export const YOUR_YES = {
  title: "Actions that need approval",
  about: "Actions that chats and agents ask you about first",
  detail:
    "One per line, in your own words. An approval covers only the matter you were asked about. Every chat receives this list when it starts. Only you can change it, on your own devices.",
  field: "Actions that need approval, one per line",
  lost: "Your list was changed by a program on the server. The app's own list applies until you save yours again.",
  save: "Save list",
  standard: "Use default list",
} as const;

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
    : `“${long.slice(0, 30)}…” is longer than ${YOUR_YES_LINE_MAX} characters.`;
}

/**
 * What needs the person's yes (`A0.yourYes`), as the page that changes it holds it. `list` is null until it is known,
 * and from a server that has none.
 */
export function useYourYes(client: AppClient): {
  readonly list: YourYes | null;
  /** The list as text: what is typed, else what is saved. */
  readonly text: string;
  readonly setText: (text: string) => void;
  readonly problem: string | null;
  readonly canSave: boolean;
  readonly save: () => void;
  /** Whether the field holds something else than the app's own list. */
  readonly canReset: boolean;
  /** Puts the app's own list into the field, to be saved. */
  readonly reset: () => void;
} {
  const [last, setList] = useLastSeen(kept);
  const [typed, setTyped] = useTyped<string>("your-yes");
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
  const list = client.hasCapability("host.your-yes") ? last : null;
  const saved = list?.lines.join("\n") ?? "";
  const standard = list?.standard.join("\n") ?? "";
  const text = typed ?? saved;
  const lines = linesFrom(text);
  const same = lines.join("\n") === saved;
  const save = (): void => {
    const wrong = listProblem(lines);
    setProblem(wrong);
    if (wrong !== null) return;
    setSaving(true);
    client
      .port(YourYesPort)
      .save({ lines })
      .then(
        (now) => {
          setList(now);
          // Typed on since: that is not saved yet.
          setTyped((since) => (since === typed ? null : since));
        },
        (failure: unknown) =>
          setProblem(`Could not save the key. ${asSentence(failureText(failure))}`),
      )
      .finally(() => setSaving(false));
  };
  return {
    list,
    text,
    setText: setTyped,
    problem,
    canSave: list !== null && !saving && (!same || list.lost),
    save,
    canReset: list !== null && !saving && text !== standard,
    reset: () => setTyped(standard),
  };
}
