/**
 * The chat folder's files, as the omp app's Files panel (`apps/ui/src/panels/files/FilesPanel.tsx`), a folder per
 * screen as iOS's Files app goes: folders first, a file's size, git's marks (M, A, U, D: "Changed in git"), the
 * ignored folders (node_modules, .git…) only with Show ignored files. The head's ⋯ has New file, New folder and Upload,
 * which work in the folder on screen; a row's ⋯ (or a touch-and-hold) has Rename, Delete (with Undo), Copy path, Mention
 * in chat, Share, and Upload here for a folder. The search looks in the whole chat's folder: the names in the folder on
 * screen first, then those elsewhere. The folder is watched, so what an agent writes shows.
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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import {
  FOUND_MOST,
  foundElsewhere,
  foundNote,
  useFoundFiles,
} from "../../ui/src/panels/files/findFiles";
import { baseName, childPath, keepBothName, parentOf } from "../../ui/src/panels/files/names";
import { watchHub } from "../../ui/src/panels/files/watchHub";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { offerUndo } from "../../ui/src/undoOffer";
import { showSheet } from "./actionSheet";
import { type PickedFile, pickFiles, sizeText } from "./attachments";
import { Icon } from "./chrome";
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
/** How long after a letter in the search the folder on screen is asked. */
const TYPED_MS = 150;

/** A row of the list: an entry of the folder on screen, or a file or folder found elsewhere. */
interface Listed {
  readonly path: string;
  readonly kind: WorkspaceEntry["kind"];
  readonly entry: WorkspaceEntry | null;
}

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
  const uploads = uploadsOf(client, folder);
  const { files: uploading, failure: uploadFailure } = useUploads(uploads);
  const [refreshing, setRefreshing] = useState(false);
  const where = dir === "" ? "the folder" : dir;
  const typed = match.trim();
  const { found, word, problem: searchProblem, again } = useFoundFiles(client, folder, match);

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

  function openMenu({ path: listed, kind }: Listed) {
    const path = pathOf(listed);
    if (path === null) return;
    const isDir = kind === "directory";
    const name = baseName(path);
    const inDir = parentOf(path);
    const changed = () => {
      again();
      return read();
    };
    const options: { label: string; act: () => void; destructive?: boolean }[] = [
      {
        label: "Rename",
        act: () =>
          named("Rename", inDir, name, "Rename", async (next) => {
            const to = pathOf(childPath(inDir, next));
            if (to === null || next === name) return;
            await change(
              () => client.port(WorkspaceFilesPort).move({ folder, from: path, to }),
              async () => (await has(inDir, next)) && !(await has(inDir, name)),
            );
            void changed();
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
              act: () => void download.start(path, name, setStatus),
            },
          ]),
      {
        label: "Delete",
        destructive: true,
        act: () =>
          void change(
            () => client.port(WorkspaceFilesPort).trash({ folder, path }),
            async () => !(await has(inDir, name)),
          )
            .then((gone) => {
              if (gone !== null)
                offerUndo(`Deleted ${name}`, () =>
                  change(
                    () => client.port(WorkspaceFilesPort).restore({ trashId: gone.trashId }),
                    () => has(inDir, name),
                  ).then(changed),
                );
              else
                setStatus(
                  `Deleted ${name}. Undo is not available because the connection was lost.`,
                );
              void changed();
            })
            .catch((failure: unknown) =>
              setStatus(`Could not delete ${name}. ${asSentence(failureText(failure))}`),
            ),
      },
    ];
    showSheet(
      {
        title: name,
        options: [...options.map((option) => option.label), "Cancel"],
        cancelButtonIndex: options.length,
        destructiveButtonIndex: options.findIndex((option) => option.destructive === true),
      },
      (index) => options[index]?.act(),
    );
  }

  /** What the head's ⋯ has: what is made in the folder on screen, and which files show. */
  function openFolderMenu() {
    const acts = [
      () => newFile(dir),
      () => newFolder(dir),
      () => void upload(dir),
      () => {
        showIgnoredNow = !showIgnored;
        setShowIgnored(showIgnoredNow);
      },
    ];
    showSheet(
      {
        title: dir === "" ? "Files" : baseName(dir),
        options: [
          "New file",
          "New folder",
          "Upload files",
          showIgnored ? "Hide ignored files" : "Show ignored files",
          "Cancel",
        ],
        cancelButtonIndex: 4,
      },
      (index) => acts[index]?.(),
    );
  }

  const rows = useMemo((): readonly Listed[] | null => {
    if (entries === null) return null;
    const here = entries.map((entry) => ({
      path: childPath(dir, entry.name),
      kind: entry.kind,
      entry,
    }));
    if (typed === "" || found === null) return here;
    return [...here, ...foundElsewhere(found, dir).map((each) => ({ ...each, entry: null }))];
  }, [entries, found, dir, typed]);
  const note =
    typed !== ""
      ? found === null || searchProblem !== null
        ? searchProblem
        : foundNote(rows?.length ?? 0, word, found.length < FOUND_MOST && !counts.truncated)
      : counts.truncated
        ? `Showing ${entries?.length ?? 0} of ${counts.total} entries in ${where}.`
        : null;

  return (
    <View style={styles.screen}>
      <View style={styles.tools}>
        <View style={styles.find}>
          <Icon name="magnifyingglass" size={14} color={colors.muted} />
          <TextInput
            style={styles.findInput}
            // Uncontrolled: a field given back its own text while the list re-filters lost letters typed fast.
            onChangeText={setMatch}
            placeholder="Search files"
            accessibilityLabel="Search files"
            placeholderTextColor={colors.muted}
            clearButtonMode="while-editing"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
          />
        </View>
        <More label="Folder actions" onPress={openFolderMenu} />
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
      {rows === null ? (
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
          data={rows}
          // Read from the top: a file added above shows, rather than the rows on screen held in place.
          maintainVisibleContentPosition={{ disabled: true }}
          keyExtractor={(row) => row.path}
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
            const { path, kind, entry } = item;
            const name = baseName(path);
            const badge = git.get(path);
            const isDir = kind === "directory";
            return (
              <View
                style={[
                  styles.row,
                  path === opened && styles.opened,
                  entry?.ignored === true && styles.ignored,
                ]}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={entry === null ? path : name}
                  accessibilityHint={badge === undefined ? undefined : "Changed in git"}
                  accessibilityState={{ selected: path === opened }}
                  onPress={() => {
                    if (isDir) onOpenDir(path);
                    else if (kind === "file" || entry?.targetInside === true) {
                      const filePath = pathOf(path);
                      if (filePath !== null) onOpenFile(filePath);
                    } else setStatus(`${name} is a link to a place outside the folder.`);
                  }}
                  onLongPress={() => openMenu(item)}
                  style={({ pressed }) => [styles.open, pressed && styles.pressed]}
                >
                  <Icon
                    name={isDir ? "folder" : kind === "symlink" ? "link" : "doc"}
                    size={18}
                    color={isDir ? colors.accent : colors.muted}
                  />
                  <View style={styles.names}>
                    <Text style={styles.name} numberOfLines={1}>
                      {name}
                    </Text>
                    {entry !== null ? null : (
                      <Text style={styles.size} numberOfLines={1}>
                        {parentOf(path) === "" ? "Chat folder" : parentOf(path)}
                      </Text>
                    )}
                  </View>
                  {badge === undefined ? null : <Text style={styles.badge}>{badge}</Text>}
                  {isDir || entry === null ? null : (
                    <Text style={styles.size}>{sizeText(entry.size)}</Text>
                  )}
                </Pressable>
                <More label={`More for ${name}`} onPress={() => openMenu(item)} />
              </View>
            );
          }}
        />
      )}
    </View>
  );
}

