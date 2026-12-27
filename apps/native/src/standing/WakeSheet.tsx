/** The form of one thing that wakes an agent: a new one, or one that is there, with what takes it away. */
import {
  AGENT_WAKE_TEXT_MAX,
  type Agent,
  type AgentWake,
  type AgentWakeKind,
} from "@omp-app/contracts";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  WAKE_HINTS,
  WAKE_TEXT_LABELS,
  WAKE_TITLES,
  type WakeTyped,
  wakeCommand,
  wakeOf,
} from "../../../ui/src/standing/forms";
import { useTyped } from "../../../ui/src/standing/typed";
import { clockWords, WEEK, zoneHere } from "../../../ui/src/standing/words";
import { Button, kit } from "../dashboard/kit";
import { Command, Field } from "../settings/app/kit";
import { FormSheet } from "./FormSheet";
import { Pick, TimeOfDay } from "./TimeOfDay";

const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export function WakeSheet({
  agent,
  kind,
  wake,
  wakes,
  typed: first,
  onSave,
  onRemove,
  onClose,
}: {
  agent: Agent["id"];
  kind: AgentWakeKind;
  /** The one it changes. */
  wake?: AgentWake;
  /** All of the agent's. */
  wakes: Agent["wakes"];
  /** What stands in the form as it opens. */
  typed: WakeTyped;
  onSave: (wake: AgentWake, typed: WakeTyped) => void;
  onRemove: (id: string) => void;
  onClose: () => void;
}) {
  // Kept when the sheet is pulled down: a slip of the finger is not a Cancel.
  const [changed, setChanged] = useTyped<WakeTyped>(`wake:${agent}:${wake?.id ?? kind}`);
  const typed = changed ?? first;
  const [copied, setCopied] = useState(false);
  const type = (part: Partial<WakeTyped>) => setChanged({ ...typed, ...part });
  const zone = wake?.kind === "time" ? wake.zone : zoneHere();
  const command = wakeCommand(agent, typed.name);
  return (
    <FormSheet
      title={WAKE_TITLES[kind]}
      deed={wake === undefined ? "Add" : "Save"}
      typed={changed}
      onCancel={() => {
        setChanged(null);
        onClose();
      }}
      onPulled={onClose}
      onDeed={() => {
        const next = wakeOf(kind, typed, wakes, wake);
        if (typeof next === "string") return next;
        setChanged(null);
        onSave(next, typed);
        return null;
      }}
    >
      {kind === "time" ? (
        <>
          <View style={styles.days} accessibilityLabel="Days">
            {WEEK.map(({ day, name }) => {
              const on = typed.days.includes(day);
              return (
                <Pick
                  key={day}
                  label={name}
                  says={DAY_NAMES[day] ?? name}
                  role="checkbox"
                  chosen={on}
                  style={styles.day}
                  onPress={() =>
                    type({
                      days: on ? typed.days.filter((each) => each !== day) : [...typed.days, day],
                    })
                  }
                />
              );
            })}
          </View>
          <Text style={[kit.text, styles.clock]}>
            {clockWords(typed.at)}
            {zone === zoneHere() ? "" : `, ${zone}`}
          </Text>
          <TimeOfDay at={typed.at} onChange={(at) => type({ at })} />
        </>
      ) : null}
      {kind === "issue" ? (
        <>
          <Field
            label="Repository"
            placeholder="owner/name"
            value={typed.repo}
            onChangeText={(repo) => type({ repo })}
          />
          <Field
            label="Whose issues"
            hint={WAKE_HINTS.by}
            value={typed.by}
            onChangeText={(by) => type({ by })}
          />
          <Field
            label="Only with this label (may stay empty)"
            maxLength={50}
            value={typed.label}
            onChangeText={(label) => type({ label })}
          />
        </>
      ) : null}
      {kind === "program" ? (
        <>
          <Field
            label="The program's name"
            maxLength={32}
            value={typed.name}
            onChangeText={(name) => {
              type({ name });
              setCopied(false);
            }}
          />
          <View style={styles.command}>
            <Text style={kit.muted}>{WAKE_HINTS.program}</Text>
            <Command text={command} />
            <View style={kit.row}>
              <Button
                label={copied ? "Copied" : "Copy"}
                accessibilityLabel={copied ? "Copied" : "Copy the command"}
                disabled={typed.name.trim() === ""}
                onPress={() => void Clipboard.setStringAsync(command).then(() => setCopied(true))}
              />
            </View>
          </View>
        </>
      ) : null}
      {kind === "chat" ? <Text style={kit.muted}>{WAKE_HINTS.chat}</Text> : null}
      <Field
        label={WAKE_TEXT_LABELS[kind]}
        testID="wake-text"
        multiline
        autoCapitalize="sentences"
        autoCorrect
        maxLength={AGENT_WAKE_TEXT_MAX}
        style={styles.text}
        value={typed.text}
        onChangeText={(text) => type({ text })}
      />
      {wake === undefined ? null : (
        <View style={kit.row}>
          <Button
            label="Remove"
            onPress={() => {
              setChanged(null);
              onRemove(wake.id);
            }}
          />
        </View>
      )}
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  days: { flexDirection: "row" },
  day: { flex: 1 },
  clock: { textAlign: "center", fontSize: 20, fontVariant: ["tabular-nums"] },
  command: { gap: 8 },
  // Of one height: a field that grew with its words pushed what is under it down with each line.
  text: { height: 110, textAlignVertical: "top" },
});
