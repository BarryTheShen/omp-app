/**
 * What omp waits on in a chat, the oldest first, as a card over the message box (or on the dashboard, for any chat):
 * its question form (`ui.form`, its `ask` tool), the older one-question-at-a-time ask, a choice, a yes or no, a text,
 * or a tool's approval. The answer goes to omp (`onAnswer`); Skip closes it without one.
 */
import type {
  FormChoiceField,
  FormDialog,
  FormSpan,
  HostDialogAnswer,
  HostDialogRequest,
} from "@omp-app/contracts/chat-host";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { colors } from "./theme";

const spansText = (spans: readonly FormSpan[]): string => spans.map((span) => span.text).join("");

export function QuestionCard({
  request,
  onAnswer,
}: {
  request: HostDialogRequest;
  /** Sends the answer to the chat's omp. */
  onAnswer: (id: string, answer: HostDialogAnswer) => Promise<void>;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const { height } = useWindowDimensions();
  const [sending, setSending] = useState(false);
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
      body = (
        <AskCard
          questions={request.params.questions}
          sending={sending}
          onSubmit={answer}
          onSkip={skip}
        />
      );
      break;
    case "ui.select":
      body = (
        <>
          <Text style={styles.title}>{request.params.title}</Text>
          {request.params.options.map((option) => (
            <Choice
              key={option}
              label={option}
              picked={false}
              multi={false}
              onPress={() => void answer({ value: option })}
            />
          ))}
          <Buttons onSkip={skip} sending={sending} />
        </>
      );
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
    case "ui.editor":
      body = (
        <TextAnswer
          title={request.params.title}
          prefill={request.method === "ui.editor" ? (request.params.prefill ?? "") : ""}
          multiline={request.method === "ui.editor"}
          sending={sending}
          onSubmit={(value) => void answer({ value })}
          onSkip={skip}
        />
      );
      break;
    case "ui.approve": {
      const prompt = request.params.prompt;
      body = (
        <>
          <Text style={styles.title}>Allow this?</Text>
          <Text style={styles.text}>{prompt.full}</Text>
          <Choice
            label="Allow once"
            picked={false}
            multi={false}
            disabled={sending}
            onPress={() => void answer("once")}
          />
          {prompt.session === undefined ? null : (
            <Choice
              label={prompt.session}
              picked={false}
              multi={false}
              disabled={sending}
              onPress={() => void answer("session")}
            />
          )}
          <Choice
            label="Deny"
            picked={false}
            multi={false}
            disabled={sending}
            onPress={() => void answer("deny")}
          />
        </>
      );
      break;
    }
  }

  return (
    // A pixel cap (55% of the screen): a percentage of the box's auto-height parent would be no cap at all.
    <View style={[styles.card, { maxHeight: height * 0.55 }]}>
      {/* A tap on a button while a field has the keyboard up acts at once, not only closing the keyboard. */}
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {body}
        {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      </ScrollView>
    </View>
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
  const [checked, setChecked] = useState<readonly (readonly number[])[]>(() =>
    form.fields.map((field) =>
      field.kind === "choice"
        ? field.options.flatMap((option, index) => (option.checked ? [index] : []))
        : [],
    ),
  );
  const [texts, setTexts] = useState<readonly string[]>(() =>
    form.fields.map((field) => (field.kind === "text" ? field.value : "")),
  );
  const setText = (index: number, value: string) =>
    setTexts((current) => current.map((each, at) => (at === index ? value : each)));

  const pick = (fieldIndex: number, field: FormChoiceField, option: number) => {
    setChecked((current) =>
      current.map((picked, at) => {
        if (at !== fieldIndex) return picked;
        if (!field.multi) return [option];
        return picked.includes(option)
          ? picked.filter((each) => each !== option)
          : [...picked, option];
      }),
    );
    // One answer only: a picked option replaces what was typed in Other….
    if (!field.multi) setText(fieldIndex, "");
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
    });

  const fieldView = (index: number) => {
    const field = form.fields[index];
    if (field === undefined) return null;
    if (field.kind === "text")
      return (
        <TextInput
          key={`field-${index}`}
          style={[styles.input, field.multiline && styles.inputTall]}
          value={texts[index]}
          onChangeText={(value) => setText(index, value)}
          placeholder={field.placeholder || field.question}
          placeholderTextColor={colors.muted}
          multiline={field.multiline}
          accessibilityLabel={field.question}
        />
      );
    return (
      <View key={`field-${index}`} style={styles.field}>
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
            style={styles.input}
            value={texts[index]}
            onChangeText={(value) => {
              setText(index, value);
              // Other… in a one-answer question is the answer: the options let go.
              if (!field.multi && value !== "")
                setChecked((current) => current.map((picked, at) => (at === index ? [] : picked)));
            }}
            placeholder="Other…"
            placeholderTextColor={colors.muted}
            accessibilityLabel="Other…"
          />
        ) : null}
      </View>
    );
  };

  return (
    <>
      {form.sections.map((section, sectionIndex) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a form's sections never move
        <View key={`section-${sectionIndex}`} style={styles.section}>
          {section.title.length > 0 ? (
            <Text style={styles.title}>{spansText(section.title)}</Text>
          ) : null}
          {section.blocks.map((block, blockIndex) => {
            const key = `${sectionIndex}:${blockIndex}`;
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
              case "table":
                return (
                  <Text key={key} style={styles.mono}>
                    {block.rows.map((row) => row.map(spansText).join(" | ")).join("\n")}
                  </Text>
                );
              case "image":
                return (
                  <Text key={key} style={styles.text}>
                    Picture: {block.alt}
                  </Text>
                );
              case "field":
                return fieldView(block.index);
              default:
                return null;
            }
          })}
        </View>
      ))}
      <Buttons sending={sending} onSubmit={submit} onSkip={onSkip} />
    </>
  );
}

