/** Makes an agent: its name and what it does. The rest is set on its page, which opens once it is there. */
import type { AppClient } from "@omp-app/client";
import { AGENT_BRIEF_MAX, AGENT_NAME_MAX, type AgentId } from "@omp-app/contracts";
import { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { newAgentLacks } from "../../../ui/src/standing/forms";
import { makeAgent } from "../../../ui/src/standing/useAgents";
import { kit } from "../dashboard/kit";
import { sayFailure } from "../panelReads";
import { Field } from "../settings/app/kit";
import { FormSheet } from "./FormSheet";

export function NewAgentSheet({
  client,
  visible,
  taken,
  onMade,
  onClose,
}: {
  client: AppClient;
  visible: boolean;
  /** The ids of the agents there are. */
  taken: readonly AgentId[];
  onMade: (id: AgentId) => void;
  onClose: () => void;
}) {
  // Out of the sheet: one pulled down by a slip of the finger opens again with what was written.
  const [name, setName] = useState("");
  const [brief, setBrief] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const empty = () => {
    setName("");
    setBrief("");
    setProblem(null);
  };
  const make = () => {
    setProblem(null);
    setMaking(true);
    makeAgent(client, name, brief, taken)
      .then(
        (id) => {
          empty();
          onClose();
          onMade(id);
        },
        (failure: unknown) => setProblem(sayFailure(failure)),
      )
      .finally(() => setMaking(false));
  };
  if (!visible) return null;
  return (
    <FormSheet
      title="New agent"
      deed="Make it"
      busy={making}
      problem={problem}
      typed={`${name}\n${brief}`}
      onDeed={() => {
        const lacks = newAgentLacks(name, brief);
        if (lacks === null) make();
        return lacks;
      }}
      onCancel={() => {
        empty();
        onClose();
      }}
      onPulled={onClose}
    >
      <Text style={kit.muted}>
        It does each job in a fresh chat and tells you about it in a thread. You give it jobs, or
        something wakes it: a time, an issue, a program.
      </Text>
      <Field
        label="Name"
        testID="agent-name"
        autoFocus
        autoCapitalize="sentences"
        maxLength={AGENT_NAME_MAX}
        placeholder="Issue keeper"
        value={name}
        onChangeText={setName}
      />
      <Field
        label="What it does"
        testID="agent-brief"
        hint="How it does it, and what it must not do. Every job starts with this."
        multiline
        autoCapitalize="sentences"
        autoCorrect
        maxLength={AGENT_BRIEF_MAX}
        style={styles.brief}
        value={brief}
        onChangeText={setBrief}
      />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  // Of one height, with a scroll of its own: the line being written stays over the keyboard.
  brief: { height: 200, textAlignVertical: "top" },
});
