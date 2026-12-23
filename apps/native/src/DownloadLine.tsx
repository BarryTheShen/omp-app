import type { AppClient } from "@omp-app/client";
import type { FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { OpenedFile } from "../../ui/src/panels/files/openedFiles";
import { waitOnShow } from "../../ui/src/perf/waits";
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
 * time per screen; a new one stops the one before. `said` gets how it ended: null when the share sheet opened. `whole`:
 * the file as the phone has it already. How long it took is told as a wait, with the file's size.
 */
export function useDownloadToShare(client: AppClient, folder: FolderPath) {
  const [downloading, setDownloading] = useState<Downloading | null>(null);
  const running = useRef<AbortController | null>(null);
  const start = async (
    path: WorkspaceRelativePath,
    name: string,
    said: (text: string | null) => void,
    whole: OpenedFile | null = null,
  ): Promise<void> => {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    const wait = waitOnShow(client, "files: a download", "files");
    if (whole === null) setDownloading({ name, got: 0, size: 0 });
    try {
      await downloadToShare(
        client,
        serverOrigin(),
        folder,
        path,
        (got, size) => setDownloading({ name, got, size }),
        controller.signal,
        whole,
        wait.shown,
      );
      said(controller.signal.aborted ? `Download of ${name} cancelled` : null);
    } catch (failure) {
      said(
        controller.signal.aborted
          ? `Download of ${name} cancelled`
          : `Could not download ${name}: ${failureText(failure)}`,
      );
    } finally {
      wait.left();
      if (running.current === controller) {
        running.current = null;
        setDownloading(null);
      }
    }
  };
  const cancel = () => running.current?.abort();
  return { downloading, start, cancel };
}

/**
 * "Downloading name", then "40.0 MB of 120.0 MB (33 %)" and a bar, with Cancel, while a file comes to the phone. The
 * amounts have their own line, so a long name never cuts them off.
 */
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
  const amounts =
    percent === null ? "Starting…" : `${sizeText(got)} of ${sizeText(size)} (${percent} %)`;
  return (
    <View style={styles.row}>
      <View
        style={styles.body}
        accessible
        accessibilityLiveRegion="polite"
        accessibilityLabel={`Downloading ${name}: ${amounts}`}
      >
        <Text style={styles.text} numberOfLines={1}>
          Downloading {name}
        </Text>
        <Text style={styles.text} numberOfLines={1}>
          {amounts}
        </Text>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${percent ?? 0}%` }]} />
        </View>
      </View>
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
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  body: { flex: 1, gap: 2 },
  text: { color: colors.muted, fontSize: 13 },
  track: {
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.border,
    overflow: "hidden",
    marginTop: 2,
  },
  fill: { height: 3, backgroundColor: colors.accent },
  cancel: { color: colors.accent, fontSize: 13, fontWeight: "600" },
});
