/**
 * The chat folder's files, as the omp app's Files panel (`apps/ui/src/panels/files/FilesPanel.tsx`), a folder per
 * screen as iOS's Files app goes: folders first, a file's size, git's marks (M, A, U, D: "Changed in git"), the
 * ignored folders (node_modules, .git…) only with Show ignored. New file, New folder and Upload work in the folder on
 * screen; a touch-and-hold on a row has Rename, Delete (with Undo), Copy path, Mention in chat, Share, and Upload here
 * for a folder. Find narrows the folder by name on the server. The folder is watched, so what an agent writes shows.
 */

import { type AppClient, LinkLost } from "@omp-app/client";
import {
  AppFailure,
  asSentence,
  type FolderPath,
  GitStatePort,
  type WorkspaceEntry,
  WorkspaceFilesPort,
  WorkspaceRelativePath,
} from "@omp-app/contracts";
import { FlashList } from "@shopify/flash-list";
import * as Clipboard from "expo-clipboard";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { baseName, childPath, keepBothName, parentOf } from "../../ui/src/panels/files/names";
import { watchHub } from "../../ui/src/panels/files/watchHub";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { AppSwitch } from "./AppSwitch";
import { showSheet } from "./actionSheet";
import { type PickedFile, pickFiles, sizeText } from "./attachments";
import { Icon, type IconName } from "./chrome";
import { DownloadLine, useDownloadToShare } from "./DownloadLine";
import { failureText, sendFile, writeBytes } from "./fileTransfer";
import { keepList, keptList } from "./keptFiles";
import { mentionInChat } from "./mention";
import { PanelScroll } from "./sideSwipeScroll";
import { colors } from "./theme";
import { useToTop } from "./toTop";
import { uploadsOf, useUploads } from "./uploads";

/** The largest upload the server takes. */
const UPLOAD_BYTES = 100 * 1024 * 1024;

/** Git's states the list marks, as the web panel does. */
const BADGE: Readonly<Record<string, string>> = {
  modified: "M",
  added: "A",
  untracked: "U",
  deleted: "D",
};

/** What git says changed, by path in the folder. */
async function gitMarks(client: AppClient, folder: FolderPath): Promise<Map<string, string>> {
  const state = await client.port(GitStatePort).read({ folder });
  const marks = new Map<string, string>();
  if (state.repositoryRoot === null) return marks;
  for (const dirty of state.dirtyFiles) {
    const badge = BADGE[dirty.status];
    const absolute = `${state.repositoryRoot}/${dirty.path}`;
    if (badge !== undefined && absolute.startsWith(`${folder}/`))
      marks.set(absolute.slice(folder.length + 1), badge);
  }
  return marks;
}

/** A path the server takes; null (and a word to the person) for one it does not. */
function pathOf(text: string): WorkspaceRelativePath | null {
  const parsed = WorkspaceRelativePath.safeParse(text);
  return parsed.success ? parsed.data : null;
}

const conflictOf = (failure: unknown): boolean =>
  failure instanceof AppFailure && failure.appError.code === "conflict";

/** Asks what to do with a file whose name is taken: Keep both, Replace, or Skip. */
const askTaken = (name: string): Promise<"both" | "replace" | "skip"> =>
  new Promise((answer) =>
    showSheet(
      {
        title: `${name} already exists`,
        options: ["Keep both", "Replace", "Skip"],
        cancelButtonIndex: 2,
        destructiveButtonIndex: 1,
      },
      (index) => answer(index === 0 ? "both" : index === 1 ? "replace" : "skip"),
    ),
  );

let showIgnoredNow = false;
/** Git's marks in each chat's folder as they were read last: every folder opened in it has them at once. */
const lastMarks = new Map<FolderPath, ReadonlyMap<string, string>>();
/** How long after a letter in Find in Files the server is asked. */
const TYPED_MS = 150;

