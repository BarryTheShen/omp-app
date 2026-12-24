/**
 * Workbench's box, as the web app's `WorkbenchBox`: words and pictures (from the photo library, at most 8, 10 MB in
 * all), sent together; each picture is named in the text at the caret by its marker (`[Image #N, WxH]`), as the web's
 * box does: deleting the marker leaves the picture out, the others go numbered 1..K again. The pictures go as they are
 * (base64), as the server keeps them beside the thread. Used for a thread's reply and for the list's "Message the
 * Workbench" (which opens a thread). What is typed is kept as the web's box keeps it (`useKeptText`, under the same
 * key), so it survives leaving the screen or the app and shows on the web too. With `chat` (the chat the box's thread
 * goes to, while its screen is open), `@` opens the chat box's menu of its files and omp's extensions' rows; a link's
 * label goes out as its link.
 */
import type { AppClient } from "@omp-app/client";
import type { WorkDraftKey, WorkThreadImageUpload } from "@omp-app/contracts";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputInstance,
  View,
} from "react-native";
import Animated, { type SharedValue } from "react-native-reanimated";
import { compactImageMarkers, renumberImageMarkers } from "../../ui/src/chat/imageMarkers";
import { expandMentions, shortenMentions } from "../../ui/src/chat/mentionLabels";
import { changeKept, useKeptPictures, useKeptText } from "../../ui/src/panels/workbench/kept";
import { markersFor, type PickedImage, pickImages } from "./attachments";
import { BoxMenuPanel } from "./BoxMenuPanel";
import { useBoxJumps } from "./boxJumps";
import { BoxMarks } from "./boxMarks";
import { chooseRow, type MenuRow } from "./boxMenu";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
import { spokenAt } from "./spoken";
import { colors } from "./theme";
import { useBoxMenu } from "./useBoxMenu";
import {
  MicButton,
  RecordingElsewhere,
  RecordingKeys,
  RecordingLine,
  useRecordingHere,
} from "./VoiceControls";
import { keptEdit, snappedSelection } from "./wholePointers";

/** As the server takes them: at most 8 pictures, 10 MB in all. */
const MOST_IMAGES = 8;
const MOST_BYTES = 10 * 1024 * 1024;
const TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/** How soon after a send a change to the field is the keyboard's own autocorrection on its way down (`emptiedAt`). */
const KEYBOARD_COMMIT_MS = 500;

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);
/** The bytes a base64 text holds. */
const bytesOf = (data: string): number => Math.floor((data.length * 3) / 4);

