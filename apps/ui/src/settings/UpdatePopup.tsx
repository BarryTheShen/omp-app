import type { AppClient } from "@omp-app/client";
import {
  AppPort,
  type AppUpdateProgress,
  type AppUpdates,
  asSentence,
  isNewerRelease,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { desktopBridge } from "../desktop/bridge";
import { useAppVersions } from "./AboutSection";
import { updatePopupState } from "./appUpdates";

/** How often the popup asks whether a newer release is out (the server looks on GitHub at most hourly). */
const LOOK_EVERY_MS = 60 * 60_000;
/** How often an update under way is read: its job, and its download's bytes for the bar. */
const FOLLOW_MS = 3_000;
const PROGRESS_MS = 500;

const words = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/**
 * A card at the app's corner (at the top on a phone) when a newer omp-app is out: Update installs it on the server,
 * which restarts with it (the page offers to reload when it is back, `ConnectionBanner`); a bar follows the download.
 * Later hides that release until the page loads again. In the desktop window it also offers the window's own package
 * (Ubuntu asks the password). Settings → App → About and updates has the same and more (Go back, the command to run by hand).
 */
export function UpdatePopup({ client }: { readonly client: AppClient }): ReactNode {
  const { desktop } = useAppVersions(client);
  const [updates, setUpdates] = useState<AppUpdates | null>(null);
  const [progress, setProgress] = useState<AppUpdateProgress | null>(null);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [desktopStep, setDesktopStep] = useState<"offer" | "installing" | "hidden">("offer");

  const read = (): void => {
    client
      .port(AppPort)
      .appUpdates({})
      .then(setUpdates, () => undefined);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once per client and hourly; `read` is this render's
  useEffect(() => {
    read();
    const timer = window.setInterval(read, LOOK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [client]);

  const state = updatePopupState(updates, progress, dismissed);
  const following = state.kind === "downloading" || state.kind === "installing";
  // biome-ignore lint/correctness/useExhaustiveDependencies: followed while an update goes on
  useEffect(() => {
    if (!following) return;
    const job = window.setInterval(read, FOLLOW_MS);
    // A server older than the progress method answers with an error: the job alone says how far it is.
    const bytes = window.setInterval(() => {
      client
        .port(AppPort)
        .appUpdateProgress({})
        .then(setProgress, () => undefined);
    }, PROGRESS_MS);
    return () => {
      window.clearInterval(job);
      window.clearInterval(bytes);
    };
  }, [client, following]);

  const later = (version: string): void => setDismissed(new Set([...dismissed, version]));
  const install = (version: string): void => {
    setBusy(true);
    setProblem(null);
    client
      .port(AppPort)
      .updateApp({ version })
      .then(
        (next) => {
          setUpdates(next);
          setProgress(null);
        },
        (failure: unknown) =>
          setProblem(`Could not install ${brand.name} ${version}. ${asSentence(words(failure))}`),
      )
      .finally(() => setBusy(false));
  };

  const latest = updates?.latest?.version ?? null;
  const desktopNewer =
    desktopStep !== "hidden" &&
    desktop !== null &&
    latest !== null &&
    /^\d+\.\d+\.\d+$/.test(desktop) &&
    isNewerRelease(latest, desktop)
      ? latest
      : null;
  const updateDesktop = (version: string): void => {
    const bridge = desktopBridge();
    if (bridge === null) return;
    setDesktopStep("installing");
    // The window downloads its package, checks it, asks the password through Ubuntu, installs it and restarts.
    bridge.invoke("update_desktop_app", { version }).then(
      () => undefined,
      (failure: unknown) => {
        setDesktopStep("offer");
        setProblem(
          `Could not update the desktop app. ${asSentence(words(failure))} Settings → App explains how to update manually.`,
        );
      },
    );
  };

  if (state.kind === "none" && desktopNewer === null) return null;
  return (
    // Above the message box, whose Send and microphone are in that corner; under a dialog (z-50), whose Submit it covered.
    <section
      aria-label={`${brand.name} update`}
      className="fixed right-4 bottom-28 z-40 w-[min(22rem,calc(100vw-2rem))] rounded-lg border border-l2 bg-card p-3 text-sm text-t1 shadow-lg max-sm:top-[calc(env(safe-area-inset-top)+3.75rem)] max-sm:bottom-auto"
    >
      {state.kind === "offer" && (
        <>
          <p className="font-medium">
            {brand.name} {state.version} is available.
          </p>
          {state.reason === null ? (
            <p className="mt-1 text-xs text-t3">
              Update installs this version on the server and restarts the server. Every chat
              reconnects, and this page offers to reload.
            </p>
          ) : (
            <p className="mt-1 text-xs text-t3">
              {state.reason} Settings → App → About and updates shows the command to run.
            </p>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => later(state.version)}>
              Later
            </Button>
            {state.reason === null && (
              <Button size="sm" disabled={busy} onClick={() => install(state.version)}>
                Update
              </Button>
            )}
          </div>
        </>
      )}
      {state.kind === "downloading" && (
        <div role="status">
          <p>
            Downloading {brand.name} {state.version}
            {state.fraction === null ? "…" : ` (${Math.round(state.fraction * 100)} %)`}
          </p>
          <div
            role="progressbar"
            aria-label={`Downloading ${brand.name} ${state.version}`}
            aria-valuemin={0}
            aria-valuemax={100}
            {...(state.fraction === null
              ? {}
              : { "aria-valuenow": Math.round(state.fraction * 100) })}
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-l2"
          >
            <div
              className={`h-full rounded-full bg-accent ${state.fraction === null ? "w-1/3 animate-pulse" : "transition-[width] duration-300"}`}
              style={state.fraction === null ? undefined : { width: `${state.fraction * 100}%` }}
            />
          </div>
        </div>
      )}
      {state.kind === "installing" && (
        <p role="status">
          Installing {brand.name} {state.version}. The server restarts, and this page offers to
          reload afterwards.
        </p>
      )}
      {state.kind === "failed" && (
        <>
          <p role="alert" className="text-bad-ink">
            {brand.name} {state.version} could not be installed
            {state.detail === null ? "." : `: ${state.detail}`}
          </p>
          <div className="mt-2 flex justify-end">
            <Button size="sm" variant="ghost" onClick={() => later(state.version)}>
              Close
            </Button>
          </div>
        </>
      )}
      {desktopNewer !== null && (
        <div className={state.kind === "none" ? "" : "mt-3 border-t border-l2 pt-3"}>
          <p>
            This desktop app can update to {brand.name} {desktopNewer}.
          </p>
          {desktopStep === "installing" ? (
            <p role="status" className="mt-1 text-xs text-t3">
              Downloading the update. Ubuntu asks for your password to install it, then the app
              restarts.
            </p>
          ) : (
            <div className="mt-2 flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setDesktopStep("hidden")}>
                Later
              </Button>
              <Button size="sm" onClick={() => updateDesktop(desktopNewer)}>
                Update this app
              </Button>
            </div>
          )}
        </div>
      )}
      {problem !== null && (
        <p role="alert" className="mt-2 text-xs text-bad-ink">
          {problem}
        </p>
      )}
    </section>
  );
}
