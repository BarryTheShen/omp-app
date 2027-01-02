import type { AppClient } from "@omp-app/client";
import { asSentence, SharesPort, type SharesSettings } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { AppSwitch } from "./AppSwitch";
import { kit } from "./dashboard/kit";
import { failureWords, Line } from "./settings/app/kit";
import { useKept, useReading } from "./settings/app/useKept";

/** Whether a service a chat starts is shared with the paired devices by itself. */
export function ShareSwitch({ client }: { client: AppClient }) {
  const [settings, setSettings] = useKept<SharesSettings>("sharing");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useReading(client, "share switch", settings === null && problem === null);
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
    return problem === null ? null : <Text style={kit.problem}>{problem}</Text>;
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
    <View>
      <Line
        title="Share services that chats start"
        detail="Services that chats start, such as development servers, are shared with your paired devices after 5 seconds. When this is off, you can still share each service in the Ports panel. Services that are already shared stay shared."
      >
        <AppSwitch
          accessibilityLabel="Share services that chats start"
          value={settings.autoShare}
          disabled={saving}
          onValueChange={save}
        />
      </Line>
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </View>
  );
}
