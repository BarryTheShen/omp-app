/**
 * App → Search by meaning, as the web app's (`apps/ui/src/settings/SearchSection.tsx`): on or off; the embedding
 * service's address, model and key (kept on the server, never shown again); Test; how far the index of every chat is.
 */
import type { AppClient } from "@omp-app/client";
import {
  ChatSearchPort,
  type ChatSearchState,
  type ChatSearchTest,
  type SetChatSearchSettingsArgs,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Switch, Text, View } from "react-native";
import { indexWords, testWords } from "../../../../ui/src/settings/searchWords";
import { Button, kit } from "../../dashboard/kit";
import { colors } from "../../theme";
import { Section } from "../../UsageTab";
import { Field, failureWords, Line } from "./kit";

/** While the index is brought up to date, the part reads how far it is this often. */
const FOLLOW_MS = 5_000;

export function SearchPart({ client }: { client: AppClient }) {
  const [state, setState] = useState<ChatSearchState | null>(null);
  const [address, setAddress] = useState("");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [test, setTest] = useState<ChatSearchTest | "testing" | null>(null);
  useEffect(() => {
    let alive = true;
    client
      .port(ChatSearchPort)
      .state({})
      .then(
        (next) => {
          if (!alive) return;
          setState(next);
          setAddress(next.settings.address);
          setModel(next.settings.model);
        },
        (failure: unknown) =>
          alive && setProblem(`Search by meaning could not be read: ${failureWords(failure)}`),
      );
    return () => {
      alive = false;
    };
  }, [client]);
  const following =
    state?.settings.enabled === true &&
    (state.status.indexing || state.status.indexed < state.status.chats);
  useEffect(() => {
    if (!following) return;
    let alive = true;
    const timer = setInterval(() => {
      client
        .port(ChatSearchPort)
        .state({})
        .then(
          (next) => alive && setState(next),
          () => undefined,
        );
    }, FOLLOW_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [client, following]);

  const save = (change: SetChatSearchSettingsArgs, failed: string): void => {
    setSaving(true);
    setProblem(null);
    client
      .port(ChatSearchPort)
      .setSettings(change)
      .then(
        (next) => {
          setState(next);
          if (change.key !== undefined) setKey("");
        },
        (failure: unknown) => setProblem(`${failed}: ${failureWords(failure)}`),
      )
      .finally(() => setSaving(false));
  };
  const runTest = (): void => {
    setTest("testing");
    client
      .port(ChatSearchPort)
      .test({})
      .then(setTest, (failure: unknown) =>
        setTest({ ok: false, ms: 0, message: failureWords(failure) }),
      );
  };

  const settings = state?.settings;
  const changed =
    settings !== undefined &&
    (address.trim() !== settings.address || model.trim() !== settings.model || key !== "");
  return (
    <Section title="Search by meaning">
      {settings === undefined || state === null ? null : (
        <View style={{ gap: 10 }}>
          <Line
            title="Search chats by meaning"
            detail="Search also finds the chats whose talk is closest to your words, not only their titles. What you and omp wrote in each chat is sent to the embedding service below; tool output is not."
          >
            <Switch
              accessibilityLabel="Search chats by meaning"
              value={settings.enabled}
              trackColor={{ true: colors.accent }}
              disabled={
                saving || (!settings.enabled && (settings.address === "" || settings.model === ""))
              }
              onValueChange={(enabled) => save({ enabled }, "The switch was not saved")}
            />
          </Line>
          <Field
            label="Address (an OpenAI-style /embeddings service)"
            value={address}
            placeholder="https://embed.example.com/v1"
            keyboardType="url"
            onChangeText={setAddress}
          />
          <Field
            label="Model"
            value={model}
            placeholder="qwen3-embedding-0.6b"
            onChangeText={setModel}
          />
          <Field
            label={`Key ${settings.hasKey ? "(one is kept; type a new one to replace it)" : "(if the service asks for one)"}`}
            value={key}
            secureTextEntry
            placeholder={settings.hasKey ? "••••••••" : ""}
            onChangeText={setKey}
          />
          <View style={[kit.row, { flexWrap: "wrap" }]}>
            <Button
              label="Save"
              accessibilityLabel="Save the search service"
              disabled={saving || !changed}
              onPress={() =>
                save(
                  {
                    address: address.trim(),
                    model: model.trim(),
                    ...(key === "" ? {} : { key }),
                  },
                  "The service was not saved",
                )
              }
            />
            <Button
              label={test === "testing" ? "Testing…" : "Test"}
              disabled={test === "testing" || settings.address === "" || settings.model === ""}
              onPress={runTest}
            />
            {settings.hasKey ? (
              <Button
                label="Remove the key"
                disabled={saving}
                onPress={() => save({ key: "" }, "The key was not removed")}
              />
            ) : null}
          </View>
          {test === null || test === "testing" ? null : (
            <Text style={test.ok ? kit.muted : kit.problem}>{testWords(test)}</Text>
          )}
          {settings.enabled ? <Text style={kit.muted}>{indexWords(state.status)}</Text> : null}
        </View>
      )}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </Section>
  );
}
