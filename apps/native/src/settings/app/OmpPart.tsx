/**
 * App → omp, as the web app's (`apps/ui/src/settings/OmpSection.tsx`): the omp release the chats run on; where a job
 * beside the app updates omp at night, automatic updates on or off, how often it looks, from when it installs, Update
 * now, its last run, what it does now, a new omp ready, and why updates stopped. The words are the web app's
 * (`ompUpdates.ts`).
 */

import type { AppClient } from "@omp-app/client";
import {
  AppPort,
  asSentence,
  OMP_UPDATE_NIGHTS,
  type OmpUpdates,
  type SetOmpUpdatesArgs,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Alert, Text } from "react-native";
import { useNewChatsOn } from "../../../../ui/src/chat/newChatsOn";
import { atMoment, day } from "../../../../ui/src/clock";
import { OMP } from "../../../../ui/src/ompName";
import {
  CUSTOM,
  everyWords,
  hourHere,
  hourWords,
  installHours,
  menuChoices,
  NIGHT_PRESETS,
  nightsLabel,
  ompRunsOn,
  windowWords,
} from "../../../../ui/src/settings/ompUpdates";
import { useHoursAhead } from "../../../../ui/src/settings/serverClock";
import { AppSwitch } from "../../AppSwitch";
import { Button, kit } from "../../dashboard/kit";
import { Section } from "../../UsageTab";
import { failureWords, Line, Picker } from "./kit";
import { useKept, useReading } from "./useKept";

/** While an Update now waits or runs, the part reads the job's word again this often. */
const FOLLOW_MS = 10_000;

export function OmpPart({ client }: { client: AppClient }) {
  // (An omp the server does not find is a null version.)
  const [runs, setRuns] = useKept<{ readonly version: string | null }>("omp");
  const [updates, setUpdates] = useKept<OmpUpdates>("omp-updates");
  const [saving, setSaving] = useState(false);
  const { programs } = useNewChatsOn(client);
  const [problem, setProblem] = useState<string | null>(null);
  useReading(client, `${OMP} updates`, runs === null || (updates === null && problem === null));
  useEffect(() => {
    let alive = true;
    const app = client.port(AppPort);
    app.serverInfo({}).then(
      (info) => alive && setRuns({ version: info.omp?.version ?? null }),
      () => undefined,
    );
    app.ompUpdates({}).then(
      (next) => alive && setUpdates(next),
      (failure: unknown) =>
        alive &&
        setProblem(
          `Could not load the result of the last ${OMP} update. ${asSentence(failureWords(failure))}`,
        ),
    );
    return () => {
      alive = false;
    };
  }, [client, setRuns, setUpdates]);
  const job = updates?.job ?? null;
  const following = updates !== null && (updates.request !== null || job?.running !== undefined);
  useEffect(() => {
    if (!following) return;
    let alive = true;
    const timer = setInterval(() => {
      client
        .port(AppPort)
        .ompUpdates({})
        .then(
          (next) => alive && setUpdates(next),
          () => undefined,
        );
    }, FOLLOW_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [client, following, setUpdates]);

  const save = (change: SetOmpUpdatesArgs, failed: string): Promise<void> => {
    setSaving(true);
    setProblem(null);
    return client
      .port(AppPort)
      .setOmpUpdates(change)
      .then(setUpdates, (failure: unknown) => setProblem(`${failed}: ${failureWords(failure)}`))
      .finally(() => setSaving(false));
  };
  const updateNow = (): void => {
    setSaving(true);
    setProblem(null);
    client
      .port(AppPort)
      .requestOmpUpdate({})
      .then(setUpdates, (failure: unknown) =>
        setProblem(`Could not request the update. ${asSentence(failureWords(failure))}`),
      )
      .finally(() => setSaving(false));
  };
  const askNights = (now: number): void =>
    Alert.prompt(
      "Interval in nights",
      `Enter a number from ${OMP_UPDATE_NIGHTS.least} to ${OMP_UPDATE_NIGHTS.most}.`,
      (typed) => {
        const nights = Number(typed);
        if (
          Number.isInteger(nights) &&
          nights >= OMP_UPDATE_NIGHTS.least &&
          nights <= OMP_UPDATE_NIGHTS.most
        )
          save({ everyNights: nights }, "Could not save the interval");
        else
          setProblem(
            `Enter a whole number of nights from ${OMP_UPDATE_NIGHTS.least} to ${OMP_UPDATE_NIGHTS.most}.`,
          );
      },
      "plain-text",
      String(now),
      "number-pad",
    );

  const schedule = updates?.schedule;
  const ahead = useHoursAhead(client);
  const window = schedule === undefined ? "" : windowWords(schedule.installHour, ahead);
  return (
    <Section title={OMP}>
      <Text style={kit.text}>
        {runs === null
          ? "Loading…"
          : runs.version === null
            ? `This server has no ${OMP} installed.`
            : ompRunsOn(runs.version, programs.length > 0)}
      </Text>
      {updates !== null && schedule !== undefined && job !== null ? (
        <>
          <Line
            title="Automatic updates"
            detail={`${everyWords(schedule.everyNights)}, the latest ${OMP} version is tested separately. If it passes, it is installed ${window}. All chats are paused during the update.`}
          >
            <AppSwitch
              accessibilityLabel={`Automatic ${OMP} updates`}
              value={updates.enabled}
              disabled={saving}
              onValueChange={(enabled) => save({ enabled }, "Could not save the setting")}
            />
          </Line>
          <Line
            title={`Check for ${OMP} updates`}
            detail={`How often to check for a new ${OMP} version.`}
          >
            <Picker
              label={`Check for ${OMP} updates`}
              choices={menuChoices(NIGHT_PRESETS, schedule.everyNights, nightsLabel)}
              chosen={String(schedule.everyNights)}
              disabled={saving}
              onPick={(nights) =>
                nights === CUSTOM
                  ? askNights(schedule.everyNights)
                  : save({ everyNights: Number(nights) }, "Could not save the interval")
              }
            />
          </Line>
          <Line
            title="Install time"
            detail={`A tested ${OMP} version is installed ${window}. All chats and running replies are paused during the update and continue afterwards.`}
          >
            <Picker
              label="Install time"
              choices={installHours(ahead)}
              chosen={schedule.installHour}
              face={hourWords(hourHere(schedule.installHour, ahead))}
              disabled={saving}
              onPick={(installHour) => save({ installHour }, "Could not save the install time")}
            />
          </Line>
          <Line
            title="Update now"
            detail={`Checks for a new ${OMP} version now and tests it, which takes about 45 minutes. If it passes, it is installed ${window}, even when automatic updates are off.`}
          >
            <Button label="Update now" disabled={saving || following} onPress={updateNow} />
          </Line>
          {updates.request !== null && job.running === undefined ? (
            <Text style={kit.muted}>
              Update requested {atMoment(updates.request.at)}. The update starts in a moment.
            </Text>
          ) : null}
          {job.running === undefined ? null : <Text style={kit.muted}>{job.running}</Text>}
          <Text style={kit.note}>
            Last run, {day(job.lastNight.at)}: {job.lastNight.result}
          </Text>
          {job.pending === undefined ? null : (
            <Text style={kit.muted}>
              {updates.enabled || job.byRequest === true
                ? `${OMP} ${job.pending} is ready and will be installed ${window}.`
                : `${OMP} ${job.pending} is ready. It is installed when automatic updates are on.`}
            </Text>
          )}
          {job.blocked === undefined ? null : (
            <Text style={kit.problem}>Updates are stopped because of a problem: {job.blocked}</Text>
          )}
        </>
      ) : null}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </Section>
  );
}
