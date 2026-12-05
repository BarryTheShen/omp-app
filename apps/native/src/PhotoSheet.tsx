/**
 * Photos for a message from the app's own grid, as Notion's attach does: the app asks once to see the photo library,
 * and while it may see all of it, attaching is a tap on the newest photos here, without the iOS picker. With limited
 * access the grid holds the photos chosen for omp, and Choose more adds some; refused, the iOS picker still works and
 * Settings can allow all photos. The camera is the grid's first tile.
 */
import { Image } from "expo-image";
import * as MediaLibrary from "expo-media-library/legacy";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { type PickedImage, shrunk } from "./attachments";
import { Icon } from "./chrome";
import { colors } from "./theme";

/** Photos read per page of the grid. */
const PAGE = 90;
const COLUMNS = 4;
const GAP = 2;
/** At most this many photos go with one message from the grid (the web box takes as many; a phone's bytes do not). */
const MOST = 10;

type Access = "asking" | "all" | "limited" | "refused";

/** A tile: the camera first, then the library's photos, newest first. */
type Tile = { readonly kind: "camera" } | { readonly kind: "photo"; readonly asset: MediaLibrary.Asset };

function accessOf(response: MediaLibrary.PermissionResponse): Access {
  if (!response.granted) return "refused";
  return response.accessPrivileges === "limited" ? "limited" : "all";
}

