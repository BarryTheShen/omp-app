/**
 * What omp waits on in a chat, the oldest first, as a card over the message box (or on the dashboard, for any chat):
 * its question form (`ui.form`, its `ask` tool), omp's questions one at a time (tabs, Review, notes, Hide and the
 * countdown, as the web's card has them), a choice, a yes or no, a text (with its sign-in page for a sign-in's), or a
 * tool's approval with omp's own grants. The rules are the web's (`asks.ts`). The answer goes to omp (`onAnswer`).
 */
import type { AppClient } from "@omp-app/client";
import {
  type ApproveDialog,
  type AskDialog,
  type FormBlock,
  type FormChoiceField,
  type FormDialog,
  type FormSpan,
  type HostDialogAnswer,
  type HostDialogRequest,
  type SelectDialog,
  signInWord,
} from "@omp-app/contracts/chat-host";
import * as Haptics from "expo-haptics";
import { createContext, useContext, useRef, useState } from "react";
import {
  type HostInstance,
  Image,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated from "react-native-reanimated";
import {
  type AskQuestion,
  answerSummary,
  approvalChoices,
  approvalDetails,
  askAnswer,
  type Chosen,
  canSubmitAsk,
  clock,
  goesOnByItself,
  goOnStep,
  isAnswered,
  type KeptChosen,
  NOTHING_CHOSEN,
  nextOpen,
  questionName,
  reviewLine,
  SECOND_TAP_MS,
  stepFrom,
  useSecondsLeft,
  withOther,
  YOUR_ANSWERS,
} from "../../ui/src/chat/asks";
import { useBoxSized } from "./boxSized";
import { CardContext, cardName, forgetCard, useCardField } from "./cardState";
import { Icon } from "./chrome";
import { useCardCap } from "./keyboard";
import { Md } from "./Rows";
import { SignInPage } from "./SignInPage";
import { colors } from "./theme";
import { useThreadsNamed } from "./threadIds";

const spansText = (spans: readonly FormSpan[]): string => spans.map((span) => span.text).join("");

/** A form's table as Markdown, which the phone draws as a table; Markdown has one row of heads, and needs it. */
function tableText(rows: readonly (readonly string[])[], headerRows: number): string {
  const line = (cells: readonly string[]): string =>
    `| ${cells.map((cell) => cell.replace(/[\\`*_|<[\]]/g, "\\$&").replace(/\s+/g, " ")).join(" | ")} |`;
  const width = Math.max(0, ...rows.map((row) => row.length));
  const head = headerRows > 0 ? (rows[0] ?? []) : [];
  const full = (row: readonly string[]) => Array.from({ length: width }, (_, at) => row[at] ?? "");
  return [
    full(head),
    Array<string>(width).fill("---"),
    ...rows.slice(headerRows > 0 ? 1 : 0).map(full),
  ]
    .map((row, at) => (at === 1 ? `| ${row.join(" | ")} |` : line(row)))
    .join("\n");
}

export function QuestionCard({
  client,
  chat,
  request,
  onAnswer,
}: {
  client: AppClient;
  /** The chat that asks: what is filled in is kept for it (`cardState.ts`). */
  chat: string;
  request: HostDialogRequest;
  /** Sends the answer to the chat's omp. */
  onAnswer: (id: string, answer: HostDialogAnswer) => Promise<void>;
}) {
  const card = cardName(chat, request);
  return (
    <CardContext.Provider key={card} value={card}>
      <Card
        client={client}
        request={request}
        onAnswer={async (id, answer) => {
          await onAnswer(id, answer);
          forgetCard(card);
        }}
      />
    </CardContext.Provider>
  );
}

/** Scrolls the card so that a part of it shows whole; without one, to its end, where Submit is. */
const ShowsContext = createContext<(view: HostInstance | null) => void>(() => undefined);

function Card({
  client,
  request,
  onAnswer,
}: {
  client: AppClient;
  request: HostDialogRequest;
  /** Sends the answer to the chat's omp. */
  onAnswer: (id: string, answer: HostDialogAnswer) => Promise<void>;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const cap = useCardCap();
  const [sending, setSending] = useState(false);
  useBoxSized();
  const scroll = useRef<ScrollViewInstance>(null);
  const inside = useRef<HostInstance>(null);
  const seen = useRef({ from: 0, height: 0 });
  const [shows] = useState(() => (view: HostInstance | null): void => {
    if (view === null) {
      scroll.current?.scrollToEnd({ animated: true });
      return;
    }
    if (inside.current === null) return;
    view.measureLayout(inside.current, (_, top, __, height) => {
      const { from, height: room } = seen.current;
      const bottom = top + height + 24;
      if (bottom > from + room)
        scroll.current?.scrollTo({ y: Math.min(bottom - room, top), animated: true });
    });
  });
  const answer = async (value: HostDialogAnswer) => {
    setSending(true);
    setProblem(null);
    try {
      await onAnswer(request.id, value);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setSending(false);
    }
  };
  const skip = () => void answer({ cancelled: true } as HostDialogAnswer);

  let body: React.ReactNode;
  switch (request.method) {
    case "ui.form":
      body = <FormCard form={request.params} sending={sending} onSubmit={answer} onSkip={skip} />;
      break;
    case "ui.ask":
      body = <AskCard dialog={request.params} sending={sending} onSubmit={answer} onSkip={skip} />;
      break;
    case "ui.select":
      body = <PickOne dialog={request.params} sending={sending} onSubmit={answer} onSkip={skip} />;
      break;
    case "ui.confirm":
      body = (
        <>
          <Text style={styles.title}>{request.params.title}</Text>
          <Text style={styles.text}>{request.params.message}</Text>
          <Buttons
            sending={sending}
            submitLabel="Yes"
            onSubmit={() => void answer({ confirmed: true })}
            skipLabel="No"
            onSkip={() => void answer({ confirmed: false })}
          />
        </>
      );
      break;
    case "ui.input":
    case "ui.editor": {
      const signIn = request.method === "ui.input" ? request.params.signIn : undefined;
      const box = (
        <TextAnswer
          title={request.params.title}
          prefill={request.method === "ui.editor" ? (request.params.prefill ?? "") : ""}
          placeholder={request.method === "ui.input" ? request.params.placeholder : undefined}
          multiline={request.method === "ui.editor"}
          secret={request.method === "ui.input" && request.params.secret === true}
          sending={sending}
          onSubmit={(value) => void answer({ value })}
          onSkip={skip}
        />
      );
      body =
        signIn === undefined ? (
          box
        ) : (
          <>
            <Text style={styles.title}>Sign in to {signInWord(signIn.name)}</Text>
            <SignInPage
              key={signIn.url}
              client={client}
              link={signIn}
              Press={SmallButton}
              onCancel={sending ? undefined : skip}
            >
              {box}
            </SignInPage>
          </>
        );
      break;
    }
    case "ui.approve":
      body = <Approval dialog={request.params} sending={sending} onAnswer={answer} />;
      break;
  }

  return (
    // A pixel cap (`useCardCap`): a percentage of the box's auto-height parent would be no cap at all.
    <Animated.View style={[styles.card, cap]}>
      {/* A tap on a button while a field has the keyboard up acts at once, not only closing the keyboard. */}
      <ScrollView
        ref={scroll}
        automaticallyAdjustsScrollIndicatorInsets={false}
        style={styles.scroll}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        scrollEventThrottle={100}
        onScroll={({ nativeEvent }) => {
          seen.current.from = nativeEvent.contentOffset.y;
        }}
        onLayout={({ nativeEvent }) => {
          seen.current.height = nativeEvent.layout.height;
        }}
      >
        <View ref={inside} collapsable={false} style={styles.content}>
          <ShowsContext.Provider value={shows}>{body}</ShowsContext.Provider>
          {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
        </View>
      </ScrollView>
    </Animated.View>
  );
}

/** One of omp's options: a tap marks it, Send gives it. */
function PickOne({
  dialog,
  sending,
  onSubmit,
  onSkip,
}: {
  dialog: SelectDialog;
  sending: boolean;
  onSubmit: (answer: HostDialogAnswer) => void;
  onSkip: () => void;
}) {
  // By its place: omp's options can repeat a label.
  const [marked, setMarked] = useCardField<number | null>("marked", () => null);
  const value = marked === null ? undefined : dialog.options[marked];
  return (
    <>
      <Text style={styles.title}>{dialog.title}</Text>
      {dialog.options.map((option, index) => (
        <Choice
          // biome-ignore lint/suspicious/noArrayIndexKey: as above
          key={index}
          label={option}
          description={dialog.optionDetails?.[index]?.description}
          picked={marked === index}
          multi={false}
          disabled={sending}
          onPress={() => {
            void Haptics.selectionAsync();
            setMarked(() => index);
          }}
        />
      ))}
      <Buttons
        sending={sending}
        submitLabel="Send"
        ready={value !== undefined}
        onSubmit={() => {
          if (value !== undefined) onSubmit({ value });
        }}
        skipLabel="Cancel"
        onSkip={onSkip}
      />
    </>
  );
}

/** omp's form: its text in order, each field where the form puts it, then Submit or Skip. */
function FormCard({
  form,
  sending,
  onSubmit,
  onSkip,
}: {
  form: FormDialog;
  sending: boolean;
  onSubmit: (answer: HostDialogAnswer) => void;
  onSkip: () => void;
}) {
  const [checked, setChecked] = useCardField<readonly (readonly number[])[]>("checked", () =>
    form.fields.map((field) =>
      field.kind === "choice"
        ? field.options.flatMap((option, index) => (option.checked ? [index] : []))
        : [],
    ),
  );
  const [texts, setTexts] = useCardField<readonly string[]>("texts", () =>
    form.fields.map((field) => (field.kind === "text" ? field.value : "")),
  );
  /**
   * What Other… held when an option took its place. It stays in the field, faintly: a tap there has it back, and so has
   * typing on, as the field keeps the keyboard.
   */
  const [owns, setOwns] = useCardField<readonly string[]>("owns", () => form.fields.map(() => ""));
  /** Each card's verdict: its yes side, its no side, or none yet (skipped, sends nothing). */
  const [verdicts, setVerdicts] = useCardField<readonly (boolean | null)[]>("verdicts", () =>
    (form.cards ?? []).map(() => null),
  );
  const cards = form.cards ?? [];
  // Hide folds the form to one line until you are ready to answer, as the web's form card does (`FormDialog`).
  const [hidden, setHidden] = useState(false);
  useBoxSized();
  const setText = (index: number, value: string) =>
    setTexts((current) => current.map((each, at) => (at === index ? value : each)));
  const setOwn = (index: number, value: string) =>
    setOwns((current) => current.map((each, at) => (at === index ? value : each)));
  const setOther = (index: number, field: FormChoiceField, value: string) => {
    setOwn(index, "");
    setText(index, value);
    // Other… in a one-answer question is the answer: the options let go.
    if (!field.multi && value !== "")
      setChecked((current) => current.map((picked, at) => (at === index ? [] : picked)));
  };

  const shows = useContext(ShowsContext);
  const fieldViews = useRef(new Map<number, HostInstance>());
  /** After a pick in a one-answer question: the next one without an answer, or Submit, comes into view. */
  const showNext = (from: number) => {
    const next = nextOpen(
      form.fields.map(
        (_, index) =>
          index === from || (checked[index] ?? []).length > 0 || (texts[index] ?? "").trim() !== "",
      ),
      from,
    );
    if (next !== undefined) shows(fieldViews.current.get(next) ?? null);
    else if (cards.length === 0) shows(null);
  };
  const fieldRef = (index: number) => (view: HostInstance | null) => {
    if (view === null) fieldViews.current.delete(index);
    else fieldViews.current.set(index, view);
  };

  const pick = (fieldIndex: number, field: FormChoiceField, option: number) => {
    if (!field.multi) showNext(fieldIndex);
    setChecked((current) =>
      current.map((picked, at) => {
        if (at !== fieldIndex) return picked;
        if (!field.multi) return [option];
        return picked.includes(option)
          ? picked.filter((each) => each !== option)
          : [...picked, option];
      }),
    );
    // One answer only: a picked option takes the place of what was typed in Other….
    const typed = texts[fieldIndex] ?? "";
    if (field.multi || typed === "") return;
    setOwn(fieldIndex, typed);
    setText(fieldIndex, "");
  };
  const ownBack = (index: number, field: FormChoiceField) => {
    const own = owns[index] ?? "";
    if (own !== "") setOther(index, field, own);
  };

  const submit = () =>
    onSubmit({
      fields: form.fields.map((field, index) =>
        field.kind === "choice"
          ? {
              checked: [...(checked[index] ?? [])],
              ...((texts[index] ?? "") === "" ? {} : { other: texts[index] }),
            }
          : { text: texts[index] ?? "" },
      ),
      ...(cards.length === 0 ? {} : { cards: cards.map((_, index) => verdicts[index] ?? null) }),
    });

  const fieldView = (index: number) => {
    const field = form.fields[index];
    if (field === undefined) return null;
    if (field.kind === "text")
      return (
        <View key={`field-${index}`} ref={fieldRef(index)} collapsable={false}>
          <TextInput
            style={[styles.input, field.multiline && styles.inputTall]}
            value={texts[index]}
            onChangeText={(value) => setText(index, value)}
            placeholder={field.placeholder || field.question}
            placeholderTextColor={colors.muted}
            multiline={field.multiline}
            accessibilityLabel={field.question}
          />
        </View>
      );
    return (
      <View key={`field-${index}`} ref={fieldRef(index)} collapsable={false} style={styles.field}>
        {field.label.length > 0 ? <Text style={styles.text}>{spansText(field.label)}</Text> : null}
        {field.options.map((option, at) => {
          const label = spansText(option.label);
          return (
            <Choice
              // biome-ignore lint/suspicious/noArrayIndexKey: a field's options never move, and two may read the same
              key={`${at}:${label}`}
              label={label}
              multi={field.multi}
              picked={(checked[index] ?? []).includes(at)}
              disabled={option.disabled}
              onPress={() => pick(index, field, at)}
            />
          );
        })}
        {field.other ? (
          <TextInput
            style={[styles.input, (owns[index] ?? "") !== "" && styles.aside]}
            value={texts[index] || owns[index]}
            onChangeText={(value) => setOther(index, field, value)}
            onFocus={() => ownBack(index, field)}
            onPress={() => ownBack(index, field)}
            placeholder="Other…"
            placeholderTextColor={colors.muted}
            accessibilityLabel="Other…"
          />
        ) : null}
      </View>
    );
  };

  const blockView = (block: FormBlock, key: string) => {
    switch (block.kind) {
      case "text":
        return (
          <Text key={key} style={block.heading ? styles.title : styles.text}>
            {spansText(block.spans)}
          </Text>
        );
      case "list":
        return (
          <Text key={key} style={styles.text}>
            {block.items
              .map((item, at) => `${block.ordered ? `${at + 1}.` : "•"} ${spansText(item)}`)
              .join("\n")}
          </Text>
        );
      case "pre":
        return (
          <Text key={key} style={styles.mono}>
            {block.text}
          </Text>
        );
      case "mermaid":
        return <Md key={key} text={`\`\`\`mermaid\n${block.source}\n\`\`\``} />;
      case "table":
        return (
          <Md
            key={key}
            text={tableText(
              block.rows.map((row) => row.map(spansText)),
              block.headerRows,
            )}
          />
        );
      case "image":
        // The chat's program loads a form's pictures: an address in its place would be asked for by this phone.
        return block.src?.startsWith("data:image/") ? (
          <Image
            key={key}
            source={{ uri: block.src }}
            accessibilityLabel={block.alt || "Image"}
            resizeMode="contain"
            style={styles.picture}
          />
        ) : (
          <Text key={key} style={styles.muted}>
            Image not shown{block.alt ? `: ${block.alt}` : ""}
          </Text>
        );
      case "field":
        return fieldView(block.index);
      default:
        return null;
    }
  };

  if (hidden)
    return (
      <View style={styles.hiddenRow}>
        <Text style={styles.hiddenText} numberOfLines={1}>
          <Text style={styles.muted}>Question </Text>
          {form.fields[0]?.question ?? cards[0]?.question}
          {form.fields.length > 1 ? (
            <Text style={styles.muted}> +{form.fields.length - 1} more</Text>
          ) : null}
        </Text>
        <SmallButton label="Skip" disabled={sending} onPress={onSkip} />
        <SmallButton label="Show" primary onPress={() => setHidden(false)} />
      </View>
    );

  return (
    <>
      {form.sections.map((section, sectionIndex) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a form's sections never move
        <View key={`section-${sectionIndex}`} style={styles.section}>
          {section.title.length > 0 ? (
            <Text style={styles.title}>{spansText(section.title)}</Text>
          ) : null}
          {section.blocks.map((block, blockIndex) =>
            blockView(block, `${sectionIndex}:${blockIndex}`),
          )}
        </View>
      ))}
      {/* omp's yes/no cards: its deck swipes a card left (no) or right (yes); here a row for each side. Tapping the
          chosen side again takes it back: the card is then skipped and sends nothing. */}
      {cards.map((card, cardIndex) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a form's cards never move
        <View key={`card-${cardIndex}`} style={styles.section} accessibilityLabel={card.question}>
          <Text style={styles.title}>{card.question}</Text>
          {card.blocks.map((block, blockIndex) =>
            blockView(block, `card-${cardIndex}:${blockIndex}`),
          )}
          {([false, true] as const).map((side) => (
            <Choice
              key={String(side)}
              label={side ? card.yes : card.no}
              multi={false}
              picked={verdicts[cardIndex] === side}
              disabled={false}
              onPress={() =>
                setVerdicts((now) =>
                  now.map((old, at) => (at === cardIndex ? (old === side ? null : side) : old)),
                )
              }
            />
          ))}
        </View>
      ))}
      <Buttons sending={sending} onSubmit={submit} onSkip={onSkip} onHide={() => setHidden(true)} />
    </>
  );
}

