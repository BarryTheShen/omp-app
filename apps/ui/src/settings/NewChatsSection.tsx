import type { AppClient } from "@omp-app/client";
import { asSentence } from "@omp-app/contracts";
import { type ReactNode, useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { newChatsOn, STANDARD, useNewChatsOn } from "../chat/newChatsOn";
import { Line } from "./Line";

/** Settings → App → New chats: the program they run on, for every device; nothing where the server has omp alone. */
export function NewChatsSection({ client }: { readonly client: AppClient }): ReactNode {
  const { programs, standard } = useNewChatsOn(client);
  const [problem, setProblem] = useState<string | null>(null);
  if (programs.length === 0) return null;
  const choices = programs.map(({ id, name }) => ({ value: id, label: name }));
  return (
    <section aria-label="New chats">
      <h3 className="mt-6 text-xs font-medium text-t3">New chats</h3>
      <Line title={STANDARD.title} words={STANDARD.words}>
        <Select
          items={choices}
          value={standard}
          onValueChange={(next) => {
            if (typeof next !== "string" || next === standard) return;
            setProblem(null);
            newChatsOn(client)
              .set(next)
              .catch((failure: unknown) =>
                setProblem(
                  `Could not save the setting. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
                ),
              );
          }}
        >
          <SelectTrigger
            aria-label={STANDARD.title}
            size="sm"
            className="min-w-28 justify-between dark:bg-transparent"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choices.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Line>
      {problem !== null && (
        <p role="alert" className="pb-2 text-xs text-bad-ink">
          {problem}
        </p>
      )}
    </section>
  );
}
