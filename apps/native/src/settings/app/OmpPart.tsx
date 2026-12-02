/**
 * App → omp, as the web app's (`apps/ui/src/settings/OmpSection.tsx`): the omp release the chats run on; where a job
 * beside the app updates omp at night, automatic updates on or off, how often it looks, from when it installs, Update
 * now, its last run, what it does now, a new omp ready, and why updates stopped. The words are the web app's
 * (`ompUpdates.ts`).
 */
import type { AppClient } from "@omp-app/client";
import {
  AppPort,
  OMP_UPDATE_HOURS,
  OMP_UPDATE_NIGHTS,
  type OmpUpdates,
  type SetOmpUpdatesArgs,
} from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { ActionSheetIOS, Alert, Switch, Text } from "react-native";
import {
  CUSTOM,
  dayOf,
  ended,
  everyWords,
  hourWords,
  menuChoices,
  NIGHT_PRESETS,
  nightsLabel,
  timeOf,
  windowWords,
} from "../../../../ui/src/settings/ompUpdates";
import { Button, kit } from "../../dashboard/kit";
import { colors } from "../../theme";
import { Section } from "../../UsageTab";
import { failureWords, Line } from "./kit";

/** While an Update now waits or runs, the part reads the job's word again this often. */
const FOLLOW_MS = 10_000;

export function OmpPart({ client }: { client: AppClient }) {
  const [version, setVersion] = useState<string | null | undefined>(undefined);
  const [updates, setUpdates] = useState<OmpUpdates | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const app = client.port(AppPort);
    app.serverInfo({}).then(
      (info) => alive && setVersion(info.omp?.version ?? null),
      () => undefined,
    );
    app.ompUpdates({}).then(
      (next) => alive && setUpdates(next),
      (failure: unknown) =>
        alive &&
        setProblem(`What the omp updates last did could not be read: ${failureWords(failure)}`),
    );
    return () => {
      alive = false;
    };
  }, [client]);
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
  }, [client, following]);

  const save = (change: SetOmpUpdatesArgs, failed: string): void => {
    setSaving(true);
    setProblem(null);
    client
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
  const pickNights = (now: number): void => {
    const choices = menuChoices(NIGHT_PRESETS, now, nightsLabel);
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: "Look for a new omp",
        options: [...choices.map((c) => c.label), "Cancel"],
        cancelButtonIndex: choices.length,
      },
      (index) => {
        const choice = choices[index];
        if (choice === undefined) return;
        if (choice.value !== CUSTOM) {
          save({ everyNights: Number(choice.value) }, "How often was not saved");
          return;
        }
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
      },
    );
  };
  const pickHour = (): void => {
    const hours: number[] = [];
    for (let hour = OMP_UPDATE_HOURS.least; hour <= OMP_UPDATE_HOURS.most; hour++) hours.push(hour);
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: "Install from",
        options: [...hours.map(windowWords), "Cancel"],
        cancelButtonIndex: hours.length,
      },
      (index) => {
        const installHour = hours[index];
        if (installHour !== undefined) save({ installHour }, "The install hour was not saved");
      },
    );
  };

  const schedule = updates?.schedule;
  const window = schedule === undefined ? "" : windowWords(schedule.installHour);
  return (
    <Section title="omp">
      <Text style={kit.text}>
        {version === undefined
          ? " "
          : version === null
            ? "This server found no omp to run."
            : `Your chats run on omp ${version}.`}
      </Text>
      {updates !== null && schedule !== undefined && job !== null ? (
        <>
          <Line
            title="Automatic updates"
            detail={ended(
              `${everyWords(schedule.everyNights)} a newer omp is tested on its own. When it passes, the app moves to it ${window}, with every chat paused across the move`,
            )}
          >
            <Switch
              accessibilityLabel="Automatic omp updates"
              value={updates.enabled}
              disabled={saving}
              trackColor={{ true: colors.accent }}
              onValueChange={(enabled) => save({ enabled }, "The switch was not saved")}
            />
          </Line>
          <Line
            title="Look for a new omp"
            detail="How often the job looks for a newer omp to test."
          >
            <Button
              label={nightsLabel(schedule.everyNights)}
              accessibilityLabel="Look for a new omp"
              disabled={saving}
              onPress={() => pickNights(schedule.everyNights)}
            />
          </Line>
          <Line
            title="Install from"
            detail={ended(
              `A new omp that passed installs ${window}. Every chat is paused for the move, a reply under way too, and goes on after it`,
            )}
          >
            <Button
              label={hourWords(schedule.installHour)}
              accessibilityLabel="Install from"
              disabled={saving}
              onPress={pickHour}
            />
          </Line>
          <Line
            title="Update now"
            detail={ended(
              `Looks for a newer omp now and tests it on its own, which takes about 45 minutes. One that passes installs ${window}, also while automatic updates are off`,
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
                ? ended(`omp ${job.pending} is ready: the app moves to it ${window}`)
                : `omp ${job.pending} is ready, and waits until automatic updates are on.`}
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
