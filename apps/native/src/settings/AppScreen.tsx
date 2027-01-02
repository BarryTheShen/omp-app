/**
 * Settings → App: a short list of what the app has to set (`appParts.ts`), as iOS's own Settings, each part on a page of
 * its own (`AppPartScreen`). The parts are the web app's App page (`apps/ui/src/settings/AppPage.tsx`) without the
 * desktop's (keys, workspaces, the desktop app's own update).
 */
import type { AppClient } from "@omp-app/client";
import { type ReactNode, useEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useNewChatsOn } from "../../../ui/src/chat/newChatsOn";
import { serverUpdate } from "../../../ui/src/settings/appUpdates";
import { SectionRow } from "../SettingsScreen";
import { serverUpdateNote, serverUpdateOf, useServerUpdate } from "../serverUpdate";
import { colors } from "../theme";
import { useToTop } from "../toTop";
import { PageTitleContext } from "../UsageTab";
import { BundlePart } from "./app/BundlePart";
import { DevicesPart } from "./app/DevicesPart";
import { LookPart } from "./app/LookPart";
import { NewChatsPart } from "./app/NewChatsPart";
import { NotificationsPart } from "./app/NotificationsPart";
import { OmpPart } from "./app/OmpPart";
import { SearchPart } from "./app/SearchPart";
import { DebugPart, QuickPromptsPart, ServerPart, SharingPart } from "./app/SmallParts";
import { StayPart } from "./app/StayPart";
import { VersionPart } from "./app/VersionPart";
import { VoicePart } from "./app/VoicePart";
import { WakeUpsPart } from "./app/WakeUpsPart";
import { WatchesPart } from "./app/WatchesPart";
import { YourYesPart } from "./app/YourYesPart";
import { APP_PARTS, type AppPart } from "./appParts";
import { WhatsNewSheet } from "./WhatsNewSheet";

export function AppScreen({
  client,
  onPart,
}: {
  client: AppClient;
  onPart: (part: AppPart) => void;
}) {
  const [whatsNew, setWhatsNew] = useState(false);
  const atTop = useToTop();
  const { programs } = useNewChatsOn(client);
  // A newer release for the server is said on the list, as the part that installs it is a page further, and so is how
  // far its install is.
  const { updates, step } = useServerUpdate(client);
  const newer = serverUpdate(updates);
  const version = serverUpdateNote(step) ?? (newer === null ? undefined : `${newer} is available`);
  useEffect(() => {
    serverUpdateOf(client)
      .read()
      .catch(() => undefined);
  }, [client]);
  return (
    <ScrollView
      automaticallyAdjustsScrollIndicatorInsets={false}
      scrollsToTop={atTop}
      style={styles.screen}
      contentContainerStyle={styles.list}
      contentInsetAdjustmentBehavior="automatic"
    >
      {APP_PARTS.map((group, at) => (
        <View key={group[0]?.id}>
          {group
            // (On a server with omp alone there is nothing to choose for them.)
            .filter(({ id }) => id !== "new-chats" || programs.length > 0)
            .map((part) => (
              <SectionRow
                key={part.id}
                label={part.title}
                note={part.id === "version" ? version : undefined}
                onPress={() => onPart(part)}
              />
            ))}
          {at === 0 ? <SectionRow label="What's new" onPress={() => setWhatsNew(true)} /> : null}
        </View>
      ))}
      <WhatsNewSheet open={whatsNew} onClose={() => setWhatsNew(false)} />
    </ScrollView>
  );
}

/** One part's page. `title`: what the header over it says; absent where none does (a wide window). */
export function AppPartScreen({
  client,
  origin,
  part,
  title = null,
  onForget,
}: {
  client: AppClient;
  origin: string;
  part: string;
  title?: string | null;
  onForget: () => void;
}) {
  const atTop = useToTop();
  return (
    <PageTitleContext.Provider value={title}>
      <ScrollView
        automaticallyAdjustsScrollIndicatorInsets={false}
        scrollsToTop={atTop}
        style={styles.screen}
        contentContainerStyle={styles.page}
        contentInsetAdjustmentBehavior="automatic"
        // Any drag puts the keyboard away, as in Settings' other pages: scrolling up from a field to what is below it
        // left the keyboard over it.
        keyboardDismissMode="on-drag"
        // A press on a key counts while the keyboard is up, also in a sheet that a part opened: Save took two.
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {partOn(part, client, origin, onForget)}
      </ScrollView>
    </PageTitleContext.Provider>
  );
}

function partOn(part: string, client: AppClient, origin: string, onForget: () => void): ReactNode {
  switch (part) {
    case "version":
      return (
        <>
          <VersionPart client={client} />
          <BundlePart />
        </>
      );
    case "look":
      return <LookPart client={client} />;
    case "voice":
      return <VoicePart client={client} />;
    case "quick-prompts":
      return <QuickPromptsPart />;
    case "notifications":
      return <NotificationsPart client={client} />;
    case "connection":
      return (
        <>
          <ServerPart origin={origin} onForget={onForget} />
          <StayPart />
        </>
      );
    case "devices":
      return <DevicesPart client={client} />;
    case "your-yes":
      return <YourYesPart client={client} />;
    case "sharing":
      return <SharingPart client={client} />;
    case "new-chats":
      return <NewChatsPart client={client} />;
    case "omp":
      return <OmpPart client={client} />;
    case "wake-ups":
      return <WakeUpsPart client={client} />;
    case "watches":
      return <WatchesPart client={client} />;
    case "search":
      return <SearchPart client={client} />;
    case "debug-log":
      return <DebugPart client={client} />;
    default:
      return null;
  }
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { gap: 28, paddingTop: 8, paddingBottom: 48 },
  // The sections have the page's margin of their own: a second one here set them off from every other page's.
  page: { gap: 6, paddingBottom: 48 },
});
