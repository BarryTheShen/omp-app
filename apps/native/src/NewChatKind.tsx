/**
 * What a new chat begins as, right above its message box: a chat, or a persistent agent, which it becomes with its first
 * message. Gone once something was said in it: from then on its row's menu moves it.
 */
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { PERSISTENT, usePersistentChats } from "../../ui/src/standing/persistentChats";
import type { NativeChat } from "./chat";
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

const styles = StyleSheet.create({
  kind: { gap: 6, width: "100%", maxWidth: 360, paddingHorizontal: 12, paddingBottom: 8 },
  means: { color: colors.muted, fontSize: 13, paddingHorizontal: 4 },
  unsaid: { opacity: 0 },
});
