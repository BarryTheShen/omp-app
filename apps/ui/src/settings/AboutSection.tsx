import type { AppClient } from "@omp-app/client";
import { APP_RELEASES, AppPort, AppUpdates, asSentence } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { day, moment } from "../clock";
import { desktopBridge } from "../desktop/bridge";
import { checkedBy, lastSeen, useLastSeen } from "../lastSeen";
import { AboutRow } from "./AboutRow";
import { checksOmp, desktopState, newerThan, releaseLine, serverState } from "./about";
import { serverUpdate, useGoesBackTo } from "./appUpdates";
import { OmpRow } from "./OmpRow";
import { useOmpUpdates } from "./useOmpUpdates";

/** How often an update under way is read again. */
const FOLLOW_MS = 3_000;

const words = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/** The release the server ran when this device last heard. */
const keptServerVersion = lastSeen<string>("server-version", (stored) =>
  typeof stored === "string" ? stored : undefined,
);

/** What the server said last of newer releases: the page opens with it, where its lines came in at the very top. */
const keptUpdates = lastSeen<AppUpdates>("app-updates", checkedBy(AppUpdates));

/**
 * The release the server runs, and in the desktop window, the desktop app's own (its pages come from the server, so the
 * two can differ); null until known, and the desktop's stays null outside the window or in a desktop app without the
 * version command.
 */
export function useAppVersions(client: AppClient): {
  readonly server: string | null;
  readonly desktop: string | null;
} {
  const [server, setServer] = useLastSeen(keptServerVersion);
  const [desktop, setDesktop] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    client
      .port(AppPort)
      .serverInfo({})
      .then(
        (info) => alive && setServer(info.serverVersion),
        () => undefined,
      );
    desktopBridge()
      ?.invoke("plugin:app|version")
      .then(
        (version) => alive && typeof version === "string" && setDesktop(version),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [client, setServer]);
  return { server, desktop };
}

/** A version as the Settings list's last line says it: short, "dev" for a server run from its source. */
export const shortVersion = (version: string): string => (version === "0.0.0" ? "dev" : version);

/** A command shown to copy, selected whole by one click. */
function Command({ text }: { readonly text: string }): ReactNode {
  return (
    <code className="mt-1 block rounded-md bg-l1 px-2 py-1.5 text-xs break-all text-t2 select-all">
      {text}
    </code>
  );
}

/**
 * Settings → App → About and updates: a row for the server, in the desktop window one for the desktop app, and one for
 * omp, each with its version and whether it is the newest or Update. Check for updates looks for all of them. Update on
 * the server installs the release there and restarts it; on the desktop app Ubuntu asks the password, then the app
 * restarts. At the foot the release before this one, with Restore.
 */
