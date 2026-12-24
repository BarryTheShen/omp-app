/**
 * Settings → App, as the web app's App page (`apps/ui/src/settings/AppPage.tsx`) on a phone: the omp-app the server
 * runs and its updates, the look's theme, voice input, quick prompts, the server this iPhone is paired with, how long it
 * stays connected after you leave it, the omp the
 * chats run on and its nightly updates, search by meaning, the paired devices, sharing, and the debug log. The
 * desktop's parts (keys, workspaces, the desktop app's own update) are not here.
 */
import type { AppClient } from "@omp-app/client";
import { useRef, useState } from "react";
import {
  type LayoutChangeEvent,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Icon } from "../chrome";
import { colors } from "../theme";
import { BundlePart } from "./app/BundlePart";
import { DevicesPart } from "./app/DevicesPart";
import { LookPart } from "./app/LookPart";
import { NotificationsPart } from "./app/NotificationsPart";
import { OmpPart } from "./app/OmpPart";
import { SearchPart } from "./app/SearchPart";
import { DebugPart, QuickPromptsPart, ServerPart, SharingPart } from "./app/SmallParts";
import { StayPart } from "./app/StayPart";
import { VersionPart } from "./app/VersionPart";
import { VoicePart } from "./app/VoicePart";
import { WhatsNewSheet } from "./WhatsNewSheet";

/** The part a search's section is in: Group tool calls is in Look. */
const PART_OF: Readonly<Record<string, string>> = { "group-tools": "look" };
/** How long after the screen opens its section is kept in view while the parts above it fill in (each reads its own). */
const KEEP_SECTION_MS = 2000;

export function AppScreen({
  client,
  origin,
  onForget,
  section,
}: {
  client: AppClient;
  origin: string;
  onForget: () => void;
  /** The section a settings search opened (`SettingsScreen`'s `PHONE_SECTIONS`): the screen opens at it. */
  section?: string;
}) {
  const [whatsNew, setWhatsNew] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const opened = useRef(Date.now());
  const wanted = section === undefined ? undefined : (PART_OF[section] ?? section);
  // A part laid out, or moved by the parts above it as they read in: the wanted one is brought to the top.
  const at = (part: string) => ({
    onLayout: (event: LayoutChangeEvent) => {
      if (part !== wanted || Date.now() - opened.current > KEEP_SECTION_MS) return;
      scroll.current?.scrollTo({ y: Math.max(0, event.nativeEvent.layout.y - 8), animated: false });
    },
  });
  return (
    <ScrollView
      ref={scroll}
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
      <View {...at("version")}>
        <VersionPart client={client} />
      </View>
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
      <View {...at("look")}>
        <LookPart client={client} />
      </View>
      <View {...at("voice")}>
        <VoicePart client={client} />
      </View>
      <View {...at("quick-prompts")}>
        <QuickPromptsPart />
      </View>
      <View {...at("server")}>
        <ServerPart origin={origin} onForget={onForget} />
      </View>
      <View {...at("stay")}>
        <StayPart />
      </View>
      <View {...at("omp")}>
        <OmpPart client={client} />
      </View>
      <View {...at("search")}>
        <SearchPart client={client} />
      </View>
      <View {...at("devices")}>
        <DevicesPart client={client} />
      </View>
      <View {...at("notifications")}>
        <NotificationsPart client={client} />
      </View>
      <View {...at("sharing")}>
        <SharingPart client={client} />
      </View>
      <View {...at("debug-log")}>
        <DebugPart client={client} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  // The sections have the page's margin of their own: a second one here set them off from every other page's.
  content: { gap: 6, paddingTop: 16, paddingBottom: 48 },
  intro: { color: colors.muted, fontSize: 14, lineHeight: 20, paddingHorizontal: 16 },
  whatsNew: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 12,
    marginTop: 8,
    marginHorizontal: 16,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  whatsNewText: { flex: 1, color: colors.text, fontSize: 16 },
  pressed: { opacity: 0.6 },
});