export function ThreadBox({
  client,
  box,
  under,
  place,
  label,
  placeholder,
  sendLabel,
  kept,
  onSend,
  chat = null,
  testID,
}: {
  /** For the box's jump reports (`boxJumps.ts`). */
  client: AppClient;
  /** Which box it is, in those reports. */
  box: "workbench" | "thread";
  /** The room taken under it (`useKeyboardRoom`), for the same. */
  under: SharedValue<number>;
  /** What it writes to, for other boxes while this one records: the thread's title, or Workbench. */
  place: string;
  label: string;
  placeholder: string;
  sendLabel: string;
  /** Where its text is kept: `compose:<chat>` for the Workbench's box, `reply:<thread>` for a thread's. */
  kept: WorkDraftKey;
  /**
   * Sends the words and pictures; the box is empty meanwhile, and gets them back when it fails. What it answers with is
   * done only if nothing else was typed, sent or opened since.
   */
  onSend: (text: string, images: WorkThreadImageUpload[]) => Promise<(() => void) | undefined>;
  /** The chat whose files and extensions `@` offers; none: no menu. */
  chat?: NativeChat | null;
  /** The box's test id, for the simulator checks. */
  testID?: string;
}) {
  // `taken`: what each mention's label in the box stands for (`mentionLabels.ts`), the link the text goes out with.
  const [text, setText, giveBack, taken] = useKeptText(client, kept);
  const field = useRef<TextInputInstance>(null);
  // How far the field's text has scrolled, for the chips behind it (`BoxMarks`).
  const [fieldScroll, setFieldScroll] = useState(0);
  // Where the caret is, for a picture's marker; where an added marker puts it, held for one change.
  const [caret, setCaret] = useState(0);
  const [placeCaret, setPlaceCaret] = useState<{ start: number; end: number } | null>(null);
  // The box as it is now, for a recording's words, which come back seconds after it was started.
  const textNow = useRef(text);
  textNow.current = text;
  const caretNow = useRef(caret);
  caretNow.current = caret;
  const [pictures, setPictures] = useKeptPictures<PickedImage>(kept);
  const picturesNow = useRef(pictures);
  picturesNow.current = pictures;
  /** The sends under way: the box is yours again meanwhile, for the next message too. */
  const underWay = useRef(0);
  const [sending, setSending] = useState(0);
  const countSends = (by: 1 | -1) => {
    underWay.current += by;
    setSending(underWay.current);
  };
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const [problem, setProblem] = useState<string | null>(null);
  const empty = text.trim() === "" && pictures.length === 0;
  const menu = useBoxMenu(chat, text, caret, taken, true);
  // Where the box moves by itself, reported to the server (`boxJumps.ts`), with what was done on it just before.
  const jumps = useBoxJumps(client, box, under);
  const menuOpen = menu.trigger !== null;
  useEffect(() => {
    if (menuOpen) jumps.tag("menu");
  }, [menuOpen, jumps]);
  const choose = (row: MenuRow) => {
    if (menu.trigger === null) return;
    const chosen = chooseRow(text, menu.trigger, row);
    const next = shortenMentions(chosen.text, chosen.caret, taken);
    setText(next.text);
    setCaret(next.caret);
    setPlaceCaret({ start: next.caret, end: next.caret });
  };
  // Pointers stay one piece (`wholePointers.ts`), as in the chat's box.
  const latestText = useRef(text);
  latestText.current = text;
  const lastCaret = useRef<number | null>(null);
  /**
   * When the last send emptied the box: dropping the keyboard on a send makes iOS apply its pending autocorrection to
   * the field ("doen" became "down" after "snaps doen" went out), which puts the sent text back into it (2026-12-10). A
   * change within `KEYBOARD_COMMIT_MS` of the send, with the keyboard down, is that commit, not the reader typing: the
   * box stays empty.
   */
  const emptiedAt = useRef(0);

  const add = () => {
    setProblem(null);
    pickImages("library").then(
      (picked) => {
        const before = picturesNow.current;
        const taken = [...before];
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
        setPictures(() => taken);
        const added = taken.slice(before.length);
        if (added.length === 0) return;
        // The box as it is once they are picked: a send may have emptied it meanwhile.
        const now = textNow.current;
        const at = Math.min(caretNow.current, now.length);
        const inserted = markersFor(now.slice(0, at), before.length + 1, added);
        setText(now.slice(0, at) + inserted + now.slice(at));
        setCaret(at + inserted.length);
        setPlaceCaret({ start: at + inserted.length, end: at + inserted.length });
      },
      (failure: unknown) => setProblem(say(failure)),
    );
  };

  /** Takes a picture out, with its marker; the later ones move up a number. */
  const remove = (place: number) => {
    setPictures((now) => now.filter((_, index) => index !== place));
    const gone = place + 1;
    setText(renumberImageMarkers(text, (n) => (n === gone ? null : n > gone ? n - 1 : n)));
  };

  const send = (submittedText = text) => {
    if (submittedText.trim() === "" && pictures.length === 0) return;
    countSends(1);
    setProblem(null);
    jumps.tag("send");
    // A phone's keyboard goes down on a send, as the web's box does: a box left focused got the keyboard back when the
    // reader swiped back to it from the thread it opened, and the thread jumped up for it mid-swipe.
    field.current?.blur();
    const typed = submittedText;
    const held = pictures;
    // What is sent leaves the box at once, as the chat's box does; one that fails comes back in front of what was typed
    // since.
    emptiedAt.current = Date.now();
    latestText.current = "";
    setText("");
    setPictures(() => []);
    const compacted = compactImageMarkers(typed, pictures.length);
    const words = expandMentions(compacted.text, taken);
    const images = compacted.keep.flatMap((place) => {
      const one = pictures[place];
      return one === undefined
        ? []
        : [
            {
              data: one.image.data,
              mimeType: one.image.mimeType as WorkThreadImageUpload["mimeType"],
            },
          ];
    });
    onSend(words, images)
      .then(
        (then) => {
          // Seconds after the send, on a slow link, the thread it opened took the box away from under the next message
          // being typed (Dec 22): only when nothing else was done since.
          const free = textNow.current.trim() === "" && picturesNow.current.length === 0;
          if (here.current && underWay.current === 1 && free) then?.();
        },
        (failure: unknown) => {
          giveBack(typed, held.length);
          setPictures((now) => [...held, ...now]);
          setProblem(`Not sent: ${say(failure)}`);
        },
      )
      .finally(() => countSends(-1));
  };

  // What voice input heard, at the caret; Send now sends it at once, through this render's `send` (the recording keeps
  // the handler it started with).
  const keptNow = useRef(kept);
  keptNow.current = kept;
  const placeNow = useRef(place);
  placeNow.current = place;
  const [voiceOwner] = useState(() => ({
    key: () => keptNow.current,
    get title() {
      return placeNow.current;
    },
  }));
  const recording = useRecordingHere(client, voiceOwner);
  // The text field's height, which the recording's words take while it records.
  const [fieldHeight, setFieldHeight] = useState(33);
  const sendLatest = useRef(send);
  sendLatest.current = send;
  const spoken = (words: string, andSend: boolean) => {
    // Written out once this box is gone: after what is kept of it.
    if (!here.current) {
      void changeKept(client, keptNow.current, (held) => spokenAt(held, held.length, words).text);
      if (andSend)
        Alert.alert(
          "Not sent",
          `You left ${placeNow.current} before the recording was written out. Its words are in the box there.`,
        );
      return;
    }
    const next = spokenAt(textNow.current, caretNow.current, words);
    setText(next.text);
    setCaret(next.caret);
    setPlaceCaret({ start: next.caret, end: next.caret });
    if (andSend) sendLatest.current(next.text);
  };

  return (
    <View style={styles.wrap}>
      {menu.trigger === null ? null : (
        <BoxMenuPanel
          trigger={menu.trigger}
          rows={menu.rows}
          loading={menu.loading}
          onChoose={choose}
          onDismiss={menu.dismiss}
        />
      )}
      <RecordingElsewhere client={client} owner={voiceOwner} />
      {pictures.length === 0 ? null : (
        <ScrollView
          automaticallyAdjustsScrollIndicatorInsets={false}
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
                onPress={() => remove(index)}
                hitSlop={8}
                style={styles.remove}
              >
                <Icon name="xmark" size={9} color={colors.background} />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      )}
      <Animated.View ref={jumps.ref} onLayout={jumps.onLayout} style={styles.box}>
        {/* While it records the box keeps its shape: the words heard where the text was, the recording's keys in its
            row, so the box does not move. */}
        {recording ? (
          <>
            <View style={[styles.heard, { height: fieldHeight }]}>
              <RecordingLine client={client} owner={voiceOwner} textStyle={styles.input} />
            </View>
            <View style={styles.bar}>
              <RecordingKeys
                client={client}
                owner={voiceOwner}
                onText={spoken}
                keyStyle={styles.key}
              />
            </View>
          </>
        ) : (
          <>
            <View onLayout={({ nativeEvent }) => setFieldHeight(nativeEvent.layout.height)}>
              <BoxMarks
                text={text}
                known={taken.keys()}
                textStyle={styles.input}
                offset={fieldScroll}
              />
              <TextInput
                ref={field}
                // Empty, one line high: left to iOS, a multi-line field can keep a grown height after its text is gone (an
                // empty reply box four lines tall, 2026-12-03); with text, it grows with it as before.
                style={[styles.input, text === "" && styles.inputEmpty]}
                value={text}
                onScroll={({ nativeEvent }) => setFieldScroll(nativeEvent.contentOffset.y)}
                onChangeText={(next) => {
                  if (
                    latestText.current === "" &&
                    Date.now() - emptiedAt.current < KEYBOARD_COMMIT_MS
                  )
                    return;
                  const kept = keptEdit(latestText.current, next, taken.keys());
                  if (kept === null) {
                    latestText.current = next;
                    setText(next);
                    return;
                  }
                  latestText.current = kept.text;
                  setText(kept.text);
                  setCaret(kept.caret);
                  setPlaceCaret({ start: kept.caret, end: kept.caret });
                }}
                selection={placeCaret ?? undefined}
                onSelectionChange={({ nativeEvent }) => {
                  const { start, end } = nativeEvent.selection;
                  const snapped = snappedSelection(
                    start,
                    end,
                    latestText.current,
                    taken.keys(),
                    lastCaret.current,
                  );
                  lastCaret.current = snapped.end;
                  setCaret(snapped.end);
                  if (snapped.start !== start || snapped.end !== end) setPlaceCaret(snapped);
                  else if (placeCaret !== null) setPlaceCaret(null);
                }}
                placeholder={sending === 0 ? placeholder : "Sending… you can type the next one"}
                placeholderTextColor={colors.muted}
                multiline
                accessibilityLabel={label}
                testID={testID}
              />
            </View>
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
              <View style={styles.right}>
                <MicButton
                  client={client}
                  owner={voiceOwner}
                  onStart={() => {
                    jumps.tag("voice");
                    field.current?.blur();
                  }}
                  onText={spoken}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={sendLabel}
                  disabled={empty}
                  onPress={() => send()}
                  hitSlop={8}
                  style={[styles.send, empty && styles.off]}
                >
                  <Icon name="arrow.up" size={15} color={colors.onAccent} />
                </Pressable>
              </View>
            </View>
          </>
        )}
      </Animated.View>
      {/* Nothing under the box but a send that failed. */}
      {problem !== null ? <Text style={styles.problem}>{problem}</Text> : null}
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
  right: { flexDirection: "row", alignItems: "center", gap: 6 },
  add: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
  input: {
    maxHeight: 140,
    color: colors.text,
    fontSize: 16,
    paddingTop: 6,
    paddingBottom: 6,
  },
  inputEmpty: { height: 33 },
  send: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accent,
  },
  off: { opacity: 0.35 },
  heard: { justifyContent: "center", overflow: "hidden" },
  key: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  problem: { color: colors.danger, fontSize: 12, paddingHorizontal: 8 },
});
