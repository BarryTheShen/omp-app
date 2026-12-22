/**
 * A file of a chat's folder, over the screen, as the omp app's viewer shows it on a phone (`apps/ui/src/panels/files/
 * FileViewer.tsx`, same limits: `viewer.ts`). Text and code in a fixed-width face (Wrap), Markdown rendered (its links
 * open from its own folder) or as source, pictures to fit or at full size; text up to 2 MB is editable and saved over
 * the version read only, so a file an agent changed meanwhile is never overwritten without asking; a longer text shows
 * its first 2 MB (Load all). Anything else shows its name, size and time, and Share hands it to iOS (Save to Files,
 * another app). The file is watched: a change on disk shows at once, or waits while you edit.
 */
import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  type FolderPath,
  WorkspaceFilesPort,
  WorkspaceRelativePath,
  type WorkspaceStatResult,
} from "@omp-app/contracts";
import { useHeaderHeight } from "@react-navigation/elements";
import { useNavigation, usePreventRemove } from "@react-navigation/native";
import { FlashList } from "@shopify/flash-list";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { baseName, childPath, conflictCopyName, parentOf } from "../../ui/src/panels/files/names";
import { chooseViewer, TEXT_EDIT_BYTES, type ViewerChoice } from "../../ui/src/panels/files/viewer";
import { watchHub } from "../../ui/src/panels/files/watchHub";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { sizeText } from "./attachments";
import { DownloadLine, useDownloadToShare } from "./DownloadLine";
import { failureText, readBytes, writeBytes } from "./fileTransfer";
import { LinkPlace } from "./links";
import MergeDom from "./MergeDom";
import { Md } from "./Rows";
import { codeLines, languageOf, type SyntaxRole } from "./syntax";
import { colors, webLook } from "./theme";
import { decodeUtf8, encodeUtf8, toBase64 } from "./utf8";

/** Lines per block of a long text, so a 2 MB file scrolls as a list. */
const BLOCK_LINES = 200;

type Shown =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | {
      readonly kind: "open";
      readonly stat: WorkspaceStatResult;
      readonly choice: ViewerChoice;
      /** The file's text (its first 2 MB when `partial`); null for a file that is not text. */
      readonly text: string | null;
      /** A picture as a data address. */
      readonly image: string | null;
      readonly partial: boolean;
    };

/** What a file shows as: SVG is text here (iOS draws no SVG in an image), anything else as the web app chooses. */
function viewerFor(mediaType: string, size: number): ViewerChoice {
  const type = mediaType.split(";")[0]?.trim().toLowerCase() ?? "";
  return chooseViewer(type === "image/svg+xml" ? "application/xml" : mediaType, size);
}

