/**
 * App → omp-app, as the web app's (`apps/ui/src/settings/AppVersionSection.tsx`): which omp-app the server runs; a newer
 * release with Update server (the server installs it and restarts) or how to install it by hand; the update that
 * brought this release, with Go back; Look for a newer release.
 */
import type { AppClient } from "@omp-app/client";
import { AppPort, type AppUpdates } from "@omp-app/contracts";
import { useCallback, useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import { serverUpdate, versionWords } from "../../../../ui/src/settings/appUpdates";
import { Button, kit } from "../../dashboard/kit";
import { Section } from "../../UsageTab";
import { Command, dayOf, failureWords, timeOf } from "./kit";

/** How often an update under way is read again. */
const FOLLOW_MS = 3_000;

export function VersionPart({ client }: { client: AppClient }) {
  const [server, setServer] = useState<string | null>(null);
  const [updates, setUpdates] = useState<AppUpdates | null>(null);
  const [busy, setBusy] = useState(false);
  const [looking, setLooking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const read = useCallback(
    (check: boolean): void => {
      if (check) setLooking(true);
      client
        .port(AppPort)
        .appUpdates(check ? { check } : {})
        .then(setUpdates, () => undefined)
        .finally(() => check && setLooking(false));
    },
    [client],
  );
  useEffect(() => {
    let alive = true;
    client
      .port(AppPort)
      .serverInfo({})
      .then(
        (info) => alive && setServer(info.serverVersion),
        () => undefined,
      );
    read(false);
    return () => {
      alive = false;
    };
  }, [client, read]);
  const following = updates?.job?.step === "downloading" || updates?.job?.step === "installing";
  useEffect(() => {
    if (!following) return;
    const timer = setInterval(() => read(false), FOLLOW_MS);
    return () => clearInterval(timer);
  }, [following, read]);

  const install = (version: string): void => {
    setBusy(true);
    setProblem(null);
    client
      .port(AppPort)
      .updateApp({ version })
      .then(setUpdates, (failure: unknown) =>
        setProblem(`omp-app ${version} was not installed: ${failureWords(failure)}`),
      )
      .finally(() => setBusy(false));
  };
  const confirm = (version: string): void =>
    Alert.alert(
      `Install omp-app ${version}?`,
      "The server restarts with it: every chat reconnects, and opening a chat is slow for about a minute.",
      [
        { text: "Cancel", style: "cancel" },
        { text: `Install omp-app ${version}`, onPress: () => install(version) },
      ],
    );

  const newer = serverUpdate(updates);
  const job = updates?.job ?? null;
  const last = updates?.last ?? null;
  const can = updates?.install.possible === true;
  const latest = updates?.latest?.version ?? null;
  return (
    <Section title="omp-app">
      <Text style={kit.text}>
        {server === null ? " " : `This server runs ${versionWords(server)}.`}
      </Text>
      {updates === null ? null : (
        <View style={{ gap: 8 }}>
          {newer !== null && job === null ? (
            <View style={kit.row}>
              <Text style={[kit.text, kit.grow]}>
                omp-app {newer} is out
                {updates.latest === null ? "" : ` (${dayOf(updates.latest.at)})`}.
              </Text>
              {can ? (
                <Button label="Update server" disabled={busy} onPress={() => confirm(newer)} />
              ) : null}
            </View>
          ) : null}
          {newer !== null && !updates.install.possible ? (
            <View style={{ gap: 6 }}>
              <Text style={kit.muted}>
                {updates.install.reason}
                {updates.install.command === undefined ? "" : " Run on the server's computer:"}
              </Text>
              {updates.install.command === undefined ? null : (
                <Command text={updates.install.command} />
              )}
            </View>
          ) : null}
          {newer === null && latest !== null && updates.checkProblem === undefined ? (
            <Text style={kit.muted}>
              This is the newest release
              {updates.checkedAt === null ? "" : `, as of ${timeOf(updates.checkedAt)}`}.
            </Text>
          ) : null}
          {updates.checkProblem === undefined ? null : (
            <Text style={kit.muted}>{updates.checkProblem}</Text>
          )}
          {job?.step === "downloading" ? (
            <Text accessibilityRole="text" style={kit.muted}>
              Downloading omp-app {job.version}…
            </Text>
          ) : null}
          {job?.step === "installing" ? (
            <Text style={kit.muted}>
              Installing omp-app {job.version}: the server restarts, and the app reconnects when it
              is back.
            </Text>
          ) : null}
          {job?.step === "failed" ? (
            <Text style={kit.problem}>
              omp-app {job.version} did not install
              {job.detail === undefined ? "." : `: ${job.detail}`}
            </Text>
          ) : null}
          {last !== null && job === null ? (
            <View style={kit.row}>
              <Text style={[kit.muted, kit.grow]}>
                Updated from omp-app {last.from} on {dayOf(last.at)}.
              </Text>
              {can ? (
                <Button
                  label={`Go back to ${last.from}`}
                  disabled={busy}
                  onPress={() => confirm(last.from)}
                />
              ) : null}
            </View>
          ) : null}
          <View style={kit.row}>
            <Button
              label={looking ? "Looking…" : "Look for a newer release"}
              disabled={looking}
              onPress={() => read(true)}
            />
          </View>
        </View>
      )}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </Section>
  );
}
