/**
 * The camera, reading a code that another screen shows, and the request for the code of a paired device (Settings → App →
 * Devices → Pair a new device). Not every app file has the camera and the hashing: `scanning.ts` loads this one.
 */
import { SCANNER_BYTES, type ScanLink } from "@omp-app/contracts";
import { CameraView, useCameraPermissions } from "expo-camera";
import { getRandomBytes } from "expo-crypto";
import { useEffect, useRef, useState } from "react";
import { Linking, Settings, StyleSheet, Text, View } from "react-native";
import { PairButton } from "./PairButton";
import { askWithScan } from "./pairing";
import { sha256 } from "./sha256";
import { colors } from "./theme";

/** The same for every try: one whose answer was lost would else count as a second device. */
const own = getRandomBytes(SCANNER_BYTES);

/** Asks the screen that shows the scanned code to allow this device. */
export const askScreen = (link: ScanLink, name: string) => askWithScan(link, name, own, sha256);

export function ScanScreen<Code>({
  read,
  hint,
  different,
  refused,
  onScanned,
  onCancel,
}: {
  /** What a scanned text says; null for a code of something else. */
  read: (text: string) => Code | null;
  /** Where the code to scan is shown. */
  hint: string;
  /** Said in its place once a code of something else was read. */
  different: string;
  /** Said when the app may not use the camera. */
  refused: string;
  onScanned: (code: Code) => void;
  onCancel: () => void;
}) {
  const [permission, ask] = useCameraPermissions();
  /** A code was read that is not one to scan here. */
  const [other, setOther] = useState(false);
  const done = useRef(false);

  const take = (text: string): void => {
    if (done.current) return;
    const code = read(text);
    setOther(code === null);
    if (code === null) return;
    done.current = true;
    onScanned(code);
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
        <Text style={styles.words}>{refused}</Text>
        <PairButton label="Open iOS settings" onPress={() => void Linking.openSettings()} />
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
        <Text style={styles.hint}>{other ? different : hint}</Text>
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