export function FileScreen({
  client,
  folder,
  path,
  onOpenFile,
}: {
  client: AppClient;
  folder: FolderPath;
  path: WorkspaceRelativePath;
  /** A link in a Markdown file: another file of the folder. */
  onOpenFile: (folder: FolderPath, path: WorkspaceRelativePath) => void;
}) {
  const navigation = useNavigation();
  const headerHeight = useHeaderHeight();
  const name = baseName(path);
  const [shown, setShown] = useState<Shown>({ kind: "loading" });
  useWaitProbe(client, "files: a file", shown.kind === "loading", "files");
  // While editing: the text in the box. The version it was read from (`base`) is what a save may replace.
  const [draft, setDraft] = useState<string | null>(null);
  const [base, setBase] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);
  const [changedOnDisk, setChangedOnDisk] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [wrap, setWrap] = useState(true);
  const [rendered, setRendered] = useState(true);
  const [fit, setFit] = useState(true);
  const [busy, setBusy] = useState(false);
  const download = useDownloadToShare(client, folder);
  // Compare: the disk's text and the hash a merge is saved against (null: the file is gone), and the merge so far.
  const [merging, setMerging] = useState<{
    readonly disk: string;
    readonly hash: string | null;
    readonly mine: string;
    readonly merged: string;
  } | null>(null);
  const text = shown.kind === "open" ? shown.text : null;
  const dirty = draft !== null && draft !== text;

  const load = useCallback(
    async (all = false): Promise<void> => {
      const files = client.port(WorkspaceFilesPort);
      try {
        const stat = await files.stat({ folder, path });
        if (stat.kind !== "file") {
          setShown({ kind: "failed", message: `${path} is not a file.` });
          return;
        }
        let choice = viewerFor(stat.mediaType, stat.size);
        let read: string | null = null;
        let image: string | null = null;
        let partial = false;
        if (choice.kind === "text" || choice.kind === "markdown" || choice.kind === "html") {
          const bytes = await readBytes(
            client,
            folder,
            path,
            choice.partial && !all ? TEXT_EDIT_BYTES : undefined,
          );
          partial = bytes.bytes.length < bytes.size;
          read = decodeUtf8(bytes.bytes, partial);
          if (read === null)
            choice = { kind: "other", editable: false, partial: false, sniff: false };
        } else if (choice.kind === "image") {
          const bytes = await readBytes(client, folder, path);
          image = `data:${stat.mediaType};base64,${toBase64(bytes.bytes)}`;
        }
        setShown({ kind: "open", stat, choice, text: read, image, partial });
        setBase(stat.hash);
        setDeleted(false);
        setChangedOnDisk(false);
      } catch (failure) {
        setShown({
          kind: "failed",
          message:
            failure instanceof AppFailure && failure.appError.code === "not_found"
              ? `${path} is not in ${folder}.`
              : `Could not open it: ${failureText(failure)}`,
        });
      }
    },
    [client, folder, path],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // A change on disk: its own save is no change; with nothing typed it shows at once, while editing it waits.
  const now = useRef({ base, dirty, load });
  now.current = { base, dirty, load };
  useEffect(() => {
    const hub = watchHub(client, folder);
    const owner = {};
    hub.want(owner, [path]);
    const stop = hub.listen((event) => {
      if (event.path !== path) return;
      if (event.change === "deleted") {
        setDeleted(true);
        return;
      }
      void client
        .port(WorkspaceFilesPort)
        .stat({ folder, path })
        .then((stat) => {
          setDeleted(false);
          if (stat.hash !== null && stat.hash === now.current.base) return;
          if (now.current.dirty) setChangedOnDisk(true);
          else {
            void now.current.load();
            setStatus("Updated");
          }
        })
        .catch(() => undefined);
    });
    return () => {
      hub.want(owner, []);
      stop();
    };
  }, [client, folder, path]);

  useEffect(() => {
    navigation.setOptions({ title: dirty ? `${name} · edited` : name });
  }, [navigation, name, dirty]);

  usePreventRemove(dirty, ({ data }) =>
    Alert.alert("Close without saving?", `Your changes to ${name} are not saved.`, [
      { text: "Keep editing", style: "cancel" },
      { text: "Close it", style: "destructive", onPress: () => navigation.dispatch(data.action) },
    ]),
  );

  /** Saves the text: over the version read, as a file again when it was deleted, or over whatever is there. */
  async function write(
    mine: string,
    expected: string | null | undefined,
    done: string,
  ): Promise<void> {
    setBusy(true);
    try {
      const written = await writeBytes(client, folder, path, encodeUtf8(mine), expected);
      if (written.kind === "conflict") {
        conflict(mine);
        return;
      }
      setBase(written.hash);
      setDeleted(false);
      setChangedOnDisk(false);
      setShown((was) => (was.kind === "open" ? { ...was, text: mine } : was));
      setStatus(done);
    } catch (failure) {
      setStatus(`Could not save it: ${failureText(failure)}`);
    } finally {
      setBusy(false);
    }
  }

  function save(): void {
    const mine = draft ?? text;
    if (mine === null) return;
    if (deleted) {
      Alert.alert(
        "Put the file back?",
        `${name} was deleted on disk. Saving makes it again with your text.`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Save it again", onPress: () => void write(mine, null, "Saved") },
        ],
      );
      return;
    }
    void write(mine, base, "Saved");
  }

  /** Compare: the disk's version beside the person's, to merge and save against what is on disk now. */
  async function compare(mine: string): Promise<void> {
    setBusy(true);
    try {
      let disk = "";
      let hash: string | null = null;
      try {
        hash = (await client.port(WorkspaceFilesPort).stat({ folder, path })).hash;
        disk = decodeUtf8((await readBytes(client, folder, path)).bytes) ?? "";
      } catch (failure) {
        if (!(failure instanceof AppFailure && failure.appError.code === "not_found"))
          throw failure;
      }
      setMerging({ disk, hash, mine, merged: mine });
    } catch (failure) {
      setStatus(`Could not read the file on disk: ${failureText(failure)}`);
    } finally {
      setBusy(false);
    }
  }

  /** The file changed since it was read: nothing is overwritten unless chosen. */
  function conflict(mine: string): void {
    const options = ["Compare", "Discard mine", "Save as copy", "Overwrite", "Cancel"];
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: "This file changed since you opened it",
        message: `${name} was changed on disk, by an agent or someone else. Nothing is overwritten unless you choose it.`,
        options,
        cancelButtonIndex: 4,
        destructiveButtonIndex: 3,
      },
      (index) => {
        if (index === 0) void compare(mine);
        else if (index === 1) {
          setDraft(null);
          void load();
          setStatus("Your edits were dropped");
        } else if (index === 2) {
          const copy = conflictCopyName(name, new Date());
          const copyPath = WorkspaceRelativePath.parse(childPath(parentOf(path), copy));
          void writeBytes(client, folder, copyPath, encodeUtf8(mine), null)
            .then((written) => {
              if (written.kind === "conflict") setStatus(`${copy} is already there.`);
              else {
                setDraft(null);
                void load();
                setStatus(`Saved yours as ${copy}`);
              }
            })
            .catch((failure: unknown) => setStatus(`Could not save it: ${failureText(failure)}`));
        } else if (index === 3) void write(mine, undefined, "Saved over the version on disk");
      },
    );
  }

  function share(): void {
    if (shown.kind !== "open") return;
    void download.start(path, name, setStatus);
  }

  if (shown.kind === "loading")
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.muted} />
        <Text style={styles.muted}>Opening…</Text>
      </View>
    );
  if (shown.kind === "failed")
    return (
      <View style={styles.center}>
        <Text style={styles.problem}>{shown.message}</Text>
        <Button label="Try again" onPress={() => void load()} />
      </View>
    );

  const { choice, stat } = shown;
  const textual = text !== null;
  const editing = draft !== null;
  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior="padding"
      keyboardVerticalOffset={headerHeight}
    >
      <View style={styles.bar}>
        {textual && !(choice.kind === "markdown" && rendered && !editing) ? (
          <Button label="Wrap" on={wrap} onPress={() => setWrap(!wrap)} />
        ) : null}
        {choice.kind === "markdown" && !editing ? (
          <Button label={rendered ? "Source" : "Rendered"} onPress={() => setRendered(!rendered)} />
        ) : null}
        {choice.kind === "image" ? (
          <Button label={fit ? "100%" : "Fit"} onPress={() => setFit(!fit)} />
        ) : null}
        {textual && choice.editable && !editing ? (
          <Button label="Edit" onPress={() => setDraft(text)} />
        ) : null}
        {editing && (dirty || deleted) ? (
          <Button label="Save" primary disabled={busy} onPress={save} />
        ) : null}
        {editing && !dirty ? <Button label="Done" onPress={() => setDraft(null)} /> : null}
        <View style={styles.grow} />
        <Button label="Share" disabled={busy} onPress={() => void share()} />
      </View>
      {deleted ? <Text style={styles.banner}>Deleted on disk. Saving puts it back.</Text> : null}
      {changedOnDisk ? (
        <View style={styles.bannerRow}>
          <Text style={[styles.banner, styles.grow]}>Changed on disk while you were editing.</Text>
          <Button
            label="Reload"
            onPress={() => {
              setDraft(null);
              void load();
            }}
          />
        </View>
      ) : null}
      {shown.partial ? (
        <View style={styles.bannerRow}>
          <Text style={[styles.muted, styles.grow]}>
            Showing the first 2 MB of {sizeText(stat.size)}, read-only.
          </Text>
          <Button label="Load all" onPress={() => void load(true)} />
        </View>
      ) : null}
      <DownloadLine downloading={download.downloading} onCancel={download.cancel} />
      {status === null ? null : (
        <Text style={styles.status} accessibilityLiveRegion="polite">
          {status}
        </Text>
      )}
      {editing ? (
        <TextInput
          testID="file-editor"
          accessibilityLabel={`Text of ${name}`}
          style={[styles.editor, styles.code]}
          value={draft}
          onChangeText={(next) => {
            setDraft(next);
            setStatus(null);
          }}
          multiline
          autoCorrect={false}
          autoCapitalize="none"
          spellCheck={false}
          smartInsertDelete={false}
          textAlignVertical="top"
        />
      ) : choice.kind === "markdown" && rendered && text !== null ? (
        <LinkPlace folder={folder} from={parentOf(path)} onOpenFile={onOpenFile}>
          <ScrollView
            automaticallyAdjustsScrollIndicatorInsets={false}
            contentContainerStyle={styles.page}
          >
            <Md text={text} />
          </ScrollView>
        </LinkPlace>
      ) : text !== null ? (
        <CodeView text={text} wrap={wrap} name={name} />
      ) : shown.image !== null ? (
        <ImageView uri={shown.image} fit={fit} name={name} />
      ) : (
        <View style={styles.page}>
          <Fact label="Name" value={name} />
          <Fact label="Size" value={sizeText(stat.size)} />
          <Fact label="Changed" value={new Date(stat.modifiedMs).toLocaleString()} />
          <Text style={styles.muted}>
            {choice.kind === "other"
              ? "This file is not shown in the app. Share opens it in another app or saves it to Files."
              : "Share shows it with iOS (Quick Look), or opens it in another app."}
          </Text>
        </View>
      )}
      <Modal
        visible={merging !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setMerging(null)}
      >
        {merging === null ? null : (
          <View style={styles.screen}>
            <View style={styles.bar}>
              <Button label="Cancel" onPress={() => setMerging(null)} />
              <View style={styles.grow} />
              <Button
                label="Save merged"
                primary
                disabled={busy}
                onPress={() => {
                  const { merged, hash } = merging;
                  setMerging(null);
                  setDraft(merged);
                  void write(merged, hash, "Saved the merge");
                }}
              />
            </View>
            <MergeDom
              disk={merging.disk}
              mine={merging.mine}
              path={path}
              look={webLook()}
              onChange={async (merged) =>
                setMerging((was) => (was === null ? was : { ...was, merged }))
              }
              dom={{ containerStyle: { flex: 1 } }}
            />
          </View>
        )}
      </Modal>
    </KeyboardAvoidingView>
  );
}