function More({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.more, pressed && styles.pressed]}
    >
      <Icon name="ellipsis" size={18} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  center: { alignItems: "center", gap: 10, padding: 24 },
  tools: { flexDirection: "row", alignItems: "center", paddingLeft: 16, paddingVertical: 8 },
  more: {
    width: 48,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
  },
  find: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  findInput: { flex: 1, color: colors.text, fontSize: 15, paddingVertical: 8 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  open: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingLeft: 16,
    paddingVertical: 6,
    minHeight: 48,
  },
  names: { flex: 1, gap: 2 },
  opened: { backgroundColor: colors.surface },
  ignored: { opacity: 0.6 },
  pressed: { backgroundColor: colors.surface },
  name: { color: colors.text, fontSize: 16 },
  badge: { color: colors.warning, fontSize: 13, fontWeight: "700", fontFamily: "Menlo" },
  size: { color: colors.muted, fontSize: 13 },
  status: { color: colors.muted, fontSize: 13, paddingHorizontal: 16, paddingVertical: 4 },
  problem: { color: colors.danger, fontSize: 14, paddingHorizontal: 16, paddingVertical: 6 },
  muted: { color: colors.muted, fontSize: 14 },
  empty: { color: colors.muted, fontSize: 15, padding: 16 },
  note: { color: colors.muted, fontSize: 13, padding: 16 },
});
