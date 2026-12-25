/**
 * Keeps the phone's theme in step with the look every device shares: the look's theme for the system's light or dark,
 * its colours read from the web app's stylesheet on the server. A theme other than the one shown is kept, then shown by
 * reloading the app: at once when it is heard just after launch or the person picked it on this phone (Settings → App
 * → Look, which opens again after the reload), else the next time the app comes back to the front (a reload mid-use
 * would lose the reading place), and never while a file has unsaved changes.
 */
import type { AppClient } from "@omp-app/client";
import { AppLookStore, type AppLookValues } from "@omp-app/contracts";
import { reloadAppAsync } from "expo";
import { useEffect } from "react";
import { Appearance, AppState } from "react-native";
import { follow } from "../../ui/src/follow";
import { hasUnsaved } from "./fileEdits";
import { takeLookPrefs } from "./lookPrefs";
import { takeWebLook, themeWeb } from "./theme";
import { keepTheme, reopenLookAfterReload, shownThemeId } from "./themeBoot";
import { chosenTheme, nativeTheme, stylesheetPath, themeTokensIn, webWhole } from "./themeCss";

/** A theme heard this soon after launch is shown at once: the person has hardly started reading. */
const AT_LAUNCH_MS = 8_000;

/** How long a change the person makes in Settings → App → Look waits to be heard back before it no longer counts. */
const ASKED_MS = 15_000;

/** When the person last changed the look on this phone: the change heard back is shown at once. */
let askedAt = 0;

/** Settings → App → Look: the person is changing the look here; show the theme it picks at once. */
export function lookChangeAsked(): void {
  askedAt = Date.now();
}

async function stylesheet(origin: string): Promise<string> {
  const page = await fetch(`${origin}/`).then((response) => response.text());
  const path = stylesheetPath(page);
  if (path === null) throw new Error("The server's page links no stylesheet.");
  return fetch(new URL(path, `${origin}/`).toString()).then((response) => response.text());
}

export function useThemeSync(client: AppClient | null, origin: string): void {
  useEffect(() => {
    if (client === null) return;
    const started = Date.now();
    let look: AppLookValues | null = null;
    let waiting = false;
    let alive = true;
    const check = async (): Promise<void> => {
      if (look === null) return;
      const id = chosenTheme(look, Appearance.getColorScheme() === "light" ? "light" : "dark");
      if (id === shownThemeId) {
        waiting = false;
        // A theme an older app kept lacks colours the web views read now: they are read once, no reload (the views take
        // them as they open).
        if (webWhole(themeWeb())) return;
        const same = nativeTheme(themeTokensIn(await stylesheet(origin), id));
        if (!alive || same === null) return;
        keepTheme({ id, theme: same });
        takeWebLook(same.web);
        return;
      }
      const theme = nativeTheme(themeTokensIn(await stylesheet(origin), id));
      if (!alive || theme === null) return;
      keepTheme({ id, theme });
      const asked = Date.now() - askedAt < ASKED_MS;
      if (asked) {
        askedAt = 0;
        reopenLookAfterReload();
      }
      if ((asked || Date.now() - started < AT_LAUNCH_MS) && !hasUnsaved())
        await reloadAppAsync("The theme changed.");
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
    const stopLook = follow(client.subscribe(AppLookStore, "changed"), take);
    client
      .port(AppLookStore)
      .read({})
      .then(take, () => undefined);
    const scheme = Appearance.addChangeListener(() => {
      check().catch(() => undefined);
    });
    const front = AppState.addEventListener("change", (state) => {
      if (state === "active" && waiting && !hasUnsaved())
        reloadAppAsync("The theme changed.").catch(() => undefined);
    });
    return () => {
      alive = false;
      stopLook();
      scheme.remove();
      front.remove();
    };
  }, [client, origin]);
}
