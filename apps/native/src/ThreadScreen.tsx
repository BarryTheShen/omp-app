/**
 * One Workbench thread: its timeline (the chat's updates as Markdown, progress, links, what the person wrote), its
 * questions answered in place one by one (the answers go to the chat once each has one), and a reply box over the
 * keyboard. What the person writes or answers goes to the chat that owns the thread.
 */
import type { AppClient } from "@omp-app/client";
import {
  type WorkThreadAnswer,
  type WorkThreadEntry,
  type WorkThreadQuestion,
  type WorkThreadSummary,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { useHeaderHeight } from "@react-navigation/elements";
import { FlashList, useRecyclingState } from "@shopify/flash-list";
import { useState } from "react";
import { KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { EnrichedMarkdownText } from "react-native-enriched-markdown";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ago } from "./ChatDrawer";
import { useKeyboardUp } from "./keyboard";
import { colors } from "./theme";
import { useThread } from "./workbench";

type QuestionEntry = Extract<WorkThreadEntry, { type: "question" }>;
type AnswerEntry = Extract<WorkThreadEntry, { type: "answer" }>;

const who = (entry: WorkThreadEntry): string =>
  entry.by.kind === "person"
    ? "You"
    : entry.by.kind === "chat"
      ? (entry.by.title ?? "Chat")
      : "omp app";

export function ThreadScreen({ client, id }: { client: AppClient; id: WorkThreadSummary["id"] }) {
  const { summary, entries, reread, problem } = useThread(client, id);
  const headerHeight = useHeaderHeight();
  // The latest answer to each question of each ask, by `ask:questionId`.
  const answers = new Map<string, AnswerEntry>();
  for (const entry of entries)
    if (entry.type === "answer") answers.set(`${entry.ask}:${entry.questionId}`, entry);
  const shown = entries.filter((entry) => entry.type !== "answer");

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior="padding"
      keyboardVerticalOffset={headerHeight}
    >
      <FlashList<WorkThreadEntry>
        data={shown}
        keyExtractor={(entry) => entry.id}
        getItemType={(entry) => entry.type}
        initialScrollIndex={shown.length > 0 ? shown.length - 1 : undefined}
        maintainVisibleContentPosition={{
          autoscrollToBottomThreshold: 0.1,
          animateAutoScrollToBottom: false,
          startRenderingFromBottom: true,
        }}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          summary === null ? (
            problem === null ? null : (
              <Pressable
                accessibilityRole="button"
                onPress={() => void reread().catch(() => undefined)}
                style={styles.head}
              >
                <Text style={styles.problem}>{problem} Tap to retry.</Text>
              </Pressable>
            )
          ) : (
            <View style={styles.head}>
              <Text style={styles.title}>{summary.title}</Text>
              <Text style={styles.meta}>
                {[
                  summary.kind,
                  summary.state,
                  summary.progress === null
                    ? null
                    : `${summary.progress.done}/${summary.progress.total}`,
                ]
                  .filter((part) => part !== null)
                  .join(" · ")}
              </Text>
            </View>
          )
        }
        renderItem={({ item }) => (
          <EntryView client={client} threadId={id} entry={item} answers={answers} />
        )}
      />
      <ReplyBox client={client} id={id} />
    </KeyboardAvoidingView>
  );
}

