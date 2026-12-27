/**
 * The files a person's message named (`withAttached`), under its words. A tap opens one, where the folder is known in which
 * its chat keeps them: in a chat by `SentPlace`, in a thread by `onOpen`.
 */
import { type FolderPath, type SentFile, WorkspaceRelativePath } from "@omp-app/contracts";
import { createContext, useContext } from "react";
import { Alert, StyleSheet, Text } from "react-native";
import { failureText } from "./fileTransfer";
import { colors } from "./theme";

type Open = (name: string) => void;

/** How a tap on a file of the messages in here opens it; undefined: they stand there only. */
export const SentPlace = createContext<Open | undefined>(undefined);

/** Opens a file by its name from `localFolder`, its chat's own; undefined where no server can say which that is. */
export const opensSent = (
  localFolder: (() => Promise<FolderPath>) | undefined,
  onOpenFile: (folder: FolderPath, path: WorkspaceRelativePath) => void,
): Open | undefined =>
  localFolder &&
  ((name) =>
    void localFolder().then(
      (folder) => onOpenFile(folder, WorkspaceRelativePath.parse(name)),
      (failure: unknown) => Alert.alert(`Could not open ${name}`, failureText(failure)),
    ));

export function SentFiles({
  files,
  onOpen,
}: {
  files: readonly SentFile[];
  onOpen?: Open | undefined;
}) {
  const here = useContext(SentPlace);
  const open = onOpen ?? here;
  return files.map(({ name, size }) => (
    <Text
      key={`${name}:${size}`}
      style={styles.file}
      numberOfLines={1}
      accessibilityRole={open === undefined ? "text" : "button"}
      onPress={open === undefined ? undefined : () => open(name)}
    >
      📎 {name}
    </Text>
  ));
}

const styles = StyleSheet.create({ file: { color: colors.muted, fontSize: 14 } });
