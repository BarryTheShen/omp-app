/**
 * Providers → Secrets, as the web app's (`apps/ui/src/secrets/SavedSecrets.tsx`): omp's saved secrets by name, with the
 * placeholder a chat's AI sees in their place; Copy, Show, Copy placeholder, Remove, and Add a secret. A value leaves
 * the server only to this screen, to be copied or shown.
 */
import type { AppClient } from "@omp-app/client";
import { type SecretInfo, SecretStore } from "@omp-app/contracts";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { useSecrets } from "../../../ui/src/secrets/useSecrets";
import { AddSecretSheet } from "../AddSecretSheet";
import { Button, kit } from "../dashboard/kit";
import { colors } from "../theme";
import { Section } from "../UsageTab";
import { failureWords } from "./app/kit";

export function SecretsPart({ client }: { client: AppClient }) {
  const { list, problem: readProblem } = useSecrets(client);
  const [adding, setAdding] = useState(false);
  const [replacing, setReplacing] = useState<string | null>(null);
  const [shown, setShown] = useState<Readonly<Record<string, string>>>({});
  const [done, setDone] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const act = async (run: () => Promise<string>): Promise<void> => {
    setProblem(null);
    setDone(null);
    try {
      setDone(await run());
    } catch (failure) {
      setProblem(failureWords(failure));
    }
  };
  const reveal = async (name: string): Promise<string> =>
    (await client.port(SecretStore).reveal({ name })).value;
  const hide = (name: string): void => setShown(({ [name]: _gone, ...rest }) => rest);
  const remove = (secret: SecretInfo): void =>
    Alert.alert(
      `Remove ${secret.name}?`,
      "omp drops it from its secrets file: chats see the value as it is again wherever it shows, and its placeholder stops working. To have it back, add it again.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => {
            hide(secret.name);
            void act(async () => {
              await client.port(SecretStore).remove({ name: secret.name });
              return `${secret.name} removed.`;
            });
          },
        },
      ],
    );
  return (
    <Section title="Secrets">
      <Text style={kit.muted}>
        Keys and passwords the AI is shown only as placeholders: omp puts the value in a command
        that uses it. Also in a chat's ＋ menu.
      </Text>
      <View style={kit.row}>
        <Button label="Add a secret" onPress={() => setAdding(true)} />
      </View>
      {list !== null && !list.hidden ? (
        <Text style={kit.muted}>
          Hide Secrets (under Privacy, below) is not on, so chats see your saved secrets as they
          are. Adding a secret turns it on.
        </Text>
      ) : null}
      {list === null ? null : list.secrets.length === 0 ? (
        <Text style={kit.muted}>No secrets saved yet.</Text>
      ) : (
        list.secrets.map((secret) => (
          <View key={secret.name} style={kit.card} accessibilityLabel={secret.name}>
            <Text style={kit.text}>{secret.name}</Text>
            <Text style={kit.note} numberOfLines={1}>
              {secret.placeholder ?? "omp does not hide this value"}
            </Text>
            {shown[secret.name] === undefined ? null : (
              <Text
                selectable
                accessibilityLabel={`${secret.name}'s value`}
                style={{ color: colors.text, fontFamily: "Menlo", fontSize: 13 }}
              >
                {shown[secret.name]}
              </Text>
            )}
            <View style={[kit.row, { flexWrap: "wrap" }]}>
              <Button
                label="Copy"
                accessibilityLabel={`Copy ${secret.name}`}
                onPress={() =>
                  void act(async () => {
                    await Clipboard.setStringAsync(await reveal(secret.name));
                    return `${secret.name} copied.`;
                  })
                }
              />
              <Button
                label={shown[secret.name] === undefined ? "Show" : "Hide"}
                accessibilityLabel={`${shown[secret.name] === undefined ? "Show" : "Hide"} ${secret.name}`}
                onPress={() =>
                  shown[secret.name] === undefined
                    ? void act(async () => {
                        const value = await reveal(secret.name);
                        setShown((open) => ({ ...open, [secret.name]: value }));
                        return `${secret.name} is shown here, and nowhere else.`;
                      })
                    : hide(secret.name)
                }
              />
              {secret.placeholder === null ? null : (
                <Button
                  label="Copy placeholder"
                  onPress={() =>
                    void act(async () => {
                      await Clipboard.setStringAsync(secret.placeholder ?? "");
                      return `${secret.name}'s placeholder copied: paste it into a message.`;
                    })
                  }
                />
              )}
              <Button
                label="Replace…"
                accessibilityLabel={`Replace ${secret.name}`}
                onPress={() => setReplacing(secret.name)}
              />
              <Button
                label="Remove"
                accessibilityLabel={`Remove ${secret.name}`}
                onPress={() => remove(secret)}
              />
            </View>
          </View>
        ))
      )}
      {list !== null && list.others > 0 ? (
        <Text style={kit.note}>
          {list.others === 1 ? "1 more entry" : `${list.others} more entries`} of {list.path}{" "}
          {list.others === 1 ? "is" : "are"} not listed: patterns, or secrets written there without
          a name.
        </Text>
      ) : null}
      {done === null ? null : <Text style={kit.muted}>{done}</Text>}
      {(problem ?? readProblem) === null ? null : (
        <Text style={kit.problem}>{problem ?? readProblem}</Text>
      )}
      <AddSecretSheet
        client={client}
        visible={adding}
        onClose={() => setAdding(false)}
        onSaved={(saved) => {
          setProblem(null);
          setDone(`${saved.name} saved. A chat's AI sees it as ${saved.placeholder}.`);
        }}
        intro="Its placeholder is listed here."
      />
      <AddSecretSheet
        client={client}
        visible={replacing !== null}
        onClose={() => setReplacing(null)}
        replacing={replacing ?? undefined}
        onSaved={(saved) => {
          setProblem(null);
          setDone(`${saved.name} replaced. A chat's AI sees it as ${saved.placeholder} now.`);
        }}
        intro="Its new placeholder is listed here."
      />
    </Section>
  );
}