function EntryView({
  client,
  threadId,
  entry,
  answers,
}: {
  client: AppClient;
  threadId: WorkThreadSummary["id"];
  entry: WorkThreadEntry;
  answers: ReadonlyMap<string, AnswerEntry>;
}) {
  const head = (
    <Text style={styles.by}>
      {who(entry)} · {ago(new Date(entry.at).toISOString())}
    </Text>
  );
  switch (entry.type) {
    case "created":
      return (
        <View style={styles.entry}>
          {head}
          {entry.text.trim() === "" ? null : <Md text={entry.text} />}
        </View>
      );
    case "update":
      return (
        <View style={styles.entry}>
          {head}
          <Md text={entry.text} />
          {entry.progress === undefined ? null : (
            <Text style={styles.meta}>
              Progress {entry.progress.done}/{entry.progress.total}
            </Text>
          )}
        </View>
      );
    case "progress":
      return (
        <Text style={styles.line}>
          Progress {entry.progress.done}/{entry.progress.total}
          {entry.progress.steps?.[entry.progress.done - 1] === undefined
            ? ""
            : ` · ${entry.progress.steps[entry.progress.done - 1]} done`}
        </Text>
      );
    case "message":
      return (
        <View style={styles.mineWrap}>
          <View style={styles.mine}>
            <Text style={styles.mineText} selectable>
              {entry.text}
            </Text>
          </View>
        </View>
      );
    case "question":
      return (
        <View style={styles.entry}>
          {head}
          {entry.questions.map((question) => (
            <QuestionView
              key={question.id}
              client={client}
              threadId={threadId}
              ask={entry}
              question={question}
              answered={answers.get(`${entry.id}:${question.id}`)?.answer ?? null}
            />
          ))}
        </View>
      );
    case "sent":
      return <Text style={styles.line}>Answers sent to the chat</Text>;
    case "link": {
      const link = entry.link;
      const words =
        link.kind === "commit"
          ? `Commit ${link.sha.slice(0, 9)}`
          : link.kind === "release"
            ? `Release ${link.version}`
            : link.kind === "chat"
              ? `Chat ${link.title ?? ""}`
              : (link.title ?? link.url);
      return <Text style={styles.line}>🔗 {words}</Text>;
    }
    case "state":
      return <Text style={styles.line}>{entry.state === "closed" ? "Closed" : "Reopened"}</Text>;
    case "kind":
      return <Text style={styles.line}>Marked as {entry.kind}</Text>;
    default:
      return null;
  }
}

/** A question of an ask: its answers to pick (or words of your own), Answer or Skip; once answered, what you said. */
function QuestionView({
  client,
  threadId,
  ask,
  question,
  answered,
}: {
  client: AppClient;
  threadId: WorkThreadSummary["id"];
  ask: QuestionEntry;
  question: WorkThreadQuestion;
  answered: WorkThreadAnswer | null;
}) {
  // FlashList reuses this view for another question while scrolling: the state starts again for each question.
  const [picked, setPicked] = useRecyclingState<readonly string[]>(
    () =>
      question.recommended === undefined
        ? []
        : [question.options[question.recommended]?.label ?? ""].filter((label) => label !== ""),
    [ask.id, question.id],
  );
  const [typed, setTyped] = useRecyclingState("", [ask.id, question.id]);
  const [problem, setProblem] = useRecyclingState<string | null>(null, [ask.id, question.id]);
  const [sending, setSending] = useRecyclingState(false, [ask.id, question.id]);

  const send = async (answer: WorkThreadAnswer) => {
    setSending(true);
    setProblem(null);
    try {
      await client
        .port(WorkThreadsPort)
        .answer({ id: threadId, ask: ask.id, questionId: question.id, answer });
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setSending(false);
    }
  };

  if (answered !== null)
    return (
      <View style={styles.question}>
        <Text style={styles.questionText}>{question.question}</Text>
        <Text style={styles.answered}>
          {answered.skipped
            ? "Skipped"
            : [...answered.picked, ...(answered.typed === undefined ? [] : [answered.typed])].join(
                ", ",
              )}
        </Text>
      </View>
    );

  return (
    <View style={styles.question}>
      {question.header === undefined ? null : <Text style={styles.meta}>{question.header}</Text>}
      <Text style={styles.questionText}>{question.question}</Text>
      {question.context === undefined ? null : <Md text={question.context} />}
      {question.options.map((option) => {
        const on = picked.includes(option.label);
        return (
          <Pressable
            key={option.label}
            accessibilityRole={question.multi ? "checkbox" : "radio"}
            accessibilityLabel={option.label}
            accessibilityState={{ checked: on }}
            onPress={() =>
              setPicked((current) =>
                question.multi
                  ? on
                    ? current.filter((label) => label !== option.label)
                    : [...current, option.label]
                  : [option.label],
              )
            }
            style={[styles.option, on && styles.optionOn]}
          >
            <Text style={styles.mark}>{question.multi ? (on ? "☑" : "☐") : on ? "●" : "○"}</Text>
            <View style={styles.optionWords}>
              <Text style={styles.optionText}>{option.label}</Text>
              {option.description === undefined ? null : (
                <Text style={styles.meta}>{option.description}</Text>
              )}
            </View>
          </Pressable>
        );
      })}
      <TextInput
        style={styles.input}
        value={typed}
        onChangeText={setTyped}
        placeholder={question.options.length === 0 ? "Your answer" : "Other…"}
        placeholderTextColor={colors.muted}
        multiline
        accessibilityLabel={question.options.length === 0 ? "Your answer" : "Other…"}
      />
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      <View style={styles.buttons}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Skip"
          disabled={sending}
          onPress={() => void send({ picked: [], skipped: true })}
          style={({ pressed }) => [styles.button, (pressed || sending) && styles.dim]}
        >
          <Text style={styles.quietLabel}>Skip</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Answer"
          disabled={sending || (picked.length === 0 && typed.trim() === "")}
          onPress={() =>
            void send({
              picked: [...picked],
              ...(typed.trim() === "" ? {} : { typed: typed.trim() }),
              skipped: false,
            })
          }
          style={({ pressed }) => [
            styles.button,
            styles.primary,
            (pressed || sending || (picked.length === 0 && typed.trim() === "")) && styles.dim,
          ]}
        >
          <Text style={styles.primaryLabel}>Answer</Text>
        </Pressable>
      </View>
    </View>
  );
}

