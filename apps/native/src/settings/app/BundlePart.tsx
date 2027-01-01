/**
 * App → This app: which bundle of the app runs (the one it was installed with, or an update its server sent over the
 * air), where updates come from, whether they download by themselves, and Check for updates / Restart to update. The
 * app looks for an update at launch and when it comes back to the front (`bundleUpdates.ts`); one found is offered
 * (`UpdateBanner`) unless the switch here is on, and runs from the next start.
 */

import * as Updates from "expo-updates";
import { useState } from "react";
import { Text, View } from "react-native";
import { moment } from "../../../../ui/src/clock";
import { UpdateSource } from "../../../modules/update-source";
import { AppSwitch } from "../../AppSwitch";
import { fetchBundleUpdate, restartIntoUpdate } from "../../bundleUpdates";
import { Button, kit } from "../../dashboard/kit";
import { Section } from "../../UsageTab";
import { setAutoDownloadUpdates, useAutoDownloadUpdates } from "../../updatePrefs";
import { failureWords, Line } from "./kit";

export function BundlePart() {
  const { currentlyRunning, isUpdatePending, isChecking, isDownloading } = Updates.useUpdates();
  const [note, setNote] = useState<string | null>(null);
  const [restartTapped, setRestartTapped] = useState(false);
  const source = Updates.isEnabled ? UpdateSource.manifestURL() : null;
  const autoDownload = useAutoDownloadUpdates();

  const check = (): void => {
    setNote(null);
    Updates.checkForUpdateAsync()
      .then(async (found) => {
        if (!found.isAvailable) {
          setNote("This is the newest update.");
          return;
        }
        await fetchBundleUpdate();
      })
      .catch((failure: unknown) => setNote(`No update was read: ${failureWords(failure)}`));
  };

  const running =
    currentlyRunning.isEmbeddedLaunch || currentlyRunning.createdAt === undefined
      ? "Runs the version it was installed with."
      : `Runs the update of ${moment(currentlyRunning.createdAt.toISOString())}${
          currentlyRunning.updateId === undefined
            ? ""
            : ` (${currentlyRunning.updateId.slice(0, 8)})`
        }.`;
  return (
    <Section title="This app">
      <Text style={kit.text}>{running}</Text>
      <Text style={kit.muted}>
        {!Updates.isEnabled
          ? "Updates over the air are off in this build."
          : source === null
            ? "Updates come from the server it is paired with, from the next start after pairing."
            : `Updates come from ${new URL(source).host}, signed by its key; a change that needs no new install arrives over the air.`}
      </Text>
      {Updates.isEnabled ? (
        <Line
          title="Download updates automatically"
          detail={
            autoDownload
              ? "An update downloads by itself and runs from the next start."
              : "An update found is offered first: Download or Later."
          }
        >
          <AppSwitch
            accessibilityLabel="Download updates automatically"
            value={autoDownload}
            onValueChange={setAutoDownloadUpdates}
          />
        </Line>
      ) : null}
      {Updates.isEnabled && source !== null ? (
        <View style={kit.row}>
          {isUpdatePending ? (
            <>
              <Text style={[kit.text, kit.grow]}>An update is ready.</Text>
              <Button
                label={restartTapped ? "Restarting…" : "Restart to update"}
                primary
                onPress={() => {
                  setRestartTapped(true);
                  restartIntoUpdate();
                }}
              />
            </>
          ) : (
            <>
              <Button
                label="Check for updates"
                disabled={isChecking || isDownloading}
                onPress={check}
              />
              <Text style={[kit.muted, kit.grow]}>
                {isChecking
                  ? "Looking for an update…"
                  : isDownloading
                    ? "Downloading an update…"
                    : (note ?? " ")}
              </Text>
            </>
          )}
        </View>
      ) : null}
    </Section>
  );
}
