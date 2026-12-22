/**
 * The pictures sent with a thread's opening or a message, as the omp app shows them: each read once from the server and
 * kept for the app's life; a tap shows it full size.
 */
import type { AppClient } from "@omp-app/client";
import { type WorkThreadId, type WorkThreadImage, WorkThreadsPort } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Image, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { colors } from "./theme";

/** Every picture read, by `thread/name`: a picture of a thread never changes. */
const READ = new Map<string, Promise<string>>();

function uriOf(client: AppClient, thread: WorkThreadId, name: string): Promise<string> {
  const key = `${thread}/${name}`;
  let read = READ.get(key);
  if (read === undefined) {
    read = client
      .port(WorkThreadsPort)
      .image({ id: thread, name })
      .then((image) => `data:${image.mimeType};base64,${image.data}`);
    // A read that failed is tried again next time.
    read.catch(() => READ.delete(key));
    READ.set(key, read);
  }
  return read;
}

export function EntryImages({
  client,
  thread,
  images,
}: {
  client: AppClient;
  thread: WorkThreadId;
  images: readonly WorkThreadImage[];
}) {
  const [full, setFull] = useState<string | null>(null);
  return (
    <View style={styles.row} accessibilityLabel="Images">
      {images.map((image, index) => (
        <Picture
          key={image.name}
          client={client}
          thread={thread}
          name={image.name}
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
          {full === null ? null : (
            <Image source={{ uri: full }} style={styles.fullImage} resizeMode="contain" />
          )}
        </Pressable>
      </Modal>
    </View>
  );
}

function Picture({
  client,
  thread,
  name,
  label,
  onOpen,
}: {
  client: AppClient;
  thread: WorkThreadId;
  name: string;
  label: string;
  onOpen: (uri: string) => void;
}) {
  const [uri, setUri] = useState<string | null | undefined>(undefined);
  useWaitProbe(client, "workbench: a picture", uri === undefined, "workbench");
  useEffect(() => {
    let alive = true;
    uriOf(client, thread, name).then(
      (read) => alive && setUri(read),
      () => alive && setUri(null),
    );
    return () => {
      alive = false;
    };
  }, [client, thread, name]);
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
