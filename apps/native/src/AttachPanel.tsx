/**
 * What ＋ opens, as Notion's attach does: a panel in the
 * keyboard's place under the box, not a sheet over the chat. First a row that scrolls sideways: the camera, then the
 * newest photos, each with a circle; a tap attaches the photo at once (its number shows in the circle) and a second
 * tap takes it off again. Under it, rows with an icon, a name and what they do: Photos (the iOS picker, for any photo),
 * Files where the message has a chat's folder to put them in, a secret, Recent recordings while voice input is on, and in
 * a chat's box this chat's settings.
 *
 * omp is asked once to see the photo library; with limited access the row holds the photos chosen for omp and ends
 * with Choose more, and refused it offers Settings. The photos stay available through the Photos row either way.
 */
import { Image } from "expo-image";
import * as MediaLibrary from "expo-media-library/legacy";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { type PickedImage, shrunk } from "./attachments";
import { Icon, type IconName } from "./chrome";
import { SidewaysScroll } from "./sideSwipeScroll";
import { colors } from "./theme";

/** Photos read per page of the row. */
const PAGE = 30;
/** A tile's side: Notion's (about 92 pt on a 390 pt screen). */
const TILE = 92;
/** At most this many photos go with one message from the row (a phone's bytes, as the grid had). */
const MOST = 10;

type Access = "asking" | "all" | "limited" | "refused";

type Tile =
  | { readonly kind: "camera" }
  | { readonly kind: "photo"; readonly asset: MediaLibrary.Asset }
  | { readonly kind: "more" }
  | { readonly kind: "allow" }
  | { readonly kind: "waiting" };

function accessOf(response: MediaLibrary.PermissionResponse): Access {
  if (!response.granted) return "refused";
  return response.accessPrivileges === "limited" ? "limited" : "all";
}

