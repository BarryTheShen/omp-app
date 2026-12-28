import type { AppClient } from "@omp-app/client";
import { type AppEdition, type DeviceRuns, DevicesPort } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { useEffect, useState } from "react";
import { checkedBy, lastSeen } from "../lastSeen";

const PUBLISHED = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** As this device read it last: the line each device has of it is there as the list opens. */
const kept = lastSeen<{ devices: DeviceRuns[] }>(
  "device-runs",
  checkedBy(DevicesPort.methods.versions.result),
);

/** What each paired device runs, read as the list is opened; nothing from a server that does not keep it. */
export function useDeviceRuns(client: AppClient): readonly DeviceRuns[] {
  const [runs, setRuns] = useState<readonly DeviceRuns[]>(() => kept.get()?.devices ?? []);
  useEffect(() => {
    if (!client.hasCapability("host.device-versions")) return;
    let alive = true;
    client
      .port(DevicesPort)
      .versions({})
      .then(
        (read) => {
          kept.set(read);
          if (alive) setRuns(read.devices);
        },
        // The list is whole without it.
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [client]);
  return runs;
}

/** What brings the newer one, as its person does it. */
const BRINGS: Record<NonNullable<DeviceRuns["newer"]>["by"], string> = {
  reload: "reload it",
  reopen: "close and open the app",
  update: "press Update in it",
  install: "install the app again",
};

/** "omp-app 0.3.2503", or the phone's "Update of Dec 24, 12:30 PM". */
const editionWords = (edition: AppEdition): string =>
  typeof edition === "number"
    ? `Update of ${PUBLISHED.format(edition)}`
    : `${brand.name} ${edition === "0.0.0" ? "dev" : edition}`;

/** "omp-app 0.3.2503, the newest", or what it runs, what is out, and what brings it. */
export function runsWords({ runs, newer }: DeviceRuns): string {
  const has = runs === null ? `An older ${brand.name}` : editionWords(runs);
  if (newer === null) return `${has}, the newest`;
  const out =
    typeof newer.edition === "number"
      ? `the one of ${PUBLISHED.format(newer.edition)}`
      : newer.edition;
  return `${has}; ${out} is out: ${BRINGS[newer.by]}`;
}
