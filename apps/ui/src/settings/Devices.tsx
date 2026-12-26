import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  DeviceOverview,
  type DeviceRuns,
  DevicesPort,
  type PairedDevice,
} from "@omp-app/contracts";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { checkedBy, lastSeen, useLastSeen } from "../lastSeen";
import { useAskedFrom } from "../pairing/askedFrom";
import { DEVICE_KIND_WORDS } from "../pairing/deviceKinds";
import { panelInside, panelWarning } from "../pairing/panelWords";
import { runsWords, useDeviceRuns } from "../pairing/runs";
import { ShowCode } from "../pairing/ShowCode";
import { useDeviceEdits } from "../pairing/useDeviceEdits";
import { useVouched } from "../pairing/vouched";
import { relTime } from "../vendor/collab-web/lib/format";

const failureText = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

/** The devices as this page listed them last. */
const kept = lastSeen("devices", checkedBy(DeviceOverview));

/**
 * Settings → App → Devices: the devices paired with the app (rename, remove), the requests waiting, and a code for a new
 * device to scan or type.
 */
export function Devices({ client }: { readonly client: AppClient }): ReactNode {
  const [listed, setOverview] = useLastSeen(kept);
  const [older, setOlder] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pairing, setPairing] = useState(false);
  const runs = useDeviceRuns(client);

  useEffect(() => {
    let alive = true;
    let stop: (() => void) | undefined;
    const devices = client.port(DevicesPort);
    devices.list({}).then(
      (next) => alive && setOverview(next),
      (failure: unknown) => {
        if (!alive) return;
        // A server before pairing has no devices port, and says so as not found.
        if (failure instanceof AppFailure && failure.appError.code === "not_found") setOlder(true);
        else setProblem(`Could not read the devices: ${failureText(failure)}`);
      },
    );
    client
      .subscribe(DevicesPort, "changed", {
        onEvent: (list) => {
          const now = kept.get();
          if (alive && now !== undefined) setOverview({ ...now, ...list });
        },
      })
      .then(
        (subscription) => {
          if (alive) stop = () => void subscription.unsubscribe();
          else void subscription.unsubscribe();
        },
        () => undefined,
      );
    return () => {
      alive = false;
      stop?.();
    };
  }, [client, setOverview]);

  const [overview, edits] = useDeviceEdits(client, listed, setOverview, (failure) =>
    setProblem(failure === null ? null : failureText(failure)),
  );
  const fromOf = useAskedFrom(client, overview?.requests ?? []);
  const vouched = useVouched(client, overview?.devices.length, overview?.thisDeviceId);
  /** Whether what is written on this device counts as the person's; true also where it is not known. */
  const counts = ({ id, kind }: PairedDevice): boolean =>
    kind === "browser-relay" || vouched.counts?.(id) !== false;

  return (
    <section aria-label="Devices" data-tour="devices">
      <h3 className="mt-6 text-xs font-medium text-t3">Devices</h3>
      <p className="mt-2 text-sm text-t2">
        Each device that opens the app is paired once, and stays paired until you remove it here.
      </p>
      {older ? (
        <p className="py-3 text-sm text-t3">
          This app server cannot pair devices yet; it needs an update.
        </p>
      ) : overview === null ? (
        <p className="py-3 text-sm text-t3">{problem ?? "Reading the devices…"}</p>
      ) : (
        <>
          {overview.requests.length > 0 && (
            <ul aria-label="Asking to pair" className="mt-3 flex flex-col">
              {overview.requests.map((request) => (
                <li
                  key={request.id}
                  className="flex flex-wrap items-center gap-3 border-b border-l1 py-3 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <span className="text-t1">
                      {request.name} asks to pair, showing{" "}
                      <span className="font-medium tabular-nums">
                        {request.code.slice(0, 3)} {request.code.slice(3)}
                      </span>
                    </span>
                    {fromOf(request) !== null && (
                      <p className="mt-0.5 min-h-4 text-xs text-t2">{fromOf(request)}</p>
                    )}
                    {panelWarning(request) !== null && (
                      <p className="mt-0.5 text-xs text-t2">{panelWarning(request)}</p>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={edits.answering}
                    onClick={() => edits.deny(request.id)}
                  >
                    Deny
                  </Button>
                  <Button
                    size="sm"
                    disabled={edits.answering}
                    onClick={() => edits.allow(request.id)}
                  >
                    Allow
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {overview.devices.length === 0 ? (
            <p className="py-3 text-sm text-t3">
              No device is paired yet. This page was opened with the app's link.
            </p>
          ) : (
            <ul aria-label="Paired devices" className="mt-1 flex flex-col">
              {overview.devices.map((device) => (
                <DeviceRow
                  key={device.id}
                  device={device}
                  runs={runs.find((each) => each.deviceId === device.id)}
                  current={device.id === overview.thisDeviceId}
                  counts={counts(device)}
                  onMine={
                    vouched.here
                      ? () => {
                          setProblem(null);
                          vouched
                            .mine(device.id)
                            .catch((failure: unknown) => setProblem(failureText(failure)));
                        }
                      : undefined
                  }
                  onRename={(name) => edits.rename(device.id, name)}
                  onRemove={() => edits.remove(device.id)}
                />
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-col items-start gap-3">
            <Button
              size="sm"
              variant="outline"
              data-tour="pair-new-device"
              aria-expanded={pairing}
              onClick={() => setPairing(!pairing)}
            >
              {pairing ? "Close" : "Pair a new device"}
            </Button>
            {pairing && <ShowCode client={client} />}
          </div>
        </>
      )}
      {problem !== null && overview !== null && (
        <p role="alert" className="mt-2 text-sm text-bad-ink">
          {problem}
        </p>
      )}
    </section>
  );
}

function DeviceRow({
  device,
  runs,
  current,
  counts,
  onMine,
  onRename,
  onRemove,
}: {
  readonly device: PairedDevice;
  /** What it runs; none from a device that has not said, or a server that does not keep it. */
  readonly runs: DeviceRuns | undefined;
  readonly current: boolean;
  /** What is written on it counts as your own words: chats may quote it as yours. */
  readonly counts: boolean;
  /** Says that it is yours; undefined on a device that does not count itself. */
  readonly onMine: (() => void) | undefined;
  readonly onRename: (name: string) => void;
  readonly onRemove: () => void;
}): ReactNode {
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const save = (event: FormEvent): void => {
    event.preventDefault();
    if (editing === null || editing.trim() === "") return;
    onRename(editing.trim());
    setEditing(null);
  };
  const seen =
    device.lastSeenAt === null
      ? "Not connected yet"
      : `Last seen ${relTime(Date.parse(device.lastSeenAt))}`;
  return (
    <li
      aria-label={device.name}
      className="flex flex-wrap items-center gap-3 border-b border-l1 py-3"
    >
      {editing === null ? (
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm text-t1">
            <span className="min-w-0 truncate">{device.name}</span>
            {current && <span className="shrink-0 text-xs text-ok-ink">This device</span>}
          </p>
          <p className="mt-0.5 text-xs text-t3">
            {DEVICE_KIND_WORDS[device.kind]} · Paired {day.format(Date.parse(device.pairedAt))} ·{" "}
            {seen}
          </p>
          {panelInside(device) !== null && (
            <p className="mt-0.5 text-xs text-t3">In a panel inside {panelInside(device)}</p>
          )}
          {runs !== undefined && (
            <p className={`mt-0.5 text-xs ${runs.newer === null ? "text-t3" : "text-t2"}`}>
              {runsWords(runs)}
            </p>
          )}
          {!counts && (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-t2">
              <span>
                {onMine === undefined
                  ? "What is written on it does not count as your word yet. Say that it is yours on a device that counts."
                  : "What is written on it does not count as your word yet: it was let in by a command on the app's computer."}
              </span>
              {onMine !== undefined && (
                <Button size="xs" variant="outline" className="max-sm:h-11" onClick={onMine}>
                  It is mine
                </Button>
              )}
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={save} className="flex min-w-0 flex-1 items-center gap-2">
          <Input
            aria-label="Device name"
            value={editing}
            maxLength={60}
            onChange={(event) => setEditing(event.target.value)}
          />
          <Button type="submit" size="sm">
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
            Cancel
          </Button>
        </form>
      )}
      {editing === null && (
        <>
          <Button size="sm" variant="ghost" onClick={() => setEditing(device.name)}>
            Rename
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setRemoving(true)}>
            Remove
          </Button>
        </>
      )}
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {device.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {current
                ? "This is the device you are using: its windows close, and it pairs again to come back."
                : "Its windows close, and it pairs again to come back."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setRemoving(false);
                onRemove();
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}