/** A tool's approval: what omp asks, all it sent on request, then omp's choices in omp's order (`approvalChoices`). */
function Approval({
  dialog,
  sending,
  onAnswer,
}: {
  dialog: ApproveDialog;
  sending: boolean;
  onAnswer: (answer: HostDialogAnswer) => void;
}) {
  const { prompt, access } = dialog;
  const [full, setFull] = useState(false);
  useBoxSized();
  const details = approvalDetails(prompt, full);
  return (
    <>
      <Text style={styles.title}>{prompt.compact.split("\n")[0] ?? "Allow this tool?"}</Text>
      {access ? <Text style={styles.sentences}>{details}</Text> : null}
      {access || details === "" ? null : (
        <ScrollView
          automaticallyAdjustsScrollIndicatorInsets={false}
          style={styles.details}
          nestedScrollEnabled
        >
          <Text style={styles.mono} selectable>
            {details}
          </Text>
        </ScrollView>
      )}
      {prompt.full === prompt.compact ? null : (
        <Pressable accessibilityRole="button" onPress={() => setFull(!full)} hitSlop={8}>
          <Text style={styles.link}>{full ? "Show less" : "Show everything that was sent"}</Text>
        </Pressable>
      )}
      {approvalChoices(dialog).map((choice) => (
        <Pressable
          key={choice.label}
          accessibilityRole="button"
          accessibilityLabel={choice.label}
          disabled={sending}
          onPress={() => onAnswer(choice.answer)}
          style={({ pressed }) => [
            styles.button,
            choice.kind === "once"
              ? styles.primary
              : choice.kind === "deny"
                ? styles.outline
                : styles.secondary,
            (pressed || sending) && styles.dim,
          ]}
        >
          <Text style={choice.kind === "once" ? styles.primaryLabel : styles.secondaryLabel}>
            {choice.label}
          </Text>
        </Pressable>
      ))}
    </>
  );
}

