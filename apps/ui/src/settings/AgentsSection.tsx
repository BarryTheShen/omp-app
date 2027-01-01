import type { AppClient } from "@omp-app/client";
import { AGENTS_AT_WORK_MAX, AgentsPort, asSentence } from "@omp-app/contracts";
import { type ReactNode, useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAgents } from "../standing/useAgents";
import { usePresses } from "../useAtPress";
import { Line } from "./Line";

const LABEL = "Maximum jobs at once";
const choices = Array.from({ length: AGENTS_AT_WORK_MAX }, (_, at) => ({
  value: String(at + 1),
  label: String(at + 1),
}));

/** Settings → App → Agents: how many jobs of the agents that work job by job run at once; nothing where there are none. */
export function AgentsSection({ client }: { readonly client: AppClient }): ReactNode {
  const { agents, atWork } = useAgents(client);
  const [presses, pressed] = usePresses<typeof LABEL, number>();
  const [problem, setProblem] = useState<string | null>(null);
  if (atWork === null || agents.length === 0) return null;
  const set = (next: number): void => {
    setProblem(null);
    presses
      .press(LABEL, next, () => client.port(AgentsPort).setAtWork({ atWork: next }))
      .catch((failure: unknown) =>
        setProblem(
          `Could not save the setting. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
        ),
      );
  };
  return (
    <section aria-label="Agents">
      <h3 className="mt-6 text-xs font-medium text-t3">Agents</h3>
      <Line
        title={LABEL}
        ruled
        words="For all agents together. Additional jobs are queued. Jobs that are waiting for your answer do not count. Each agent's own limits are on its page."
      >
        <Select
          items={choices}
          value={String(pressed[0]?.as ?? atWork)}
          onValueChange={(next) => {
            if (typeof next === "string") set(Number(next));
          }}
        >
          <SelectTrigger
            aria-label={LABEL}
            size="sm"
            className="min-w-20 justify-between dark:bg-transparent"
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
