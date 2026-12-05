import type { AppClient } from "@omp-app/client";
import type { FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { sizeText } from "./attachments";
import { serverOrigin } from "./connection";
import { downloadToShare, failureText } from "./fileTransfer";
import { colors } from "./theme";

/** A file on its way to the phone for the share sheet: its bytes so far, of its size (0 until known). */
export interface Downloading {
  readonly name: string;
  readonly got: number;
  readonly size: number;
}

/**
 * Share of a file of the chat's folder (`downloadToShare`): what is downloading now, a start, and Cancel. One at a
 * time per screen; a new one stops the one before. `said` gets how it ended: null when the share sheet opened.
 */
export function useDownloadToShare(client: AppClient, folder: FolderPath) {
  const [downloading, setDownloading] = useState<Downloading | null>(null);
  const running = useRef<AbortController | null>(null);
  const start = async (
    path: WorkspaceRelativePath,
    name: string,
    said: (text: string | null) => void,
  ): Promise<void> => {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    setDownloading({ name, got: 0, size: 0 });
    try {
      await downloadToShare(
        client,
        serverOrigin(),
        folder,
        path,
        (got, size) => setDownloading({ name, got, size }),
        controller.signal,
      );
      said(controller.signal.aborted ? `Download of ${name} cancelled` : null);
    } catch (failure) {
      said(
        controller.signal.aborted
          ? `Download of ${name} cancelled`
          : `Could not download ${name}: ${failureText(failure)}`,
      );
    } finally {
      if (running.current === controller) {
        running.current = null;
        setDownloading(null);
      }
    }
  };
  const cancel = () => running.current?.abort();
  return { downloading, start, cancel };
}

/** "Downloading name: 40.0 MB of 120.0 MB (33 %)" with Cancel, while a file comes to the phone. */
export function DownloadLine({
  downloading,
  onCancel,
}: {
  downloading: Downloading | null;
  onCancel: () => void;
}) {
  if (downloading === null) return null;
  const { name, got, size } = downloading;
  const percent = size === 0 ? null : Math.round((100 * got) / size);
  return (
    <View style={styles.row} accessibilityLiveRegion="polite">
      <Text style={styles.text} numberOfLines={1}>
        Downloading {name}
        {percent === null ? "…" : `: ${sizeText(got)} of ${sizeText(size)} (${percent} %)`}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Cancel downloading ${name}`}
        onPress={onCancel}
        hitSlop={8}
      >
        <Text style={styles.cancel}>Cancel</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12, paddingVertical: 4 },
  text: { flex: 1, color: colors.muted, fontSize: 13 },
  cancel: { color: colors.accent, fontSize: 13, fontWeight: "600" },
});
