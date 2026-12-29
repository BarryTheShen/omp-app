/**
 * What a new chat begins as, right above its message box: the program it runs on, of those the server has, and a chat or
 * a persistent agent, which it becomes with its first message. Gone once something was said in it: from then on its row's
 * menu moves it, and its program stays.
 */
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { OMP_ID, RUNS_ON, useNewChatsOn } from "../../ui/src/chat/newChatsOn";
import { PERSISTENT, usePersistentChats } from "../../ui/src/standing/persistentChats";
import type { NativeChat } from "./chat";
import { useChoices } from "./choices";
import { Icon } from "./chrome";
import { Segments } from "./settings/app/kit";
import { colors } from "./theme";

const KINDS = [
  { value: false, label: PERSISTENT.chat },
  { value: true, label: PERSISTENT.agent },
] as const;

export function NewChatKind({ chat }: { readonly chat: NativeChat }) {
  const [persistent, setPersistent] = useState(chat.beginsPersistent);
  const { ids } = usePersistentChats(chat.client);
  // Its menu made it one already: there is nothing left to choose.
  if (chat.threadId !== null && ids.has(chat.threadId)) return null;
  return (
    <View style={styles.kind}>
      {/* Over the choice, in room of their own: nothing moves under the finger or above it as they come. */}
      <Text
        style={[styles.means, !persistent && styles.unsaid]}
        accessibilityElementsHidden={!persistent}
      >
        {PERSISTENT.means}
      </Text>
      <Segments
        label="What this new chat is"
        choices={KINDS}
        chosen={persistent}
        onPick={(picked) => {
          chat.beginsPersistent = picked;
          setPersistent(picked);
        }}
      />
    </View>
  );
}

export function RunsOnChoice({
  chat,
  onPick,
}: {
  readonly chat: NativeChat;
  readonly onPick: (program: string) => void;
}) {
  const { programs } = useNewChatsOn(chat.client);
  const { harness = OMP_ID } = chat;
  const choices = programs.map(({ id, name }) => ({ value: id, label: name }));
  const name = choices.find(({ value }) => value === harness)?.label ?? harness;
  const { open, sheet } = useChoices({ title: RUNS_ON, choices, chosen: harness, onPick });
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${RUNS_ON}: ${name}`}
        onPress={open}
        style={({ pressed }) => [styles.program, pressed && styles.pressed]}
      >
        <Text style={styles.runsOn} numberOfLines={1}>
          {RUNS_ON} <Text style={styles.name}>{name}</Text>
        </Text>
        <Icon name="chevron.up.chevron.down" size={10} color={colors.muted} />
      </Pressable>
      {sheet}
    </>
  );
}

const styles = StyleSheet.create({
  kind: { gap: 6, width: "100%", maxWidth: 360, paddingHorizontal: 12, paddingBottom: 8 },
  means: { color: colors.muted, fontSize: 13, paddingHorizontal: 4 },
  unsaid: { opacity: 0 },
  program: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    minHeight: 44,
    maxWidth: "100%",
    paddingHorizontal: 16,
  },
  pressed: { opacity: 0.6 },
  runsOn: { flexShrink: 1, color: colors.muted, fontSize: 14 },
  name: { color: colors.text },
});
