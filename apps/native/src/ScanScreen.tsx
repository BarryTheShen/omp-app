/**
 * The camera, reading the code that a paired device shows (Settings → App → Devices → Pair a new device), and the request
 * for it. The camera and the hashing are in app files made since December 27, 2026; an older one takes this code over the
 * air too, so `PairScreen.tsx` loads this file only where they are.
 */
import { readScanLink, SCANNER_BYTES, type ScanLink } from "@omp-app/contracts";
import { CameraView, useCameraPermissions } from "expo-camera";
import { CryptoDigestAlgorithm, digest, getRandomBytes } from "expo-crypto";
import { useEffect, useRef, useState } from "react";
import { Linking, Settings, StyleSheet, Text, View } from "react-native";
import { PairButton } from "./PairButton";
import { askWithScan } from "./pairing";
import { colors } from "./theme";

/** The same for every try: one whose answer was lost would else count as a second device. */
const own = getRandomBytes(SCANNER_BYTES);

/** Asks the screen that shows the scanned code to allow this device. */
export const askScreen = (link: ScanLink, name: string) =>
  askWithScan(
    link,
    name,
    own,
    async (bytes) =>
      new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes as BufferSource)),
  );

export function ScanScreen({
  onScanned,
  onCancel,
}: {
  onScanned: (link: ScanLink) => void;
  onCancel: () => void;
}) {
  const [permission, ask] = useCameraPermissions();
  /** A code was read that is none of the app's. */
  const [other, setOther] = useState(false);
  const read = useRef(false);

  const take = (text: string): void => {
    if (read.current) return;
    const link = readScanLink(text);
    setOther(link === null);
    if (link === null) return;
    read.current = true;
    onScanned(link);
  };

  // A simulator has no camera: its checks give the code as a launch argument, which only Xcode's tools can set.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the camera opens
  useEffect(() => {
    const given: unknown = Settings.get("scannedCode");
    if (typeof given === "string") take(given);
  }, []);

  // iOS asks once; after a No only its own Settings turn the camera on again.
  useEffect(() => {
    if (permission !== null && !permission.granted && permission.canAskAgain) void ask();
  }, [permission, ask]);

  if (permission !== null && !permission.granted && !permission.canAskAgain)
    return (
      <View style={styles.refused}>
        <Text style={styles.words}>
          The camera is turned off for this app. Turn it on in iOS's Settings, or go back and type
          your server's address.
        </Text>
        <PairButton label="Open iOS's Settings" onPress={() => void Linking.openSettings()} />
        <PairButton label="Back" quiet onPress={onCancel} />
      </View>
    );

  return (
    <View style={styles.camera}>
      {permission?.granted === true ? (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={({ data }) => take(data)}
        />
      ) : null}
      <View style={styles.over} pointerEvents="none">
        <Text style={styles.hint}>
          {other
            ? "That is another kind of code. Scan the one under Pair a new device."
            : "On a device that is paired already, open Settings → App → Devices and press Pair a new device."}
        </Text>
        <View style={styles.frame} />
      </View>
      <View style={styles.foot}>
        <PairButton label="Cancel" onPress={onCancel} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  camera: { flex: 1, backgroundColor: "#000" },
  over: { flex: 1, alignItems: "center", justifyContent: "center", gap: 28, padding: 24 },
  // White on dark in every theme: it lies on what the camera sees.
  hint: {
    maxWidth: 360,
    color: "#fff",
    backgroundColor: "rgba(0, 0, 0, 0.6)",
    borderRadius: 12,
    overflow: "hidden",
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15,
    lineHeight: 21,
    textAlign: "center",
  },
  frame: { width: 240, height: 240, borderRadius: 28, borderWidth: 3, borderColor: "#fff" },
  foot: { alignSelf: "center", width: "100%", maxWidth: 480, padding: 24 },
  refused: {
    flex: 1,
    width: "100%",
    maxWidth: 480,
    alignSelf: "center",
    justifyContent: "center",
    gap: 14,
    padding: 24,
  },
  words: { color: colors.text, fontSize: 17, lineHeight: 24 },
});
