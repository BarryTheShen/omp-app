/**
 * A file under its folder's list, in the side panel of a wide window (as the web app's Files panel): its name, a button
 * that opens it over the whole window, and a cross; then all its own screen has (`FileContent`). A drag of the grip over
 * it moves the line between the two.
 */
import type { AppClient } from "@omp-app/client";
import type { FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import { type ReactNode, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { baseName } from "../../ui/src/panels/files/names";
import { Icon, type IconName } from "./chrome";
import { askToClose, FileContent, type Unsaved } from "./FileScreen";
import { colors } from "./theme";

/** The file's part of the tab's height: at first, and the least and the most a drag leaves it. */
const FIRST = 0.6;
const LEAST = 0.2;
const MOST = 0.85;
/** How much one step of VoiceOver's moves the line. */
const STEP = 0.1;
/** Where the person left the line, while the app runs. */
let kept = FIRST;

const within = (share: number): number => {
  "worklet";
  return Math.max(LEAST, Math.min(MOST, share));
};

const keep = (share: number): void => {
  kept = share;
};

/** `list`, and `file` under it while one is open. */
export function FilesSplit({ list, file }: { list: ReactNode; file: ReactNode | null }) {
  const share = useSharedValue(kept);
  const from = useSharedValue(kept);
  const room = useSharedValue(0);
  const drag = useMemo(
    () =>
      Gesture.Pan()
        .maxPointers(1)
        .activeOffsetY([-4, 4])
        .onStart(() => {
          "worklet";
          from.value = share.value;
        })
        .onUpdate((event) => {
          "worklet";
          if (room.value > 0) share.value = within(from.value - event.translationY / room.value);
        })
        .onEnd(() => {
          "worklet";
          runOnJS(keep)(share.value);
        }),
    [from, room, share],
  );
  const above = useAnimatedStyle(() => ({ flex: 1 - share.value }));
  const below = useAnimatedStyle(() => ({ flex: share.value }));
  return (
    <View
      style={styles.fill}
      onLayout={(event) => {
        room.value = event.nativeEvent.layout.height;
      }}
    >
      <Animated.View style={file === null ? styles.fill : above}>{list}</Animated.View>
      {file === null ? null : (
        <Animated.View style={below}>
          <GestureDetector gesture={drag}>
            <View
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel="Height of the file"
              accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
              onAccessibilityAction={({ nativeEvent }) => {
                const by = nativeEvent.actionName === "increment" ? STEP : -STEP;
                share.value = within(share.value + by);
                keep(share.value);
              }}
              style={styles.line}
            >
              <View style={styles.grip} />
            </View>
          </GestureDetector>
          {file}
        </Animated.View>
      )}
    </View>
  );
}

export function FilePane({
  client,
  folder,
  path,
  onOpenFile,
  onWide,
  onClose,
}: {
  client: AppClient;
  folder: FolderPath;
  path: WorkspaceRelativePath;
  /** A link in a Markdown file: another file. */
  onOpenFile: (folder: FolderPath, path: WorkspaceRelativePath) => void;
  /** Over the whole window. */
  onWide: () => void;
  onClose: () => void;
}) {
  const name = baseName(path);
  const [unsaved, setUnsaved] = useState<Unsaved | null>(null);
  return (
    <View style={styles.fill}>
      <View style={styles.head}>
        <Text style={styles.name} numberOfLines={1} accessibilityRole="header">
          {unsaved === null ? name : `${name} · edited`}
        </Text>
        <HeadButton
          icon="arrow.up.left.and.arrow.down.right"
          label={`Open ${name} over the whole window`}
          onPress={onWide}
        />
        <HeadButton
          icon="xmark"
          label={`Close ${name}`}
          onPress={() => {
            if (unsaved === null) onClose();
            else
              askToClose(name, () => {
                unsaved.giveUp();
                onClose();
              });
          }}
        />
      </View>
      <FileContent
        client={client}
        folder={folder}
        path={path}
        onOpenFile={onOpenFile}
        onUnsaved={setUnsaved}
      />
    </View>
  );
}

function HeadButton({
  icon,
  label,
  onPress,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Icon name={icon} size={14} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  line: {
    height: 16,
    alignItems: "center",
    justifyContent: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  grip: { width: 40, height: 5, borderRadius: 2.5, backgroundColor: colors.muted, opacity: 0.6 },
  head: { flexDirection: "row", alignItems: "center", paddingLeft: 12, paddingRight: 4 },
  name: { flex: 1, color: colors.text, fontSize: 15, fontWeight: "600" },
  button: { width: 40, height: 36, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.5 },
});