export function FilesScreen({
  client,
  folder,
  dir,
  opened = null,
  onOpenFile,
  onOpenDir,
}: {
  client: AppClient;
  folder: FolderPath;
  /** The folder on screen, in the chat's folder; "" for the chat's folder itself. */
  dir: string;
  /** The file open under the list (`FilePane`): its row is marked. */
  opened?: WorkspaceRelativePath | null;
  onOpenFile: (path: WorkspaceRelativePath) => void;
  onOpenDir: (dir: string) => void;
}) {
  // As this phone showed it last, until the server's list is here.
  const atTop = useToTop();
  const [before] = useState(() => keptList(folder, dir, showIgnoredNow));
  const [entries, setEntries] = useState<readonly WorkspaceEntry[] | null>(before?.entries ?? null);
  const [counts, setCounts] = useState<{ truncated: boolean; total: number }>({
    truncated: before?.truncated ?? false,
    total: before?.total ?? 0,
  });
  const [problem, setProblem] = useState<string | null>(null);
  useWaitProbe(client, "files: a folder", entries === null && problem === null, "files");
  const download = useDownloadToShare(client, folder);
  const [showIgnored, setShowIgnored] = useState(showIgnoredNow);
  const [match, setMatch] = useState("");
  const [git, setGit] = useState<ReadonlyMap<string, string>>(
    () => lastMarks.get(folder) ?? new Map(),
  );
  const [status, setStatus] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ name: string; trashId: string } | null>(null);
  const uploads = uploadsOf(client, folder);
  const { files: uploading, failure: uploadFailure } = useUploads(uploads);
  const [refreshing, setRefreshing] = useState(false);
  const where = dir === "" ? "the folder" : dir;
  const typed = match.trim();

  // Answers may come out of order: only the newest question's shows (the search for a first letter finds the most and
  // may take the longest).
  const asked = useRef(0);
  const read = useCallback(async (): Promise<void> => {
    const mine = ++asked.current;
    try {
      const dirPath = dir === "" ? null : pathOf(dir);
      const listed = await client.port(WorkspaceFilesPort).list({
        folder,
        ...(dirPath === null ? {} : { path: dirPath }),
        showIgnored,
        ...(typed === "" ? {} : { match: typed }),
      });
      if (typed === "") keepList(folder, dir, showIgnored, listed);
      if (mine !== asked.current) return;
      setEntries(listed.entries);
      setCounts({ truncated: listed.truncated, total: listed.total });
      setProblem(null);
    } catch (failure) {
      if (mine !== asked.current) return;
      setProblem(`Could not list ${dir || "the folder"}. ${asSentence(failureText(failure))}`);
    }
    gitMarks(client, folder).then(
      (marks) => {
        if (mine !== asked.current) return;
        lastMarks.set(folder, marks);
        setGit(marks);
      },
      () => undefined,
    );
  }, [client, folder, dir, showIgnored, typed]);

  // While a word is typed, once: a moment after its last letter.
  useEffect(() => {
    const timer = setTimeout(() => void read(), typed === "" ? 0 : TYPED_MS);
    return () => clearTimeout(timer);
  }, [read, typed]);

  // What changes in this folder (an agent writes, another device uploads) shows a moment later.
  const readNow = useRef(read);
  readNow.current = read;
  useEffect(() => {
    const hub = watchHub(client, folder);
    const owner = {};
    hub.want(owner, [dir === "" ? "" : (pathOf(dir) ?? "")]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = hub.listen((event) => {
      if (event.path !== dir && parentOf(event.path) !== dir) return;
      clearTimeout(timer);
      timer = setTimeout(() => void readNow.current(), 150);
    });
    return () => {
      clearTimeout(timer);
      hub.want(owner, []);
      stop();
    };
  }, [client, folder, dir]);

  // Undo stays offered for a while after a delete.
  useEffect(() => {
    if (undo === null) return;
    const timer = setTimeout(() => setUndo(null), 8000);
    return () => clearTimeout(timer);
  }, [undo]);

  /** Asks a name (New file, New folder, Rename), then does it. */
  function named(
    title: string,
    inDir: string,
    start: string,
    button: string,
    act: (name: string) => Promise<void>,
  ) {
    Alert.prompt(
      title,
      inDir === "" ? "In the folder" : `In ${inDir}`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: button,
          onPress: (text?: string) => {
            const name = (text ?? "").trim();
            if (name === "" || name.includes("/")) {
              Alert.alert("Invalid name", "Enter a name without /.");
              return;
            }
            void act(name).catch((failure: unknown) =>
              setStatus(
                conflictOf(failure)
                  ? `${name} already exists.`
                  : `Could not complete the action. ${asSentence(failureText(failure))}`,
              ),
            );
          },
        },
      ],
      "plain-text",
      start,
    );
  }

  /** Whether a folder has this name now. */
  const has = async (inDir: string, name: string): Promise<boolean> => {
    const path = inDir === "" ? null : pathOf(inDir);
    const { entries } = await client.port(WorkspaceFilesPort).list({
      folder,
      ...(path === null ? {} : { path }),
      showIgnored: true,
      match: name,
    });
    return entries.some((entry) => entry.name === name);
  };

  /**
   * A change to a folder. When the link is lost before the answer, the folder says whether it was done (null then: what
   * the server answered is gone); if it was not, it goes once more.
   */
  async function change<T>(act: () => Promise<T>, done: () => Promise<boolean>): Promise<T | null> {
    try {
      return await act();
    } catch (failure) {
      if (!(failure instanceof LinkLost)) throw failure;
      return (await done()) ? null : await act();
    }
  }

  function newFile(inDir: string) {
    named("New file", inDir, "", "Create", async (name) => {
      const path = pathOf(childPath(inDir, name));
      if (path === null) return;
      const written = await writeBytes(client, folder, path, new Uint8Array(0), null);
      if (written.kind === "conflict") setStatus(`${name} already exists.`);
      else onOpenFile(path);
    });
  }

  function newFolder(inDir: string) {
    named("New folder", inDir, "", "Create", async (name) => {
      const path = pathOf(childPath(inDir, name));
      if (path === null) return;
      await change(
        () => client.port(WorkspaceFilesPort).createDirectory({ folder, path }),
        () => has(inDir, name),
      );
      void read();
    });
  }

  async function upload(inDir: string): Promise<void> {
    let picked: PickedFile[];
    try {
      picked = await pickFiles();
    } catch (failure) {
      uploads.say(`Could not open Files. ${asSentence(failureText(failure))}`);
      return;
    }
    if (picked.length === 0) return;
    uploads.say(null);
    const inPath = inDir === "" ? null : pathOf(inDir);
    let taken: Set<string>;
    try {
      const listed = await client
        .port(WorkspaceFilesPort)
        .list({ folder, ...(inPath === null ? {} : { path: inPath }), showIgnored: true });
      taken = new Set(listed.entries.map((entry) => entry.name));
    } catch (failure) {
      uploads.say(`Could not upload any files. ${asSentence(failureText(failure))}`);
      return;
    }
    for (const file of picked) {
      if (file.size > UPLOAD_BYTES) {
        uploads.say(`${file.name} was not uploaded because it is larger than 100 MB.`);
        continue;
      }
      let name = file.name;
      let expected: null | undefined = null;
      if (taken.has(name)) {
        const answer = await askTaken(name);
        if (answer === "skip") continue;
        if (answer === "both") name = keepBothName(name, taken);
        else expected = undefined;
      }
      taken.add(name);
      const path = pathOf(childPath(inDir, name));
      if (path === null) continue;
      try {
        const sent = await uploads.during({ path, name, size: file.size }, (onSent) =>
          sendFile(client, folder, path, file, expected, onSent),
        );
        if (sent.kind === "conflict")
          uploads.say(`${name} was not uploaded because a file with this name already exists.`);
      } catch (failure) {
        uploads.say(`Could not upload ${name}. ${asSentence(failureText(failure))}`);
      }
    }
    void read();
  }

  function openMenu(entry: WorkspaceEntry) {
    const path = pathOf(childPath(dir, entry.name));
    if (path === null) return;
    const isDir = entry.kind === "directory";
    const options: { label: string; act: () => void; destructive?: boolean }[] = [
      {
        label: "Rename",
        act: () =>
          named("Rename", dir, entry.name, "Rename", async (name) => {
            const to = pathOf(childPath(dir, name));
            if (to === null || name === entry.name) return;
            await change(
              () => client.port(WorkspaceFilesPort).move({ folder, from: path, to }),
              async () => (await has(dir, name)) && !(await has(dir, entry.name)),
            );
            void read();
          }),
      },
      {
        label: "Copy path",
        act: () => {
          void Clipboard.setStringAsync(path);
          setStatus("Path copied");
        },
      },
      {
        label: "Mention in chat",
        act: () =>
          setStatus(
            mentionInChat(`@${path} `) ? `@${path} is in the message box` : "No chat is open.",
          ),
      },
      ...(isDir
        ? [
            { label: "New file here", act: () => newFile(path) },
            { label: "New folder here", act: () => newFolder(path) },
            { label: "Upload here", act: () => void upload(path) },
          ]
        : [
            {
              label: "Share",
              act: () => void download.start(path, entry.name, setStatus),
            },
          ]),
      {
        label: "Delete",
        destructive: true,
        act: () =>
          void change(
            () => client.port(WorkspaceFilesPort).trash({ folder, path }),
            async () => !(await has(dir, entry.name)),
          )
            .then((gone) => {
              if (gone !== null) setUndo({ name: entry.name, trashId: gone.trashId });
              else
                setStatus(
                  `Deleted ${entry.name}. Undo is not available because the connection was lost.`,
                );
              void read();
            })
            .catch((failure: unknown) =>
              setStatus(`Could not delete ${entry.name}. ${asSentence(failureText(failure))}`),
            ),
      },
    ];
    showSheet(
      {
        title: entry.name,
        options: [...options.map((option) => option.label), "Cancel"],
        cancelButtonIndex: options.length,
        destructiveButtonIndex: options.findIndex((option) => option.destructive === true),
      },
      (index) => options[index]?.act(),
    );
  }

  const note =
    typed !== ""
      ? counts.total === 0
        ? `No names in ${where} contain “${typed}”.`
        : counts.total === 1
          ? `1 name in ${where} contains “${typed}”.`
          : `${counts.total} names in ${where} contain “${typed}”${
              counts.truncated ? `. Showing ${entries?.length ?? 0}` : ""
            }.`
      : counts.truncated
        ? `Showing ${entries?.length ?? 0} of ${counts.total} entries in ${where}.`
        : null;

  return (
    <View style={styles.screen}>
      <View style={styles.tools}>
        <Tool icon="doc.badge.plus" label="New file" onPress={() => newFile(dir)} />
        <Tool icon="folder.badge.plus" label="New folder" onPress={() => newFolder(dir)} />
        <Tool icon="square.and.arrow.up" label="Upload" onPress={() => void upload(dir)} />
        <View style={styles.grow} />
        <Text style={styles.toggleLabel}>Show ignored files</Text>
        <AppSwitch
          accessibilityLabel="Show ignored files"
          value={showIgnored}
          onValueChange={(next) => {
            showIgnoredNow = next;
            setShowIgnored(next);
          }}
        />
      </View>
      <View style={styles.find}>
        <Icon name="magnifyingglass" size={14} color={colors.muted} />
        <TextInput
          style={styles.findInput}
          // Uncontrolled: a field given back its own text while the list re-filters lost letters typed fast.
          onChangeText={setMatch}
          placeholder={`Search ${dir === "" ? "the folder" : baseName(dir)} by name`}
          accessibilityLabel={`Search ${where} by name`}
          placeholderTextColor={colors.muted}
          clearButtonMode="while-editing"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
        />
      </View>
      {uploading.map((each) => (
        <Text key={each.path} style={styles.status}>
          Uploading {each.name}…{" "}
          {each.size === 0 ? "" : `${Math.round((each.sent / each.size) * 100)}%`}
        </Text>
      ))}
      {uploadFailure === null ? null : (
        <Pressable onPress={() => uploads.say(null)} accessibilityRole="text">
          <Text style={styles.status}>{uploadFailure}</Text>
        </Pressable>
      )}
      <DownloadLine downloading={download.downloading} onCancel={download.cancel} />
      {status === null ? null : (
        <Pressable onPress={() => setStatus(null)} accessibilityRole="text">
          <Text style={styles.status}>{status}</Text>
        </Pressable>
      )}
      {problem !== null ? <Text style={styles.problem}>{problem}</Text> : null}
      {entries === null ? (
        problem === null ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.muted} />
            <Text style={styles.muted}>Loading the folder…</Text>
          </View>
        ) : null
      ) : (
        <FlashList
          renderScrollComponent={PanelScroll}
          automaticallyAdjustsScrollIndicatorInsets={false}
          scrollsToTop={atTop}
          data={entries}
          // Read from the top: a file added above shows, rather than the rows on screen held in place.
          maintainVisibleContentPosition={{ disabled: true }}
          keyExtractor={(entry) => entry.name}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor={colors.muted}
              onRefresh={() => {
                setRefreshing(true);
                void read().finally(() => setRefreshing(false));
              }}
            />
          }
          ListEmptyComponent={
            typed === "" ? <Text style={styles.empty}>This folder is empty.</Text> : null
          }
          ListFooterComponent={note === null ? null : <Text style={styles.note}>{note}</Text>}
          renderItem={({ item }) => {
            const path = childPath(dir, item.name);
            const badge = git.get(path);
            const isDir = item.kind === "directory";
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={item.name}
                accessibilityHint={badge === undefined ? undefined : "Changed in git"}
                accessibilityState={{ selected: path === opened }}
                onPress={() => {
                  if (isDir) onOpenDir(path);
                  else if (
                    item.kind === "file" ||
                    (item.kind === "symlink" && item.targetInside === true)
                  ) {
                    const filePath = pathOf(path);
                    if (filePath !== null) onOpenFile(filePath);
                  } else setStatus(`${item.name} is a link to a place outside the folder.`);
                }}
                onLongPress={() => openMenu(item)}
                style={({ pressed }) => [
                  styles.row,
                  path === opened && styles.opened,
                  item.ignored && styles.ignored,
                  pressed && styles.pressed,
                ]}
              >
                <Icon
                  name={isDir ? "folder" : item.kind === "symlink" ? "link" : "doc"}
                  size={18}
                  color={isDir ? colors.accent : colors.muted}
                />
                <Text style={styles.name} numberOfLines={1}>
                  {item.name}
                </Text>
                {badge === undefined ? null : <Text style={styles.badge}>{badge}</Text>}
                {isDir ? (
                  <Icon name="chevron.right" size={12} color={colors.muted} />
                ) : (
                  <Text style={styles.size}>{sizeText(item.size)}</Text>
                )}
              </Pressable>
            );
          }}
        />
      )}
      {undo === null ? null : (
        <View style={styles.undo}>
          <Text style={styles.undoText} numberOfLines={1}>
            Deleted {undo.name}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              const { name, trashId } = undo;
              setUndo(null);
              void change(
                () => client.port(WorkspaceFilesPort).restore({ trashId }),
                () => has(dir, name),
              )
                .then(() => read())
                .catch((failure: unknown) =>
                  setStatus(`Could not restore the file. ${asSentence(failureText(failure))}`),
                );
            }}
          >
            <Text style={styles.undoButton}>Undo</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

