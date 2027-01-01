/**
 * App → Notifications on the iPhone: a free Apple ID gives this app no push, so notifications come two ways. Bark
 * (the web app's Bark part, `apps/ui/src/push/BarkSection.tsx`): the server sends every notification also to Bark, an
 * iPhone app that takes pushes, and a tap opens the chat here. Without it, the app's own background check now and then
 * (`backgroundCheck.ts`), when iOS lets it run.
 */
import type { AppClient } from "@omp-app/client";
import { asSentence, BarkSetArgs, type BarkSettings, PushPort } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Linking, Text, View } from "react-native";
import { BARK_INTRO, barkSetWords, barkTestWords } from "../../../../ui/src/push/barkWords";
import { Button, kit } from "../../dashboard/kit";
import { isUnknownPort } from "../../panelReads";
import { Section } from "../../UsageTab";
import { Field, failureWords } from "./kit";
import { useKept, useReading } from "./useKept";

export function NotificationsPart({ client }: { client: AppClient }) {
  // (Bark that is not set is a null of its own; a server older than Bark has none.)
  const [kept, setKept] = useKept<{ readonly bark: BarkSettings } | { readonly older: true }>(
    "bark",
  );
  const settings = kept !== null && "bark" in kept ? kept.bark : undefined;
  useReading(client, "notifications", kept === null);
  const [server, setServer] = useState("https://api.day.app");
  const [deviceKey, setDeviceKey] = useState("");
  const [encryptionKey, setEncryptionKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    client
      .port(PushPort)
      .bark({})
      .then(
        (bark) => alive && setKept({ bark }),
        (failure: unknown) => {
          if (!alive) return;
          // A server older than Bark: only the background check.
          if (isUnknownPort(failure)) setKept((now) => now ?? { older: true });
          else setProblem(`Could not load the Bark settings. ${asSentence(failureWords(failure))}`);
        },
      );
    return () => {
      alive = false;
    };
  }, [client, setKept]);

  const act = (run: () => Promise<string | null>): void => {
    setBusy(true);
    setProblem(null);
    setSaid(null);
    run()
      .then(setSaid, (failure: unknown) => setProblem(failureWords(failure)))
      .finally(() => setBusy(false));
  };
  const save = (): void => {
    const args = BarkSetArgs.safeParse({
      server: server.trim(),
      deviceKey: deviceKey.trim(),
      ...(encryptionKey === "" ? {} : { encryptionKey }),
    });
    if (!args.success) {
      setProblem(args.error.issues[0]?.message ?? "The app cannot use this Bark server.");
      return;
    }
    act(async () => {
      setKept({ bark: await client.port(PushPort).setBark(args.data) });
      setDeviceKey("");
      setEncryptionKey("");
      return null;
    });
  };

  return (
    <Section title="Notifications">
      <Text style={kit.muted}>
        With a free Apple ID, this app receives no push notifications. You can receive them through
        Bark, which you set up below. Without Bark, the app checks the server in the background from
        time to time. iOS decides when, often hours apart.
      </Text>
      {kept === null && problem === null ? <Text style={kit.muted}>Loading…</Text> : null}
      {settings === undefined ? null : (
        <View style={{ gap: 10 }}>
          <Text style={kit.text}>Bark</Text>
          <Text style={kit.muted}>{BARK_INTRO}</Text>
          {settings !== null ? (
            <>
              <Text style={kit.muted}>{barkSetWords(settings)}</Text>
              <View style={[kit.row, { flexWrap: "wrap" }]}>
                <Button
                  label="Send test"
                  disabled={busy}
                  onPress={() =>
                    act(async () => barkTestWords(await client.port(PushPort).test({})))
                  }
                />
                <Button
                  label="Remove"
                  accessibilityLabel="Remove Bark"
                  disabled={busy}
                  onPress={() =>
                    act(async () => {
                      setKept({ bark: await client.port(PushPort).removeBark({}) });
                      return "Notifications are no longer sent to Bark.";
                    })
                  }
                />
              </View>
            </>
          ) : (
            <>
              <Field
                label="Bark server"
                keyboardType="url"
                value={server}
                onChangeText={setServer}
              />
              <Field
                label="Device key (in the Bark app)"
                testID="bark-device-key"
                secureTextEntry
                value={deviceKey}
                onChangeText={setDeviceKey}
              />
              <Field
                label="Encryption key (if set in the Bark app, with 16, 24 or 32 characters)"
                testID="bark-encryption-key"
                secureTextEntry
                value={encryptionKey}
                onChangeText={setEncryptionKey}
              />
              <View style={[kit.row, { flexWrap: "wrap" }]}>
                <Button
                  label="Save"
                  accessibilityLabel="Save Bark"
                  primary
                  disabled={busy || server.trim() === "" || deviceKey.trim() === ""}
                  onPress={save}
                />
                <Button
                  label="Get Bark"
                  onPress={() =>
                    void Linking.openURL(
                      "https://apps.apple.com/app/bark-custom-notifications/id1403753865",
                    )
                  }
                />
              </View>
            </>
          )}
        </View>
      )}
      {said === null ? null : <Text style={kit.muted}>{said}</Text>}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </Section>
  );
}