export function AboutSection({ client }: { readonly client: AppClient }): ReactNode {
  const omp = useOmpUpdates(client);
  const { server, desktop } = useAppVersions(client);
  const [updates, setUpdates] = useState<AppUpdates | null>(() => keptUpdates.get() ?? null);
  const instead = useGoesBackTo(client, updates);
  /** The release Update server or Go back is about to install, while its confirmation shows. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The desktop app's own update: under way, or what to run by hand when this app cannot. */
  const [desktopStep, setDesktopStep] = useState<
    { readonly kind: "installing" } | { readonly kind: "by-hand"; readonly why: string } | null
  >(null);

  /** Look for a newer release now: the button says so until the server's look is done. */
  const [looking, setLooking] = useState(false);
  const read = (check: boolean): void => {
    if (check) {
      setLooking(true);
      setProblem(null);
    }
    client
      .port(AppPort)
      .appUpdates(check ? { check } : {})
      .then(
        (next) => {
          setUpdates(next);
          // An update under way is over the next time, or says so itself.
          keptUpdates.set({ ...next, job: null });
        },
        (failure: unknown) => {
          if (check) setProblem(`Could not check for updates. ${asSentence(words(failure))}`);
        },
      )
      .finally(() => check && setLooking(false));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once per client; `read` is this render's
  useEffect(() => read(false), [client]);
  const following = updates?.job?.step === "downloading" || updates?.job?.step === "installing";
  // biome-ignore lint/correctness/useExhaustiveDependencies: followed while an update goes on
  useEffect(() => {
    if (!following) return;
    const timer = window.setInterval(() => read(false), FOLLOW_MS);
    return () => window.clearInterval(timer);
  }, [client, following]);

  const install = (version: string): void => {
    setBusy(true);
    setProblem(null);
    client
      .port(AppPort)
      .updateApp({ version })
      .then(
        (next) => {
          setUpdates(next);
          setConfirming(null);
        },
        (failure: unknown) =>
          setProblem(`Could not install ${brand.name} ${version}. ${asSentence(words(failure))}`),
      )
      .finally(() => setBusy(false));
  };

  const newer = serverUpdate(updates);
  const job = updates?.job ?? null;
  const last = updates?.last ?? null;
  const can = updates?.install.possible === true;
  const desktopNewer = newerThan(desktop, updates);
  const look = (): void => {
    read(true);
    if (checksOmp(omp.updates, omp.following)) void omp.request();
  };
  const desktopByHand = (version: string): string =>
    `wget ${APP_RELEASES}/download/v${version}/omp-app-desktop_${version}_amd64.deb && sudo apt install ./omp-app-desktop_${version}_amd64.deb && systemctl --user restart omp-app-device`;

  const updateDesktop = (version: string): void => {
    const bridge = desktopBridge();
    if (bridge === null) return;
    setDesktopStep({ kind: "installing" });
    // The desktop app downloads its package, checks it, asks the password through Ubuntu, installs it and restarts.
    bridge.invoke("update_desktop_app", { version }).then(
      () => undefined,
      (failure: unknown) => {
        const why = words(failure);
        setDesktopStep({
          kind: "by-hand",
          why: /not found|unknown command/i.test(why)
            ? "This version of the desktop app cannot update itself. Install the new version manually once."
            : `Could not update the desktop app. ${asSentence(why)}`,
        });
      },
    );
  };

  return (
    <section aria-label="About and updates">
      <h3 className="mt-6 mb-1 text-xs font-medium text-t3">About and updates</h3>
      <AboutRow
        name="Server"
        version={server === null ? "" : releaseLine(server)}
        state={serverState(updates)}
        action={
          newer !== null && job === null && can ? (
            <Button
              size="sm"
              aria-label="Update server"
              disabled={busy || confirming !== null}
              onClick={() => setConfirming(newer)}
            >
              Update
            </Button>
          ) : undefined
        }
      />
      {newer !== null && updates !== null && !updates.install.possible && (
        <div className="pb-2 text-xs text-t3">
          <p>
            {updates.install.reason}
            {updates.install.command === undefined ? "" : " Run this command on the server:"}
          </p>
          {updates.install.command !== undefined && <Command text={updates.install.command} />}
        </div>
      )}
      {confirming !== null && (
        <div
          role="alertdialog"
          aria-label={`Install ${brand.name}`}
          className="my-2 rounded-md border border-l2 p-3"
        >
          <p className="text-sm text-t1">
            Install {brand.name} {confirming} on the server now?
          </p>
          <p className="mt-1 text-xs text-t3">
            The server restarts and every chat reconnects. Opening a chat is slow for about a
            minute.
          </p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => install(confirming)}>
              Install {brand.name} {confirming}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {job?.step === "downloading" && (
        <p role="status" className="pb-2 text-xs text-t2">
          Downloading {brand.name} {job.version}…
        </p>
      )}
      {job?.step === "installing" && (
        <p role="status" className="pb-2 text-xs text-t2">
          Installing {brand.name} {job.version}. The server restarts, and this page offers to reload
          afterwards.
        </p>
      )}
      {job?.step === "failed" && (
        <p role="alert" className="pb-2 text-xs text-bad-ink">
          {brand.name} {job.version} could not be installed
          {job.detail === undefined ? "." : `: ${job.detail}`}
        </p>
      )}
      {desktop !== null && (
        <AboutRow
          name="Desktop app"
          version={releaseLine(desktop)}
          state={desktopState(desktop, updates)}
          action={
            desktopNewer === null ? undefined : (
              <Button
                size="sm"
                aria-label="Update this app"
                disabled={desktopStep?.kind === "installing"}
                onClick={() => updateDesktop(desktopNewer)}
              >
                Update
              </Button>
            )
          }
        />
      )}
      {desktopNewer !== null && desktopStep?.kind === "installing" && (
        <p role="status" className="pb-2 text-xs text-t2">
          Downloading {brand.name} {desktopNewer}. Ubuntu asks for your password to install it, then
          the app restarts.
        </p>
      )}
      {desktopNewer !== null && desktopStep?.kind === "by-hand" && (
        <div className="pb-2 text-xs text-t3">
          <p>{desktopStep.why} Run on this computer:</p>
          <Command text={desktopByHand(desktopNewer)} />
        </div>
      )}
      <OmpRow client={client} omp={omp} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-3">
        <Button
          size="sm"
          variant="outline"
          // As wide while it checks: the line beside it stays where it is.
          className="max-sm:h-11 max-sm:w-full sm:min-w-36"
          disabled={looking}
          onClick={look}
        >
          {looking ? "Checking…" : "Check for updates"}
        </Button>
        <p className="min-w-0 flex-1 text-xs text-t3">
          {updates === null
            ? ""
            : (updates.checkProblem ??
              (updates.checkedAt === null ? "" : `Last checked ${moment(updates.checkedAt)}.`))}
        </p>
      </div>
      {problem !== null && (
        <p role="alert" className="mt-2 text-sm text-bad-ink">
          {problem}
        </p>
      )}
      {last !== null && job === null && (
        <div className="mt-2 flex items-center gap-4">
          <p className="min-w-0 flex-1 text-xs text-t3">
            {instead === null
              ? `Updated from ${brand.name} ${last.from} on ${day(last.at)}.`
              : instead.why}
          </p>
          {can && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || confirming !== null}
              onClick={() => setConfirming(last.from)}
            >
              Restore {last.from}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
