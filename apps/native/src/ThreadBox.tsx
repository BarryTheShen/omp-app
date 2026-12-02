/**
 * Workbench's box, as the web app's `WorkbenchBox`: words and pictures (from the photo library, at most 8, 10 MB in
 * all), sent together; the pictures go as they are (base64), as the server keeps them beside the thread. Used for a
 * thread's reply and for the list's "Message the Workbench" (which opens a thread).
 */
import type { WorkThreadImageUpload } from "@omp-app/contracts";
import { useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { type PickedImage, pickImages } from "./attachments";
import { Icon } from "./chrome";
import { colors } from "./theme";

/** As the server takes them: at most 8 pictures, 10 MB in all. */
const MOST_IMAGES = 8;
const MOST_BYTES = 10 * 1024 * 1024;
const TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);
/** The bytes a base64 text holds. */
const bytesOf = (data: string): number => Math.floor((data.length * 3) / 4);

export function ThreadBox({
  label,
  placeholder,
  sendLabel,
  hint,
  onSend,
  testID,
}: {
  label: string;
  placeholder: string;
  sendLabel: string;
  /** A line under the box: who gets it. */
  hint: string;
  /** Sends the words and pictures; the box empties once it resolves. */
  onSend: (text: string, images: WorkThreadImageUpload[]) => Promise<void>;
  /** The box's test id, for the simulator checks. */
  testID?: string;
}) {
  const [text, setText] = useState("");
  const [pictures, setPictures] = useState<readonly PickedImage[]>([]);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const empty = text.trim() === "" && pictures.length === 0;

  const add = () => {
    setProblem(null);
    pickImages("library").then(
      (picked) => {
        const taken = [...pictures];
        for (const one of picked) {
          const bytes = taken.reduce((sum, each) => sum + bytesOf(each.image.data), 0);
          if (
            taken.length >= MOST_IMAGES ||
            !TYPES.has(one.image.mimeType) ||
            bytes + bytesOf(one.image.data) > MOST_BYTES
          ) {
            setProblem(
              "Not added: PNG, JPEG, GIF or WebP, at most 8 pictures and 10 MB a message.",
            );
            continue;
          }
          taken.push(one);
        }
        setPictures(taken);
      },
      (failure: unknown) => setProblem(say(failure)),
    );
  };

  const send = () => {
    if (empty || sending) return;
    setSending(true);
    setProblem(null);
    const words = text;
    const images = pictures.map((one) => ({
      data: one.image.data,
      mimeType: one.image.mimeType as WorkThreadImageUpload["mimeType"],
    }));
    onSend(words, images)
      .then(
        () => {
          // Only what was sent leaves the box.
          setText((now) => (now === words ? "" : now));
          setPictures([]);
        },
        (failure: unknown) => setProblem(`Not sent: ${say(failure)}`),
      )
      .finally(() => setSending(false));
  };

  return (
    <View style={styles.wrap}>
      {pictures.length === 0 ? null : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
        >
          {pictures.map((one, index) => (
            <View key={one.uri} style={styles.chip}>
              <Image
                source={{ uri: one.uri }}
                style={styles.thumb}
                accessibilityLabel={`Image ${index + 1}`}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove image ${index + 1}`}
                onPress={() => setPictures(pictures.filter((each) => each !== one))}
                hitSlop={8}
                style={styles.remove}
              >
                <Icon name="xmark" size={9} color={colors.background} />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      )}
      <View style={styles.box}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          multiline
          accessibilityLabel={label}
          testID={testID}
        />
        <View style={styles.bar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add images"
            onPress={add}
            hitSlop={8}
            style={styles.add}
          >
            <Icon name="photo" size={16} color={colors.muted} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={sendLabel}
            disabled={empty || sending}
            onPress={send}
            hitSlop={8}
            style={[styles.send, (empty || sending) && styles.off]}
          >
            <Icon name="arrow.up" size={15} color={colors.onAccent} />
          </Pressable>
        </View>
      </View>
      <Text style={problem === null ? styles.hint : styles.problem}>
        {problem ?? (sending ? "Sending…" : hint)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 10, paddingTop: 6, paddingBottom: 4, gap: 4 },
  chips: { gap: 8, paddingHorizontal: 4 },
  chip: { width: 56, height: 56 },
  thumb: { width: 56, height: 56, borderRadius: 10 },
  remove: {
    position: "absolute",
    top: -4,
    right: -4,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.text,
  },
  // The chat box's layout: the field full width, its buttons on a bar under it. A multi-line field squeezed in a row
  // between buttons kept its grown height on iOS after a send cleared it (test iPhone, 2026-12-02).
  box: {
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 6,
    borderRadius: 20,
    backgroundColor: colors.surface,
  },
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  add: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
  input: {
    maxHeight: 140,
    color: colors.text,
    fontSize: 16,
    paddingTop: 6,
    paddingBottom: 6,
  },
  send: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accent,
  },
  off: { opacity: 0.35 },
  hint: { color: colors.muted, fontSize: 12, paddingHorizontal: 8 },
  problem: { color: colors.danger, fontSize: 12, paddingHorizontal: 8 },
});
