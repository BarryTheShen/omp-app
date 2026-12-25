/**
 * App page's short parts, as the web app's: Quick prompts (`QuickPromptsSection.tsx`), the server this iPhone is
 * paired with (Forget), Sharing (`SharingSection.tsx`) and Debug log (`DebugLog.tsx`, here shared through iOS's sheet).
 */

import type { AppClient } from "@omp-app/client";
import { AppPort, SharesPort, type SharesSettings } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Keyboard, Text, TextInput, View } from "react-native";
import { promptsFrom, STARTING_PROMPTS } from "../../../../ui/src/chat/quickPrompts";
import { debugLogFailureText } from "../../../../ui/src/debugLogWords";
import { AppSwitch } from "../../AppSwitch";
import { setBoxJumpsOn, useBoxJumpsOn } from "../../boxJumpsSwitch";
import { Button, kit } from "../../dashboard/kit";
import { shareBase64 } from "../../fileTransfer";
import { setQuickPrompts, useQuickPrompts } from "../../quickPrompts";
import { colors } from "../../theme";
import { Section } from "../../UsageTab";
import { encodeUtf8, toBase64 } from "../../utf8";
import { failureWords, Line } from "./kit";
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
        One prompt a line, kept on this phone. A tap on ⚡ sends one as it is.
      </Text>
      <TextInput
        accessibilityLabel="Quick prompts"
        testID="quick-prompts"
        multiline
        value={text}
        onChangeText={setText}
        style={{
          minHeight: 160,
          color: colors.text,
          fontSize: 15,
          padding: 10,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.background,
          textAlignVertical: "top",
        }}
      />
      <View style={kit.row}>
        <Button
          label="Save"
          accessibilityLabel="Save quick prompts"
          primary
          disabled={saved || typed.length === 0}
          onPress={() => {
            setQuickPrompts(typed);
            setText(typed.join("\n"));
            Keyboard.dismiss();
          }}
        />
        <Button
          label="Use the starting set"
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

/** The server this iPhone is paired with, and Forget (it pairs again before it reaches it). */
export function ServerPart({ origin, onForget }: { origin: string; onForget: () => void }) {
  return (
    <Section title="Server">
      <Line title={new URL(origin).host} detail="This iPhone is paired with it.">
        <Button label="Forget server" onPress={onForget} />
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
          alive && setProblem(`What is shared could not be read: ${failureWords(failure)}`),
      );
    return () => {
      alive = false;
    };
  }, [client, setSettings]);
  if (settings === null)
    return (
      <Section title="Sharing">
        <Text style={problem === null ? kit.muted : kit.problem}>{problem ?? "Reading…"}</Text>
      </Section>
    );
  const save = (autoShare: boolean): Promise<void> => {
    setSaving(true);
    setProblem(null);
    return client
      .port(SharesPort)
      .setSettings({ autoShare })
      .then(setSettings, (failure: unknown) =>
        setProblem(`The switch was not saved: ${failureWords(failure)}`),
      )
      .finally(() => setSaving(false));
  };
  return (
    <Section title="Sharing">
      <Line
        title="Share services that chats start"
        detail="A service a chat starts on a port it chose, such as a development server, is shared with your paired devices once it has run for 5 seconds. Turned off, it is only listed in the Ports panel, where it can still be shared by hand. Services shared already stay shared."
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
        What the app did, as one file to attach to an issue when something goes wrong: its versions,
        the last lines of its log and the page's errors. It never holds your prompts, file contents
        or keys; file paths and error messages can be in it, so look it over before you share it.
      </Text>
      <View style={kit.row}>
        <Button
          label={saving.kind === "saving" ? "Saving…" : "Share debug log"}
          disabled={saving.kind === "saving"}
          onPress={share}
        />
      </View>
      <Line
        title="Watch the message box for jumps"
        detail="Each time a message box moves by itself (not with the keyboard or a panel in its place), a line goes to the server's log, so a box that jumps is found and fixed. On unless you turn it off."
      >
        <AppSwitch
          accessibilityLabel="Watch the message box for jumps"
          value={jumps}
          onValueChange={setBoxJumpsOn}
        />
      </Line>
      {saving.kind === "failed" ? <Text style={kit.problem}>{saving.text}</Text> : null}
    </Section>
  );
}