/** A run's colour: the theme's code colour for its role, the text's own when the theme has none (an older kept theme). */
function runColor(role: SyntaxRole | null): string {
  if (role === null) return colors.text;
  const name =
    role === "addition" ? "--ok-ink" : role === "deletion" ? "--bad-ink" : `--syn-${role}`;
  const value = webLook()[name];
  return value !== undefined && /^(#|rgb)/.test(value) ? value : colors.text;
}

/**
 * Text in a fixed-width face, in blocks of lines so a long file scrolls as a list; unwrapped, it scrolls sideways.
 * Code is coloured as in the web app (`syntax.ts`), the whole file at once, so a comment or string over several lines
 * keeps its colour across blocks.
 */
function CodeView({ text, wrap, name }: { text: string; wrap: boolean; name: string }) {
  const runs = useMemo(() => codeLines(text, languageOf(name)), [text, name]);
  const lines = runs ?? text.split("\n");
  const blocks: { readonly at: number; readonly text: string | null }[] = [];
  for (let at = 0; at < lines.length; at += BLOCK_LINES)
    blocks.push({
      at,
      text: runs === null ? (lines as string[]).slice(at, at + BLOCK_LINES).join("\n") : null,
    });
  const block = (each: { readonly at: number; readonly text: string | null }) => (
    <Text selectable style={styles.code}>
      {each.text ??
        (runs ?? []).slice(each.at, each.at + BLOCK_LINES).map((line, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the lines are the block's in order
          <Text key={index}>
            {index > 0 ? "\n" : ""}
            {line.map((run, at) => (
              <Text
                // biome-ignore lint/suspicious/noArrayIndexKey: the runs are the line's in order
                key={at}
                style={{
                  color: runColor(run.role),
                  fontStyle: run.italic ? "italic" : "normal",
                  fontWeight: run.bold ? "600" : "normal",
                }}
              >
                {run.text}
              </Text>
            ))}
          </Text>
        ))}
    </Text>
  );
  if (wrap)
    return (
      <FlashList
        automaticallyAdjustsScrollIndicatorInsets={false}
        data={blocks}
        keyExtractor={(each) => String(each.at)}
        renderItem={({ item }) => block(item)}
        contentContainerStyle={styles.page}
      />
    );
  return (
    <ScrollView
      automaticallyAdjustsScrollIndicatorInsets={false}
      contentContainerStyle={styles.page}
    >
      <ScrollView automaticallyAdjustsScrollIndicatorInsets={false} horizontal>
        <View>
          {blocks.map((each) => (
            <View key={each.at}>{block(each)}</View>
          ))}
        </View>
      </ScrollView>
    </ScrollView>
  );
}

/** A picture to fit the screen, or at its own size (scrolling both ways). */
function ImageView({ uri, fit, name }: { uri: string; fit: boolean; name: string }) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  if (fit)
    return (
      <Image
        source={{ uri }}
        accessibilityLabel={name}
        style={styles.fit}
        resizeMode="contain"
        onLoad={(event) => setSize(event.nativeEvent.source)}
      />
    );
  return (
    <ScrollView automaticallyAdjustsScrollIndicatorInsets={false}>
      <ScrollView automaticallyAdjustsScrollIndicatorInsets={false} horizontal>
        <Image
          source={{ uri }}
          accessibilityLabel={name}
          style={size === null ? styles.fit : { width: size.width, height: size.height }}
          onLoad={(event) => setSize(event.nativeEvent.source)}
        />
      </ScrollView>
    </ScrollView>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={styles.factValue} selectable>
        {value}
      </Text>
    </View>
  );
}

