/** An agent's own words on its page: its name and purpose from ⋯, and what it does, each changed in a sheet. */
import { AGENT_ABOUT_MAX, AGENT_BRIEF_MAX, AGENT_NAME_MAX, type Agent } from "@omp-app/contracts";
import { useNavigation } from "@react-navigation/native";
import { memo, useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { deleteWords } from "../../../ui/src/standing/forms";
import { useTyped } from "../../../ui/src/standing/typed";
import { showSheet } from "../actionSheet";
import { Icon } from "../chrome";
import { Button, kit } from "../dashboard/kit";
import { useLatest } from "../latest";
import { Md } from "../Rows";
import { Field } from "../settings/app/kit";
import { colors } from "../theme";
import { FormSheet, sendForm } from "./FormSheet";

type Change = (on: string, how: (agent: Agent) => Agent) => Promise<void>;

/** The header's title and its ⋯: Name and purpose, Delete…. */
export function TitleMenu({
  name,
  about,
  onChange,
  onDelete,
}: Pick<Agent, "name" | "about"> & { onChange: Change; onDelete: () => void }) {
  const [form, setForm] = useState<Pick<Agent, "name" | "about"> | null>(null);
  const navigation = useNavigation();
  const askDelete = () => {
    const { title, text } = deleteWords(name);
    Alert.alert(title, text, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: onDelete },
    ]);
  };
  const menu = useLatest(() =>
    showSheet(
      {
        title: name,
        options: ["Name and purpose", "Delete…", "Cancel"],
        destructiveButtonIndex: 1,
        cancelButtonIndex: 2,
      },
      (index) => {
        if (index === 0) setForm({ name, about });
        if (index === 1) askDelete();
      },
    ),
  );
  useEffect(() => navigation.setOptions({ title: name }), [navigation, name]);
  useEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <Pressable accessibilityRole="button" accessibilityLabel="More" onPress={menu} hitSlop={12}>
          <Icon name="ellipsis" size={20} color={colors.text} />
        </Pressable>
      ),
    });
    // Gone from another device: there is nothing left to name or delete.
    return () => navigation.setOptions({ headerRight: undefined });
  }, [navigation, menu]);
  if (form === null) return null;
  return (
    <FormSheet
      title="Name and purpose"
      deed="Save"
      typed={form}
      onCancel={() => setForm(null)}
      onDeed={() => {
        const next = { name: form.name.trim(), about: form.about.trim() };
        if (next.name === "") return "Enter a name.";
        setForm(null);
        sendForm(
          onChange("name", (agent) => ({ ...agent, ...next })),
          () => setForm(form),
        );
        return null;
      }}
    >
      <Field
        label="Name"
        testID="agent-name"
        autoCapitalize="sentences"
        maxLength={AGENT_NAME_MAX}
        value={form.name}
        onChangeText={(typed) => setForm({ ...form, name: typed })}
      />
      <Field
        label="Purpose in one line (optional)"
        autoCapitalize="sentences"
        maxLength={AGENT_ABOUT_MAX}
        value={form.about}
        onChangeText={(typed) => setForm({ ...form, about: typed })}
      />
    </FormSheet>
  );
}

/** What it does, as every job of it reads it. */
export const Brief = memo(function Brief({
  id,
  text,
  onChange,
}: Pick<Agent, "id"> & { text: string; onChange: Change }) {
  /**
   * What is typed, kept until it is saved or cancelled, as on the web: neither a sheet pulled down by a slip of the
   * finger nor the way back from the agent's page is a Cancel.
   */
  const [typed, setTyped] = useTyped<string>(`brief:${id}`);
  const [open, setOpen] = useState(false);
  return (
    <>
      {text.trim() === "" ? (
        <Text style={[kit.muted, styles.warning]}>
          No instructions yet. Describe what the agent does and what it must not do.
        </Text>
      ) : (
        <Md text={text} />
      )}
      <View style={kit.row}>
        <Button
          label="Edit"
          accessibilityLabel="Edit the instructions"
          onPress={() => setOpen(true)}
        />
      </View>
      {open ? (
        <FormSheet
          title="Instructions"
          deed="Save"
          typed={typed}
          onCancel={() => {
            setOpen(false);
            setTyped(null);
          }}
          onPulled={() => setOpen(false)}
          onDeed={() => {
            const brief = (typed ?? text).trim();
            setOpen(false);
            setTyped(null);
            sendForm(
              onChange("brief", (agent) => ({ ...agent, brief })),
              () => {
                setTyped(brief);
                setOpen(true);
              },
            );
            return null;
          }}
        >
          <Field
            label="What the agent does and what it must not do. Every job starts with these instructions."
            accessibilityLabel="Instructions"
            testID="agent-brief"
            multiline
            autoCapitalize="sentences"
            autoCorrect
            maxLength={AGENT_BRIEF_MAX}
            style={styles.brief}
            value={typed ?? text}
            onChangeText={setTyped}
          />
        </FormSheet>
      ) : null}
    </>
  );
});

const styles = StyleSheet.create({
  warning: { color: colors.warning },
  // Of one height, with a scroll of its own: the line being written stays over the keyboard.
  brief: { height: 300, textAlignVertical: "top" },
});
