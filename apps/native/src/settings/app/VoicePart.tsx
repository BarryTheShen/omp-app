/**
 * Settings → App → Voice input, as the web app's section: on or off, the transcription servers tried in order (each
 * tested with a second of silence), the languages spoken, the words to expect, and how long recordings are kept. Kept
 * on the server, the same for every device; the mic shows in the boxes once it is on.
 */
import type { AppClient } from "@omp-app/client";
import { type SpeechSettings, type SpeechTestResult, SpeechToTextPort } from "@omp-app/contracts";
import { useState } from "react";
import { ActionSheetIOS, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import {
  APIS,
  type Draft,
  draftOf,
  inputOf,
  KEEP,
  LANGUAGES,
  newDraft,
  SERVERS_MAX,
} from "../../../../ui/src/voice/serverDrafts";
import { useVoiceSettings } from "../../../../ui/src/voice/settings";
import { Button } from "../../dashboard/kit";
import { colors } from "../../theme";
import { Section } from "../../UsageTab";
import { RecentRecordings } from "../../VoiceControls";
import { Field, failureWords, Line } from "./kit";

/** A new server's id (Hermes has no `crypto.randomUUID`): letters and digits, as the server takes them. */
const newId = (): string =>
  `${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 6)}`;

/** A choice from a short list, in an action sheet. */
function Choice<T extends string>({
  label,
  value,
  choices,
  onChange,
}: {
  label: string;
  value: T;
  choices: readonly { value: T; label: string }[];
  onChange: (next: T) => void;
}) {
  const shown = choices.find((choice) => choice.value === value)?.label ?? value;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${shown}`}
      hitSlop={6}
      onPress={() =>
        ActionSheetIOS.showActionSheetWithOptions(
          {
            title: label,
            options: [
              ...choices.map((choice) => `${choice.value === value ? "✓ " : ""}${choice.label}`),
              "Cancel",
            ],
            cancelButtonIndex: choices.length,
          },
          (index) => {
            const picked = choices[index];
            if (picked !== undefined && picked.value !== value) onChange(picked.value);
          },
        )
      }
    >
      <Text style={styles.choice}>{shown} ›</Text>
    </Pressable>
  );
}

export function VoicePart({ client }: { client: AppClient }) {
  const read = useVoiceSettings(client);
  const [recentOpen, setRecentOpen] = useState(false);
  const [drafts, setDrafts] = useState<readonly Draft[] | null>(null);
  const [tests, setTests] = useState<Readonly<Record<string, SpeechTestResult | "testing">>>({});
  const [error, setError] = useState<string | null>(null);
  if (read === null) return null;
  const settings = read.settings;
  const servers = drafts ?? settings.servers.map(draftOf);
  const editing = drafts !== null;

  const save = async (change: Partial<SpeechSettings>, nextServers?: readonly Draft[]) => {
    setError(null);
    try {
      await client.port(SpeechToTextPort).setSettings({
        settings: {
          enabled: change.enabled ?? settings.enabled,
          language: change.language ?? settings.language,
          context: change.context ?? settings.context,
          keepDays: change.keepDays ?? settings.keepDays,
          servers: (nextServers ?? settings.servers.map(draftOf)).map(inputOf),
        },
        expectedRevision: read.revision,
      });
      if (nextServers !== undefined) setDrafts(null);
    } catch (failure) {
      setError(failureWords(failure));
    }
  };
  const edit = (id: string, change: Partial<Draft>) =>
    setDrafts(servers.map((each) => (each.id === id ? { ...each, ...change } : each)));
  const test = (id: string) => {
    setTests((before) => ({ ...before, [id]: "testing" }));
    client
      .port(SpeechToTextPort)
      .test({ serverId: id })
      .then(
        (result) => setTests((before) => ({ ...before, [id]: result })),
        (failure: unknown) =>
          setTests((before) => ({
            ...before,
            [id]: { ok: false, error: failureWords(failure), ms: 0 },
          })),
      );
  };

  return (
    <Section title="Voice input">
      <View style={styles.buttons}>
        <Button label="Recent recordings" onPress={() => setRecentOpen(true)} />
      </View>
      <RecentRecordings client={client} visible={recentOpen} onClose={() => setRecentOpen(false)} />
      <Line
        title="Voice input"
        detail="A microphone in the message box: what you say goes to your own transcription server, and the text comes back into the box. Each part is kept until its text is in, so a failure loses nothing."
      >
        <Switch
          accessibilityLabel="Voice input"
          value={settings.enabled}
          disabled={!settings.enabled && settings.servers.length === 0}
          onValueChange={(next) => void save({ enabled: next })}
        />
      </Line>
      <Line
        title="Transcription servers"
        detail="Tried in order: the next one when the one before fails. The address ends in /v1."
      />
      {servers.map((server, place) => {
        const result = tests[server.id];
        return (
          <View key={server.id} style={styles.server}>
            <Field
              label="Name"
              placeholder="Name (my GPU)"
              value={server.name}
              onChangeText={(name) => edit(server.id, { name })}
            />
            <Field
              label="Address"
              placeholder="http://gpu-box:8080/v1"
              keyboardType="url"
              value={server.url}
              onChangeText={(url) => edit(server.id, { url })}
            />
            <Line title="API">
              <Choice
                label="API"
                value={server.api}
                choices={APIS}
                onChange={(api) => edit(server.id, { api })}
              />
            </Line>
            <Field
              label="Model"
              placeholder="Model (may be empty)"
              value={server.model}
              onChangeText={(model) => edit(server.id, { model })}
            />
            <Field
              label="Key"
              secureTextEntry
              placeholder={
                server.hasKey && !server.removeKey
                  ? "Key kept (type to change)"
                  : "Key (if it needs one)"
              }
              value={server.key}
              onChangeText={(key) => edit(server.id, { key })}
            />
            <View style={styles.buttons}>
              <Button
                label={result === "testing" ? "Testing…" : editing ? "Test (save first)" : "Test"}
                disabled={editing || result === "testing"}
                onPress={() => test(server.id)}
              />
              {server.hasKey && !server.removeKey ? (
                <Button label="Remove key" onPress={() => edit(server.id, { removeKey: true })} />
              ) : null}
              <Button
                label="Remove"
                accessibilityLabel={`Remove ${server.name || `server ${place + 1}`}`}
                onPress={() => setDrafts(servers.filter((each) => each.id !== server.id))}
              />
            </View>
            {result === undefined || result === "testing" ? null : (
              <Text style={result.ok ? styles.ok : styles.bad}>
                {result.ok
                  ? `Works: answered in ${result.ms} ms.`
                  : `Failed: ${result.error ?? "no answer"}`}
              </Text>
            )}
          </View>
        );
      })}
      <View style={styles.buttons}>
        <Button
          label="Add a server"
          disabled={servers.length >= SERVERS_MAX}
          onPress={() => setDrafts([...servers, newDraft(newId())])}
        />
        {editing ? (
          <>
            <Button label="Save servers" primary onPress={() => void save({}, servers)} />
            <Button label="Undo changes" onPress={() => setDrafts(null)} />
          </>
        ) : null}
      </View>
      <Line
        title="Language"
        detail="The languages you speak. Text the model hears in another language is taken for sounds (a cough, a sigh) and left out; Any language keeps all of it."
      >
        <Choice
          label="Language"
          value={settings.language}
          choices={LANGUAGES}
          onChange={(language) => void save({ language })}
        />
      </Line>
      <Field
        label="Words to recognise: names and jargon the server should expect (omp, Kubernetes, Claude), sent with each part"
        multiline
        maxLength={2000}
        defaultValue={settings.context}
        onEndEditing={(event) => {
          const context = event.nativeEvent.text;
          if (context !== settings.context) void save({ context });
        }}
      />
      <Line title="Keep recordings for" detail="Each recording's audio and text, on the server.">
        <Choice
          label="Keep recordings for"
          value={String(settings.keepDays)}
          choices={KEEP}
          onChange={(days) => void save({ keepDays: Number(days) })}
        />
      </Line>
      {error === null ? null : <Text style={styles.bad}>{error}</Text>}
    </Section>
  );
}

const styles = StyleSheet.create({
  server: {
    gap: 8,
    padding: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: { color: colors.accent, fontSize: 15 },
  ok: { color: colors.accent, fontSize: 13 },
  bad: { color: colors.danger, fontSize: 13 },
});
