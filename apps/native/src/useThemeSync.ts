/**
 * Keeps the phone's theme in step with the look every device shares: the look's theme for its light or dark, its
 * colours read from the web app's stylesheet on the server. A theme other than the one shown is kept, then shown by
 * reloading the app: at once when it is heard just after launch or the person picked it on this phone (Settings → App →
 * Look, which opens again after the reload), else the next time the app comes back to the front (a reload mid-use would
 * lose the reading place), and never while a file has unsaved changes or a recording is under way.
 */
import type { AppClient } from "@omp-app/client";
import { AppLookStore, type AppLookValues } from "@omp-app/contracts";
import { reloadAppAsync } from "expo";
import { useEffect } from "react";
import { AppState } from "react-native";
import { afterOutage, follow } from "../../ui/src/follow";
import { hasUnsaved } from "./fileEdits";
import { takeLookPrefs } from "./lookPrefs";
import { reloadApp } from "./reload";
import { takeWebLook, themeWeb } from "./theme";
import { keepTheme, reopenLookAfterReload, shownThemeId } from "./themeBoot";
import { chosenTheme, nativeTheme, themeTokens, webWhole } from "./themeCss";
import { recordingUnderWay } from "./voice";

/** A theme heard this soon after launch is shown at once: the person has hardly started reading. */
const AT_LAUNCH_MS = 8_000;

/**
 * The iPhone's own light or dark, for a look that follows it: the app is built dark (`userInterfaceStyle` in app.json), so
 * iOS tells it no other, and what `Appearance` says is what the app set itself (`App.tsx`).
 */
const SYSTEM = "dark";

/** How long a change the person makes in Settings → App → Look waits to be heard back before it no longer counts. */
const ASKED_MS = 15_000;

/** The person's last change of the look on this phone: the theme heard back is shown at once, or `failed` told. */
let asked: { readonly at: number; readonly failed: () => void } | null = null;

/** Settings → App → Look: the person is changing the look here; show the theme it picks at once, or say it can not. */
export function lookChangeAsked(failed: () => void): void {
  asked = { at: Date.now(), failed };
}

/** Shows the kept theme: the app loads itself again. */
const reloadForTheme = (): Promise<void> =>
  reloadApp("theme", () => reloadAppAsync("The theme changed."));

export function useThemeSync(client: AppClient | null, origin: string): void {
  useEffect(() => {
    if (client === null) return;
    const started = Date.now();
    let look: AppLookValues | null = null;
    let waiting = false;
    let alive = true;
    const mayReload = (): boolean => !hasUnsaved() && !recordingUnderWay(client);
    const check = async (): Promise<void> => {
      if (look === null) return;
      const id = chosenTheme(look, SYSTEM);
      if (id === shownThemeId) {
        waiting = false;
        // A theme an older app kept lacks colours the web views read now: they are read once, no reload (the views take
        // them as they open).
        if (webWhole(themeWeb())) return;
        const same = nativeTheme(await themeTokens(origin, id));
        if (!alive || same === null) return;
        keepTheme({ id, theme: same });
        takeWebLook(same.web);
        return;
      }
      const byHand = asked !== null && Date.now() - asked.at < ASKED_MS ? asked : null;
      const theme = nativeTheme(await themeTokens(origin, id).catch(() => null));
      if (!alive) return;
      if (theme === null) {
        byHand?.failed();
        return;
      }
      keepTheme({ id, theme });
      if (byHand !== null) {
        asked = null;
        reopenLookAfterReload();
      }
      if ((byHand !== null || Date.now() - started < AT_LAUNCH_MS) && mayReload())
        await reloadForTheme();
      else waiting = true;
    };
    const take = (next: { look: AppLookValues }): void => {
      look = next.look;
      takeLookPrefs({
        style: next.look.style ?? "tern",
        groupTools: next.look.groupTools ?? true,
      });
      check().catch(() => undefined);
    };
    const read = (): void =>
      void client
        .port(AppLookStore)
        .read({})
        .then(take, () => undefined);
    read();
    const stops = [
      follow(client.subscribe(AppLookStore, "changed"), take),
      afterOutage(client, read),
    ];
    const front = AppState.addEventListener("change", (state) => {
      if (state === "active" && waiting && mayReload()) reloadForTheme().catch(() => undefined);
    });
    return () => {
      alive = false;
      for (const stop of stops) stop();
      front.remove();
    };
  }, [client, origin]);
}
