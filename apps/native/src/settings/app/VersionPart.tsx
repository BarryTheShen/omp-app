/**
 * App → omp-app, as the web app's (`apps/ui/src/settings/AppVersionSection.tsx`): which omp-app the server runs; a newer
 * release with Update server (the server installs it and restarts) or how to install it by hand; the update that
 * brought this release, with Go back; Look for a newer release.
 */

import type { AppClient } from "@omp-app/client";
import { AppPort, asSentence } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { useIsFocused } from "@react-navigation/native";
import { useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import { day, moment } from "../../../../ui/src/clock";
import { serverUpdate, useGoesBackTo, versionWords } from "../../../../ui/src/settings/appUpdates";
import { Button, kit } from "../../dashboard/kit";
import { ServerUpdateLine } from "../../ServerUpdateLine";
import { serverUpdateOf, useServerUpdate } from "../../serverUpdate";
import { Section } from "../../UsageTab";
import { Command, failureWords } from "./kit";
import { useKept, useReading } from "./useKept";

export function VersionPart({ client }: { client: AppClient }) {
  const [server, setServer] = useKept<string>("version");
  useReading(client, "app version", server === null);
  const { updates, step } = useServerUpdate(client);
  const instead = useGoesBackTo(client, updates);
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
    update
      .read(true)
      .catch((failure: unknown) =>
        setProblem(`Could not check for updates. ${asSentence(failureWords(failure))}`),
      )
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
  const latest = updates?.latest?.version ?? null;
  // One that failed before the app started is told here too, until another is installed.
  const shown =
    step.kind !== "none"
      ? step
      : job?.step === "failed"
        ? ({ kind: "failed", version: job.version, detail: job.detail ?? null } as const)
        : null;
  return (
    <Section title={brand.name}>
      <Text style={kit.text}>
        {server === null ? "Loading…" : `This server runs ${versionWords(server)}.`}
      </Text>
      {updates === null ? null : (
        <View style={{ gap: 8 }}>
          {newer !== null && job === null ? (
            <View style={kit.row}>
              <Text style={[kit.text, kit.grow]}>
                {brand.name} {newer} is available
                {updates.latest === null ? "" : ` (${day(updates.latest.at)})`}.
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
                {updates.install.command === undefined ? "" : " Run this command on the server:"}
              </Text>
              {updates.install.command === undefined ? null : (
                <Command text={updates.install.command} />
              )}
            </View>
          ) : null}
          {newer === null && latest !== null && updates.checkProblem === undefined ? (
            <Text style={kit.muted}>
              This is the latest version
              {updates.checkedAt === null ? "" : `, as of ${moment(updates.checkedAt)}`}.
            </Text>
          ) : null}
          {updates.checkProblem === undefined ? null : (
            <Text style={kit.muted}>{updates.checkProblem}</Text>
          )}
          {shown === null ? null : <ServerUpdateLine step={shown} />}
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
                  disabled={busy}
                  onPress={() => confirm(last.from)}
                />
              ) : null}
            </View>
          ) : null}
          <View style={kit.row}>
            <Button
              label={looking ? "Checking…" : "Check for updates"}
              disabled={looking}
              onPress={look}
            />
          </View>
        </View>
      )}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </Section>
  );
}
