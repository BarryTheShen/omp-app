/**
 * Settings → App → What needs your yes, as the web app's (`YourYesSection.tsx`): what chats and agents ask the person
 * about before they do it, one a line.
 */
import type { AppClient } from "@omp-app/client";
import { Keyboard, Text, View } from "react-native";
import { useYourYes, YOUR_YES } from "../../../../ui/src/settings/useYourYes";
import { Button, kit } from "../../dashboard/kit";
import { Section } from "../../UsageTab";
import { LinesField } from "./kit";
import { useReading } from "./useKept";

export function YourYesPart({ client }: { client: AppClient }) {
  const { list, text, setText, problem, canSave, save, canReset, reset } = useYourYes(client);
  const has = client.hasCapability("host.your-yes");
  useReading(client, "your-yes", has && list === null);
  return (
    <Section title={YOUR_YES.title}>
      <Text style={kit.muted}>{`${YOUR_YES.about}. ${YOUR_YES.detail}`}</Text>
      {list === null ? (
        <Text style={kit.muted}>
          {has ? "Reading…" : "This server is older than this list: update it, and it stands here."}
        </Text>
      ) : (
        <>
          {list.lost ? (
            <Text style={kit.problem} accessibilityRole="alert">
              {YOUR_YES.lost}
            </Text>
          ) : null}
          <LinesField
            label={YOUR_YES.field}
            testID="your-yes"
            value={text}
            onChangeText={setText}
          />
          <View style={kit.row}>
            <Button
              label="Save"
              accessibilityLabel={YOUR_YES.save}
              primary
              disabled={!canSave}
              onPress={() => {
                Keyboard.dismiss();
                save();
              }}
            />
            <Button label={YOUR_YES.standard} disabled={!canReset} onPress={reset} />
          </View>
        </>
      )}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </Section>
  );
}
