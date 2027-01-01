/** One message to all agents and chats: its words, whom it goes to and how long it counts, and the ones that were sent. */
import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  BROADCAST_HOURS,
  BROADCAST_TEXT_MAX,
  type Broadcast,
  isBroadcastOver,
  type ThreadId,
} from "@omp-app/contracts";
import { type Dispatch, type SetStateAction, useRef, useState } from "react";
import { Alert, Keyboard, StyleSheet, Text, View } from "react-native";
import {
  backInForm,
  changedToAll,
  countsLine,
  hoursWords,
  newToAll,
  readBy,
  sentLine,
  TO_ALL,
  type ToAllTyped,
  toAllLacks,
} from "../../../ui/src/standing/toAll";
import { agentNamed } from "../../../ui/src/standing/useAgents";
import { useLeftToAll, useToAll } from "../../../ui/src/standing/useToAll";
import { AppSwitch } from "../AppSwitch";
import { Button, kit } from "../dashboard/kit";
import { EntryQuotes } from "../EntryQuotes";
import { useMinutes } from "../inView";
import { sayFailure } from "../panelReads";
import { Md } from "../Rows";
import { Field, Line, Picker } from "../settings/app/kit";
import { colors } from "../theme";
import { FormSheet } from "./FormSheet";

const HOURS = BROADCAST_HOURS.map((value) => ({ value, label: hoursWords(value) }));

export function MessageToAllSheet({
  client,
  visible,
  onOpen,
  onClose,
  onOpenChat,
}: {
  client: AppClient;
  visible: boolean;
  onOpen: () => void;
  onClose: () => void;
  onOpenChat: (chat: ThreadId) => void;
}) {
  // Out of the sheet: one pulled down by a slip of the finger opens again with what was written.
  const [typed, setTyped] = useState(newToAll);
  const [problem, setProblem] = useState<string | null>(null);
  const shown = useRef(visible);
  shown.current = visible;
  const tell = (why: string | null) => {
    setProblem(why);
    // The sheet was shut since: said over what is there now, or nobody would know.
    if (why !== null && !shown.current)
      Alert.alert(TO_ALL.title, why, [
        { text: "Discard", style: "cancel" },
        { text: "Open it", onPress: onOpen },
      ]);
  };
  useLeftToAll(client, (left, why) => {
    setTyped((now) => backInForm(left, now));
    tell(`Could not send the message. ${asSentence(why)}`);
  });
  if (!visible) return null;
  return (
    <Form
      client={client}
      typed={typed}
      onType={setTyped}
      problem={problem}
      onProblem={tell}
      onClose={onClose}
      onOpenChat={(chat) => {
        onClose();
        onOpenChat(chat);
      }}
    />
  );
}

function Form({
  client,
  typed,
  onType,
  problem,
  onProblem,
  onClose,
  onOpenChat,
}: {
  client: AppClient;
  typed: ToAllTyped;
  onType: Dispatch<SetStateAction<ToAllTyped>>;
  problem: string | null;
  onProblem: (why: string | null) => void;
  onClose: () => void;
  onOpenChat: (chat: ThreadId) => void;
}) {
  const { text, to, hours } = typed;
  const { sent, onItsWay, problem: notRead, send, takeBack } = useToAll(client);
  const now = useMinutes() * 60_000;
  const type = (change: Parameters<typeof changedToAll>[1]) =>
    onType((before) => changedToAll(before, change));
  return (
    <FormSheet
      title={TO_ALL.title}
      deed={TO_ALL.send}
      problem={problem}
      typed={typed}
      onDeed={() => {
        const lacks = toAllLacks(typed);
        if (lacks !== null) return lacks;
        onProblem(null);
        onType(newToAll());
        // What was sent stands under the box, where the keys are.
        Keyboard.dismiss();
        send(typed).catch((failure: unknown) => {
          onType((since) => backInForm(typed, since));
          onProblem(`Could not send the message. ${asSentence(sayFailure(failure))}`);
        });
        return null;
      }}
      onCancel={() => {
        onProblem(null);
        onType(newToAll());
        onClose();
      }}
      onPulled={onClose}
    >
      <Text style={kit.muted}>{TO_ALL.about}</Text>
      <Field
        label={TO_ALL.field}
        testID="to-all-text"
        multiline
        autoCapitalize="sentences"
        autoCorrect
        maxLength={BROADCAST_TEXT_MAX}
        style={styles.words}
        value={text}
        onChangeText={(next) => type({ text: next })}
      />
      <View>
        {(["agents", "chats"] as const).map((who) => {
          const label = who === "agents" ? "To your agents" : "To your chats";
          return (
            <Line key={who} title={label}>
              <AppSwitch
                accessibilityLabel={label}
                value={to[who]}
                onValueChange={(on) => type({ to: { ...to, [who]: on } })}
              />
            </Line>
          );
        })}
        <Line
          title={TO_ALL.counts}
          {...(hours === null && to.agents ? { detail: TO_ALL.forGood } : {})}
        >
          <Picker
            label={TO_ALL.counts}
            choices={HOURS}
            chosen={hours}
            onPick={(next) => type({ hours: next })}
          />
        </Line>
      </View>
      {sent === null && notRead !== null ? <Text style={kit.muted}>{notRead}</Text> : null}
      {sent === null || sent.length === 0 ? null : (
        <View style={styles.list}>
          <Text style={styles.head} accessibilityRole="header">
            {TO_ALL.sent}
          </Text>
          {sent.map((one) => (
            <Sent
              key={one.id}
              sent={one}
              onItsWay={onItsWay.has(one.id)}
              now={now}
              onTakeBack={() => {
                onProblem(null);
                takeBack(one.id).catch((failure: unknown) =>
                  onProblem(`Could not withdraw the message. ${asSentence(sayFailure(failure))}`),
                );
              }}
              onOpenChat={onOpenChat}
            />
          ))}
        </View>
      )}
    </FormSheet>
  );
}

/** One that was sent: its words, until when it counts, who has read it, and what takes it back. */
function Sent({
  sent,
  onItsWay,
  now,
  onTakeBack,
  onOpenChat,
}: {
  sent: Broadcast;
  onItsWay: boolean;
  now: number;
  onTakeBack: () => void;
  onOpenChat: (chat: ThreadId) => void;
}) {
  return (
    <View style={kit.card}>
      <Text style={kit.note}>{sentLine(sent, now)}</Text>
      <Md text={sent.text} />
      {sent.quotes.length === 0 ? null : (
        <EntryQuotes quotes={sent.quotes} onOpenChat={onOpenChat} />
      )}
      <Text style={kit.note}>
        {onItsWay ? "Sending…" : `${countsLine(sent, now)} · ${readBy(sent, agentNamed)}`}
      </Text>
      {onItsWay || isBroadcastOver(sent, now) ? null : (
        <View style={kit.row}>
          <Button label={TO_ALL.takeBack} onPress={onTakeBack} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // Of one height, with a scroll of its own: the line being written stays over the keyboard.
  words: { height: 120, textAlignVertical: "top" },
  list: { gap: 10 },
  head: { color: colors.muted, fontSize: 13, fontWeight: "600" },
});
