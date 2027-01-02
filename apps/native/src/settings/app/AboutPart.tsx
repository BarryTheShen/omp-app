/**
 * App → About and updates, as the web app's (`apps/ui/src/settings/AboutSection.tsx`): a row for this app, the server
 * and omp, each with its version and whether it is the newest or Update, and one Check for updates for all three. The
 * server installs its release itself and restarts. This app gets an update from its server over the air: one found
 * downloads, and runs after Restart. At the foot the release before this one, with Restore.
 */
import type { AppClient } from "@omp-app/client";
import { AppPort, asSentence } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { useIsFocused } from "@react-navigation/native";
import * as Updates from "expo-updates";
import { useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import { day, moment } from "../../../../ui/src/clock";
import {
  type AboutState,
  checksOmp,
  releaseLine,
  serverState,
  UP_TO_DATE,
} from "../../../../ui/src/settings/about";
import { serverUpdate, useGoesBackTo } from "../../../../ui/src/settings/appUpdates";
import { useOmpUpdates } from "../../../../ui/src/settings/useOmpUpdates";
import { UpdateSource } from "../../../modules/update-source";
import { AppSwitch } from "../../AppSwitch";
import { fetchBundleUpdate, restartIntoUpdate } from "../../bundleUpdates";
import { Button, kit } from "../../dashboard/kit";
import { ServerUpdateLine } from "../../ServerUpdateLine";
import { serverUpdateOf, useServerUpdate } from "../../serverUpdate";
import { Section } from "../../UsageTab";
import { setAutoDownloadUpdates, useAutoDownloadUpdates } from "../../updatePrefs";
import { AboutRow } from "./AboutRow";
import { Command, failureWords, Line } from "./kit";
import { OmpRow } from "./OmpRow";
import { useKept, useReading } from "./useKept";

/** This app's own row: which bundle of it runs, and an update its server sent over the air. */
function ThisApp() {
  const {
    currentlyRunning,
    isUpdatePending,
    isUpdateAvailable,
    isChecking,
    isDownloading,
    checkError,
    lastCheckForUpdateTimeSinceRestart: checked,
  } = Updates.useUpdates();
  const [restarting, setRestarting] = useState(false);
  const autoDownload = useAutoDownloadUpdates();
  const state: AboutState = isUpdatePending
    ? { text: "", newest: false }
    : isDownloading
      ? { text: "Downloading…", newest: false }
      : isChecking
        ? { text: "Checking…", newest: false }
        : isUpdateAvailable
          ? { text: "Update available", newest: false }
          : checked !== undefined && checkError === undefined
            ? UP_TO_DATE
            : { text: "", newest: false };
  return (
    <>
      <AboutRow
        name="This app"
        version={
          currentlyRunning.isEmbeddedLaunch || currentlyRunning.createdAt === undefined
            ? "The version that was installed"
            : `Updated ${moment(currentlyRunning.createdAt.toISOString())}`
        }
        state={state}
        action={
          isUpdatePending
            ? {
                title: restarting ? "Restarting…" : "Restart",
                label: "Restart to update",
                disabled: restarting,
                onPress: () => {
                  setRestarting(true);
                  restartIntoUpdate();
                },
              }
            : isUpdateAvailable && !isDownloading
              ? {
                  title: "Update",
                  label: "Update this app",
                  onPress: () => void fetchBundleUpdate().catch(() => undefined),
                }
              : undefined
        }
      />
      {Updates.isEnabled ? (
        <Line
          title="Download updates automatically"
          detail={
            autoDownload
              ? "Updates of this app are installed at its next start."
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
    </>
  );
}

/** Looks for an update of this app at its server, and downloads one that is found. */
async function checkThisApp(): Promise<void> {
  if (!Updates.isEnabled || UpdateSource.manifestURL() === null) return;
  if ((await Updates.checkForUpdateAsync()).isAvailable) await fetchBundleUpdate();
}

export function AboutPart({ client }: { client: AppClient }) {
  const [server, setServer] = useKept<string>("version");
  useReading(client, "app version", server === null);
  const { updates, step } = useServerUpdate(client);
  const instead = useGoesBackTo(client, updates);
  const omp = useOmpUpdates(client);
  const [busy, setBusy] = useState(false);
  const [looking, setLooking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const update = serverUpdateOf(client);

  useEffect(() => {
    update.read().catch(() => undefined);
  }, [update]);
  // Again once the server is back from its restart: it runs another release then.
  const back = step.kind === "back";
  // biome-ignore lint/correctness/useExhaustiveDependencies: `back` asks for the release the server runs now
  useEffect(() => {
    let alive = true;
    client
      .port(AppPort)
      .serverInfo({})
      .then(
        (info) => alive && setServer(info.serverVersion),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [client, back, setServer]);
  // Read here, that is: not told once more over the chats.
  const read = useIsFocused() && back;
  useEffect(() => (read ? () => update.dismiss() : undefined), [read, update]);

  const look = (): void => {
    setLooking(true);
    setProblem(null);
    if (checksOmp(omp.updates, omp.following)) void omp.request();
    // One that fails does not hold up the others, and is told after they are done.
    Promise.allSettled([checkThisApp(), update.read(true)])
      .then((looked) => {
        const failed = looked.find((each) => each.status === "rejected");
        if (failed !== undefined)
          setProblem(`Could not check for updates. ${asSentence(failureWords(failed.reason))}`);
      })
      .finally(() => setLooking(false));
  };
  const install = (version: string): void => {
    setBusy(true);
    setProblem(null);
    update
      .install(version)
      .catch((failure: unknown) =>
        setProblem(
          `Could not install ${brand.name} ${version}. ${asSentence(failureWords(failure))}`,
        ),
      )
      .finally(() => setBusy(false));
  };
  const confirm = (version: string): void =>
    Alert.alert(
      `Install ${brand.name} ${version}?`,
      "The server restarts and every chat reconnects. Opening a chat is slow for about a minute.",
      [
        { text: "Cancel", style: "cancel" },
        { text: `Install ${brand.name} ${version}`, onPress: () => install(version) },
      ],
    );

  const newer = serverUpdate(updates);
  const job = updates?.job ?? null;
  const last = updates?.last ?? null;
  const can = updates?.install.possible === true;
  // One that failed before the app started is told here too, until another is installed.
  const shown =
    step.kind !== "none"
      ? step
      : job?.step === "failed"
        ? ({ kind: "failed", version: job.version, detail: job.detail ?? null } as const)
        : null;
  return (
    <Section title="About and updates">
      <ThisApp />
      <AboutRow
        name="Server"
        version={server === null ? "Loading…" : releaseLine(server)}
        state={serverState(updates)}
        action={
          newer !== null && job === null && can
            ? {
                title: "Update",
                label: "Update server",
                disabled: busy,
                onPress: () => confirm(newer),
              }
            : undefined
        }
      />
      {newer !== null && updates !== null && !updates.install.possible ? (
        <View style={{ gap: 6 }}>
          <Text style={kit.muted}>
            {updates.install.reason}
            {updates.install.command === undefined ? "" : " Run this command on the server:"}
          </Text>
          {updates.install.command === undefined ? null : (
            <Command text={updates.install.command} />
          )}
        </View>
      ) : null}
      {shown === null ? null : <ServerUpdateLine step={shown} />}
      <OmpRow client={client} omp={omp} />
      <Button
        label={looking ? "Checking…" : "Check for updates"}
        tall
        disabled={looking}
        onPress={look}
      />
      {updates === null ||
      (updates.checkProblem === undefined && updates.checkedAt === null) ? null : (
        <Text style={kit.note}>
          {updates.checkProblem ?? `Last checked ${moment(updates.checkedAt ?? "")}.`}
        </Text>
      )}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      {last !== null && job === null ? (
        <View style={kit.row}>
          <Text style={[kit.muted, kit.grow]}>
            {instead === null
              ? `Updated from ${brand.name} ${last.from} on ${day(last.at)}.`
              : instead.why}
          </Text>
          {can ? (
            <Button
              label={`Restore ${last.from}`}
              tall
              disabled={busy}
              onPress={() => confirm(last.from)}
            />
          ) : null}
        </View>
      ) : null}
    </Section>
  );
}