function ReplyBox({ client, id }: { client: AppClient; id: WorkThreadSummary["id"] }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  // Above the home indicator while the keyboard is down, as the chat's message box.
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardUp();
  const send = async () => {
    const value = text.trim();
    if (value === "") return;
    setText("");
    setProblem(null);
    try {
      await client.port(WorkThreadsPort).message({ id, text: value, images: [] });
    } catch (error) {
      setText(value);
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <View style={[styles.reply, { paddingBottom: keyboardUp ? 8 : Math.max(insets.bottom, 8) }]}>
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      <View style={styles.replyRow}>
        <TextInput
          style={[styles.input, styles.replyInput]}
          value={text}
          onChangeText={setText}
          placeholder="Reply in this thread"
          placeholderTextColor={colors.muted}
          multiline
          accessibilityLabel="Reply in this thread"
          testID="thread-reply"
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send reply"
          disabled={text.trim() === ""}
          onPress={() => void send()}
          style={({ pressed }) => [
            styles.button,
            styles.primary,
            (pressed || text.trim() === "") && styles.dim,
          ]}
        >
          <Text style={styles.primaryLabel}>Send</Text>
        </Pressable>
      </View>
    </View>
  );
}

function Md({ text }: { text: string }) {
  return (
    <EnrichedMarkdownText
      markdown={text}
      flavor="github"
      selectable
      markdownStyle={{
        paragraph: { color: colors.text, fontSize: 15, lineHeight: 21, marginBottom: 6 },
        list: {
          color: colors.text,
          fontSize: 15,
          bulletColor: colors.muted,
          markerColor: colors.muted,
        },
        code: { color: colors.text, backgroundColor: colors.surface },
        link: { color: colors.accent, underline: false },
        strong: { color: colors.text },
      }}
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  head: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 6, gap: 3 },
  title: { color: colors.text, fontSize: 20, fontWeight: "700" },
  meta: { color: colors.muted, fontSize: 13 },
  entry: { paddingHorizontal: 16, paddingVertical: 8, gap: 4 },
  by: { color: colors.muted, fontSize: 12 },
  line: { color: colors.muted, fontSize: 13, paddingHorizontal: 16, paddingVertical: 5 },
  mineWrap: { alignItems: "flex-end", paddingHorizontal: 16, paddingVertical: 6 },
  mine: {
    maxWidth: "86%",
    backgroundColor: colors.surface,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  mineText: { color: colors.text, fontSize: 16, lineHeight: 22 },
  question: {
    gap: 6,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    marginTop: 4,
  },
  questionText: { color: colors.text, fontSize: 16, fontWeight: "600" },
  answered: { color: colors.accent, fontSize: 15 },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  optionOn: { borderColor: colors.accent },
  mark: { color: colors.accent, fontSize: 17, width: 20, textAlign: "center" },
  optionWords: { flex: 1, paddingVertical: 8, gap: 2 },
  optionText: { color: colors.text, fontSize: 16 },
  input: {
    color: colors.text,
    backgroundColor: colors.background,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 10,
    fontSize: 16,
    maxHeight: 140,
  },
  buttons: { flexDirection: "row", justifyContent: "flex-end", gap: 10 },
  button: {
    minHeight: 40,
    minWidth: 80,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  primary: { backgroundColor: colors.accent },
  dim: { opacity: 0.5 },
  primaryLabel: { color: colors.onAccent, fontSize: 16, fontWeight: "600" },
  quietLabel: { color: colors.accent, fontSize: 16 },
  problem: { color: colors.danger, fontSize: 13 },
  reply: {
    paddingHorizontal: 12,
    paddingTop: 6,
    paddingBottom: 8,
    gap: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  replyRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  replyInput: { flex: 1, borderRadius: 20, backgroundColor: colors.surface },
});