function Tool({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.tool, pressed && styles.pressed]}
    >
      <Icon name={icon} size={18} color={colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  center: { alignItems: "center", gap: 10, padding: 24 },
  tools: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    // The first mark (18 in a 40 wide target) and the switch end on the page's margin.
    paddingLeft: 5,
    paddingRight: 16,
    paddingTop: 6,
  },
  tool: { width: 40, height: 40, alignItems: "center", justifyContent: "center", borderRadius: 10 },
  grow: { flex: 1 },
  toggleLabel: { color: colors.muted, fontSize: 13, marginRight: 4 },
  find: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  findInput: { flex: 1, color: colors.text, fontSize: 15, paddingVertical: 8 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    minHeight: 48,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  opened: { backgroundColor: colors.surface },
  ignored: { opacity: 0.6 },
  pressed: { backgroundColor: colors.surface },
  name: { flex: 1, color: colors.text, fontSize: 16 },
  badge: { color: colors.warning, fontSize: 13, fontWeight: "700", fontFamily: "Menlo" },
  size: { color: colors.muted, fontSize: 13 },
  status: { color: colors.muted, fontSize: 13, paddingHorizontal: 16, paddingVertical: 4 },
  problem: { color: colors.danger, fontSize: 14, paddingHorizontal: 16, paddingVertical: 6 },
  muted: { color: colors.muted, fontSize: 14 },
  empty: { color: colors.muted, fontSize: 15, padding: 16 },
  note: { color: colors.muted, fontSize: 13, padding: 16 },
  undo: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    margin: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  undoText: { flex: 1, color: colors.text, fontSize: 15 },
  undoButton: { color: colors.accent, fontSize: 15, fontWeight: "600" },
});
