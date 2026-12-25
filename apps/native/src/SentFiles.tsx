/** The files a person's message named (`withAttached`), under its words; with `onOpen` a tap opens one. */
import type { SentFile } from "@omp-app/contracts";
import { StyleSheet, Text } from "react-native";
import { colors } from "./theme";

export function SentFiles({
  files,
  onOpen,
}: {
  files: readonly SentFile[];
  onOpen?: ((name: string) => void) | undefined;
}) {
  return files.map(({ name, size }) => (
    <Text
      key={`${name}:${size}`}
      style={styles.file}
      numberOfLines={1}
      accessibilityRole={onOpen === undefined ? "text" : "button"}
      onPress={onOpen === undefined ? undefined : () => onOpen(name)}
    >
      📎 {name}
    </Text>
  ));
}

const styles = StyleSheet.create({ file: { color: colors.muted, fontSize: 14 } });