/**
 * omp's questions as its own question dialog asks them: one at a time, a tab for each and "Your answers" with two or
 * more; the answers with their descriptions and the recommended one marked, Other… for your own, a preview of the answer
 * in focus, a note; Hide folds the card to one line; the button to go on says Skip, Next or Submit (`goOnStep`). Where
 * only one answer fits, a tap on it goes on by itself; nothing is sent before Submit. With omp's Ask Timeout the time
 * left shows: at zero omp takes the recommended answer.
 */
function AskCard({
  dialog,
  sending,
  onSubmit,
  onSkip,
}: {
  dialog: AskDialog;
  sending: boolean;
  onSubmit: (answer: HostDialogAnswer) => void;
  onSkip: () => void;
}) {
  const { questions } = dialog;
  const count = questions.length;
  const reviewTab = count > 1 ? count : null;
  const [tab, showTab] = useCardField("tab", () => 0);
  const setTab = (next: number) => showTab(() => next);
  const [chosen, setChosen] = useCardField<readonly KeptChosen[]>("chosen", () =>
    questions.map(() => NOTHING_CHOSEN),
  );
  // The answer whose preview shows: the recommended one, then the one last tapped.
  const [focus, setFocus] = useState<readonly number[]>(() =>
    questions.map((question) => question.recommended ?? 0),
  );
  const [hidden, setHidden] = useState(false);
  useBoxSized();
  const secondsLeft = useSecondsLeft(dialog.timeout);
  const update = (index: number, next: (current: KeptChosen) => KeptChosen) =>
    setChosen((all) => all.map((current, at) => (at === index ? next(current) : current)));
  const step = goOnStep(questions, chosen, tab);
  const openedAt = useRef(Number.NEGATIVE_INFINITY);
  const goOn = () => {
    if (!step.last) setTab(stepFrom(questions, chosen, tab));
    else if (canSubmitAsk(questions, chosen)) onSubmit(askAnswer(questions, chosen));
  };
  const timer =
    secondsLeft === undefined ? null : (
      <Text
        style={styles.timer}
        accessibilityLabel={`${clock(secondsLeft)} left until the recommended answers are submitted`}
      >
        {clock(secondsLeft)}
      </Text>
    );
  const current: AskQuestion | undefined = questions[tab];

  if (hidden)
    return (
      <View style={styles.hiddenRow}>
        {timer}
        <Text style={styles.hiddenText} numberOfLines={1}>
          <Text style={styles.muted}>Question </Text>
          {(current ?? questions[0])?.question}
          {count > 1 ? <Text style={styles.muted}> +{count - 1} more</Text> : null}
        </Text>
        <SmallButton label={count > 1 ? "Skip all" : "Skip"} disabled={sending} onPress={onSkip} />
        <SmallButton label="Show" primary onPress={() => setHidden(false)} />
      </View>
    );

  return (
    <>
      {reviewTab === null ? null : (
        <ScrollView
          automaticallyAdjustsScrollIndicatorInsets={false}
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.tabs}
        >
          {[...questions.map((question, index) => questionName(question, index)), YOUR_ANSWERS].map(
            (name, index) => {
              const selected = index === tab;
              const done = index < count && isAnswered(chosen[index]);
              return (
                <Pressable
                  // biome-ignore lint/suspicious/noArrayIndexKey: the questions' order is their identity
                  key={index}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  accessibilityLabel={done ? `${name}, answered` : name}
                  onPress={() => setTab(index)}
                  style={[styles.tab, selected && styles.tabOn]}
                >
                  <Text style={[styles.tabText, selected && styles.tabTextOn]}>
                    {done ? "✓ " : ""}
                    {name}
                  </Text>
                </Pressable>
              );
            },
          )}
        </ScrollView>
      )}
      {current === undefined ? (
        <YourAnswers questions={questions} chosen={chosen} onOpen={setTab} />
      ) : (
        <AskQuestionView
          key={tab}
          question={current}
          chosen={chosen[tab] ?? NOTHING_CHOSEN}
          focus={focus[tab] ?? 0}
          lone={reviewTab === null}
          onPick={(label, at) => {
            // The second tap of a quick two was meant for the question before.
            if (performance.now() - openedAt.current < SECOND_TAP_MS) return;
            setFocus((all) => all.map((value, i) => (i === tab ? at : value)));
            if (current.multi === true)
              update(tab, (now) => ({
                ...now,
                picked: now.picked.includes(label)
                  ? now.picked.filter((value) => value !== label)
                  : [...now.picked, label],
              }));
            else {
              void Haptics.selectionAsync();
              const picked = withOther(chosen[tab] ?? NOTHING_CHOSEN, false, [label]);
              update(tab, () => picked);
              if (reviewTab === null || !goesOnByItself(current)) return;
              openedAt.current = performance.now();
              setTab(
                stepFrom(
                  questions,
                  chosen.map((each, index) => (index === tab ? picked : each)),
                  tab,
                ),
              );
            }
          }}
          onOther={(on) =>
            update(tab, (now) => withOther(now, on, on && current.multi !== true ? [] : now.picked))
          }
          onTyped={(text) => update(tab, (now) => ({ ...now, typed: text }))}
          onNote={(text) => update(tab, (now) => ({ ...now, note: text }))}
        />
      )}
      <View style={styles.askBar}>
        {timer}
        <SmallButton label="Hide" onPress={() => setHidden(true)} />
        {reviewTab === null ? (
          <SmallButton label="Skip" disabled={sending} onPress={onSkip} />
        ) : null}
        <View style={styles.spacer} />
        {current === undefined || chosen[tab]?.note !== undefined ? null : (
          <SmallButton
            label="Note"
            onPress={() => update(tab, (now) => ({ ...now, note: now.note ?? "" }))}
          />
        )}
        <SmallButton
          label={step.label}
          primary={step.label !== "Skip"}
          disabled={sending || (step.label === "Submit" && !canSubmitAsk(questions, chosen))}
          onPress={goOn}
        />
      </View>
    </>
  );
}

