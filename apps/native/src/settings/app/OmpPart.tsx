/**
 * App → omp, as the web app's (`apps/ui/src/settings/OmpSection.tsx`): the omp release the chats run on; where a job
 * beside the app updates omp at night, automatic updates on or off, how often it looks, from when it installs, Update
 * now, its last run, what it does now, a new omp ready, and why updates stopped. The words are the web app's
 * (`ompUpdates.ts`).
 */

import type { AppClient } from "@omp-app/client";
import {
  AppPort,
  OMP_UPDATE_NIGHTS,
  type OmpUpdates,
  type SetOmpUpdatesArgs,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Alert, Text } from "react-native";
import { useNewChatsOn } from "../../../../ui/src/chat/newChatsOn";
import { OMP } from "../../../../ui/src/ompName";
import {
  CUSTOM,
  dayOf,
  ended,
  everyWords,
  hourHere,
  hourWords,
  installHours,
  menuChoices,
  NIGHT_PRESETS,
  nightsLabel,
  ompRunsOn,
  timeOf,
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
        setProblem(`What the ${OMP} updates last did could not be read: ${failureWords(failure)}`),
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
        setProblem(`Update now was not asked: ${failureWords(failure)}`),
      )
      .finally(() => setSaving(false));
  };
  const askNights = (now: number): void =>
    Alert.prompt(
      "Every how many nights?",
      `From ${OMP_UPDATE_NIGHTS.least} to ${OMP_UPDATE_NIGHTS.most} nights.`,
      (typed) => {
        const nights = Number(typed);
        if (
          Number.isInteger(nights) &&
          nights >= OMP_UPDATE_NIGHTS.least &&
          nights <= OMP_UPDATE_NIGHTS.most
        )
          save({ everyNights: nights }, "How often was not saved");
        else
          setProblem(
            `How often takes a whole number of nights from ${OMP_UPDATE_NIGHTS.least} to ${OMP_UPDATE_NIGHTS.most}.`,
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
          ? "Reading…"
          : runs.version === null
            ? `This server found no ${OMP} to run.`
            : ompRunsOn(runs.version, programs.length > 0)}
      </Text>
      {updates !== null && schedule !== undefined && job !== null ? (
        <>
          <Line
            title="Automatic updates"
            detail={ended(
              `${everyWords(schedule.everyNights)} a newer ${OMP} is tested on its own. When it passes, the app moves to it ${window}, with every chat paused across the move`,
            )}
          >
            <AppSwitch
              accessibilityLabel={`Automatic ${OMP} updates`}
              value={updates.enabled}
              disabled={saving}
              onValueChange={(enabled) => save({ enabled }, "The switch was not saved")}
            />
          </Line>
          <Line
            title={`Look for a new ${OMP}`}
            detail={`How often the job looks for a newer ${OMP} to test.`}
          >
            <Picker
              label={`Look for a new ${OMP}`}
              choices={menuChoices(NIGHT_PRESETS, schedule.everyNights, nightsLabel)}
              chosen={String(schedule.everyNights)}
              disabled={saving}
              onPick={(nights) =>
                nights === CUSTOM
                  ? askNights(schedule.everyNights)
                  : save({ everyNights: Number(nights) }, "How often was not saved")
              }
            />
          </Line>
          <Line
            title="Install from"
            detail={ended(
              `${ended(`A new ${OMP} that passed installs ${window}`)} Every chat is paused for the move, a reply under way too, and goes on after it`,
            )}
          >
            <Picker
              label="Install from"
              choices={installHours(ahead)}
              chosen={schedule.installHour}
              face={hourWords(hourHere(schedule.installHour, ahead))}
              disabled={saving}
              onPick={(installHour) => save({ installHour }, "The install hour was not saved")}
            />
          </Line>
          <Line
            title="Update now"
            detail={ended(
              `Looks for a newer ${OMP} now and tests it on its own, which takes about 45 minutes. One that passes installs ${window}, also while automatic updates are off`,
            )}
          >
            <Button label="Update now" disabled={saving || following} onPress={updateNow} />
          </Line>
          {updates.request !== null && job.running === undefined ? (
            <Text style={kit.muted}>
              Update now, asked at {timeOf(updates.request.at)}: it starts in a moment.
            </Text>
          ) : null}
          {job.running === undefined ? null : <Text style={kit.muted}>{job.running}</Text>}
          <Text style={kit.note}>
            Last run, {dayOf(job.lastNight.at)}: {job.lastNight.result}
          </Text>
          {job.pending === undefined ? null : (
            <Text style={kit.muted}>
              {updates.enabled || job.byRequest === true
                ? ended(`${OMP} ${job.pending} is ready: the app moves to it ${window}`)
                : `${OMP} ${job.pending} is ready, and waits until automatic updates are on.`}
            </Text>
          )}
          {job.blocked === undefined ? null : (
            <Text style={kit.problem}>Updates stopped until someone looks: {job.blocked}</Text>
          )}
        </>
      ) : null}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </Section>
  );
}
