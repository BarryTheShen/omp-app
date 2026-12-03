/**
 * Settings → App, as the web app's App page (`apps/ui/src/settings/AppPage.tsx`) on a phone: the omp-app the server
 * runs and its updates, the look's theme, voice input, quick prompts, the server this iPhone is paired with, the omp the
 * chats run on and its nightly updates, search by meaning, the paired devices, sharing, and the debug log. The
 * desktop's parts (keys, workspaces, the desktop app's own update) are not here.
 */
import type { AppClient } from "@omp-app/client";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text } from "react-native";
import { Icon } from "../chrome";
import { colors } from "../theme";
import { BundlePart } from "./app/BundlePart";
import { DevicesPart } from "./app/DevicesPart";
import { LookPart } from "./app/LookPart";
import { NotificationsPart } from "./app/NotificationsPart";
import { OmpPart } from "./app/OmpPart";
import { SearchPart } from "./app/SearchPart";
import { DebugPart, QuickPromptsPart, ServerPart, SharingPart } from "./app/SmallParts";
import { VersionPart } from "./app/VersionPart";
import { VoicePart } from "./app/VoicePart";
import { WhatsNewSheet } from "./WhatsNewSheet";

export function AppScreen({
  client,
  origin,
  onForget,
}: {
  client: AppClient;
  origin: string;
  onForget: () => void;
}) {
  const [whatsNew, setWhatsNew] = useState(false);
  return (
    <ScrollView
      automaticallyAdjustsScrollIndicatorInsets={false}
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      // Any drag puts the keyboard away, as in Settings' other pages: scrolling up from a field to the parts below it
      // left the keyboard over them.
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
    >
      <Text style={styles.intro}>
        Its version, how it looks, voice input, the server it is connected to, the omp it runs, the
        devices paired with it, and its debug log.
      </Text>
      <VersionPart client={client} />
      <BundlePart />
      <Pressable
        accessibilityRole="button"
        onPress={() => setWhatsNew(true)}
        style={({ pressed }) => [styles.whatsNew, pressed && styles.pressed]}
      >
        <Icon name="sparkles" size={16} color={colors.muted} />
        <Text style={styles.whatsNewText}>What's new</Text>
        <Icon name="chevron.right" size={12} color={colors.muted} />
      </Pressable>
      <WhatsNewSheet open={whatsNew} onClose={() => setWhatsNew(false)} />
      <LookPart client={client} />
      <VoicePart client={client} />
      <QuickPromptsPart />
      <ServerPart origin={origin} onForget={onForget} />
      <OmpPart client={client} />
      <SearchPart client={client} />
      <DevicesPart client={client} />
      <NotificationsPart client={client} />
      <SharingPart client={client} />
      <DebugPart client={client} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { gap: 6, padding: 16, paddingBottom: 48 },
  intro: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  whatsNew: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 12,
    marginTop: 8,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  whatsNewText: { flex: 1, color: colors.text, fontSize: 16 },
  pressed: { opacity: 0.6 },
});
