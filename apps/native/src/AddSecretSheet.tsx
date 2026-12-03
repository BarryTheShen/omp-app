/**
 * Add a secret, as the web app's dialog (`apps/ui/src/secrets/AddSecretDialog.tsx`) in a page sheet: its name and its
 * value, pasted or typed into a hidden field. The value goes to omp's secrets file on the server and nowhere else;
 * `onSaved` gets the placeholder a chat's AI sees instead.
 */
import type { AppClient } from "@omp-app/client";
import { SecretAddArgs, type SecretInfo, SecretStore } from "@omp-app/contracts";
import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { markSavedHere } from "../../ui/src/secrets/useSecrets";
import { kit } from "./dashboard/kit";
import { Field, failureWords } from "./settings/app/kit";
import { colors } from "./theme";

export function AddSecretSheet({
  client,
  visible,
  onClose,
  onSaved,
  intro,
}: {
  client: AppClient;
  visible: boolean;
  onClose: () => void;
  onSaved: (saved: SecretInfo) => void;
  /** What saving does where the sheet opened (the message box: its placeholder goes in at the caret). */
  intro: string;
}) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // A value typed and then left is not kept for the next time the sheet opens.
  const close = (): void => {
    setName("");
    setValue("");
    setProblem(null);
    onClose();
  };
  const save = async (): Promise<void> => {
    const args = SecretAddArgs.safeParse({ name: name.trim(), value });
    if (!args.success) {
      setProblem(args.error.issues[0]?.message ?? "This is not a secret omp can save.");
      return;
    }
    setSaving(true);
    setProblem(null);
    try {
      const saved = await client.port(SecretStore).add(args.data);
      markSavedHere(saved.name);
      close();
      onSaved(saved);
    } catch (failure) {
      setProblem(failureWords(failure));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={close}
    >
      <View style={styles.sheet}>
        <View style={styles.head}>
          <Pressable accessibilityRole="button" onPress={close} hitSlop={10}>
            <Text style={styles.cancel}>Cancel</Text>
          </Pressable>
          <Text style={styles.heading}>Add a secret</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Save the secret"
            disabled={saving || name.trim() === "" || value === ""}
            onPress={() => void save()}
            hitSlop={10}
          >
            <Text
              style={[styles.done, (saving || name.trim() === "" || value === "") && styles.off]}
            >
              {saving ? "Saving…" : "Save"}
            </Text>
          </Pressable>
        </View>
        <Text style={kit.muted}>
          The AI is shown its placeholder, not the value, and omp puts the value in a command that
          uses it. {intro}
        </Text>
        <Field
          label="Name"
          testID="secret-name"
          value={name}
          placeholder="API_KEY"
          autoCapitalize="characters"
          onChangeText={setName}
        />
        <Field
          label="Value"
          testID="secret-value"
          value={value}
          placeholder="Paste it here"
          secureTextEntry
          textContentType="password"
          onChangeText={setValue}
        />
        <Text style={kit.note}>
          Kept in omp's secrets file on this server, readable by you only. One line: save a file's
          contents with omp-app secret add NAME &lt; file.
        </Text>
        {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.background, padding: 16, gap: 14 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  heading: { color: colors.text, fontSize: 17, fontWeight: "600" },
  cancel: { color: colors.muted, fontSize: 17 },
  done: { color: colors.accent, fontSize: 17, fontWeight: "600" },
  off: { opacity: 0.4 },
});
