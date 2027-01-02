/**
 * omp's row of App → About and updates, as the web app's (`apps/ui/src/settings/OmpRow.tsx`): the omp the chats run on;
 * where a job beside the app updates it at night, the row opens on automatic updates, how often it looks, from when it
 * installs, Update now and its last run. A problem shows while the row is closed too.
 */

import type { AppClient } from "@omp-app/client";
import { OMP_UPDATE_NIGHTS } from "@omp-app/contracts";
import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { atMoment, day } from "../../../../ui/src/clock";
import { OMP } from "../../../../ui/src/ompName";
import { ompState } from "../../../../ui/src/settings/about";
import {
  CUSTOM,
  everyWords,
  hourHere,
  hourWords,
  installHours,
  menuChoices,
  NIGHT_PRESETS,
  nightsLabel,
  windowWords,
} from "../../../../ui/src/settings/ompUpdates";
import { useHoursAhead } from "../../../../ui/src/settings/serverClock";
import type { OmpHere } from "../../../../ui/src/settings/useOmpUpdates";
import { AppSwitch } from "../../AppSwitch";
import { Button, kit } from "../../dashboard/kit";
import { AboutRow } from "./AboutRow";
import { Line, Picker } from "./kit";
import { useReading } from "./useKept";

export function OmpRow({ client, omp }: { client: AppClient; omp: OmpHere }) {
  const { version, updates, saving, following, save } = omp;
  const [open, setOpen] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const problem = wrong ?? omp.problem;
  const job = updates?.job ?? null;
  useReading(
    client,
    `${OMP} updates`,
    version === undefined || (updates === null && problem === null),
  );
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
        ) {
          setWrong(null);
          void save({ everyNights: nights }, "Could not save the interval");
        } else
          setWrong(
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
  const settable = updates !== null && schedule !== undefined && job !== null;
  return (
    <>
      <AboutRow
        name={OMP}
        version={
          version === undefined
            ? "Loading…"
            : version === null
              ? "Not installed on this server"
              : `${OMP} ${version}`
        }
        state={ompState(updates)}
        fold={settable ? { open, onToggle: () => setOpen((now) => !now) } : undefined}
      />
      {job?.blocked === undefined ? null : (
        <Text style={kit.problem}>Updates are stopped because of a problem: {job.blocked}</Text>
      )}
      {settable && open ? (
        <View style={{ gap: 12 }}>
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
            <Button
              label="Update now"
              disabled={saving || following}
              onPress={() => void omp.request()}
            />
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
        </View>
      ) : null}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </>
  );
}
