/**
 * The dashboard, as the omp app's on a phone (`docs/using.md`, "The dashboard"): a bar at its top goes to each part,
 * one part on screen at a time. Opened from the gauge at the foot of the chat list, which counts what waits for you
 * here.
 */
import type { AppClient } from "@omp-app/client";
import type {
  FolderPath,
  ThreadId,
  WorkspaceRelativePath,
  WorkThreadSummary,
} from "@omp-app/contracts";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { sortsQuestions } from "../../ui/src/panels/workbench/questionTypes";
import { askedNow, chatOffer, offerWords } from "../../ui/src/panels/workbench/round";
import { useWaitingItems } from "../../ui/src/panels/workbench/waitingQuestions";
import { useRunningChats } from "../../ui/src/sidebar/useRunningChats";
import { useAsked, useChatAsks } from "./chatAsks";
import { AnswerQuestions } from "./dashboard/AnswerQuestions";
import { BriefingPart } from "./dashboard/BriefingPart";
import { ChatsPart } from "./dashboard/ChatsPart";
import { OverviewPart } from "./dashboard/OverviewPart";
import { QuestionsPart } from "./dashboard/QuestionsPart";
import { SpeedPart } from "./dashboard/SpeedPart";
import { TasksPart } from "./dashboard/TasksPart";
import { TodoPart } from "./dashboard/TodoPart";
import { UsagePart } from "./dashboard/UsagePart";
import { useThreads } from "./inView";
import { useTabRow } from "./tabRow";
import { colors } from "./theme";
import { useToDoAsked } from "./toDoAsked";
import { useToTop } from "./toTop";
import { WorkbenchScreen } from "./WorkbenchScreen";

const PARTS = [
  "Overview",
  "Workbench",
  "Questions",
  "Chats",
  "Tasks",
  "To do",
  "Usage",
  "Speed",
] as const;
type Part = (typeof PARTS)[number];

export function DashboardScreen({
  client,
  onOpenChat,
  onOpenThread,
  onOpenFile,
  onAnswer,
  onToDo,
}: {
  client: AppClient;
  onOpenChat: (threadId: ThreadId, folder: FolderPath | null) => void;
  /** A thread, with the folder of the chat that owns it (where its file links start). */
  onOpenThread: (thread: WorkThreadSummary, folder: FolderPath | null) => void;
  onOpenFile: (folder: FolderPath, path: WorkspaceRelativePath) => void;
  /** Every question that waits, one at a time. */
  onAnswer: () => void;
  /** The list of what the person has to do themselves. */
  onToDo: () => void;
}) {
  const [part, setPart] = useState<Part>("Overview");
  const atTop = useToTop();
  const { row, placed } = useTabRow(part);
  const running = useRunningChats(client);
  const list = useThreads(client, (threads) => threads.list);
  const waiting = useWaitingItems(client);
  const toDoAsked = useToDoAsked();
  // Until the questions are read, their numbers, which the threads told already: the button came a moment after the page
  // and pushed it down.
  const counted = useChatAsks(client, "every");
  const asked = useAsked(counted);
  const items = waiting === null ? [] : askedNow(waiting, toDoAsked);
  const asks = (
    <AnswerQuestions
      offer={
        waiting === null
          ? chatOffer(asked, sortsQuestions(client))
          : items.length === 0
            ? null
            : offerWords(items)
      }
      toDo={waiting?.toDo.length ?? counted?.do ?? 0}
      onOpen={onAnswer}
      onToDo={onToDo}
    />
  );
  return (
    <View style={styles.screen}>
      <ScrollView
        {...row}
        automaticallyAdjustsScrollIndicatorInsets={false}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={styles.barArea}
        contentContainerStyle={styles.bar}
        accessibilityRole="tablist"
      >
        {PARTS.map((each) => (
          <Pressable
            key={each}
            accessibilityRole="tab"
            accessibilityState={{ selected: each === part }}
            onLayout={placed(each)}
            onPress={() => setPart(each)}
            style={[styles.tab, each === part && styles.tabOn]}
          >
            <Text style={[styles.tabText, each === part && styles.tabTextOn]}>{each}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {part === "Workbench" ? (
        <>
          {asks}
          <WorkbenchScreen
            client={client}
            chatId={null}
            onOpenChat={onOpenChat}
            onOpen={(thread) =>
              onOpenThread(
                thread,
                list?.chats?.find((each) => each.threadId === thread.owner)?.folder ?? null,
              )
            }
          />
        </>
      ) : (
        <ScrollView
          automaticallyAdjustsScrollIndicatorInsets={false}
          scrollsToTop={atTop}
          key={part}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          // The keyboard's height is room at the page's end, so a form's lower half (a task's Queue it) scrolls up from
          // under it, as Settings → App does.
          automaticallyAdjustKeyboardInsets
        >
          {part === "Overview" ? (
            <>
              {asks}
              <BriefingPart
                list={list}
                onOpenThread={(thread) =>
                  onOpenThread(
                    thread,
                    list?.chats?.find((each) => each.threadId === thread.owner)?.folder ?? null,
                  )
                }
              />
              <OverviewPart client={client} running={running} />
            </>
          ) : null}
          {part === "Questions" ? (
            <>
              {asks}
              <QuestionsPart client={client} onOpenChat={onOpenChat} onOpenFile={onOpenFile} />
            </>
          ) : null}
          {part === "Chats" ? (
            <ChatsPart client={client} running={running} onOpenChat={onOpenChat} />
          ) : null}
          {part === "Tasks" ? (
            <TasksPart client={client} running={running} onOpenChat={onOpenChat} />
          ) : null}
          {part === "To do" ? <TodoPart client={client} onOpenChat={onOpenChat} /> : null}
          {part === "Usage" ? <UsagePart client={client} running={running} /> : null}
          {part === "Speed" ? <SpeedPart client={client} /> : null}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  barArea: {
    flexGrow: 0,
    // A list below that is taller than the screen took a few points of it: the tabs' g and p were cut.
    flexShrink: 0,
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
