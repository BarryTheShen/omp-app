/**
 * Settings → App, as the web app's App page (`apps/ui/src/settings/AppPage.tsx`) on a phone: the omp-app the server
 * runs and its updates, the look's theme, quick prompts, the server this iPhone is paired with, the omp the chats run on
 * and its nightly updates, search by meaning, the paired devices, sharing, and the debug log. The desktop's parts (keys,
 * voice, workspaces, the desktop app's own update) are not here.
 */
import type { AppClient } from "@omp-app/client";
import { ScrollView, StyleSheet } from "react-native";
import { colors } from "../theme";
import { DevicesPart } from "./app/DevicesPart";
import { LookPart } from "./app/LookPart";
import { NotificationsPart } from "./app/NotificationsPart";
import { OmpPart } from "./app/OmpPart";
import { SearchPart } from "./app/SearchPart";
import { DebugPart, QuickPromptsPart, ServerPart, SharingPart } from "./app/SmallParts";
import { VersionPart } from "./app/VersionPart";

export function AppScreen({
  client,
  origin,
  onForget,
}: {
  client: AppClient;
  origin: string;
  onForget: () => void;
}) {
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      // Any drag puts the keyboard away, as in Settings' other pages: scrolling up from a field to the parts below it
      // left the keyboard over them.
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
    >
      <VersionPart client={client} />
      <LookPart client={client} />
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
});
