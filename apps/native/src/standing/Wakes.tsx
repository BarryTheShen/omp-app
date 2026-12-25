/** What wakes an agent, on its page: a row each with its switch; a tap opens its form, Add one for another. */
import {
  AGENT_WAKES_MAX,
  type Agent,
  type AgentWake,
  type AgentWakeKind,
} from "@omp-app/contracts";
import { memo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { kindsToAdd, type WakeTyped, wakeTyped, withWake } from "../../../ui/src/standing/forms";
import { wakeWords } from "../../../ui/src/standing/words";
import { AppSwitch } from "../AppSwitch";
import { showSheet } from "../actionSheet";
import { Icon, type IconName } from "../chrome";
import { Button, kit } from "../dashboard/kit";
import { colors } from "../theme";
import { sendForm } from "./FormSheet";
import { useSaid } from "./useSaid";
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
      {wakes.map((wake) => {
        const words = wakeWords(wake);
        const failing = problems[wake.id];
        return (
          <View key={wake.id} style={styles.row}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[words, wake.text, failing ?? ""]
                .filter((part) => part !== "")
                .join(", ")}
              accessibilityHint="Opens its form"
              onPress={() => setForm({ kind: wake.kind, wake, typed: wakeTyped(wake) })}
              style={({ pressed }) => [styles.words, pressed && styles.pressed]}
            >
              <View style={styles.icon}>
                <Icon name={ICONS[wake.kind]} size={17} color={colors.muted} />
              </View>
              <View style={kit.grow}>
                <Text style={kit.text}>{words}</Text>
                {wake.text === "" ? null : (
                  <Text style={styles.text} numberOfLines={2}>
                    {wake.text}
                  </Text>
                )}
                {failing === undefined ? null : <Text style={styles.failing}>{failing}</Text>}
              </View>
            </Pressable>
            <AppSwitch
              accessibilityLabel={`On: ${words}`}
              value={wake.on}
              onValueChange={(on) =>
                act(
                  onChange(`wake:${wake.id}`, (now) =>
                    now.map((each) => (each.id === wake.id ? { ...each, on } : each)),
                  ),
                )
              }
            />
          </View>
        );
      })}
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

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingRight: 12,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  words: {
    flex: 1,
    flexDirection: "row",
    gap: 10,
    minHeight: 52,
    paddingVertical: 12,
    paddingLeft: 12,
    borderRadius: 12,
  },
  pressed: { opacity: 0.6 },
  icon: { width: 20, alignItems: "center", paddingTop: 1 },
  text: { color: colors.muted, fontSize: 13, lineHeight: 18, marginTop: 2 },
  failing: { color: colors.warning, fontSize: 13, lineHeight: 18, marginTop: 2 },
  add: { alignItems: "flex-start" },
});