/** One question: its text, its answers, Other…, the preview of the answer in focus, and the note. */
function AskQuestionView({
  question,
  chosen,
  focus,
  lone,
  onPick,
  onOther,
  onTyped,
  onNote,
}: {
  question: AskQuestion;
  chosen: Chosen;
  focus: number;
  /** The only question: its header shows above it, as there are no tabs. */
  lone: boolean;
  onPick: (label: string, at: number) => void;
  onOther: (on: boolean) => void;
  onTyped: (text: string) => void;
  onNote: (text: string | undefined) => void;
}) {
  const multi = question.multi === true;
  const otherOn = chosen.typed !== undefined;
  const preview = question.options[focus]?.preview?.trim();
  return (
    <View style={styles.field}>
      {lone && question.header?.trim() ? (
        <Text style={styles.muted}>{question.header.trim()}</Text>
      ) : null}
      <Md text={question.question} />
      {question.options.map((option, at) => (
        <Choice
          key={option.label}
          label={option.label}
          description={option.description}
          recommended={question.recommended === at}
          multi={multi}
          picked={chosen.picked.includes(option.label)}
          onPress={() => onPick(option.label, at)}
        />
      ))}
      <Choice
        label="Other…"
        description="Enter your own answer"
        multi={multi}
        picked={otherOn}
        onPress={() => onOther(!otherOn)}
      />
      {otherOn ? (
        <TextInput
          style={[styles.input, styles.inputMid]}
          value={chosen.typed}
          onChangeText={onTyped}
          multiline
          autoFocus
          placeholder="Enter your own answer"
          placeholderTextColor={colors.muted}
          accessibilityLabel={`Your own answer: ${question.question}`}
        />
      ) : null}
      {lone || !goesOnByItself(question) ? null : (
        <Text style={styles.muted}>Tapping an answer opens the next question.</Text>
      )}
      {preview ? (
        <View style={styles.preview} accessibilityLabel="Preview">
          <Md text={preview} />
        </View>
      ) : null}
      {chosen.note === undefined ? null : (
        <View style={styles.noteRow}>
          <TextInput
            style={[styles.input, styles.inputMid, styles.note]}
            value={chosen.note}
            onChangeText={onNote}
            multiline
            autoFocus
            placeholder="Note for the agent about your answer"
            placeholderTextColor={colors.muted}
            accessibilityLabel="Note on your answer"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Remove the note"
            onPress={() => onNote(undefined)}
            hitSlop={10}
          >
            <Text style={styles.removeNote}>×</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

/** What is still unanswered, then each question with its answer; a row opens its question. */
function YourAnswers({
  questions,
  chosen,
  onOpen,
}: {
  questions: readonly AskQuestion[];
  chosen: readonly Chosen[];
  onOpen: (index: number) => void;
}) {
  const missing = reviewLine(questions, chosen);
  return (
    <View>
      {missing === null ? null : (
        <Text style={styles.text}>
          <Text style={styles.warning}>{missing.unanswered} unanswered · </Text>
          {missing.words}
        </Text>
      )}
      {questions.map((question, index) => {
        const current = chosen[index] ?? NOTHING_CHOSEN;
        const note = current.note?.trim();
        return (
          <Pressable
            key={question.id}
            accessibilityRole="button"
            accessibilityHint="Opens the question"
            onPress={() => onOpen(index)}
            style={({ pressed }) => [styles.answerRow, pressed && styles.dim]}
          >
            <Text style={[styles.muted, styles.answerName]}>{questionName(question, index)}</Text>
            <Text style={[isAnswered(current) ? styles.text : styles.muted, styles.answerSaid]}>
              {answerSummary(current)}
              {note ? <Text style={styles.muted}> · note: {note}</Text> : null}
            </Text>
            <Icon name="chevron.right" size={12} color={colors.muted} />
          </Pressable>
        );
      })}
    </View>
  );
}

function SmallButton({
  label,
  primary = false,
  disabled = false,
  onPress,
}: {
  label: string;
  primary?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.small,
        primary ? styles.primary : styles.quiet,
        (pressed || disabled) && styles.dim,
      ]}
    >
      <Text style={[primary ? styles.primaryLabel : styles.quietLabel, styles.centered]}>
        {label}
      </Text>
    </Pressable>
  );
}

function TextAnswer({
  title,
  prefill,
  placeholder,
  multiline,
  secret,
  sending,
  onSubmit,
  onSkip,
}: {
  title: string;
  prefill: string;
  placeholder?: string | undefined;
  multiline: boolean;
  /** A key or a password: hidden as it is typed. */
  secret: boolean;
  sending: boolean;
  onSubmit: (value: string) => void;
  onSkip: () => void;
}) {
  // A line omp asks for may be a key or a sign-in's code; a text in the editor is a text.
  const [value, setValue] = useCardField("value", () => prefill, !multiline);
  return (
    <>
      <Text style={styles.title}>{title}</Text>
      <TextInput
        style={[styles.input, multiline && styles.inputTall]}
        value={value}
        onChangeText={(text) => setValue(() => text)}
        multiline={multiline}
        {...(secret
          ? {
              secureTextEntry: true,
              textContentType: "oneTimeCode" as const,
              autoCapitalize: "none" as const,
              autoCorrect: false,
            }
          : {})}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        accessibilityLabel={title}
      />
      <Buttons
        sending={sending}
        submitLabel="Send"
        onSubmit={() => onSubmit(value)}
        skipLabel="Cancel"
        onSkip={onSkip}
      />
    </>
  );
}

/** One answer to pick, in a chat's question and in a Workbench thread's alike. */
export function Choice({
  label,
  description,
  recommended = false,
  picked,
  multi,
  disabled = false,
  onPress,
}: {
  label: string;
  description?: string | undefined;
  /** omp's Recommended mark. */
  recommended?: boolean;
  picked: boolean;
  multi: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const named = useThreadsNamed();
  const words = named(label);
  const more = description === undefined ? undefined : named(description);
  return (
    <Pressable
      accessibilityRole={multi ? "checkbox" : "radio"}
      accessibilityLabel={recommended ? `${words}, recommended` : words}
      accessibilityHint={more}
      accessibilityState={{ checked: picked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.choice,
        picked && styles.picked,
        (pressed || disabled) && styles.dim,
      ]}
    >
      <Text style={styles.mark}>{multi ? (picked ? "☑" : "☐") : picked ? "●" : "○"}</Text>
      <View style={styles.choiceWords}>
        <Text style={styles.choiceText}>
          {words}
          {recommended ? <Text style={styles.recommended}> Recommended</Text> : null}
        </Text>
        {more === undefined ? null : <Text style={styles.description}>{more}</Text>}
      </View>
    </Pressable>
  );
}

function Buttons({
  sending,
  onSubmit,
  onSkip,
  onHide,
  ready = true,
  submitLabel = "Submit",
  skipLabel = "Skip",
}: {
  sending: boolean;
  /** There is something to submit. */
  ready?: boolean;
  onSubmit?: () => void;
  onSkip: () => void;
  /** Hide, at the left as the web's footer has it (omp's form). */
  onHide?: () => void;
  submitLabel?: string;
  skipLabel?: string;
}) {
  return (
    <View style={styles.buttons}>
      {onHide === undefined ? null : (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Hide"
            accessibilityHint="Collapses the questions to one line until you are ready to answer"
            onPress={onHide}
            style={({ pressed }) => [styles.button, styles.quiet, pressed && styles.dim]}
          >
            <Text style={styles.quietLabel}>Hide</Text>
          </Pressable>
          <View style={styles.spacer} />
        </>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={skipLabel}
        disabled={sending}
        onPress={onSkip}
        style={({ pressed }) => [styles.button, styles.quiet, (pressed || sending) && styles.dim]}
      >
        <Text style={styles.quietLabel}>{skipLabel}</Text>
      </Pressable>
      {onSubmit === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={submitLabel}
          disabled={sending || !ready}
          onPress={onSubmit}
          style={({ pressed }) => [
            styles.button,
            styles.primary,
            (pressed || sending || !ready) && styles.dim,
          ]}
        >
          <Text style={styles.primaryLabel}>{submitLabel}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  scroll: { flexGrow: 0 },
  content: { padding: 14, gap: 8 },
  section: { gap: 8 },
  field: { gap: 6 },
  title: { color: colors.text, fontSize: 17, fontWeight: "600" },
  text: { color: colors.text, fontSize: 15, lineHeight: 21 },
  mono: { color: colors.text, fontFamily: "Menlo", fontSize: 13 },
  sentences: { color: colors.text, fontSize: 14, lineHeight: 20 },
  choice: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  picked: { borderColor: colors.accent },
  mark: { color: colors.accent, fontSize: 17, width: 20, textAlign: "center", paddingTop: 10 },
  choiceWords: { flex: 1, paddingVertical: 10, gap: 2 },
  choiceText: { color: colors.text, fontSize: 16 },
  description: { color: colors.muted, fontSize: 13 },
  recommended: { color: colors.accent, fontSize: 12, fontWeight: "600" },
  input: {
    color: colors.text,
    backgroundColor: colors.background,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
  },
  aside: { color: colors.muted },
  inputTall: { minHeight: 96, textAlignVertical: "top" },
  inputMid: { minHeight: 60, textAlignVertical: "top" },
  note: { flex: 1 },
  noteRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  removeNote: { color: colors.muted, fontSize: 22, paddingHorizontal: 4 },
  preview: {
    maxHeight: 192,
    overflow: "hidden",
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.background,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  details: {
    maxHeight: 220,
    borderRadius: 8,
    backgroundColor: colors.background,
    padding: 10,
  },
  link: { color: colors.accent, fontSize: 14 },
  tabs: { gap: 4, paddingBottom: 4 },
  tab: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  tabOn: { backgroundColor: colors.background },
  tabText: { color: colors.muted, fontSize: 13 },
  tabTextOn: { color: colors.text },
  askBar: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  spacer: { flex: 1 },
  timer: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  hiddenRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  hiddenText: { flex: 1, color: colors.text, fontSize: 14 },
  muted: { color: colors.muted, fontSize: 14 },
  warning: { color: colors.warning },
  picture: { alignSelf: "stretch", height: 220 },
  answerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 44,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  answerName: { flex: 1 },
  answerSaid: { maxWidth: "65%", textAlign: "right" },
  small: {
    minHeight: 36,
    paddingVertical: 6,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  outline: { borderWidth: 1, borderColor: colors.border, backgroundColor: "transparent" },
  secondary: { backgroundColor: colors.background },
  secondaryLabel: { color: colors.text, fontSize: 16 },
  buttons: { flexDirection: "row", justifyContent: "flex-end", gap: 10, marginTop: 4 },
  button: {
    minHeight: 44,
    minWidth: 88,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  primary: { backgroundColor: colors.accent },
  quiet: { backgroundColor: "transparent" },
  dim: { opacity: 0.5 },
  primaryLabel: { color: colors.onAccent, fontSize: 16, fontWeight: "600" },
  quietLabel: { color: colors.accent, fontSize: 16 },
  centered: { textAlign: "center" },
  problem: { color: colors.danger, fontSize: 14 },
});