export function AttachPanel({
  attachedKeys,
  onPhoto,
  onRemove,
  onCamera,
  onLibrary,
  files,
  onSecret,
  onRecent,
  settings,
}: {
  /** The keys of what is in the box now: a photo taken off there is no longer chosen here. */
  attachedKeys: ReadonlySet<string>;
  /** A photo from the row, ready for the model, into the box; returns its key there. */
  onPhoto: (picture: PickedImage) => string | null;
  onRemove: (key: string) => void;
  onCamera: () => void;
  onLibrary: () => void;
  /** Files, and where they go; absent when the box has no folder for them. */
  files?: { readonly detail: string; readonly onPick: () => void };
  /** A secret; absent where nothing would put its value back. */
  onSecret?: () => void;
  /** Recent recordings; absent while voice input is off. */
  onRecent?: () => void;
  /** The chat's settings, and which it has; absent in a box that is not a chat's. */
  settings?: { readonly detail: string; readonly onOpen: () => void };
}) {
  const [access, setAccess] = useState<Access>("asking");
  /** The photos read so far; null until the first of them are there. */
  const [assets, setAssets] = useState<readonly MediaLibrary.Asset[] | null>(null);
  /** The photos chosen from the row, in order: their asset and their key in the box. */
  const [chosen, setChosen] = useState<readonly { readonly id: string; readonly key: string }[]>(
    [],
  );
  const [adding, setAdding] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const after = useRef<string | undefined>(undefined);
  const more = useRef(true);
  const loading = useRef(false);

  const loadPage = useCallback(async (fresh: boolean) => {
    if (loading.current || (!fresh && !more.current)) return;
    loading.current = true;
    try {
      const page = await MediaLibrary.getAssetsAsync({
        first: PAGE,
        after: fresh ? undefined : after.current,
        mediaType: MediaLibrary.MediaType.photo,
        sortBy: [[MediaLibrary.SortBy.creationTime, false]],
      });
      after.current = page.endCursor;
      more.current = page.hasNextPage;
      setAssets((current) => (fresh ? page.assets : [...(current ?? []), ...page.assets]));
    } catch (error) {
      setAssets((current) => current ?? []);
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      loading.current = false;
    }
  }, []);

  // Each opening: what omp may see now (Settings may have changed it), asked once while iOS has not been asked yet.
  useEffect(() => {
    let live = true;
    void (async () => {
      let response = await MediaLibrary.getPermissionsAsync(false, ["photo"]);
      if (!response.granted && response.canAskAgain)
        response = await MediaLibrary.requestPermissionsAsync(false, ["photo"]);
      if (!live) return;
      const now = accessOf(response);
      setAccess(now);
      if (now !== "refused") void loadPage(true);
    })();
    return () => {
      live = false;
    };
  }, [loadPage]);

  // Limited access: the photos chosen for omp change in the iOS sheet; the row follows.
  useEffect(() => {
    if (access !== "limited") return;
    const subscription = MediaLibrary.addListener(() => void loadPage(true));
    return () => subscription.remove();
  }, [access, loadPage]);

  // A photo taken off in the box is no longer chosen here.
  const live = chosen.filter((each) => attachedKeys.has(each.key));

  async function toggle(asset: MediaLibrary.Asset) {
    const was = live.find((each) => each.id === asset.id);
    if (was !== undefined) {
      onRemove(was.key);
      setChosen(live.filter((each) => each.id !== asset.id));
      return;
    }
    if (live.length >= MOST || adding !== null) return;
    setAdding(asset.id);
    setProblem(null);
    try {
      // The file itself (from iCloud when the phone keeps only a preview), then shrunk for the model.
      const info = await MediaLibrary.getAssetInfoAsync(asset, { shouldDownloadFromNetwork: true });
      const picture = await shrunk(info.localUri ?? info.uri, asset.width, asset.height);
      const key = picture === null ? null : onPhoto(picture);
      if (key !== null)
        setChosen((current) => [
          ...current.filter((each) => attachedKeys.has(each.key)),
          { id: asset.id, key },
        ]);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setAdding(null);
    }
  }

  const tiles: Tile[] = [
    { kind: "camera" },
    ...(access === "refused"
      ? [{ kind: "allow" as const }]
      : (assets?.map((asset) => ({ kind: "photo" as const, asset })) ?? [
          { kind: "waiting" as const },
        ])),
    ...(access === "limited" ? [{ kind: "more" as const }] : []),
  ];

  return (
    <View style={styles.panel}>
      <View style={styles.grabber} />
      <FlatList
        horizontal
        renderScrollComponent={(props) => <SidewaysScroll {...props} />}
        data={tiles}
        style={styles.strip}
        contentContainerStyle={styles.stripInner}
        showsHorizontalScrollIndicator={false}
        keyExtractor={(tile) => (tile.kind === "photo" ? tile.asset.id : tile.kind)}
        onEndReached={() => void loadPage(false)}
        onEndReachedThreshold={1.5}
        renderItem={({ item }) => {
          if (item.kind === "camera")
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Take a photo"
                onPress={onCamera}
                style={({ pressed }) => [styles.tile, styles.plain, pressed && styles.pressed]}
              >
                <Icon name="camera" size={26} color={colors.text} />
              </Pressable>
            );
          if (item.kind === "waiting")
            return (
              <View style={[styles.tile, styles.plain]}>
                <ActivityIndicator color={colors.muted} />
              </View>
            );
          if (item.kind === "allow")
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Allow photos in Settings"
                onPress={() => void Linking.openSettings()}
                style={({ pressed }) => [styles.tile, styles.plain, pressed && styles.pressed]}
              >
                <Icon name="photo.on.rectangle" size={22} color={colors.muted} />
                <Text style={styles.tileWords}>Allow photos</Text>
              </Pressable>
            );
          if (item.kind === "more")
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Choose more photos"
                onPress={() => void MediaLibrary.presentPermissionsPickerAsync(["photo"])}
                style={({ pressed }) => [styles.tile, styles.plain, pressed && styles.pressed]}
              >
                <Icon name="plus" size={22} color={colors.muted} />
                <Text style={styles.tileWords}>Choose more</Text>
              </Pressable>
            );
          const at = live.findIndex((each) => each.id === item.asset.id);
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={at < 0 ? "Photo" : `Photo, attached ${at + 1}`}
              accessibilityState={{ selected: at >= 0, busy: adding === item.asset.id }}
              onPress={() => void toggle(item.asset)}
              style={styles.tile}
            >
              <Image
                source={{ uri: item.asset.uri }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                recyclingKey={item.asset.id}
                transition={0}
              />
              {adding === item.asset.id ? (
                <View style={[styles.dim, styles.center]}>
                  <ActivityIndicator color="#fff" />
                </View>
              ) : at < 0 ? (
                <View style={styles.ring} />
              ) : (
                <>
                  <View style={styles.dim} />
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{at + 1}</Text>
                  </View>
                </>
              )}
            </Pressable>
          );
        }}
      />
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      <ScrollView style={styles.rows} contentContainerStyle={styles.rowsInner}>
        <Row icon="photo" title="Photos" detail="Choose from your library" onPress={onLibrary} />
        {files === undefined ? null : (
          <Row icon="paperclip" title="Files" detail={files.detail} onPress={files.onPick} />
        )}
        {onSecret === undefined ? null : (
          <Row
            icon="key"
            title="Secret"
            detail="The message gets its placeholder"
            onPress={onSecret}
          />
        )}
        {onRecent === undefined ? null : (
          <Row
            icon="clock.arrow.circlepath"
            title="Recent recordings"
            detail="What you said, with its audio"
            onPress={onRecent}
          />
        )}
        {settings === undefined ? null : (
          <Row
            icon="slider.horizontal.3"
            title="This chat"
            detail={settings.detail}
            onPress={settings.onOpen}
          />
        )}
      </ScrollView>
    </View>
  );
}

function Row({
  icon,
  title,
  detail,
  onPress,
}: {
  icon: IconName;
  title: string;
  detail: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={detail}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.rowIcon}>
        <Icon name={icon} size={20} color={colors.text} />
      </View>
      <View style={styles.rowWords}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowDetail} numberOfLines={1}>
          {detail}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  panel: { flex: 1 },
  grabber: {
    alignSelf: "center",
    width: 36,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.border,
    marginTop: 8,
    marginBottom: 12,
  },
  strip: { flexGrow: 0, flexShrink: 0 },
  stripInner: { gap: 8, paddingHorizontal: 16 },
  tile: {
    width: TILE,
    height: TILE,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: colors.surface,
  },
  plain: { alignItems: "center", justifyContent: "center", gap: 6 },
  tileWords: { color: colors.muted, fontSize: 12 },
  center: { alignItems: "center", justifyContent: "center" },
  ring: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.95)",
    backgroundColor: "rgba(0,0,0,0.12)",
  },
  dim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.25)" },
  badge: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: colors.onAccent, fontSize: 12, fontWeight: "700" },
  problem: { color: colors.danger, fontSize: 13, paddingHorizontal: 16, paddingTop: 8 },
  rows: { flex: 1, marginTop: 10 },
  rowsInner: { paddingBottom: 12 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 20,
    paddingVertical: 9,
    minHeight: 58,
  },
  rowIcon: { width: 28, alignItems: "center" },
  rowWords: { flex: 1, minWidth: 0, gap: 2 },
  rowTitle: { color: colors.text, fontSize: 17 },
  rowDetail: { color: colors.muted, fontSize: 15 },
  pressed: { opacity: 0.6 },
});
