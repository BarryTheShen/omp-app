import type { AppClient } from "@omp-app/client";
import { DevicesPort, formatPairingCode, type PairingCode } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { DEVICE_KIND_WORDS } from "./deviceKinds";
import { Qr } from "./Qr";
import { useShownCode } from "./useShownCode";

const failureText = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/**
 * Pairs a new device (Settings → App → Devices) with a code to scan, or for a device without a camera one to type. Only
 * one of them is on the screen: whoever enters a typed code is in at once, so a picture of the code to scan shows none.
 */
export function ShowCode({ client }: { readonly client: AppClient }): ReactNode {
  const [typed, setTyped] = useState<PairingCode | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const newCode = (): void => {
    setProblem(null);
    client
      .port(DevicesPort)
      .newCode({})
      .then(setTyped, (failure: unknown) => setProblem(failureText(failure)));
  };
  return (
    <div className="flex w-full flex-col gap-4">
      {typed === null ? (
        <>
          <CodeToScan client={client} />
          <Button variant="link" size="sm" className="self-start px-0" onClick={newCode}>
            Enter a code instead
          </Button>
        </>
      ) : (
        <>
          <section aria-label="One-time code" className="flex flex-col gap-1.5">
            <p className="font-mono text-2xl tracking-wider text-t1">
              {formatPairingCode(typed.code)}
            </p>
            <p className="text-sm text-t2">
              On the new device, open {typed.address} and enter this code.
            </p>
            <p className="text-xs text-t3">
              Any device with this code is paired immediately. The code works once and expires after
              10 minutes.
            </p>
          </section>
          <div className="flex flex-wrap gap-4">
            <Button variant="link" size="sm" className="px-0" onClick={newCode}>
              New code
            </Button>
            <Button variant="link" size="sm" className="px-0" onClick={() => setTyped(null)}>
              Scan a code instead
            </Button>
          </div>
        </>
      )}
      {problem !== null && (
        <p role="alert" className="text-sm text-bad-ink">
          {problem}
        </p>
      )}
    </div>
  );
}

/** The code, and once a device scanned it, that device's name and six digits to allow or turn down in its place. */
function CodeToScan({ client }: { readonly client: AppClient }): ReactNode {
  const { code, answer, another } = useShownCode(client);
  const next = (words: string): ReactNode => (
    <Button size="sm" variant="outline" onClick={another}>
      {words}
    </Button>
  );

  return (
    <section aria-label="Code to scan" aria-live="polite" className="flex flex-col gap-3">
      {code.state === "making" && <p className="text-sm text-t3">Creating a code…</p>}
      {code.state === "failed" && (
        <>
          <p role="alert" className="text-sm text-bad-ink">
            {code.message}
          </p>
          {next("New code")}
        </>
      )}
      {code.state === "shown" && (
        <div className="flex flex-wrap items-center gap-5">
          <Qr text={code.link} label="QR code for the new device to scan" />
          <div className="flex min-w-0 max-w-xs flex-1 basis-56 flex-col gap-1.5 text-sm text-t2">
            <p>
              In {brand.name} on the new device, select <b className="font-medium">Scan a code</b>{" "}
              and point the camera at this code. In a browser, use the device's camera.
            </p>
            <p className="text-xs text-t3">
              After the scan, allow the device here. The code changes every two minutes and works
              for one device.
            </p>
          </div>
        </div>
      )}
      {code.state === "asks" && (
        <div className="flex max-w-md flex-col gap-3">
          <p className="text-sm text-t2">
            <b className="font-medium text-t1">{code.name}</b> ({DEVICE_KIND_WORDS[code.kind]})
            {code.machine === null || code.name.includes(code.machine) ? "" : ` on ${code.machine}`}{" "}
            scanned the code and asks to pair. A paired device can use the app as you, including
            your chats, files and settings.
          </p>
          <div className="grid gap-1 rounded-lg bg-l2 px-3 py-2 text-center">
            <span className="text-xs text-t3">The device should show the same digits:</span>
            <span className="text-3xl font-medium tracking-wider text-t1 tabular-nums">
              {code.number.slice(0, 3)} {code.number.slice(3)}
            </span>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => answer(false)}>
              Deny
            </Button>
            <Button onClick={() => answer(true)}>Allow</Button>
          </div>
        </div>
      )}
      {code.state === "allowed" && (
        <>
          <p className="text-sm text-t1">{code.name} is paired.</p>
          {next("Pair another device")}
        </>
      )}
      {code.state === "denied" && (
        <>
          <p className="text-sm text-t2">{code.name} was denied.</p>
          {next("New code")}
        </>
      )}
      {code.state === "twice" && (
        <>
          <p role="alert" className="text-sm font-medium text-t1">
            Two devices scanned this code, so neither was paired. If only one of them was yours,
            someone else saw the code.
          </p>
          {next("New code")}
        </>
      )}
      {code.state === "over" && (
        <>
          <p className="text-sm text-t2">The code has expired.</p>
          {next("New code")}
        </>
      )}
    </section>
  );
}
