/**
 * App → Search by meaning, as the web app's (`apps/ui/src/settings/SearchSection.tsx`): on or off; the embedding
 * service's address, model and key (kept on the server, never shown again); Test; how far the index of every chat is.
 */

import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  ChatSearchPort,
  type ChatSearchState,
  type ChatSearchTest,
  type SetChatSearchSettingsArgs,
} from "@omp-app/contracts";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { indexWords, testWords } from "../../../../ui/src/settings/searchWords";
import { AppSwitch } from "../../AppSwitch";
import { Button, kit } from "../../dashboard/kit";
import { Section } from "../../UsageTab";
import { Field, failureWords, Line } from "./kit";
import { useKept, useReading } from "./useKept";

/** While the index is brought up to date, the part reads how far it is this often. */
const FOLLOW_MS = 5_000;

export function SearchPart({ client }: { client: AppClient }) {
  const [state, setState] = useKept<ChatSearchState>("search");
  const kept = useRef({
    address: state?.settings.address ?? "",
    model: state?.settings.model ?? "",
  });
  const [address, setAddress] = useState(kept.current.address);
  const [model, setModel] = useState(kept.current.model);
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [test, setTest] = useState<ChatSearchTest | "testing" | null>(null);
  useReading(client, "search by meaning", state === null && problem === null);
  useEffect(() => {
    let alive = true;
    client
      .port(ChatSearchPort)
      .state({})
      .then(
        (next) => {
          if (!alive) return;
          setState(next);
          // What was typed over the values kept from before stays.
          setAddress((now) => (now === kept.current.address ? next.settings.address : now));
          setModel((now) => (now === kept.current.model ? next.settings.model : now));
        },
        (failure: unknown) =>
          alive &&
          setProblem(`Could not load search by meaning. ${asSentence(failureWords(failure))}`),
      );
    return () => {
      alive = false;
    };
  }, [client, setState]);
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
  }, [client, following, setState]);

  const save = (change: SetChatSearchSettingsArgs, failed: string): Promise<void> => {
    setSaving(true);
    setProblem(null);
    return client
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
      {settings === undefined || state === null ? (
        problem === null ? (
          <Text style={kit.muted}>Loading…</Text>
        ) : null
      ) : (
        <View style={{ gap: 10 }}>
          <Line
            title="Search chats by meaning"
            detail="Search also finds the chats whose talk is closest to your words, not only their titles. What you and the chat wrote is sent to the embedding service below; tool output is not."
          >
            <AppSwitch
              accessibilityLabel="Search chats by meaning"
              value={settings.enabled}
              disabled={
                saving || (!settings.enabled && (settings.address === "" || settings.model === ""))
              }
              onValueChange={(enabled) => save({ enabled }, "Could not save the setting")}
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
            label={`Key ${settings.hasKey ? "(saved, enter a new one to replace it)" : "(if required)"}`}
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
                  "Could not save the service",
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
                label="Remove key"
                disabled={saving}
                onPress={() => save({ key: "" }, "Could not remove the key")}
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
