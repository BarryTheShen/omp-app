import type { AppClient } from "@omp-app/client";
import { AppFailure, BrowserPort, type BrowserStatus, type BrowserTab } from "@omp-app/contracts";
import { useEffect, useState } from "react";

/**
 * Whether the server has a browser of its own a sign-in's page can open in; null while it has not said. Only asked when
 * `wanted`. A server before the browser, or one that could not say, has none.
 */
export function useServerBrowser(client: AppClient, wanted: boolean): boolean | null {
  const [has, setHas] = useState<boolean | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    client
      .port(BrowserPort)
      .status({})
      .then(
        ({ app }) => live && setHas(app.available),
        () => live && setHas(false),
      );
    return () => {
      live = false;
    };
  }, [client, wanted]);
  return has;
}

/**
 * A sign-in's page in the app's own browser, on the server's computer: the page the provider ends on is there too, so
 * nothing is copied back, and the sites are reached from there, wherever the person is. It opens as this mounts and
 * closes as it goes; a page it opens itself (a provider's pop-up) shows while it is there.
 */
export function useSignInHere(
  client: AppClient,
  url: string,
): { readonly page: BrowserTab | null; readonly problem: string | null } {
  const [page, setPage] = useState<BrowserTab | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const browser = client.port(BrowserPort);
    let live = true;
    let mine: string | null = null;
    let before: ReadonlySet<string> = new Set();
    let stop: (() => void) | null = null;
    const show = ({ app }: BrowserStatus): void => {
      if (!live) return;
      const popUp = app.tabs.find((tab) => tab.id === app.front && !before.has(tab.id));
      const shown = popUp ?? app.tabs.find((tab) => tab.id === mine) ?? null;
      setPage(shown);
      // A pop-up closed: Chrome does not say which page is in front then, and one behind draws nothing.
      if (shown !== null && app.front === null)
        void browser.show({ id: shown.id }).catch(() => undefined);
    };
    const read = (): void => void browser.status({}).then(show, () => undefined);
    const open = async (): Promise<void> => {
      let status = await browser.status({});
      if (!status.app.running) status = await browser.start({});
      before = new Set(status.app.tabs.map((tab) => tab.id));
      const { id } = await browser.open({ url });
      mine = id;
      if (!live) return void browser.close({ id }).catch(() => undefined);
      const subscription = await client.subscribe(BrowserPort, "changed", { onEvent: read });
      stop = () => void subscription.unsubscribe();
      if (live) read();
      else stop();
    };
    setPage(null);
    setProblem(null);
    open().catch((failure: unknown) => {
      if (!live) return;
      setProblem(
        failure instanceof AppFailure
          ? failure.appError.message
          : failure instanceof Error
            ? failure.message
            : String(failure),
      );
    });
    return () => {
      live = false;
      stop?.();
      if (mine !== null) void browser.close({ id: mine }).catch(() => undefined);
    };
  }, [client, url]);
  return { page, problem };
}

/** Whose page is shown, to check before a password goes in: `claude.ai`; null for one without a site. */
export function siteOf(url: string): string | null {
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

/** What the card says of signing in here, on the web and the phone. */
export const SIGN_IN_HERE = {
  button: "Sign in here",
  words: "The page opens in the app's own browser, on the app's computer. Nothing to copy back.",
  other: "Use this device's browser instead",
  /** Over the page itself. */
  live: "This page runs on the app's computer. It closes by itself once you are signed in.",
} as const;
