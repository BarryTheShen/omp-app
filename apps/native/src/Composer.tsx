/**
 * A chat's message box: the app's one box (`MessageBox`) with what only a chat has. ↑ sends to an idle chat; while omp
 * works ↑ queues (the message waits for the reply's end) and, with nothing typed, ■ stops (the queued messages come back
 * into the box). A touch and hold on ↑ queues the message for later (when the chat is free, after its usage window
 * resets, or at a time). While omp works, ⏸ pauses every agent at its next step (as `/pause`), ▶ resumes. The queued
 * messages show above the box, each with Edit. A message that fails to send, or that Stop took back before omp started
 * it, comes back too. What is typed is kept per chat (`draft`), across switching chats. A file goes into the chat's own
 * folder.
 */

import type { AppClient } from "@omp-app/client";
import { AppFailure, type TaskWhen } from "@omp-app/contracts";
import type { PlanModeStatus } from "@omp-app/contracts/chat-host";
import * as Haptics from "expo-haptics";
import { memo, type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import { btwQuestion } from "../../ui/src/btw/btw";
import type { Lacks } from "../../ui/src/chat/harness";
import type { ChatModel, ChatQueue, GoingMessage } from "../../ui/src/chat/store";
import { useTakeBack } from "../../ui/src/chat/takeBack";
import { quickTimes } from "../../ui/src/chat/taskTime";
import { shellRun } from "../../ui/src/chat/triggers";
import { useLacks } from "../../ui/src/chat/useLacks";
import { TakenBack } from "../../ui/src/perf/sends";
import { showSheet } from "./actionSheet";
import { boxAttachments } from "./boxAttachments";
import { backToBox, saidTo, showsBox } from "./boxBack";
import { BoxDraft } from "./boxDraft";
import { ChatSheet } from "./ChatSheet";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
import { crumb } from "./diagnostics";
import {
  type BoxMessage,
  boxKey,
  MessageBox,
  type MessageBoxHandle,
  type SentBy,
} from "./MessageBox";
import { ModelChip } from "./ModelChip";
import { RowsAbove } from "./QueueRows";
import { colors } from "./theme";

/** omp's `/pause`: the box pauses the chat itself rather than sending it. */
const PAUSE_TEXT = /^\/pause(?:\s|$)/;

/**
 * Sends through `chat`, with the flight recorder's lines for it (never the words): whether it starts a turn or goes
 * into one the app thinks runs, and how it ended. Messages sent after a server restart once went nowhere with nothing to
 * tell which (test iPhone, 2026-12-02).
 */
async function recordedSend(
  chat: NativeChat,
  mode: "steer" | "followUp",
  send: () => Promise<void>,
): Promise<void> {
  crumb(`send ${chat.store.getSnapshot().working ? mode : "new turn"}`);
  try {
    await send();
    crumb("send ok");
  } catch (error) {
    crumb(`send failed ${error instanceof AppFailure ? error.appError.code : "error"}`);
    throw error;
  }
}

/** A mention from Files, which goes into the box after what is typed. `n` counts them, each applied once. */
export interface Mention {
  readonly text: string;
  readonly n: number;
}

export const Composer = memo(function Composer({
  client,
  chat,
  title,
  working,
  queue,
  going,
  stopping,
  draft,
  onDraft,
  onSending,
  model,
  thinking,
  planMode,
  mention,
  sheetAsked,
  pausedAt,
  sent,
  onBtw,
  onRoles,
  onSignIn,
  pills,
  gutter,
  panelHeight,
  startsTaller,
}: {
  client: AppClient;
  chat: NativeChat;
  /** The chat's name, for other boxes while this one records. */
  title: string;
  working: boolean;
  queue: ChatQueue;
  going: readonly GoingMessage[];
  /** Stop was pressed and the reply has not ended yet. */
  stopping: boolean;
  /** What was typed in this chat before (the box starts with it). */
  draft: string;
  onDraft: (text: string) => void;
  /** A message goes from this box now (typed, spoken or a quick prompt). */
  onSending: () => void;
  /** The chat's model, thinking level and plan mode: the empty box names the first two, ＋ changes all three. */
  model: ChatModel | null;
  thinking: string | null;
  planMode: PlanModeStatus | null;
  mention: Mention | null;
  /** Counts the asks to open the ＋ sheet from elsewhere (a failed request's Switch model); each opens it once. */
  sheetAsked: number;
  /** When omp's pause began (epoch ms), or null; the row above the box says so. */
  pausedAt: number | null;
  /** What was sent in this chat, oldest first: the quick panel's Sent. */
  sent: readonly string[];
  /** `/btw` was typed: the chat's side questions show (Details, Questions). */
  onBtw: () => void;
  /** omp's roles and models, from the ＋ sheet's model menu. */
  onRoles: () => void;
  /** Where the chat's program is signed in to a provider, from a model menu with nothing in it. */
  onSignIn: (() => void) | undefined;
  /** The row above the box in its room (`ChatPills`): omp's pause, the to-do list's progress and the agents running. */
  pills: (room: number) => ReactNode;
  /** The empty room at each side of the box in a wide chat: a panel in the keyboard's place fills it too. */
  gutter: number;
  /** How tall that panel is now, and what the kept text adds to the box's first height (`MessageBox`). */
  panelHeight: SharedValue<number>;
  startsTaller: RefObject<number>;
}) {
  const lacks = useLacks(chat);
  const [sheet, setSheet] = useState(false);
  // The sheet opened from the model chip's All models…: straight on the model menu.
  const [sheetPicking, setSheetPicking] = useState(false);
  useEffect(() => {
    if (sheetAsked > 0) setSheet(true);
  }, [sheetAsked]);
  const [text, setText] = useState(draft);
  const box = useRef<MessageBoxHandle>(null);
  const setProblem = (problem: string | null) => box.current?.say(problem);
  /** A quick prompt, sent at once: a steer while omp works, the next message when it is idle. */
  function sendQuick(prompt: string) {
    onSending();
    recordedSend(chat, "steer", () => chat.send(prompt, "steer")).catch((error: unknown) =>
      setProblem(`Not sent: ${error instanceof Error ? error.message : String(error)}`),
    );
  }
  // What comes back to the box (an Edit, a queued message, one that did not go) goes in front of what it holds.
  useEffect(
    () =>
      showsBox({
        chat,
        hear: (words, send) => box.current?.hear(words, send),
        take: (message) => box.current?.take(message),
      }),
    [chat],
  );
  const applied = useRef(0);
  useEffect(() => {
    if (mention === null || mention.n === applied.current) return;
    applied.current = mention.n;
    const was = box.current?.text() ?? "";
    box.current?.put(
      was === "" || /\s$/.test(was) ? `${was}${mention.text}` : `${was} ${mention.text}`,
    );
  }, [mention]);
  /**
   * A touch and hold on Send: while omp works, "After this reply" (omp's follow-up queue, the web's Ctrl+Enter); and
   * queue for later (#14), the typed words as a task for this chat.
   */
  function queueLater() {
    const value = text.trim();
    const afterReply = working ? ["After this reply"] : [];
    const tasks: { label: string; when: TaskWhen }[] =
      value === "" || boxAttachments.of(chat.box).length > 0
        ? []
        : [
            { label: "When this chat is free", when: { kind: "free" } },
            // The app knows when the window of omp's accounts resets.
            ...(chat.can("limits")
              ? [{ label: "After its usage window resets", when: { kind: "reset" } as const }]
              : []),
            ...quickTimes(Date.now()).map((quick) => ({
              label: quick.label,
              when: { kind: "at", at: quick.at } as const,
            })),
          ];
    if (afterReply.length === 0 && tasks.length === 0) {
      setProblem("Queue for later takes typed words alone.");
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    showSheet(
      {
        title: working ? "Send it later" : "Queue this message for later",
        options: [...afterReply, ...tasks.map((choice) => choice.label), "Cancel"],
        cancelButtonIndex: afterReply.length + tasks.length,
      },
      (index) => {
        if (index < afterReply.length) {
          box.current?.send("hold");
          return;
        }
        const choice = tasks[index - afterReply.length];
        if (choice === undefined) return;
        setProblem(null);
        chat.queueTask(value, choice.when).then(
          () => {
            // Only what was queued leaves the box; anything typed since stays.
            if (box.current?.text().trim() === value) box.current.put("");
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          },
          (error: unknown) =>
            setProblem(`Not queued: ${error instanceof Error ? error.message : String(error)}`),
        );
      },
    );
  }

  /** Edit on a queued message: out of omp's queue and back into the box, with its pictures. */
  const takeBack = useTakeBack(queue, going, (message, queueName) => {
    setProblem(null);
    chat.takeQueued(message, queueName).then(
      (back) => (back === null ? undefined : backToBox(client, chat, [back])),
      (error: unknown) =>
        setProblem(
          `Could not take it back: ${error instanceof Error ? error.message : String(error)}`,
        ),
    );
  });

  function pauseOrResume() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setProblem(null);
    (pausedAt === null ? chat.pause() : chat.resume()).catch((error: unknown) =>
      setProblem(
        `${pausedAt === null ? "Not paused" : "Not resumed"}: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
  }

  const keep = useRef(onDraft);
  keep.current = onDraft;
  useEffect(() => keep.current(text), [text]);
  // The chat's kept text, on the phone and on the server (`BoxDraft`). What this box starts with is, in a chat that
  // exists, a text its draft had before; a new chat's was given to it (`startNew`) and is kept from here on.
  const boxDraft = useRef<BoxDraft | null>(null);
  const startsWith = useRef(draft);
  useEffect(() => {
    const kept = new BoxDraft(
      chat.draft,
      {
        text: () => box.current?.text() ?? "",
        take: (next) => box.current?.put(next, next.length),
      },
      chat.threadId === null ? "" : startsWith.current,
    );
    boxDraft.current = kept;
    return () => kept.stop();
  }, [chat]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another chat's draft reads its own text first
  useEffect(() => boxDraft.current?.changed(text), [chat, text]);
  // A message Stop took back before omp started its turn (or one omp refused) comes back into the box.
  useEffect(
    () => chat.store.onSendDropped((sent) => void backToBox(client, chat, [sent])),
    [client, chat],
  );

  async function send({ typed, items, text: message, images }: BoxMessage, by: SentBy) {
    // ↑ while omp works steers it (omp takes it in without stopping); what was said waits for the reply's end, as does
    // what a touch and hold sends after it.
    const mode = by === "key" || (by === "voice" && !working) ? "steer" : "followUp";
    // omp's `/pause`, caught here, so a chat that works does not get it as a steer.
    if (PAUSE_TEXT.test(typed.trim()) && items.length === 0) {
      pauseOrResume();
      return;
    }
    // omp's `/btw`: a side question, answered beside the chat and kept out of it; `/btw` alone shows them.
    const question = items.length === 0 && chat.can("asides") ? btwQuestion(typed) : null;
    if (question !== null) {
      if (question === "") {
        onBtw();
        return;
      }
      try {
        const record = await chat.askBtw(question);
        chat.btw.reveal(record.id);
        onBtw();
      } catch (error) {
        await backToBox(client, chat, [{ text: typed }]);
        setProblem(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    // omp's `!` (bash) and `$` (Python) runs, recorded in the chat; doubled, kept out of the model's context.
    const run = items.length === 0 ? shellRun(typed, chat.store.getSnapshot().lacks) : null;
    if (run !== null && run.input !== "") {
      try {
        await chat.runShell(run);
      } catch (error) {
        await backToBox(client, chat, [{ text: typed }]);
        setProblem(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    onSending();
    try {
      await recordedSend(chat, mode, () => chat.send(message, mode, images));
    } catch (error) {
      await backToBox(client, chat, [{ text: typed, attached: items }]);
      if (!(error instanceof TakenBack))
        setProblem(error instanceof Error ? error.message : String(error));
    }
  }

  const titleNow = useRef(title);
  titleNow.current = title;
  // The recording keeps the handler it started with, and may be written out once this box is gone.
  const spoken = (words: string, andSend: boolean) =>
    void saidTo(client, chat, words, andSend).then((shown) => {
      if (!shown && andSend)
        Alert.alert(
          "Not sent",
          `You left ${titleNow.current} before the recording was written out. Its words are in the message box there.`,
        );
    });

  async function stop() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setProblem(null);
    try {
      const back = await chat.stop();
      await backToBox(client, chat, back);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <MessageBox
      ref={box}
      client={client}
      kind="chat"
      voiceKey={() => `chat:${chat.threadId ?? chat.box}`}
      title={title}
      text={text}
      onText={setText}
      // The mention links an extension's row put in, as the box shows them (`@Label`) and what each stands for.
      links={chat.draft.links}
      menuOf={chat}
      place={chat}
      secrets={!lacks.has("secrets")}
      quick={{ sent }}
      gutter={gutter}
      panelHeight={panelHeight}
      startsTaller={startsTaller}
      label="Message"
      placeholder="Write a message"
      testID="message-box"
      onSend={(message, by) => void send(message, by)}
      onQuick={sendQuick}
      onSpoken={spoken}
      settings={{ detail: settingsOf(lacks), onOpen: () => setSheet(true) }}
      stop={working ? { stopping, run: () => void stop() } : null}
      hold={{
        hint: working
          ? "Touch and hold to send it after this reply, or later"
          : "Touch and hold to queue it for later",
        run: queueLater,
      }}
      chips={
        <>
          {planMode?.enabled === true ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Plan mode on; turn it off"
              onPress={() => void chat.setPlanMode(false).catch(() => undefined)}
              hitSlop={8}
              style={({ pressed }) => [styles.chip, pressed && boxKey.pressed]}
            >
              <Text style={styles.chipText}>Plan</Text>
            </Pressable>
          ) : null}
          <ModelChip
            chat={chat}
            model={model}
            thinking={thinking}
            onAllModels={() => {
              setSheetPicking(true);
              setSheet(true);
            }}
            onRoles={onRoles}
          />
        </>
      }
      keys={
        working || pausedAt !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={pausedAt === null ? "Pause" : "Resume"}
            onPress={pauseOrResume}
            hitSlop={8}
            style={({ pressed }) => [boxKey.key, boxKey.quiet, pressed && boxKey.pressed]}
          >
            <Icon
              name={pausedAt === null ? "pause.fill" : "play.fill"}
              size={13}
              color={colors.text}
            />
          </Pressable>
        ) : (
          <View style={boxKey.key} />
        )
      }
      // While omp works, the box's Pause and Stop say so; no line above it (the owner, 2026-12-04: too crowded).
      top={<RowsAbove chat={chat} pills={pills} queue={queue} going={going} onEdit={takeBack} />}
    >
      <ChatSheet
        chat={chat}
        visible={sheet}
        onClose={() => {
          setSheet(false);
          setSheetPicking(false);
        }}
        startPicking={sheetPicking}
        model={model}
        planMode={planMode}
        onRoles={() => {
          setSheet(false);
          // The page opens once the sheet has gone (one presented screen at a time on iOS).
          setTimeout(onRoles, 450);
        }}
        onSignIn={
          onSignIn &&
          (() => {
            setSheet(false);
            setTimeout(onSignIn, 450);
          })
        }
      />
    </MessageBox>
  );
});

/** What there is to set of this chat (`ChatSheet`): another program's may have no roles and no plan mode. */
function settingsOf(lacks: Lacks): string {
  const [roles, plan] = [!lacks.has("roles"), !lacks.has("plan")];
  if (roles && plan) return "Model, roles and plan mode";
  return `Model${roles ? " and roles" : ""}${plan ? " and plan mode" : ""}`;
}

const styles = StyleSheet.create({
  chip: {
    height: 30,
    borderRadius: 15,
    paddingHorizontal: 12,
    justifyContent: "center",
    backgroundColor: colors.border,
  },
  chipText: { color: colors.text, fontSize: 14, fontWeight: "600" },
});
