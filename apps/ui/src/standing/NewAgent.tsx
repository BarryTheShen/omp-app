import type { AppClient } from "@omp-app/client";
import { AGENT_BRIEF_MAX, AGENT_NAME_MAX, type AgentId } from "@omp-app/contracts";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { makeAgent } from "./useAgents";
import { Field } from "./Wakes";

/** Makes an agent from its name and what it does; the rest (what wakes it, what it may use) is on its page. */
export function NewAgent({
  client,
  open,
  onOpenChange,
  taken,
  onMade,
}: {
  readonly client: AppClient;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The ids of the agents there are. */
  readonly taken: readonly AgentId[];
  readonly onMade: (id: AgentId) => void;
}): ReactNode {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New agent</DialogTitle>
            <DialogDescription>
              It does each job in a fresh chat and tells you about it in a thread. You give it jobs,
              or something wakes it: a time, an issue, a program.
            </DialogDescription>
          </DialogHeader>
          <Form
            client={client}
            taken={taken}
            onMade={(id) => {
              onOpenChange(false);
              onMade(id);
            }}
            onCancel={() => onOpenChange(false)}
          />
        </DialogContent>
      )}
    </Dialog>
  );
}

function Form({
  client,
  taken,
  onMade,
  onCancel,
}: {
  readonly client: AppClient;
  readonly taken: readonly AgentId[];
  readonly onMade: (id: AgentId) => void;
  readonly onCancel: () => void;
}): ReactNode {
  const ids = useId();
  const [name, setName] = useState("");
  const [brief, setBrief] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const make = async (): Promise<void> => {
    if (name.trim() === "") {
      setProblem("Give it a name.");
      return;
    }
    if (brief.trim() === "") {
      setProblem("Say what it does.");
      return;
    }
    setProblem(null);
    setMaking(true);
    try {
      onMade(await makeAgent(client, name, brief, taken));
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : String(failure));
      setMaking(false);
    }
  };
  return (
    <form
      className="flex min-w-0 flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void make();
      }}
    >
      <Field id={`${ids}-name`} label="Name">
        <Input
          id={`${ids}-name`}
          autoFocus
          maxLength={AGENT_NAME_MAX}
          placeholder="Issue keeper"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Field
        id={`${ids}-brief`}
        label="What it does"
        hint="How it does it, and what it must not do. Every job starts with this."
      >
        <Textarea
          id={`${ids}-brief`}
          rows={6}
          maxLength={AGENT_BRIEF_MAX}
          value={brief}
          onChange={(event) => setBrief(event.target.value)}
        />
      </Field>
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={making}>
          Make it
        </Button>
      </DialogFooter>
    </form>
  );
}
