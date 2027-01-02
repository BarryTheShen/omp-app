/**
 * The dashboard, as the omp app's on a phone (`docs/using.md`, "The dashboard"): first what waits for you, the chats that
 * run and your accounts' limits, then a row for each of its parts, in the web's order. Opened from the dashboard's sign
 * at the foot of the chat list, which counts what waits for you here.
 */
import type { AppClient } from "@omp-app/client";
import type { FolderPath, ThreadId, WorkThreadList, WorkThreadSummary } from "@omp-app/contracts";
import { Fragment } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useModels } from "../../ui/src/dashboard/chatsUsage";
import { spendersOf, useOtherAccounts } from "../../ui/src/dashboard/limits";
import { sortsQuestions } from "../../ui/src/panels/workbench/questionTypes";
import {
  askedNow,
  chatOffer,
  offerWords,
  type RoundItem,
} from "../../ui/src/panels/workbench/round";
import { useWaitingItems } from "../../ui/src/panels/workbench/waitingQuestions";
import { useRunningChats } from "../../ui/src/sidebar/useRunningChats";
import { useAsked, useChatAsks } from "./chatAsks";
import { ChatsPart, HoldChats } from "./dashboard/ChatsPart";
import { Heading, kit, Row } from "./dashboard/kit";
import { PartScroll } from "./dashboard/PartScroll";
import { SpeedPart } from "./dashboard/SpeedPart";
import { TasksPart } from "./dashboard/TasksPart";
import { TodoPart } from "./dashboard/TodoPart";
import { UsagePart } from "./dashboard/UsagePart";
import { WaitingPart } from "./dashboard/WaitingPart";
import { useThreads } from "./inView";
import { colors } from "./theme";
import { useToDoAsked } from "./toDoAsked";
import { useToTop } from "./toTop";
import { AccountsSection } from "./UsageTab";
import { WorkbenchScreen } from "./WorkbenchScreen";

/** The dashboard's parts, each a page of its own, in the web's order. */
export const DASHBOARD_PARTS = ["Workbench", "To do", "Tasks", "Usage"] as const;
export type DashboardPart = (typeof DASHBOARD_PARTS)[number];

interface Opens {
  readonly client: AppClient;
  readonly onOpenChat: (threadId: ThreadId, folder: FolderPath | null) => void;
  /** A thread, with the folder of the chat that owns it (where its file links start). */
  readonly onOpenThread: (thread: WorkThreadSummary, folder: FolderPath | null) => void;
}

const folderOf = (list: WorkThreadList | null, thread: WorkThreadSummary): FolderPath | null =>
  list?.chats?.find((each) => each.threadId === thread.owner)?.folder ?? null;

/** The first screen. */
export function DashboardScreen({
  client,
  onOpenChat,
  onOpenThread,
  onOpenPart,
  onAnswer,
  onToDo,
}: Opens & {
  readonly onOpenPart: (part: DashboardPart) => void;
  /** Every question that waits, one at a time. */
  readonly onAnswer: () => void;
  /** The list of what the person has to do themselves. */
  readonly onToDo: () => void;
}) {
  const atTop = useToTop();
  const running = useRunningChats(client);
  const models = useModels(client, running);
  const others = useOtherAccounts(client);
  const list = useThreads(client, (threads) => threads.list);
  const waiting = useWaitingItems(client);
  const toDoAsked = useToDoAsked();
  // Until the questions are read, their numbers, which the threads told already: the list came a moment after the page
  // and pushed it down.
  const counted = useChatAsks(client, "every");
  const asked = useAsked(counted);
  const items = waiting === null ? [] : askedNow(waiting, toDoAsked);
  const open = (item: RoundItem): void => {
    if (item.kind === "omp") {
      onOpenChat(item.chat, item.folder);
      return;
    }
    const thread = list?.threads.find(({ id }) => id === item.asked.thread);
    if (thread === undefined) onAnswer();
    else onOpenThread(thread, folderOf(list, thread));
  };
  /** Under a provider's bars, the button over the running chats that spend them. */
  const holdThose = (harness?: string) => (provider: string) => {
    const chats = spendersOf(running, models, others, provider, harness);
    return chats.length === 0 ? null : (
      <View style={[kit.row, kit.wrap]}>
        <HoldChats client={client} chats={chats} provider={provider} />
      </View>
    );
  };
  return (
    <ScrollView
      automaticallyAdjustsScrollIndicatorInsets={false}
      scrollsToTop={atTop}
      style={styles.screen}
      contentContainerStyle={kit.part}
    >
      <WaitingPart
        offer={
          waiting === null
            ? chatOffer(asked, sortsQuestions(client))
            : items.length === 0
              ? null
              : offerWords(items)
        }
        items={items}
        toDo={waiting?.toDo.length ?? counted?.do ?? 0}
        onOpen={open}
        onAnswer={onAnswer}
        onToDo={onToDo}
      />
      <ChatsPart client={client} running={running} onOpenChat={onOpenChat} />
      <Heading>Limits</Heading>
      <AccountsSection client={client} foot={holdThose()} />
      {others.map(({ harness, name, providers }) => (
        <Fragment key={harness}>
          <Heading>{`Limits in ${name}`}</Heading>
          <Text style={kit.note}>{`Only ${name} is signed in to these accounts.`}</Text>
          <AccountsSection
            client={client}
            harness={harness}
            only={providers.map(({ providerId }) => providerId)}
            foot={holdThose(harness)}
          />
        </Fragment>
      ))}
      <View style={styles.parts}>
        {DASHBOARD_PARTS.map((part) => (
          <View key={part} style={[kit.row, styles.part]}>
            <Row title={part} onPress={() => onOpenPart(part)} />
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

/** One of its parts, opened from its row. */
export function DashboardPartScreen({
  client,
  part,
  onOpenChat,
  onOpenThread,
}: Opens & { readonly part: DashboardPart }) {
  const atTop = useToTop();
  const running = useRunningChats(client);
  const list = useThreads(client, (threads) => threads.list);
  if (part === "Workbench")
    return (
      <View style={styles.screen}>
        <WorkbenchScreen
          client={client}
          chatId={null}
          onOpenChat={onOpenChat}
          onOpen={(thread) => onOpenThread(thread, folderOf(list, thread))}
        />
      </View>
    );
  return (
    <PartScroll
      automaticallyAdjustsScrollIndicatorInsets={false}
      scrollsToTop={atTop}
      style={styles.screen}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      // The keyboard's height is room at the page's end, so a form's lower half (a task's Queue it) scrolls up from under
      // it, as Settings → App does.
      automaticallyAdjustKeyboardInsets
    >
      {part === "To do" ? <TodoPart client={client} onOpenChat={onOpenChat} /> : null}
      {part === "Tasks" ? (
        <TasksPart client={client} running={running} onOpenChat={onOpenChat} />
      ) : null}
      {part === "Usage" ? (
        <>
          <UsagePart client={client} running={running} />
          <SpeedPart client={client} />
        </>
      ) : null}
    </PartScroll>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  parts: { marginTop: 6 },
  part: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
});
