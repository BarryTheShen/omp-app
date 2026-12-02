/**
 * The dashboard, as the omp app's on a phone (`docs/using.md`, "The dashboard"): a bar at its top goes to each part,
 * one part on screen at a time. Opened from the gauge at the foot of the chat list, which counts what waits for you
 * here.
 */
import type { AppClient } from "@omp-app/client";
import type { FolderPath, ThreadId, WorkspaceRelativePath } from "@omp-app/contracts";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRunningChats } from "../../ui/src/sidebar/useRunningChats";
import { ChatsPart } from "./dashboard/ChatsPart";
import { OverviewPart } from "./dashboard/OverviewPart";
import { QuestionsPart } from "./dashboard/QuestionsPart";
import { colors } from "./theme";

const PARTS = ["Overview", "Questions", "Chats"] as const;
type Part = (typeof PARTS)[number];

export function DashboardScreen({
  client,
  onOpenChat,
  onOpenFile,
}: {
  client: AppClient;
  onOpenChat: (threadId: ThreadId, folder: FolderPath | null) => void;
  onOpenFile: (folder: FolderPath, path: WorkspaceRelativePath) => void;
}) {
  const [part, setPart] = useState<Part>("Overview");
  const running = useRunningChats(client);
  return (
    <View style={styles.screen}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.barArea}
        contentContainerStyle={styles.bar}
        accessibilityRole="tablist"
      >
        {PARTS.map((each) => (
          <Pressable
            key={each}
            accessibilityRole="tab"
            accessibilityState={{ selected: each === part }}
            onPress={() => setPart(each)}
            style={[styles.tab, each === part && styles.tabOn]}
          >
            <Text style={[styles.tabText, each === part && styles.tabTextOn]}>{each}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <ScrollView key={part} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
        {part === "Overview" ? <OverviewPart client={client} running={running} /> : null}
        {part === "Questions" ? (
          <QuestionsPart client={client} onOpenChat={onOpenChat} onOpenFile={onOpenFile} />
        ) : null}
        {part === "Chats" ? (
          <ChatsPart client={client} running={running} onOpenChat={onOpenChat} />
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  barArea: {
    flexGrow: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  bar: { gap: 6, paddingHorizontal: 12, paddingVertical: 8 },
  tab: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
    backgroundColor: colors.surface,
  },
  tabOn: { backgroundColor: colors.accent },
  tabText: { color: colors.text, fontSize: 14, fontWeight: "500" },
  tabTextOn: { color: colors.onAccent, fontWeight: "600" },
});
