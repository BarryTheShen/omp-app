/**
 * The theme kept on the phone, taken before any screen loads (`index.ts` imports this before the app): screens make
 * their styles as they load, so the colours must be in place first. `useThemeSync` keeps it in step with the look.
 */
import * as SecureStore from "expo-secure-store";
import { applyTheme } from "./theme";
import type { NativeTheme } from "./themeCss";

export const THEME_ENTRY = "omp-app.theme";

/** The theme kept: its id in the look and the colours made from it. */
export interface KeptTheme {
  readonly id: string;
  readonly theme: NativeTheme;
}

function kept(): KeptTheme | null {
  try {
    const raw = SecureStore.getItem(THEME_ENTRY);
    return raw === null ? null : (JSON.parse(raw) as KeptTheme);
  } catch {
    return null;
  }
}

const atStart = kept();
if (atStart !== null) applyTheme(atStart.theme);

/** The theme this run of the app shows; null for the app's first look. */
export const shownThemeId: string | null = atStart?.id ?? null;

export function keepTheme(theme: KeptTheme): void {
  SecureStore.setItem(THEME_ENTRY, JSON.stringify(theme), {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
}

const REOPEN_ENTRY = "omp-app.reopen-look";

/** Before a reload the person asked for in Settings → App → Look: the app opens that page again, once. */
export function reopenLookAfterReload(): void {
  SecureStore.setItem(REOPEN_ENTRY, "1");
}

/** Whether this run starts back in Settings → App (the theme the person picked there just reloaded the app). */
export function takeReopenLook(): boolean {
  const asked = SecureStore.getItem(REOPEN_ENTRY) !== null;
  if (asked) void SecureStore.deleteItemAsync(REOPEN_ENTRY).catch(() => undefined);
  return asked;
}
