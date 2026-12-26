/**
 * One question of a round (`QuestionRound.tsx`), with the screen to itself: whose it is, the question, why it is asked,
 * and its answers as large cards. With one answer to give, the tap is the answer. Words (Other…, a question without
 * choices, a note) are written or said in the shared message box, over the keyboard.
 */
import type { AppClient } from "@omp-app/client";
import type { WorkThreadQuestion, WorkThreadQuestionType } from "@omp-app/contracts";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import {
  type Draft,
  isOtherLabel,
  withChoice,
  withOther,
} from "../../ui/src/panels/workbench/keptForms";
import { answerOf, EMPTY_DRAFT, type ThreadItem } from "../../ui/src/panels/workbench/round";
import type { RoundRun, RunState } from "../../ui/src/panels/workbench/roundRun";
import { Icon } from "./chrome";
import { GoesAhead } from "./GoesAhead";
import { MessageBox, type MessageBoxHandle } from "./MessageBox";
import { Md } from "./Rows";
import { OverBoxScroll } from "./sideSwipeScroll";
import { spokenAt } from "./spoken";
import { TypeMark } from "./TypeMark";
import { colors, translucent } from "./theme";

/** The mentions' links of a box that has none. */
const NO_LINKS = new Map<string, string>();
/** A question that just slid in takes no tap yet: a second tap on the one before would answer it. */
const SETTLES_MS = 300;
/** The reason's first lines, before More: about five. */
const REASON_HEIGHT = 112;

/** Its answer is written: there is nothing to pick, or Other… is on. */
const writes = (question: WorkThreadQuestion, draft: Draft): boolean =>
  question.options.length === 0 || draft.typed !== undefined;

/** Several can be picked and nothing is written: Answer sends them (written words go with the box's own key). */
export const canAnswer = (question: WorkThreadQuestion, draft: Draft | undefined): boolean =>
  question.multi &&
  draft !== undefined &&
  draft.picked.length > 0 &&
  (draft.typed ?? "").trim() === "" &&
  draft.note === undefined;

