/**
 * A picture of the chat's folder that a reply, a thread or a note shows on a line of its own (`![…](docs/look.png)`),
 * at the text's width; a tap opens it as any file, where it can be seen large and shared. One the phone has (`pictures`)
 * shows at once, at its size; another holds a box with its words until it is there. One that did not come says why, and
 * a tap tries again; one outside the chat's folder is a link that says so.
 */
import { AppFailure } from "@omp-app/contracts";
import { useLayoutState } from "@shopify/flash-list";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewInstance,
} from "react-native";
import { useWaitProbe } from "../../ui/src/perf/waits";
import type { TextPicture } from "../../ui/src/vendor/collab-web/components/transcript/pictureText";
import { Icon } from "./chrome";
import { serverOrigin } from "./connection";
import { useHoldBelow } from "./FigureView";
import { failureText } from "./fileTransfer";
import { type NamedFile, useFollowLink, useNamedFile } from "./links";
import { useRowsWidth } from "./panePlace";
import { NotShown, type Picture, pictureKept, pictureNow } from "./pictures";
import { colors } from "./theme";

/** The most of the screen's height a picture takes among the text. */
const TALLEST = 400;
/** The room held for a picture not seen before. */
const ROOM = 200;

/** A picture's box: the text's width, never larger than the picture itself, never taller than `TALLEST`. */
function boxOf({ width, height }: Picture, room: number): { width: number; height: number } {
  const scale = Math.min(1, room / width, TALLEST / height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export function PictureView({ href, alt }: TextPicture) {
  const file = useNamedFile(href);
  const follow = useFollowLink();
  if (file === null)
    return (
      <Text style={styles.link} accessibilityRole="link" onPress={() => follow(href)}>
        {alt === "" ? "Image" : `Image: ${alt}`}
      </Text>
    );
  return <FolderPicture file={file} alt={alt} onOpen={() => follow(href)} />;
}

function FolderPicture({
  file: { client, folder, path },
  alt,
  onOpen,
}: {
  file: NamedFile;
  alt: string;
  onOpen: () => void;
}) {
  const room = Math.max(200, useRowsWidth() - 32);
  const place = useRef<ViewInstance>(null);
  const holdBelow = useHoldBelow(place);
  // The list lays out again in the same frame.
  const [picture, setPicture] = useLayoutState<Picture | null>(() =>
    pictureKept(serverOrigin(), folder, path),
  );
  /** Why it is not here; `opens`: a tap opens the file, whose page says more, rather than asking again. */
  const [failed, setFailed] = useState<{ readonly why: string; readonly opens: boolean } | null>(
    null,
  );
  const [tries, setTries] = useState(0);
  const shown = useRef(picture);
  useWaitProbe(client, "text: a picture", picture === null && failed === null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a tap on a failed one (`tries`) asks again
  useEffect(() => {
    let alive = true;
    pictureNow(client, serverOrigin(), folder, path).then(
      (now) => {
        if (!alive || now.uri === shown.current?.uri) return;
        const before = shown.current === null ? ROOM : boxOf(shown.current, room).height;
        holdBelow(boxOf(now, room).height - before);
        shown.current = now;
        setPicture(now);
      },
      (failure: unknown) => {
        // One shown before stays: it is asked about again the next time.
        if (alive && shown.current === null)
          setFailed({
            why: failureText(failure),
            opens: failure instanceof AppFailure || failure instanceof NotShown,
          });
      },
    );
    return () => {
      alive = false;
    };
  }, [client, folder, path, tries]);

  const name = alt === "" ? (path.split("/").at(-1) ?? path) : alt;
  if (picture !== null)
    return (
      <View ref={place} style={styles.place}>
        <Pressable
          accessibilityRole="imagebutton"
          accessibilityLabel={name}
          onPress={onOpen}
          style={({ pressed }) => pressed && styles.pressed}
        >
          <Image
            source={{ uri: picture.uri }}
            style={[styles.picture, boxOf(picture, room)]}
            resizeMode="contain"
          />
        </Pressable>
      </View>
    );
  return (
    <View ref={place} style={styles.place}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={failed === null ? `${name}, loading` : `${name}: ${failed.why}`}
        onPress={() => {
          if (failed === null || failed.opens) onOpen();
          else {
            setFailed(null);
            setTries((count) => count + 1);
          }
        }}
        style={({ pressed }) => [styles.box, { width: room }, pressed && styles.pressed]}
      >
        {failed === null ? (
          <ActivityIndicator color={colors.muted} />
        ) : (
          <Icon name="photo" size={22} color={colors.muted} />
        )}
        <Text style={styles.name} numberOfLines={2}>
          {name}
        </Text>
        {failed === null ? null : (
          <Text style={styles.why} numberOfLines={3}>
            {failed.opens ? failed.why : `${failed.why} Tap to try again.`}
          </Text>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  place: { marginVertical: 6 },
  picture: { borderRadius: 10, backgroundColor: colors.surface },
  box: {
    height: ROOM,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  name: { color: colors.muted, fontSize: 14, textAlign: "center" },
  why: { color: colors.muted, fontSize: 12, textAlign: "center" },
  link: { color: colors.accent, fontSize: 15, marginVertical: 6 },
  pressed: { opacity: 0.6 },
});
