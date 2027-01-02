/**
 * A stand-in for the parts an app file with a camera has: the Keychain with Face ID in front of what asks for it, iOS's
 * hashing, and a camera that reads `launchedWith.scannedCode`, as the simulator's does.
 */
import { mock } from "bun:test";
import { createHash, randomBytes } from "node:crypto";

interface Options {
  readonly requireAuthentication?: boolean;
}

/** What the phone keeps, and how Face ID goes. */
export const keychain = {
  /** Entry by entry: its value, and whether Face ID stands in front of it. */
  kept: new Map<string, { readonly value: string; readonly locked: boolean }>(),
  /** What Face ID does when it is asked. */
  face: "yes" as "yes" | "cancel" | "fails",
  /** Face ID is set up, and the app may use it. */
  usable: true,
  /** How often the person was asked for their face. */
  asked: 0,
  /** Another face was added on the phone: what was behind Face ID is gone. */
  addFace() {
    for (const [name, { locked }] of [...keychain.kept]) if (locked) keychain.kept.delete(name);
  },
};

mock.module("expo", () => ({ requireOptionalNativeModule: () => ({}) }));
mock.module("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: 2,
  canUseBiometricAuthentication: () => keychain.usable,
  deleteItemAsync: async (name: string) => void keychain.kept.delete(name),
  getItemAsync: async (name: string) => {
    const entry = keychain.kept.get(name);
    if (entry?.locked !== true) return entry?.value ?? null;
    keychain.asked += 1;
    if (keychain.face === "cancel") throw new Error("User canceled the operation.");
    if (keychain.face === "fails") throw new Error("Authentication failed.");
    return entry.value;
  },
  setItemAsync: async (name: string, value: string, options: Options = {}) =>
    void keychain.kept.set(name, { value, locked: options.requireAuthentication === true }),
}));
mock.module("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digest: async (_kind: string, bytes: Uint8Array) =>
    createHash("sha256").update(bytes).digest().buffer,
  getRandomBytes: (many: number) => new Uint8Array(randomBytes(many)),
}));
mock.module("expo-camera", () => ({
  CameraView: () => null,
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, async () => undefined],
}));
mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