export function RoundQuestion({
  client,
  run,
  state,
  item,
  below,
  onType,
  onOpenThread,
  onLayout,
}: {
  client: AppClient;
  run: RoundRun;
  state: RunState;
  item: ThreadItem;
  /** The room under this view (`useRoomBelow`), for the box. */
  below: SharedValue<number>;
  /** It needs something else of the person than its chat said. */
  onType: (type: WorkThreadQuestionType) => void;
  onOpenThread: () => void;
  /** It is drawn. */
  onLayout: () => void;
}) {
  const { question, chatTitle, title, words } = item.asked;
  const { round, chosen } = state;
  const draft = round?.drafts[item.key] ?? EMPTY_DRAFT;
  const refused = round?.refused?.key === item.key ? round.refused.reason : null;
  const { multi } = question;
  const [shownAt] = useState(Date.now);
  const settling = () => Date.now() - shownAt < SETTLES_MS;
  const writing = writes(question, draft);
  const noting = draft.note !== undefined && !writing;
  const box = useRef<MessageBoxHandle>(null);
  // Opened by a tap (Other…, Add a note), the field takes the keyboard; one that shows by itself does not.
  const focuses = useRef(draft.note === "");
  useEffect(() => {
    if (!focuses.current || !(writing || noting)) return;
    focuses.current = false;
    box.current?.focus();
  }, [writing, noting]);

  const pick = (label: string) => {
    if (settling()) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (multi) run.change(withChoice(draft, label, true));
    else run.choose(label);
  };
  const other = () => {
    if (settling()) return;
    void Haptics.selectionAsync();
    // The one answer to give stays on when it is pressed again; its field is the thing to go to.
    if (draft.typed !== undefined && !multi) {
      box.current?.focus();
      return;
    }
    focuses.current = draft.typed === undefined;
    run.change(withOther(draft, draft.typed === undefined ? "" : undefined, multi));
  };
  const withWords = (was: Draft, text: string): Draft =>
    writes(question, was) ? withOther(was, text, multi) : { ...was, note: text };

  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  /** What was said comes seconds after: the next question may be on the screen by then. */
  const spoken = (said: string, andSend: boolean) => {
    if (here.current && box.current !== null) {
      box.current.hear(said, andSend);
      return;
    }
    const kept = run.addWords(item, (was) => {
      const held = (noting ? was.note : was.typed) ?? "";
      const { text } = spokenAt(held, held.length, said);
      return noting ? { ...was, note: text } : withOther(was, text, multi);
    });
    Alert.alert(
      "Not sent",
      kept
        ? "You left the question before the recording was written out. Its words are in the box there."
        : `The question had its answer before the recording was written out. It said: ${said}`,
    );
  };
  const reason = question.context?.trim() || words?.trim() || null;
  const isOn = (label: string) =>
    chosen === null || multi ? draft.picked.includes(label) : chosen === label;

  return (
    <>
      <OverBoxScroll
        automaticallyAdjustsScrollIndicatorInsets={false}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        onLayout={onLayout}
      >
        <View style={styles.head}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open the thread ${title}`}
            onPress={onOpenThread}
            style={({ pressed }) => [styles.from, pressed && styles.pressed]}
          >
            <Text style={styles.fromText} numberOfLines={1}>
              {chatTitle === null ? title : `${chatTitle} · ${title}`}
            </Text>
            <Icon name="chevron.right" size={11} color={colors.muted} />
          </Pressable>
          {item.type === null ? null : <TypeMark type={item.type} onPick={onType} />}
        </View>
        {refused === null ? null : (
          <Text style={styles.refused} accessibilityLiveRegion="polite">
            Not sent: {refused}
          </Text>
        )}
        <Text style={styles.question} accessibilityRole="header">
          {question.question}
        </Text>
        <GoesAhead
          client={client}
          thread={item.asked.thread}
          ask={item.asked.ask}
          question={question.id}
        />
        {reason === null ? null : <Reason text={reason} />}
        {question.options.length === 0 ? null : (
          // The answers stand low, near the thumb, when there is room.
          <View style={styles.answers}>
            {question.options.map((option, at) =>
              isOtherLabel(option.label) ? null : (
                <Card
                  key={option.label}
                  label={option.label}
                  description={option.description}
                  recommended={question.recommended === at}
                  multi={multi}
                  on={isOn(option.label)}
                  onPress={() => pick(option.label)}
                />
              ),
            )}
            <Card
              label="Other…"
              multi={multi}
              on={chosen === null && draft.typed !== undefined}
              quiet
              onPress={other}
            />
          </View>
        )}
      </OverBoxScroll>
      {writing || noting ? (
        <MessageBox
          ref={box}
          client={client}
          kind="question"
          voiceKey={() => `question:${item.key}`}
          title={question.question}
          text={(writing ? draft.typed : draft.note) ?? ""}
          onText={(text) => run.change(withWords(currentDraft(run, item), text))}
          links={NO_LINKS}
          menuOf={null}
          place={null}
          below={below}
          label={noting ? "Your note" : "Your answer"}
          placeholder={noting ? "A note with your answer…" : "Write your answer…"}
          sendLabel="Send answer"
          testID="round-answer"
          downOnSend
          onSend={({ typed }) => {
            // The box is emptied as it sends: the answer is made of what it held.
            const answer = answerOf(withWords(currentDraft(run, item), typed));
            if (answer !== null) run.answer(answer);
          }}
          onSpoken={spoken}
        />
      ) : null}
    </>
  );
}

const currentDraft = (run: RoundRun, item: ThreadItem): Draft =>
  run.getSnapshot().round?.drafts[item.key] ?? EMPTY_DRAFT;

/** Why it is asked: its first lines, and the rest at a tap. */
function Reason({ text }: { text: string }) {
  const { fontScale } = useWindowDimensions();
  const [height, setHeight] = useState(0);
  const [whole, setWhole] = useState(false);
  const most = REASON_HEIGHT * fontScale;
  const cut = !whole && height > most + 24;
  return (
    <View>
      {/* "scroll", which nothing here does, has its words measured in full. Under "hidden" they were measured at this
          height: the cut reason was short enough to be shown whole, the whole one long enough to be cut, and the two
          took turns as fast as the screen draws. */}
      <View style={cut || height === 0 ? { maxHeight: most, overflow: "scroll" } : null}>
        <View
          style={styles.reason}
          onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
        >
          <Md text={text} />
        </View>
      </View>
      {cut ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="More"
          onPress={() => setWhole(true)}
          style={({ pressed }) => [styles.more, pressed && styles.pressed]}
        >
          <Text style={styles.moreText}>More</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Card({
  label,
  description,
  recommended = false,
  multi,
  on,
  quiet = false,
  onPress,
}: {
  label: string;
  description?: string | undefined;
  recommended?: boolean;
  multi: boolean;
  on: boolean;
  /** Other…: not one of the asker's answers. */
  quiet?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={multi ? "checkbox" : "radio"}
      accessibilityLabel={recommended ? `${label}, recommended` : label}
      accessibilityHint={description}
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        quiet && styles.cardQuiet,
        (on || pressed) && styles.cardOn,
      ]}
    >
      <View style={styles.cardWords}>
        <Text style={[styles.label, quiet && styles.labelQuiet]}>{label}</Text>
        {recommended ? <Text style={styles.recommended}>Recommended</Text> : null}
        {description === undefined || description.trim() === "" ? null : (
          <Text style={styles.description}>{description}</Text>
        )}
      </View>
      {/* Several to pick are ticked; the one answer shows its tick for the moment before it goes. */}
      {on ? (
        <Icon name="checkmark.circle.fill" size={22} color={colors.accent} />
      ) : multi && !quiet ? (
        <Icon name="circle" size={22} color={colors.border} />
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: 20, paddingBottom: 12, gap: 12 },
  head: { flexDirection: "row", alignItems: "center", gap: 14 },
  from: { flex: 1, flexDirection: "row", alignItems: "center", gap: 5, minHeight: 44 },
  fromText: { flexShrink: 1, color: colors.muted, fontSize: 14 },
  refused: { color: colors.danger, fontSize: 15, lineHeight: 21 },
  question: { color: colors.text, fontSize: 23, lineHeight: 30, fontWeight: "600" },
  reason: { flexShrink: 0 },
  more: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start", paddingRight: 20 },
  moreText: { color: colors.accent, fontSize: 16, fontWeight: "500" },
  answers: { gap: 10, marginTop: "auto", paddingTop: 12 },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 60,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: "transparent",
    backgroundColor: colors.surface,
  },
  cardQuiet: { backgroundColor: "transparent", borderColor: colors.border },
  cardOn: { borderColor: colors.accent, backgroundColor: translucent(colors.accent, 0.16) },
  cardWords: { flex: 1, gap: 3 },
  label: { color: colors.text, fontSize: 17, lineHeight: 23, fontWeight: "500" },
  labelQuiet: { color: colors.muted },
  recommended: { color: colors.accent, fontSize: 13, fontWeight: "500" },
  description: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  pressed: { opacity: 0.5 },
});
