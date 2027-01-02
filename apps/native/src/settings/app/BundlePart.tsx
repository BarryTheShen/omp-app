/**
 * App → This app: which bundle of the app runs (the one it was installed with, or an update its server sent over the
 * air), where updates come from, whether they download by themselves, and Check for updates / Restart to update. The
 * app looks for an update at launch and when it comes back to the front (`bundleUpdates.ts`); one found is offered
 * (`UpdateBanner`) unless the switch here is on, and runs from the next start.
 */

import { asSentence } from "@omp-app/contracts";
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
          setNote("This is the latest version.");
          return;
        }
        await fetchBundleUpdate();
      })
      .catch((failure: unknown) =>
        setNote(`Could not check for updates. ${asSentence(failureWords(failure))}`),
      );
  };

  const running =
    currentlyRunning.isEmbeddedLaunch || currentlyRunning.createdAt === undefined
      ? "This is the version that was installed with the app."
      : `Running the update from ${moment(currentlyRunning.createdAt.toISOString())}${
          currentlyRunning.updateId === undefined
            ? ""
            : ` (${currentlyRunning.updateId.slice(0, 8)})`
        }.`;
  return (
    <Section title="This app">
      <Text style={kit.text}>{running}</Text>
      <Text style={kit.muted}>
        {!Updates.isEnabled
          ? "This build does not support automatic updates."
          : source === null
            ? "Updates come from the paired server, starting with the first restart after pairing."
            : `Updates come from ${new URL(source).host} and are signed with its key. Most updates do not require a new installation.`}
      </Text>
      {Updates.isEnabled ? (
        <Line
          title="Download updates automatically"
          detail={
            autoDownload
              ? "Updates are downloaded automatically and installed at the next start."
              : "The app asks before it downloads an update."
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
                  ? "Checking for an update…"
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
