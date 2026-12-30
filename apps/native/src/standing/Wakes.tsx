/** What wakes an agent, on its page: a row each with its switch; a tap opens its form, Add one for another. */
import {
  AGENT_WAKES_MAX,
  type Agent,
  type AgentWake,
  type AgentWakeKind,
} from "@omp-app/contracts";
import { memo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { kindsToAdd, type WakeTyped, wakeTyped, withWake } from "../../../ui/src/standing/forms";
import { wakeWords } from "../../../ui/src/standing/words";
import { showSheet } from "../actionSheet";
import type { IconName } from "../chrome";
import { Button, kit } from "../dashboard/kit";
import { sendForm } from "./FormSheet";
import { useSaid } from "./useSaid";
import { WakeRow } from "./WakeRow";
import { WakeSheet } from "./WakeSheet";

const ICONS: Readonly<Record<AgentWakeKind, IconName>> = {
  time: "calendar.badge.clock",
  issue: "smallcircle.filled.circle",
  program: "terminal",
  chat: "bubble.left",
};

type Wakes = Agent["wakes"];

export const WakesPart = memo(function WakesPart({
  agent,
  wakes,
  problems,
  onChange,
}: {
  agent: Agent["id"];
  wakes: Wakes;
  /** What wakes it but cannot just now, by the wake's id. */
  problems: Readonly<Record<string, string>>;
  /** Changes the list of them; `on` names which. Rejects with the server's reason. */
  onChange: (on: string, how: (wakes: Wakes) => Wakes) => Promise<void>;
}) {
  const [problem, act] = useSaid();
  /** The form that is open: a new one of this kind, or the one of `wake`. */
  const [form, setForm] = useState<{
    readonly kind: AgentWakeKind;
    readonly wake?: AgentWake;
    readonly typed: WakeTyped;
  } | null>(null);
  const add = () => {
    const kinds = kindsToAdd(wakes);
    showSheet(
      {
        title: "What wakes it",
        options: [...kinds.map(({ label }) => label), "Cancel"],
        cancelButtonIndex: kinds.length,
      },
      (index) => {
        const kind = kinds[index]?.kind;
        if (kind !== undefined) setForm({ kind, typed: wakeTyped() });
      },
    );
  };
  return (
    <>
      {wakes.length === 0 ? (
        <Text style={kit.muted}>Nothing yet: it works when you give it a job.</Text>
      ) : null}
      {wakes.map((wake) => (
        <WakeRow
          key={wake.id}
          icon={ICONS[wake.kind]}
          words={wakeWords(wake)}
          text={wake.text}
          failing={problems[wake.id]}
          on={wake.on}
          onOpen={() => setForm({ kind: wake.kind, wake, typed: wakeTyped(wake) })}
          onTurn={(on) =>
            act(
              onChange(`wake:${wake.id}`, (now) =>
                now.map((each) => (each.id === wake.id ? { ...each, on } : each)),
              ),
            )
          }
        />
      ))}
      {wakes.length < AGENT_WAKES_MAX ? (
        <View style={styles.add}>
          <Button label="Add" accessibilityLabel="Add what wakes it" onPress={add} />
        </View>
      ) : null}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      {form === null ? null : (
        <WakeSheet
          agent={agent}
          wakes={wakes}
          {...form}
          onClose={() => setForm(null)}
          onSave={(wake, typed) => {
            setForm(null);
            sendForm(
              onChange(`wake:${wake.id}`, (now) => withWake(now, wake)),
              () => setForm({ ...form, typed }),
            );
          }}
          onRemove={(id) => {
            setForm(null);
            void act(onChange(`wake:${id}`, (now) => now.filter((each) => each.id !== id)));
          }}
        />
      )}
    </>
  );
});

const styles = StyleSheet.create({ add: { alignItems: "flex-start" } });
