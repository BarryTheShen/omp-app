/**
 * App page's short parts, as the web app's: Quick prompts (`QuickPromptsSection.tsx`), the server this iPhone is
 * paired with (Forget) and Debug log (`DebugLog.tsx`, here shared through iOS's sheet).
 */

import type { AppClient } from "@omp-app/client";
import { AppPort } from "@omp-app/contracts";
import { useState } from "react";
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
import { Line, LinesField } from "./kit";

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
