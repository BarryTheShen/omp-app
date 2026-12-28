/**
 * The chat's side questions (omp's `/btw`), as the omp app's Questions tab shows them: the topics, newest first, each
 * with its time, its follow-ups and whether it is still answering; a topic in full (each question and its answer, the
 * answer streaming in), with Stop answer, Copy answer and Follow up. Their answers stay out of the chat.
 */
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { type BtwRecord, type BtwTurn, copyText, latestTurn, turnsOf } from "../../ui/src/btw/btw";
import { useWaitProbe } from "../../ui/src/perf/waits";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
import { Md } from "./Rows";
import { colors } from "./theme";

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);
const clock = (ms: number): string =>
  new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const day = (ms: number): string =>
  new Date(ms).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/** The latest turn's state, in the omp app's words; nothing once it is complete. */
function statusWord(status: BtwTurn["status"]): string | null {
  switch (status) {
    case "running":
      return "Answering";
    case "cancelled":
      return "Cancelled";
    case "error":
      return "Failed";
    case "interrupted":
      return "Interrupted";
    default:
      return null;
  }
}

export function QuestionsTab({ chat }: { chat: NativeChat }) {
  const snapshot = useSyncExternalStore(chat.btw.subscribe, chat.btw.getSnapshot);
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(snapshot.wanted ? snapshot.selected : null);
  // Shown here: an answer of this chat's that ends while the tab is away is said in the chat instead (omp's words).
  useEffect(() => {
    chat.btw.setShown(true);
    chat.btw.revealed();
    chat.loadBtw().catch((failure: unknown) => setProblem(say(failure)));
    return () => chat.btw.setShown(false);
  }, [chat]);
  const records = snapshot.records;
  useWaitProbe(
    chat.client,
    "side questions: list",
    records === null && problem === null,
    "questions",
  );
  const record = records?.find((each) => each.id === open);
  if (record !== undefined)
    return <Topic chat={chat} record={record} onBack={() => setOpen(null)} />;
  if (records === null)
    return (
      <Text style={[styles.muted, styles.pad]}>{problem ?? "Reading the side questions…"}</Text>
    );
  if (records.length === 0)
    return (
      <View style={[styles.pad, styles.gap]}>
        <Text style={styles.text}>No side questions yet</Text>
        <Text style={styles.muted}>
          Ask one with /btw and your question in the message box. The answer stays out of the main
          conversation.
        </Text>
      </View>
    );
  return (
    <View style={styles.pad} accessibilityLabel="Side questions">
      {records.map((topic) => {
        const latest = latestTurn(topic);
        const word = statusWord(latest.status);
        const followUps = topic.followUps?.length ?? 0;
        return (
          <Pressable
            key={topic.id}
            accessibilityRole="button"
            onPress={() => {
              chat.btw.select(topic.id);
              setOpen(topic.id);
            }}
            style={({ pressed }) => [styles.topic, pressed && styles.pressed]}
          >
            <Text style={styles.text} numberOfLines={2}>
              {topic.question}
            </Text>
            <View style={styles.row}>
              {latest.status === "running" ? <View style={styles.dot} /> : null}
              <Text style={styles.muted}>
                {clock(topic.createdAt)}
                {followUps === 0
                  ? ""
                  : ` · ${followUps} ${followUps === 1 ? "follow-up" : "follow-ups"}`}
                {word === null ? "" : ` · ${word}`}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One topic: its turns, Stop answer while it answers, Copy answer, and Follow up. */
function Topic({
  chat,
  record,
  onBack,
}: {
  chat: NativeChat;
  record: BtwRecord;
  onBack: () => void;
}) {
  const latest = latestTurn(record);
  const running = latest.status === "running";
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const answer = copyText(record);
  const follow = () => {
    // Pressed again on a slow line: it would be asked twice.
    if (sending) return;
    const question = draft.trim();
    if (question === "") {
      setProblem("Enter a follow-up question.");
      return;
    }
    setSending(true);
    setProblem(null);
    chat
      .askBtw(question, record.id)
      .then(
        () => {
          setDraft("");
          setComposing(false);
        },
        (failure: unknown) => setProblem(say(failure)),
      )
      .finally(() => setSending(false));
  };
  return (
    <View style={[styles.pad, styles.gap]} accessibilityLabel="Side question">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="All questions"
        onPress={onBack}
        hitSlop={10}
      >
        <View style={styles.back}>
          <Icon name="chevron.left" size={14} color={colors.accent} />
          <Text style={styles.backText}>All questions</Text>
        </View>
      </Pressable>
      {turnsOf(record).map((turn, index) => {
        const word = statusWord(turn.status);
        return (
          <View
            // biome-ignore lint/suspicious/noArrayIndexKey: a topic's turns keep their order
            key={index}
            style={styles.turn}
          >
            <Text style={styles.muted}>
              {index === 0 ? day(turn.createdAt) : `Follow-up · ${clock(turn.createdAt)}`}
              {word === null ? "" : ` · ${word}`}
            </Text>
            <View style={styles.question} accessibilityLabel="Your question">
              <Text style={styles.text}>{turn.question}</Text>
            </View>
            <View accessibilityLabel="Answer">
              {turn.answer === "" ? (
                <Text style={styles.muted}>
                  {turn.status === "running" ? "Thinking…" : "No answer text."}
                </Text>
              ) : (
                <Md text={turn.answer} streaming={turn.status === "running"} />
              )}
              {turn.error === undefined ? null : <Text style={styles.problem}>{turn.error}</Text>}
              {turn.status === "interrupted" ? (
                <Text style={styles.muted}>Not resumed in this view.</Text>
              ) : null}
            </View>
          </View>
        );
      })}
      {composing ? (
        <View style={styles.gap}>
          <Text style={styles.muted}>Follow up:</Text>
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            placeholder="Ask about this answer…"
            placeholderTextColor={colors.muted}
            multiline
            autoFocus
            accessibilityLabel="Follow-up question"
          />
        </View>
      ) : null}
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      <View style={styles.buttons}>
        {running ? (
          <Button
            label="Stop answer"
            onPress={() =>
              chat.cancelBtw(record.id).catch((failure: unknown) => setProblem(say(failure)))
            }
          />
        ) : null}
        {answer === undefined ? null : (
          <Button
            label={copied ? "✓ Copied" : "Copy answer"}
            onPress={() =>
              void Clipboard.setStringAsync(answer).then(() => {
                setCopied(true);
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              })
            }
          />
        )}
        {composing ? (
          <>
            <Button label="Cancel" onPress={() => setComposing(false)} />
            <Button label={sending ? "Sending…" : "Send"} strong onPress={follow} />
          </>
        ) : running ? null : (
          <Button label="Follow up" strong onPress={() => setComposing(true)} />
        )}
      </View>
    </View>
  );
}

function Button({
  label,
  onPress,
  strong = false,
}: {
  label: string;
  onPress: () => void;
  strong?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.button, strong && styles.strong, pressed && styles.pressed]}
    >
      <Text style={[styles.buttonText, strong && styles.strongText]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pad: { paddingHorizontal: 16, paddingVertical: 12 },
  gap: { gap: 10 },
  text: { color: colors.text, fontSize: 15 },
  muted: { color: colors.muted, fontSize: 13 },
  problem: { color: colors.danger, fontSize: 13 },
  topic: {
    gap: 4,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.accent },
  pressed: { opacity: 0.7 },
  back: { flexDirection: "row", alignItems: "center", gap: 4 },
  backText: { color: colors.accent, fontSize: 16 },
  turn: { gap: 6 },
  question: {
    alignSelf: "flex-end",
    maxWidth: "88%",
    padding: 10,
    borderRadius: 14,
    backgroundColor: colors.surface,
  },
  input: {
    minHeight: 64,
    color: colors.text,
    fontSize: 15,
    padding: 10,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  button: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  strong: { backgroundColor: colors.accent },
  strongText: { color: colors.onAccent },
  buttonText: { color: colors.text, fontSize: 14, fontWeight: "500" },
});
