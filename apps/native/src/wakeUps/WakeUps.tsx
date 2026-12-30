/** A chat's wake-ups: a row each with its switch, and the form of one. In the chat's own sheet and in Settings. */
import type { AppClient } from "@omp-app/client";
import {
  type ThreadId,
  WAKE_UP_TEXT_MAX,
  WAKE_UPS_MAX,
  type WakeUp,
  type WakeUpId,
} from "@omp-app/contracts";
import { StyleSheet, Text, View } from "react-native";
import { useTyped } from "../../../ui/src/standing/typed";
import { zoneHere } from "../../../ui/src/standing/words";
import { removeWakeUp, setWakeUp } from "../../../ui/src/wakeUps/useWakeUps";
import {
  WAKE_UPS,
  type WakeUpTyped,
  wakeUpLine,
  wakeUpOf,
  wakeUpTime,
  wakeUpTurned,
  wakeUpTyped,
} from "../../../ui/src/wakeUps/words";
import { Button, kit } from "../dashboard/kit";
import { useMinutes } from "../inView";
import { Field } from "../settings/app/kit";
import { FormInSheet, sendForm } from "../standing/FormSheet";
import { useSaid } from "../standing/useSaid";
import { WakeRow } from "../standing/WakeRow";
import { WakeTime } from "../standing/WakeTime";

/** The form that is open: of a new one, or of the one with this id. */
export interface WakeUpFormOpen {
  readonly of: WakeUpId | null;
  readonly typed: WakeUpTyped;
}

const empty = (promise: Promise<null>): Promise<void> => promise.then(() => undefined);

/** The form of one chat's as it was left: a sheet pulled down by a slip of the finger is no Cancel. */
export function useWakeUpForm(chat: ThreadId, its: readonly WakeUp[] | null) {
  const [form, setForm] = useTyped<WakeUpFormOpen>(`wake-ups:${chat}`);
  // Taken away meanwhile, on another device or by the chat: its form goes with it.
  const there = form === null || form.of === null || (its ?? []).some(({ id }) => id === form.of);
  return [there ? form : null, setForm] as const;
}

export const formOf = (wakeUp: WakeUp | null): WakeUpFormOpen => ({
  of: wakeUp?.id ?? null,
  typed: wakeUpTyped(wakeUp ?? undefined),
});

export function ChatWakeUps({
  client,
  its,
  onOpen,
}: {
  client: AppClient;
  its: readonly WakeUp[];
  /** Opens the form of one, or of a new one. */
  onOpen: (wakeUp: WakeUp | null) => void;
}) {
  const now = useMinutes() * 60_000;
  const [problem, act] = useSaid();
  return (
    <>
      {its.length === 0 ? <Text style={kit.muted}>{WAKE_UPS.none}</Text> : null}
      {its.map((wakeUp) => (
        <WakeRow
          key={wakeUp.id}
          icon="alarm"
          words={wakeUpTime(wakeUp)}
          text={wakeUp.text}
          line={wakeUpLine(wakeUp, now)}
          failing={wakeUp.problem}
          on={wakeUp.on}
          onOpen={() => onOpen(wakeUp)}
          onTurn={(on) => act(empty(setWakeUp(client, wakeUpTurned(wakeUp, on))))}
        />
      ))}
      {its.length < WAKE_UPS_MAX ? (
        <View style={styles.add}>
          <Button label={WAKE_UPS.add} onPress={() => onOpen(null)} />
        </View>
      ) : null}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </>
  );
}

/** The form, for a sheet to show. It is shut at the press: the list shows the change, and a refusal says why. */
export function WakeUpForm({
  client,
  chat,
  form,
  onForm,
}: {
  client: AppClient;
  chat: ThreadId;
  form: WakeUpFormOpen;
  /** Changes what is typed; null: the form is over. */
  onForm: (form: WakeUpFormOpen | null) => void;
}) {
  const { of, typed } = form;
  const type = (part: Partial<WakeUpTyped>) => onForm({ of, typed: { ...typed, ...part } });
  const send = (work: Promise<null>) => {
    onForm(null);
    sendForm(empty(work), () => onForm(form));
  };
  return (
    <FormInSheet
      title={of === null ? WAKE_UPS.add : WAKE_UPS.change}
      deed={of === null ? "Add" : "Save"}
      typed={typed}
      onCancel={() => onForm(null)}
      onDeed={() => {
        const asked = wakeUpOf(typed, chat);
        if (typeof asked === "string") return asked;
        send(setWakeUp(client, asked));
        return null;
      }}
    >
      <WakeTime days={typed.days} at={typed.at} zone={typed.zone} onType={type} />
      {typed.zone === zoneHere() ? null : (
        <View style={styles.add}>
          <Button label={WAKE_UPS.zoneHere} onPress={() => type({ zone: zoneHere() })} />
        </View>
      )}
      <Field
        label={WAKE_UPS.text}
        testID="wake-up-text"
        multiline
        autoCapitalize="sentences"
        autoCorrect
        maxLength={WAKE_UP_TEXT_MAX}
        style={styles.text}
        value={typed.text}
        onChangeText={(text) => type({ text })}
      />
      {of === null ? null : (
        <View style={styles.add}>
          <Button label="Remove" onPress={() => send(removeWakeUp(client, of))} />
        </View>
      )}
    </FormInSheet>
  );
}

const styles = StyleSheet.create({
  add: { alignItems: "flex-start" },
  // Of one height: a field that grew with its words pushed what is under it down with each line.
  text: { height: 110, textAlignVertical: "top" },
});
