/**
 * The pictures sent with a thread's opening or a message, as the omp app shows them (`pictures.ts`, the web's too); a tap
 * shows one full size.
 */
import type { AppClient } from "@omp-app/client";
import type { WorkThreadId } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Image, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { type PictureEntry, readPicture } from "../../ui/src/panels/workbench/pictures";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { useAsShown } from "./asShown";
import { colors } from "./theme";

export function EntryImages({
  client,
  thread,
  entry,
}: {
  client: AppClient;
  thread: WorkThreadId;
  entry: PictureEntry;
}) {
  const [full, setFull] = useState<string | null>(null);
  const shown = useAsShown(full !== null, full);
  const images = entry.images ?? [];
  return (
    <View style={styles.row} accessibilityLabel="Images">
      {images.map((image, index) => (
        <Picture
          key={image.name}
          client={client}
          thread={thread}
          entry={entry}
          index={index}
          label={`Image ${index + 1} of ${images.length}`}
          onOpen={setFull}
        />
      ))}
      <Modal
        visible={full !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setFull(null)}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close the image"
          style={styles.full}
          onPress={() => setFull(null)}
        >
          {shown === null ? null : (
            <Image source={{ uri: shown }} style={styles.fullImage} resizeMode="contain" />
          )}
        </Pressable>
      </Modal>
    </View>
  );
}

function Picture({
  client,
  thread,
  entry,
  index,
  label,
  onOpen,
}: {
  client: AppClient;
  thread: WorkThreadId;
  entry: PictureEntry;
  index: number;
  label: string;
  onOpen: (uri: string) => void;
}) {
  const [uri, setUri] = useState<string | null | undefined>(undefined);
  useWaitProbe(client, "workbench: a picture", uri === undefined, "workbench");
  useEffect(() => {
    let alive = true;
    readPicture(client, thread, entry, index).then(
      (read) => alive && setUri(`data:${read.mimeType};base64,${read.data}`),
      () => alive && setUri(null),
    );
    return () => {
      alive = false;
    };
  }, [client, thread, entry, index]);
  if (uri === undefined || uri === null)
    return (
      <View style={styles.placeholder}>
        <Text style={styles.muted}>{uri === undefined ? "Loading…" : "Not found"}</Text>
      </View>
    );
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={`Open ${label.toLowerCase()} full size`}
      onPress={() => onOpen(uri)}
    >
      <Image source={{ uri }} style={styles.image} accessibilityLabel={label} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
  image: { width: 128, height: 128, borderRadius: 10, backgroundColor: colors.surface },
  placeholder: {
    width: 128,
    height: 96,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
  },
  muted: { color: colors.muted, fontSize: 12 },
  full: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.92)",
    alignItems: "center",
    justifyContent: "center",
  },
  fullImage: { width: "100%", height: "100%" },
});