/** The older ask: its questions, one or more answers each, and an answer of your own. */
function AskCard({
  questions,
  sending,
  onSubmit,
  onSkip,
}: {
  questions: Extract<HostDialogRequest, { method: "ui.ask" }>["params"]["questions"];
  sending: boolean;
  onSubmit: (answer: HostDialogAnswer) => void;
  onSkip: () => void;
}) {
  const [picked, setPicked] = useState<readonly (readonly string[])[]>(() =>
    questions.map(() => []),
  );
  const [custom, setCustom] = useState<readonly string[]>(() => questions.map(() => ""));
  return (
    <>
      {questions.map((question, index) => (
        <View key={question.id} style={styles.field}>
          <Text style={styles.title}>{question.question}</Text>
          {question.options.map((option) => (
            <Choice
              key={option.label}
              label={option.label}
              multi={question.multi === true}
              picked={(picked[index] ?? []).includes(option.label)}
              onPress={() =>
                setPicked((current) =>
                  current.map((each, at) => {
                    if (at !== index) return each;
                    if (question.multi !== true) return [option.label];
                    return each.includes(option.label)
                      ? each.filter((label) => label !== option.label)
                      : [...each, option.label];
                  }),
                )
              }
            />
          ))}
          <TextInput
            style={styles.input}
            value={custom[index]}
            onChangeText={(value) =>
              setCustom((current) => current.map((each, at) => (at === index ? value : each)))
            }
            placeholder="Other…"
            placeholderTextColor={colors.muted}
            accessibilityLabel="Other…"
          />
        </View>
      ))}
      <Buttons
        sending={sending}
        onSubmit={() =>
          onSubmit({
            answers: questions.map((question, index) => ({
              id: question.id,
              selectedOptions: [...(picked[index] ?? [])],
              ...((custom[index] ?? "") === "" ? {} : { customInput: custom[index] }),
            })),
          })
        }
        onSkip={onSkip}
      />
    </>
  );
}

function TextAnswer({
  title,
  prefill,
  multiline,
  sending,
  onSubmit,
  onSkip,
}: {
  title: string;
  prefill: string;
  multiline: boolean;
  sending: boolean;
  onSubmit: (value: string) => void;
  onSkip: () => void;
}) {
  const [value, setValue] = useState(prefill);
  return (
    <>
      <Text style={styles.title}>{title}</Text>
      <TextInput
        style={[styles.input, multiline && styles.inputTall]}
        value={value}
        onChangeText={setValue}
        multiline={multiline}
        accessibilityLabel={title}
      />
      <Buttons sending={sending} onSubmit={() => onSubmit(value)} onSkip={onSkip} />
    </>
  );
}

function Choice({
  label,
  picked,
  multi,
  disabled = false,
  onPress,
}: {
  label: string;
  picked: boolean;
  multi: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={multi ? "checkbox" : "radio"}
      accessibilityLabel={label}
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
      <Text style={styles.choiceText}>{label}</Text>
    </Pressable>
  );
}

function Buttons({
  sending,
  onSubmit,
  onSkip,
  submitLabel = "Submit",
  skipLabel = "Skip",
}: {
  sending: boolean;
  onSubmit?: () => void;
  onSkip: () => void;
  submitLabel?: string;
  skipLabel?: string;
}) {
  return (
    <View style={styles.buttons}>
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
          disabled={sending}
          onPress={onSubmit}
          style={({ pressed }) => [
            styles.button,
            styles.primary,
            (pressed || sending) && styles.dim,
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
  choice: {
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
  picked: { borderColor: colors.accent },
  mark: { color: colors.accent, fontSize: 17, width: 20, textAlign: "center" },
  choiceText: { flex: 1, color: colors.text, fontSize: 16, paddingVertical: 10 },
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
  inputTall: { minHeight: 96, textAlignVertical: "top" },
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
  problem: { color: colors.danger, fontSize: 14 },
});
