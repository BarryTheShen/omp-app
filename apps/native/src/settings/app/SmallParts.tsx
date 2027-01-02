/**
 * App page's short parts, as the web app's: Quick prompts (`QuickPromptsSection.tsx`), the server this iPhone is
 * paired with (Forget), Sharing (`SharingSection.tsx`) and Debug log (`DebugLog.tsx`, here shared through iOS's sheet).
 */

import type { AppClient } from "@omp-app/client";
import { AppPort, asSentence, SharesPort, type SharesSettings } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Keyboard, Text, View } from "react-native";
import { promptsFrom, STARTING_PROMPTS } from "../../../../ui/src/chat/quickPrompts";
import { debugLogFailureText } from "../../../../ui/src/debugLogWords";
import { AppSwitch } from "../../AppSwitch";
import { setBoxJumpsOn, useBoxJumpsOn } from "../../boxJumpsSwitch";
import { Button, kit } from "../../dashboard/kit";
import { DEVICE_NAME } from "../../deviceName";
import { shareBase64 } from "../../fileTransfer";
import { setQuickPrompts, useQuickPrompts } from "../../quickPrompts";
import { Section } from "../../UsageTab";
import { encodeUtf8, toBase64 } from "../../utf8";
import { failureWords, Line, LinesField } from "./kit";
import { useKept, useReading } from "./useKept";

/** The prompts ⚡ offers above the keyboard, one a line, kept on this phone. */
export function QuickPromptsPart() {
  const prompts = useQuickPrompts();
  const [text, setText] = useState(() => prompts.join("\n"));
  const typed = promptsFrom(text.split("\n"));
  const saved = typed.join("\n") === prompts.join("\n");
  const starting = saved && prompts.join("\n") === STARTING_PROMPTS.join("\n");
  return (
    <Section title="Quick prompts">
      <Text style={kit.muted}>
        One prompt per line, saved on this phone. Selecting a prompt in ⚡ sends it unchanged.
      </Text>
      <LinesField
        label="Quick prompts"
        testID="quick-prompts"
        value={text}
        onChangeText={setText}
      />
      <View style={kit.row}>
        <Button
          label="Save"
          accessibilityLabel="Save prompts"
          primary
          disabled={saved || typed.length === 0}
          onPress={() => {
            setQuickPrompts(typed);
            setText(typed.join("\n"));
            Keyboard.dismiss();
          }}
        />
        <Button
          label="Restore default prompts"
          disabled={starting}
          onPress={() => {
            setQuickPrompts(null);
            setText(STARTING_PROMPTS.join("\n"));
          }}
        />
      </View>
    </Section>
  );
}

/** The server this device is paired with, and Remove (it pairs again before it reaches it). */
export function ServerPart({ origin, onForget }: { origin: string; onForget: () => void }) {
  return (
    <Section title="Server">
      <Line title={new URL(origin).host} detail={`This ${DEVICE_NAME} is paired with this server.`}>
        <Button label="Remove server" onPress={onForget} />
      </Line>
    </Section>
  );
}

/** Whether a service a chat starts is shared with the paired devices by itself. */
export function SharingPart({ client }: { client: AppClient }) {
  const [settings, setSettings] = useKept<SharesSettings>("sharing");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useReading(client, "sharing", settings === null && problem === null);
  useEffect(() => {
    let alive = true;
    client
      .port(SharesPort)
      .settings({})
      .then(
        (read) => alive && setSettings(read),
        (failure: unknown) =>
          alive && setProblem(`Could not load the shares. ${asSentence(failureWords(failure))}`),
      );
    return () => {
      alive = false;
    };
  }, [client, setSettings]);
  if (settings === null)
    return (
      <Section title="Sharing">
        <Text style={problem === null ? kit.muted : kit.problem}>{problem ?? "Loading…"}</Text>
      </Section>
    );
  const save = (autoShare: boolean): Promise<void> => {
    setSaving(true);
    setProblem(null);
    return client
      .port(SharesPort)
      .setSettings({ autoShare })
      .then(setSettings, (failure: unknown) =>
        setProblem(`Could not save the setting. ${asSentence(failureWords(failure))}`),
      )
      .finally(() => setSaving(false));
  };
  return (
    <Section title="Sharing">
      <Line
        title="Share services that chats start"
        detail="Services that chats start, such as development servers, are shared with your paired devices after 5 seconds. When this is off, you can still share services in the Ports panel. Services that are already shared stay shared."
      >
        <AppSwitch
          accessibilityLabel="Share services that chats start"
          value={settings.autoShare}
          disabled={saving}
          onValueChange={save}
        />
      </Line>
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </Section>
  );
}

type Saving =
  | { readonly kind: "idle" }
  | { readonly kind: "saving" }
  | { readonly kind: "failed"; readonly text: string };

/** The app's debug log as one file, handed to iOS's share sheet (Save to Files, Mail, AirDrop…). */
export function DebugPart({ client }: { client: AppClient }) {
  const [saving, setSaving] = useState<Saving>({ kind: "idle" });
  const jumps = useBoxJumpsOn();
  const share = (): void => {
    setSaving({ kind: "saving" });
    client
      .port(AppPort)
      .debugReport({})
      .then((report) => shareBase64(report.fileName, toBase64(encodeUtf8(report.text))))
      .then(
        () => setSaving({ kind: "idle" }),
        (failure: unknown) =>
          setSaving({
            kind: "failed",
            text: debugLogFailureText(failure),
          }),
      );
  };
  return (
    <Section title="Debug log">
      <Text style={kit.muted}>
        A file about the app's activity that you can attach to an issue. It contains versions, the
        last log lines and page errors, but never your prompts, file contents or keys. File paths
        and error messages can be included, so check the file before you share it.
      </Text>
      <View style={kit.row}>
        <Button
          label={saving.kind === "saving" ? "Saving…" : "Share debug log"}
          disabled={saving.kind === "saving"}
          onPress={share}
        />
      </View>
      <Line
        title="Record message box movement"
        detail="When a message box moves unexpectedly, a line is written to the server's log. This helps to find and fix the problem. This is on by default."
      >
        <AppSwitch
          accessibilityLabel="Record message box movement"
          value={jumps}
          onValueChange={setBoxJumpsOn}
        />
      </Line>
      {saving.kind === "failed" ? <Text style={kit.problem}>{saving.text}</Text> : null}
    </Section>
  );
}
