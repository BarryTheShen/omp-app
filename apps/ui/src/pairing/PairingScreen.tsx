import { formatPairingCode, normalizePairingCode, type ScanLink } from "@omp-app/contracts";
import { type FormEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WindowServerChoice } from "../desktop/ServerSection";
import { embed, useEmbed } from "../lite/embed";
import { reloadPage } from "../pageReload";
import { guessThisDevice } from "./device-name";
import { frameOfThisPage, pairingInsideNotice } from "./framed-by";
import { askMachine, askToPair, askWithScan, claimPairing, enterPairingCode } from "./pairing-api";

/** How often the screen asks whether its request was answered. */
const CLAIM_EVERY_MS = 1_500;

interface Waiting {
  readonly requestId: string;
  /** The six digits both screens show. */
  readonly digits: string;
  /** After a scan: the bytes this page made for it, which collect the key. */
  readonly scanner?: string;
}

type AskState =
  | { readonly kind: "idle" }
  | { readonly kind: "asking" }
  | { readonly kind: "waiting"; readonly asked: Waiting }
  | { readonly kind: "denied" }
  | { readonly kind: "expired" }
  /** Another device scanned the same code. */
  | { readonly kind: "twice" };

/** The digits as shown: "482 913". */
const spaced = (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`;

/** A panel whose host keeps its key (`/lite?embed=1`) asks for it with the answer that pairs. */
const keep = embed?.keepsCredential === true ? "host" : null;

/**
 * Into the app: the address loses the pairing code (its query, a panel's settings, stays), and the page loads again,
 * signed in by its new key: a cookie, or for a panel whose host keeps it, the key the host is handed first.
 */
function openApp(key: string | undefined): void {
  if (key !== undefined) embed?.keepCredential(key);
  const { history, location } = window;
  history.replaceState(history.state, "", `${location.pathname}${location.search}`);
  reloadPage("paired");
}

/**
 * The page of a device that is not paired: it asks a paired device to allow it, showing the 6 digits that device's
 * prompt shows, or it takes a one-time code (typed, or from a QR code's address `/#pair=<code>`). Opened with a code that
 * another screen shows (`/#scan=…`), it asks that screen, once the person said yes to this server's name.
 */
export function PairingScreen({
  linkRefused,
  scannedCode,
  scan,
}: {
  readonly linkRefused: boolean;
  /** The one-time code of the QR code this page was opened from, taken out of its address. */
  readonly scannedCode: string | null;
  /** The code to scan this page was opened with, taken out of its address. */
  readonly scan: ScanLink | null;
}): ReactNode {
  const { host, origin } = useEmbed();
  // In another app's frame, the page says which app it is inside before anything is asked or typed.
  const inside = pairingInsideNotice(window.parent !== window, origin);
  // The computer's name comes from the app a moment after the page opens (`askMachine`).
  const [machine, setMachine] = useState<string | null>(null);
  const [machineAsked, setMachineAsked] = useState(false);
  const guess = useMemo(() => guessThisDevice(host, machine), [host, machine]);
  // What the person typed; until then the field shows the suggestion, which follows the host and the computer's name.
  const [typedName, setTypedName] = useState<string | null>(null);
  const name = typedName ?? guess.name;
  const nameId = useId();
  const codeId = useId();
  const fromQr = useRef(scannedCode);
  const [mode, setMode] = useState<"ask" | "code" | "scan">(
    scan !== null ? "scan" : fromQr.current === null ? "ask" : "code",
  );
  const [ask, setAsk] = useState<AskState>({ kind: "idle" });
  const [code, setCode] = useState(fromQr.current ?? "");
  const [codeNote, setCodeNote] = useState<ReactNode>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void askMachine().then((asked) => {
      if (!alive) return;
      setMachine(asked);
      setMachineAsked(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  // While a request waits, the screen asks whether it was answered, 1.5 s after each answer: one question at a time, so
  // a slow answer never overtakes the one that pairs.
  const waitingFor = ask.kind === "waiting" ? ask.asked : null;
  useEffect(() => {
    if (waitingFor === null) return;
    const { requestId, scanner } = waitingFor;
    let alive = true;
    let timer = 0;
    const askAgain = (): void => {
      timer = window.setTimeout(() => {
        void claimPairing(requestId, keep, scanner).then((answer) => {
          if (!alive) return;
          if (!answer.ok) setProblem(answer.message);
          else {
            setProblem(null);
            const claimed = answer.value;
            if (claimed.status === "paired") {
              alive = false;
              openApp(claimed.key);
              return;
            }
            if (claimed.status !== "waiting") {
              setAsk({ kind: claimed.status });
              return;
            }
          }
          askAgain();
        });
      }, CLAIM_EVERY_MS);
    };
    askAgain();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [waitingFor]);

  const startAsking = (): void => {
    setProblem(null);
    setAsk({ kind: "asking" });
    void frameOfThisPage()
      .then((frame) => askToPair(name.trim(), guess.kind, frame))
      .then((answer) => {
        if (answer.ok) {
          const { requestId, code: digits } = answer.value;
          setAsk({ kind: "waiting", asked: { requestId, digits } });
        } else {
          setAsk({ kind: "idle" });
          setProblem(answer.message);
        }
      });
  };

  const pairByScan = (link: ScanLink): void => {
    setProblem(null);
    setAsk({ kind: "asking" });
    void askWithScan(link, name.trim(), guess.kind).then((answer) => {
      if (!answer.ok) {
        setAsk({ kind: "idle" });
        setProblem(answer.message);
      } else if (answer.value.status === "waiting") {
        const { requestId, number: digits, scanner } = answer.value;
        setAsk({ kind: "waiting", asked: { requestId, digits, scanner } });
      } else setAsk({ kind: answer.value.status });
    });
  };

  const submitCode = (event?: FormEvent): void => {
    event?.preventDefault();
    if (busy) return;
    setProblem(null);
    setCodeNote(null);
    setBusy(true);
    void frameOfThisPage()
      .then((frame) =>
        enterPairingCode(normalizePairingCode(code), name.trim(), guess.kind, keep, frame),
      )
      .then((answer) => {
        if (!answer.ok) {
          setProblem(answer.message);
          return;
        }
        const entered = answer.value;
        if (entered.status === "paired") openApp(entered.key);
        else if (entered.status === "wrong")
          setCodeNote(
            `Incorrect code. ${entered.triesLeft} ${entered.triesLeft === 1 ? "try" : "tries"} left.`,
          );
        else
          setCodeNote(
            <>
              This code is no longer valid. Create a new one in Settings → App → Devices on a paired
              device, or with <code className="font-mono whitespace-nowrap">omp-app pair</code> on
              the server.
            </>,
          );
      })
      .finally(() => setBusy(false));
  };

  // A QR code's address pairs at once, once the computer's name is known (or is not coming in time): the device is named
  // the same way as on the other path.
  const scanned = useRef(false);
  useEffect(() => {
    if (fromQr.current === null || scanned.current || !machineAsked) return;
    scanned.current = true;
    submitCode();
  });

  const nameField = (
    <div className="flex flex-col gap-1.5 text-left">
      <label htmlFor={nameId} className="text-xs text-t3">
        This device's name
      </label>
      <Input
        id={nameId}
        value={name}
        maxLength={60}
        onChange={(event) => setTypedName(event.target.value)}
        disabled={ask.kind === "asking" || ask.kind === "waiting"}
      />
    </div>
  );

  return (
    <main
      aria-label="Pair this device"
      data-omp-app="true"
      className="grid h-full place-items-center overflow-y-auto px-6 py-10"
    >
      <div className="flex w-full max-w-sm flex-col gap-5">
        <div className="flex flex-col gap-2">
          <img src="/icon.svg" alt="" className="mb-2 size-10 rounded-lg" />
          <h1 className="text-xl font-medium text-t1">Pair this device</h1>
          {linkRefused && (
            <p className="text-sm text-t2">The link that opened this page is no longer valid.</p>
          )}
          {mode === "scan" && scan !== null ? (
            <p className="text-sm text-t2">
              Pair this device with <b className="font-medium break-all text-t1">{scan.host}</b>?
              The screen that shows the code then asks you to allow this device.
            </p>
          ) : (
            <p className="text-sm text-t2">
              Pair this device to use the app. Allow it on a device that is already paired, or enter
              a one-time code.
            </p>
          )}
          {inside !== null && <p className="text-sm font-medium text-t1">{inside}</p>}
        </div>

        {mode !== "code" ? (
          ask.kind === "waiting" ? (
            <section aria-label="Waiting for approval" className="flex flex-col items-start gap-3">
              <p className="text-4xl font-medium tracking-wider text-t1 tabular-nums">
                {spaced(ask.asked.digits)}
              </p>
              <p className="text-sm text-t2">
                {ask.asked.scanner === undefined
                  ? "On a device that is already paired, allow the request that shows these digits."
                  : "On the screen that showed the code, select Allow if it shows these digits."}
              </p>
              <p role="status" className="text-xs text-t3">
                Waiting…
              </p>
              <Button variant="outline" size="sm" onClick={() => setAsk({ kind: "idle" })}>
                Cancel
              </Button>
            </section>
          ) : (
            <div className="flex flex-col gap-4">
              {nameField}
              {ask.kind === "denied" && (
                <p role="status" className="text-sm text-t2">
                  The request was denied.
                </p>
              )}
              {ask.kind === "expired" && (
                <p role="status" className="text-sm text-t2">
                  {mode === "scan"
                    ? "This code is no longer valid. Scan the code on the screen now."
                    : "The request expired after 5 minutes."}
                </p>
              )}
              {ask.kind === "twice" && (
                <p role="status" className="text-sm text-t2">
                  Another device also scanned this code, so neither device was paired. Create a new
                  code there and scan it.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-3">
                {/* A code to scan is used up by its one request: another try asks a paired device as any other does. */}
                {mode === "scan" &&
                scan !== null &&
                (ask.kind === "idle" || ask.kind === "asking") ? (
                  <Button
                    onClick={() => pairByScan(scan)}
                    disabled={ask.kind === "asking" || name.trim() === ""}
                  >
                    Pair
                  </Button>
                ) : (
                  <Button
                    onClick={() => {
                      setMode("ask");
                      startAsking();
                    }}
                    disabled={ask.kind === "asking" || name.trim() === ""}
                  >
                    {ask.kind === "idle" || ask.kind === "asking"
                      ? "Request pairing"
                      : "Request again"}
                  </Button>
                )}
                <Button
                  variant="link"
                  className="px-0"
                  onClick={() => {
                    setProblem(null);
                    setMode("code");
                  }}
                >
                  Enter a code instead
                </Button>
              </div>
            </div>
          )
        ) : (
          <form onSubmit={submitCode} className="flex flex-col gap-4">
            {nameField}
            <div className="flex flex-col gap-1.5 text-left">
              <label htmlFor={codeId} className="text-xs text-t3">
                One-time code
              </label>
              <Input
                id={codeId}
                value={code}
                autoComplete="one-time-code"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder={formatPairingCode("XXXXXXXX")}
                className="font-mono tracking-wider uppercase"
                onChange={(event) => setCode(event.target.value)}
              />
            </div>
            {codeNote !== null && (
              <p role="status" className="text-sm text-t2">
                {codeNote}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                disabled={busy || normalizePairingCode(code).length !== 8 || name.trim() === ""}
              >
                Pair
              </Button>
              <Button
                type="button"
                variant="link"
                className="px-0"
                onClick={() => {
                  setProblem(null);
                  setCodeNote(null);
                  setMode("ask");
                }}
              >
                Use a paired device
              </Button>
            </div>
          </form>
        )}

        {problem !== null && (
          <p role="alert" className="text-sm text-bad-ink">
            {problem}
          </p>
        )}
        <WindowServerChoice />
      </div>
    </main>
  );
}