export function PhotoSheet({
  visible,
  onClose,
  onPicked,
  onCamera,
  onSystemPicker,
}: {
  visible: boolean;
  onClose: () => void;
  /** The chosen photos, made ready for the model; the sheet closes after. */
  onPicked: (pictures: PickedImage[]) => void;
  /** The camera tile: the box opens the camera once this sheet has gone. */
  onCamera: () => void;
  /** The iOS picker: the box opens it once this sheet has gone. */
  onSystemPicker: () => void;
}) {
  const { width } = useWindowDimensions();
  const side = Math.floor((width - GAP * (COLUMNS - 1)) / COLUMNS);
  const [access, setAccess] = useState<Access>("asking");
  const [assets, setAssets] = useState<MediaLibrary.Asset[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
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
      setAssets((current) => (fresh ? page.assets : [...current, ...page.assets]));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      loading.current = false;
    }
  }, []);

  // Each opening: what omp may see now (Settings may have changed it), asked once while iOS has not been asked yet.
  useEffect(() => {
    if (!visible) {
      setChosen([]);
      setProblem(null);
      setAdding(false);
      return;
    }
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
  }, [visible, loadPage]);

  // Limited access: the photos chosen for omp change in the iOS sheet; the grid follows.
  useEffect(() => {
    if (!visible || access !== "limited") return;
    const subscription = MediaLibrary.addListener(() => void loadPage(true));
    return () => subscription.remove();
  }, [visible, access, loadPage]);

  const toggle = (id: string) =>
    setChosen((current) =>
      current.includes(id)
        ? current.filter((each) => each !== id)
        : current.length >= MOST
          ? current
          : [...current, id],
    );

  const add = async () => {
    setAdding(true);
    setProblem(null);
    try {
      const pictures: PickedImage[] = [];
      for (const id of chosen) {
        const asset = assets.find((each) => each.id === id);
        if (asset === undefined) continue;
        // The file itself (from iCloud when the phone keeps only a preview), then shrunk for the model.
        const info = await MediaLibrary.getAssetInfoAsync(asset, { shouldDownloadFromNetwork: true });
        const uri = info.localUri ?? info.uri;
        const picture = await shrunk(uri, asset.width, asset.height);
        if (picture !== null) pictures.push(picture);
      }
      onPicked(pictures);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setAdding(false);
    }
  };

  const tiles: Tile[] = [{ kind: "camera" }, ...assets.map((asset) => ({ kind: "photo" as const, asset }))];

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.sheet}>
        <View style={styles.head}>
          <Pressable accessibilityRole="button" onPress={onClose} hitSlop={10} style={styles.side}>
            <Text style={styles.action}>Cancel</Text>
          </Pressable>
          <Text style={styles.title}>Photos</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: chosen.length === 0 || adding }}
            disabled={chosen.length === 0 || adding}
            onPress={() => void add()}
            hitSlop={10}
            style={[styles.side, styles.sideRight]}
          >
            {adding ? (
              <ActivityIndicator color={colors.accent} />
            ) : (
              <Text style={[styles.action, styles.strong, chosen.length === 0 && styles.off]}>
                {chosen.length === 0 ? "Add" : `Add ${chosen.length}`}
              </Text>
            )}
          </Pressable>
        </View>
        {access === "limited" ? (
          <View style={styles.note}>
            <Text style={styles.noteText}>omp sees only the photos you chose for it.</Text>
            <View style={styles.noteActions}>
              <Text style={styles.link} onPress={() => void MediaLibrary.presentPermissionsPickerAsync(["photo"])}>
                Choose more
              </Text>
              <Text style={styles.link} onPress={() => void Linking.openSettings()}>
                Allow all photos
              </Text>
            </View>
          </View>
        ) : null}
        {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
        {access === "asking" ? (
          <ActivityIndicator style={styles.waiting} color={colors.muted} />
        ) : access === "refused" ? (
          <View style={styles.refused}>
            <Text style={styles.refusedText}>
              omp may not see your photos, so each one is chosen in the iOS picker. To attach with a tap here, allow
              all photos in Settings → omp → Photos.
            </Text>
            <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()} style={styles.button}>
              <Text style={styles.buttonText}>Open Settings</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={onSystemPicker} style={styles.button}>
              <Text style={styles.buttonText}>Choose in the iOS picker</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={onCamera} style={styles.button}>
              <Text style={styles.buttonText}>Take a photo</Text>
            </Pressable>
          </View>
        ) : (
          <FlatList
            data={tiles}
            keyExtractor={(tile) => (tile.kind === "camera" ? "camera" : tile.asset.id)}
            numColumns={COLUMNS}
            columnWrapperStyle={styles.gridRow}
            contentContainerStyle={styles.grid}
            onEndReached={() => void loadPage(false)}
            onEndReachedThreshold={1.5}
            ListFooterComponent={
              <Pressable accessibilityRole="button" onPress={onSystemPicker} style={styles.footer}>
                <Text style={styles.link}>Choose in the iOS picker</Text>
              </Pressable>
            }
            renderItem={({ item }) => {
              if (item.kind === "camera")
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Take a photo"
                    onPress={onCamera}
                    style={[styles.tile, styles.camera, { width: side, height: side }]}
                  >
                    <Icon name="camera" size={28} color={colors.text} />
                  </Pressable>
                );
              const at = chosen.indexOf(item.asset.id);
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={at < 0 ? "Photo" : `Photo, chosen ${at + 1}`}
                  accessibilityState={{ selected: at >= 0 }}
                  onPress={() => toggle(item.asset.id)}
                  style={[styles.tile, { width: side, height: side }]}
                >
                  <Image
                    source={{ uri: item.asset.uri }}
                    style={StyleSheet.absoluteFill}
                    contentFit="cover"
                    recyclingKey={item.asset.id}
                    transition={0}
                  />
                  {at < 0 ? (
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
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.background },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 16,
    paddingHorizontal: 16,
  },
  side: { width: 80 },
  sideRight: { alignItems: "flex-end" },
  title: { color: colors.text, fontSize: 17, fontWeight: "600" },
  action: { color: colors.accent, fontSize: 17 },
  strong: { fontWeight: "600" },
  off: { opacity: 0.4 },
  note: { paddingHorizontal: 16, paddingBottom: 10, gap: 6 },
  noteText: { color: colors.muted, fontSize: 13 },
  noteActions: { flexDirection: "row", gap: 18 },
  link: { color: colors.accent, fontSize: 15, fontWeight: "600" },
  problem: { color: colors.danger, fontSize: 14, paddingHorizontal: 16, paddingBottom: 10 },
  waiting: { marginTop: 40 },
  refused: { paddingHorizontal: 16, gap: 12 },
  refusedText: { color: colors.text, fontSize: 15, lineHeight: 21, paddingBottom: 6 },
  button: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: "center",
  },
  buttonText: { color: colors.text, fontSize: 16, fontWeight: "600" },
  grid: { paddingBottom: 40 },
  gridRow: { gap: GAP, marginBottom: GAP },
  tile: { backgroundColor: colors.surface, overflow: "hidden" },
  camera: { alignItems: "center", justifyContent: "center" },
  ring: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.9)",
    backgroundColor: "rgba(0,0,0,0.15)",
  },
  dim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.25)" },
  badge: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: colors.onAccent, fontSize: 12, fontWeight: "700" },
  footer: { alignItems: "center", paddingVertical: 20 },
});
