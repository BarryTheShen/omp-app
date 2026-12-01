/** The server this app is paired with, kept in the Keychain: its address, the device's id and its key. */
import * as SecureStore from "expo-secure-store";

export interface SavedServer {
  readonly origin: string;
  readonly deviceId: string;
  readonly key: string;
}

const ENTRY = "omp-app.server";

export async function loadServer(): Promise<SavedServer | null> {
  const raw = await SecureStore.getItemAsync(ENTRY);
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as Partial<SavedServer>;
    return typeof value.origin === "string" &&
      typeof value.deviceId === "string" &&
      typeof value.key === "string"
      ? { origin: value.origin, deviceId: value.deviceId, key: value.key }
      : null;
  } catch {
    return null;
  }
}

export function saveServer(server: SavedServer): Promise<void> {
  return SecureStore.setItemAsync(ENTRY, JSON.stringify(server));
}

export function forgetServer(): Promise<void> {
  return SecureStore.deleteItemAsync(ENTRY);
}