function Button({
  label,
  onPress,
  on,
  primary = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  on?: boolean;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, ...(on === undefined ? {} : { selected: on }) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary && styles.primary,
        on === true && styles.on,
        (pressed || disabled) && styles.dim,
      ]}
    >
      <Text style={[styles.buttonLabel, primary && styles.primaryLabel]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  grow: { flex: 1 },
  button: {
    paddingHorizontal: 12,
    minHeight: 34,
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  on: { backgroundColor: colors.surface },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  dim: { opacity: 0.5 },
  buttonLabel: { color: colors.text, fontSize: 14 },
  primaryLabel: { color: colors.onAccent, fontWeight: "600" },
  banner: { color: colors.warning, fontSize: 13, paddingHorizontal: 12, paddingVertical: 6 },
  bannerRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingRight: 12 },
  status: { color: colors.muted, fontSize: 13, paddingHorizontal: 12, paddingVertical: 4 },
  muted: { color: colors.muted, fontSize: 14, paddingHorizontal: 12 },
  problem: { color: colors.danger, fontSize: 15, textAlign: "center" },
  page: { padding: 12 },
  code: { color: colors.text, fontFamily: "Menlo", fontSize: 12.5, lineHeight: 18 },
  editor: { flex: 1, padding: 12 },
  fit: { flex: 1, width: "100%", minHeight: 240 },
  fact: { flexDirection: "row", gap: 12, paddingVertical: 6 },
  factLabel: { color: colors.muted, fontSize: 15, width: 80 },
  factValue: { color: colors.text, fontSize: 15, flex: 1 },
});
