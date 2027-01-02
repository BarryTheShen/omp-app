/**
 * A file of a chat's folder, over the screen, as the omp app's viewer shows it on a phone (`apps/ui/src/panels/files/
 * FileViewer.tsx`, same limits: `viewer.ts`). Text and code in a fixed-width face (Wrap); Markdown (its links open from
 * its own folder), a web page, an SVG, a table, a notebook and JSON as what they are, or as their source; pictures to fit
 * or at full size; the names inside an archive. Text up to 2 MB is editable and saved over the version read only, so a
 * file an agent changed meanwhile is never overwritten without asking; a longer text shows its first 2 MB (Load all).
 * What iOS shows by itself (PDF, Word, PowerPoint, Excel, sound, video; `previews.ts`), it shows here, and OpenDocument
 * as the pages the server makes of it. Anything else shows its name, size and time, and Share hands it to iOS (Save to
 * Files, another app). An HTML file is also shared as a page (`pageShares.ts`). The file is watched: a change on disk
 * shows at once, or waits while you edit.
 */

import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  asSentence,
  type FolderPath,
  WorkspaceFilesPort,
  WorkspaceRelativePath,
  type WorkspaceStatResult,
} from "@omp-app/contracts";
import { useHeaderHeight } from "@react-navigation/elements";
import { useNavigation, usePreventRemove } from "@react-navigation/native";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { begun, moment } from "../../ui/src/clock";
import { baseName, childPath, conflictCopyName, parentOf } from "../../ui/src/panels/files/names";
import { isWhole, openedFiles } from "../../ui/src/panels/files/openedFiles";
import { chooseViewer, isTabbed, TEXT_EDIT_BYTES } from "../../ui/src/panels/files/viewer";
import { watchHub } from "../../ui/src/panels/files/watchHub";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { offerUndo } from "../../ui/src/undoOffer";
import { ArchivePane } from "./ArchivePane";
import { sizeText } from "./attachments";
import { CodeView } from "./CodeView";
import { serverOrigin } from "./connection";
import { DownloadLine, useDownloadToShare } from "./DownloadLine";
import { FramedPage } from "./FramedPage";
import {
  boxAfterRead,
  dropEdit,
  type FileEdit,
  keepEdit,
  keptEdit,
  markUnsaved,
} from "./fileEdits";
import { type FileHere, failureText, readFile, writeBytes } from "./fileTransfer";
import { JsonPane } from "./JsonPane";
import { keepFile, keptFile } from "./keptFiles";
import { LinkPlace } from "./links";
import MergeDom from "./MergeDom";
import { NotebookPane } from "./NotebookPane";
import { Preview, type Previewed, usePreview } from "./Preview";
import { pageOffer, sharePage, stopShare, useShares } from "./pageShares";
import { sayFailure } from "./panelReads";
import { isText, jsonOf, OTHER_VIEWS, type PhoneChoice, phoneViewer } from "./phoneViewer";
import { pictureFile } from "./pictures";
import { bringPreview, isPreviewed, previewHere, previewKept } from "./previews";
import { Md } from "./Rows";
import { SharedRow } from "./SharedRow";
import { Sheet, SheetHead } from "./Sheet";
import { TablePane } from "./TablePane";
import { colors, webLook } from "./theme";
import { useToTop } from "./toTop";
import { decodeText, encodeUtf8 } from "./utf8";

/** How soon after a change to the text it is kept on the phone. */
const KEEP_AFTER_MS = 600;
/** A file that is not there any more, whose unsaved changes are. */
const GONE: WorkspaceStatResult = {
  kind: "file",
  size: 0,
  modifiedMs: 0,
  hash: null,
  mediaType: "text/plain",
};
const TEXT: PhoneChoice = chooseViewer("text/plain", 0);
/** None of the app's own viewers. */
const NONE: PhoneChoice = { kind: "other", editable: false, partial: false, sniff: false };

type Shown =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | {
      readonly kind: "open";
      readonly stat: WorkspaceStatResult;
      readonly choice: PhoneChoice;
      /** The file's text (its first 2 MB when `partial`); null for a file that is not text. */
      readonly text: string | null;
      /** A picture as a data address. */
      readonly image: string | null;
      /** A file iOS shows by itself. */
      readonly preview: Previewed | null;
      readonly partial: boolean;
    };

interface FileProps {
  client: AppClient;
  folder: FolderPath;
  path: WorkspaceRelativePath;
  /** A link in its text: another file of the folder. */
  onOpenFile: (folder: FolderPath, path: WorkspaceRelativePath) => void;
}

/** Changes to a file that are not saved: they are kept as it leaves the screen, unless they were given up before. */
export interface Unsaved {
  readonly giveUp: () => void;
}

export function askToClose(name: string, close: () => void): void {
  Alert.alert("Close without saving?", `Your changes to ${name} are not saved.`, [
    { text: "Keep editing", style: "cancel" },
    { text: "Close", style: "destructive", onPress: close },
  ]);
}

/** Both texts of a file that changed since it was read. */
interface Merging {
  readonly disk: string;
  /** The version on disk, which a save goes over; null when the file is gone. */
  readonly hash: string | null;
  readonly mine: string;
  /** The right side, as it is edited. */
  readonly merged: string;
  /** Why the last press did nothing: both texts stay. */
  readonly problem?: string;
}

/** A file on a screen of its own, its name in the bar over it. */
export function FileScreen(file: FileProps) {
  const navigation = useNavigation();
  const headerHeight = useHeaderHeight();
  const name = baseName(file.path);
  const [unsaved, setUnsaved] = useState<Unsaved | null>(null);
  useEffect(() => {
    navigation.setOptions({ title: unsaved === null ? name : `${name} · edited` });
  }, [navigation, name, unsaved]);
  usePreventRemove(unsaved !== null, ({ data }) =>
    askToClose(name, () => {
      unsaved?.giveUp();
      navigation.dispatch(data.action);
    }),
  );
  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior="padding"
      keyboardVerticalOffset={headerHeight}
    >
      <FileContent {...file} onUnsaved={setUnsaved} />
    </KeyboardAvoidingView>
  );
}

/** What a file shows, and what can be done with it: on its own screen, and under its folder's list (`FilePane`). */
export function FileContent({
  client,
  folder,
  path,
  onOpenFile,
  onUnsaved,
}: FileProps & {
  /** There are changes not saved; null once there are none. */
  onUnsaved: (unsaved: Unsaved | null) => void;
}) {
  const name = baseName(path);
  const atTop = useToTop();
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
  const preview = usePreview(client, folder, path, shown.kind === "open" ? shown.preview : null);
  const read = shown.kind === "open" ? shown.choice.kind : "other";
  const [merging, setMerging] = useState<Merging | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const text = shown.kind === "open" ? shown.text : null;
  const lines = useMemo(
    () => (read === "json" && text !== null ? jsonOf(path, text) : null),
    [read, path, text],
  );
  // JSON that cannot be read is its text.
  const kind = read === "json" && lines === null ? "text" : read;
  const [shares, readShares] = useShares(client, kind === "html");
  const page = pageOffer(shares, kind, folder, path);
  const dirty = draft !== null && draft !== text;
  /** A long text loaded whole: a change of its file does not take the reader back to the start of it. */
  const isAllOfLong = shown.kind === "open" && shown.choice.partial && !shown.partial;
  const givenUp = useRef(false);
  useEffect(() => {
    onUnsaved(
      dirty
        ? {
            giveUp: () => {
              givenUp.current = true;
              void dropEdit(folder, path);
            },
          }
        : null,
    );
  }, [dirty, folder, path, onUnsaved]);

  /** Changes the app was closed on go on: `onDisk` is the version there is now. */
  const takeUp = useCallback((kept: FileEdit, onDisk: string | null) => {
    setDraft(kept.text);
    setBase(kept.base);
    setChangedOnDisk(kept.base !== onDisk);
    setStatus(`Your unsaved changes from ${moment(kept.at)} were restored.`);
  }, []);
  const load = useCallback(
    async (all = false, first = false): Promise<void> => {
      const opened = openedFiles(client);
      const show = async (file: FileHere): Promise<void> => {
        const { stat } = file;
        if (stat.kind !== "file") {
          setShown({ kind: "failed", message: `${path} is not a file.` });
          return;
        }
        let choice = phoneViewer(client, path, stat);
        let read: string | null = file.text ?? null;
        let image: string | null = null;
        let previewed: Previewed | null = null;
        let partial = false;
        if (isPreviewed(path, file)) {
          choice = NONE;
          read = null;
          // One that came whole is put where iOS shows it from now; a longer one comes while its name stands here.
          const origin = serverOrigin();
          const here = isWhole(file)
            ? await bringPreview(client, origin, folder, path, file)
            : (file.uri ?? previewHere(origin, folder, path, stat));
          previewed = { stat, uri: here, pages: false };
        } else if (choice.kind === "pages") {
          read = null;
          const here = file.uri ?? previewHere(serverOrigin(), folder, path, stat);
          previewed = { stat, uri: here, pages: true };
        } else if (isText(choice.kind)) {
          if (!isWhole(file)) {
            const parts = await readFile(
              client,
              folder,
              path,
              choice.partial && !all ? TEXT_EDIT_BYTES : undefined,
            );
            partial = parts.read < parts.size;
            read = decodeText(parts.pieces, partial);
          }
          if (read === null) choice = NONE;
        } else {
          read = null;
          if (choice.kind === "image") {
            image =
              file.uri ??
              `data:${stat.mediaType};base64,${file.bytes ?? (await readFile(client, folder, path)).pieces.join("")}`;
          }
        }
        const kept = read !== null && choice.editable ? await keptEdit(folder, path) : null;
        // Edit was pressed, and maybe something typed, while this read was on its way.
        const box = boxAfterRead(now.current, read);
        if (box === "typed") {
          setChangedOnDisk(stat.hash !== now.current.base);
          return;
        }
        setDraft(box.draft);
        setShown({ kind: "open", stat, choice, text: read, image, preview: previewed, partial });
        setDeleted(false);
        if (kept === null || kept.text === read) {
          setBase(stat.hash);
          setChangedOnDisk(false);
        } else takeUp(kept, stat.hash);
      };
      // As the phone last had it (a picture as the text shows it), until its folder says whether it still is that.
      const before = first
        ? (pictureFile(serverOrigin(), folder, path) ??
          previewKept(serverOrigin(), folder, path) ??
          opened.kept(folder, path) ??
          keptFile(folder, path))
        : null;
      try {
        if (before !== null) {
          await show(before);
          if (await opened.current(folder, path, before)) return;
          if (now.current.dirty) {
            setChangedOnDisk(true);
            return;
          }
        }
        const file = await opened.open(folder, path);
        keepFile(folder, path, file);
        await show(file);
      } catch (failure) {
        const missing = failure instanceof AppFailure && failure.appError.code === "not_found";
        if (missing) keepFile(folder, path, null);
        // What is shown stays: the line went before its folder could say whether it changed, or it is gone from there.
        if (before !== null) {
          if (missing) setDeleted(true);
          else setStatus("Showing the last loaded version. Could not check for changes.");
          return;
        }
        const kept = missing ? await keptEdit(folder, path) : null;
        if (kept !== null) {
          // The file is gone, what was changed in it is not: saving puts it back.
          setShown({
            kind: "open",
            stat: GONE,
            choice: TEXT,
            text: "",
            image: null,
            preview: null,
            partial: false,
          });
          setDeleted(true);
          takeUp(kept, kept.base);
          return;
        }
        setShown({
          kind: "failed",
          message: missing
            ? `${path} is not in ${folder}.`
            : `Could not open the file. ${asSentence(failureText(failure))}`,
        });
      }
    },
    [client, folder, path, takeUp],
  );

  useEffect(() => {
    void load(false, true);
  }, [load]);

  // What is changed is on the phone a moment later, and at once as the app leaves the front, until it is saved.
  useEffect(() => {
    if (draft === null) return;
    if (!dirty) {
      void dropEdit(folder, path);
      return;
    }
    const keep = () => void keepEdit(folder, path, { text: draft, base });
    const timer = setTimeout(keep, KEEP_AFTER_MS);
    const watch = AppState.addEventListener("change", (state) => {
      if (state !== "active") keep();
    });
    return () => {
      clearTimeout(timer);
      watch.remove();
    };
  }, [draft, dirty, base, folder, path]);
  // Off the screen with changes (another file in its place, the panel shut): kept at once, not after the wait above.
  const typed = useRef<Omit<FileEdit, "at"> | null>(null);
  typed.current = dirty && draft !== null ? { text: draft, base } : null;
  useEffect(
    () => () => {
      if (typed.current !== null && !givenUp.current) void keepEdit(folder, path, typed.current);
    },
    [folder, path],
  );
  useEffect(() => (dirty ? markUnsaved({}) : undefined), [dirty]);
  /** The changes go; the file shows as it is on disk. */
  async function discard(): Promise<void> {
    setDraft(null);
    await dropEdit(folder, path);
    await load();
  }

  // A change on disk: its own save is no change; with nothing typed it shows at once, while editing it waits.
  const now = useRef({ base, draft, dirty, load, isAllOfLong });
  now.current = { base, draft, dirty, load, isAllOfLong };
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
          if (now.current.dirty || now.current.isAllOfLong) setChangedOnDisk(true);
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

  /** What went wrong, in the file's line and, while they show, beside both texts. */
  const failed = (why: string): void => {
    setStatus(why);
    setMerging((was) => (was === null ? null : { ...was, problem: why }));
  };

  /**
   * Saves the text over the version read, or as a file again when it was deleted; says its new version. A file that
   * changed once more shows beside `latest`: what was typed since the press, or the right side of the two texts.
   */
  async function write(
    mine: string,
    expected: string | null,
    done: string,
    latest = (): string => typed.current?.text ?? mine,
  ): Promise<string | null> {
    setBusy(true);
    try {
      const written = await writeBytes(client, folder, path, encodeUtf8(mine), expected);
      if (written.kind === "conflict") {
        await compare(latest());
        return null;
      }
      openedFiles(client).drop(folder, path);
      setBase(written.hash);
      setDeleted(false);
      setChangedOnDisk(false);
      setShown((was) => (was.kind === "open" ? { ...was, text: mine } : was));
      setStatus(done);
      return written.hash;
    } catch (failure) {
      failed(`Could not save the file. ${asSentence(failureText(failure))}`);
      return null;
    } finally {
      setBusy(false);
    }
  }

  function save(): void {
    const mine = draft ?? text;
    if (mine === null) return;
    if (deleted) {
      Alert.alert(
        "Restore the file?",
        `${name} was deleted on disk. Saving creates the file again with your text.`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Restore file", onPress: () => void write(mine, null, "Saved") },
        ],
      );
      return;
    }
    void write(mine, base, "Saved");
  }

  /** The file changed since it was read: both texts beside each other, and nothing is overwritten unless chosen. */
  async function compare(mine: string): Promise<void> {
    setBusy(true);
    try {
      let disk = "";
      let hash: string | null = null;
      try {
        hash = (await client.port(WorkspaceFilesPort).stat({ folder, path })).hash;
        disk = decodeText((await readFile(client, folder, path)).pieces) ?? "";
      } catch (failure) {
        if (!(failure instanceof AppFailure && failure.appError.code === "not_found"))
          throw failure;
      }
      setMerging({ disk, hash, mine, merged: mine });
    } catch (failure) {
      failed(`Could not load the file from disk. ${asSentence(failureText(failure))}`);
    } finally {
      setBusy(false);
    }
  }

  const settled = (): void => {
    setMerging(null);
    setDeleted(false);
    setChangedOnDisk(false);
  };

  /** Puts `text` back as unsaved edits of the version `hash`, in the box or, once closed, for its next opening. */
  async function bringBack(text: string, hash: string | null): Promise<void> {
    await keepEdit(folder, path, { text, base: hash });
    if (!mounted.current) return;
    await now.current.load();
    setDraft(text);
    setBase(hash);
    setStatus(null);
  }

  /** Saves the right side over the disk's text, which Undo writes back. */
  async function keepMine({ disk, hash, merged }: Merging): Promise<void> {
    const saved = await write(merged, hash, "Saved", () => merged);
    if (saved === null) return;
    setDraft(merged);
    settled();
    // A file deleted meanwhile had no text to put back.
    if (hash === null) return;
    offerUndo(`Saved over the version of ${name} on disk`, async () => {
      const back = await writeBytes(client, folder, path, encodeUtf8(disk), saved);
      if (back.kind === "conflict") throw new Error("The file has changed again");
      openedFiles(client).drop(folder, path);
      await bringBack(merged, back.hash);
    });
  }

  /** The disk's text shows; what was typed comes back with Undo. */
  async function takeTheirs({ hash, merged }: Merging): Promise<void> {
    settled();
    await discard();
    setStatus(null);
    offerUndo("Your edits were discarded", () => bringBack(merged, hash));
  }

  async function copyMine({ merged }: Merging): Promise<void> {
    const copy = conflictCopyName(name, new Date());
    const copyPath = WorkspaceRelativePath.parse(childPath(parentOf(path), copy));
    setBusy(true);
    try {
      const written = await writeBytes(client, folder, copyPath, encodeUtf8(merged), null);
      if (written.kind === "conflict") throw new Error(`${copy} already exists`);
      settled();
      await discard();
      setStatus(`Your version was saved as ${copy}`);
    } catch (failure) {
      failed(`Could not save the file. ${asSentence(failureText(failure))}`);
    } finally {
      setBusy(false);
    }
  }

  function share(): void {
    if (shown.kind !== "open") return;
    const { stat, image } = shown;
    // A picture or a preview on the screen is on the phone whole; of one shown as pages, only those are.
    const here: FileHere | null =
      image === null
        ? preview.uri === null || shown.preview?.pages === true
          ? openedFiles(client).kept(folder, path)
          : { stat, uri: preview.uri }
        : image.startsWith("data:")
          ? { stat, bytes: image.slice(image.indexOf(",") + 1) }
          : { stat, uri: image };
    const whole = changedOnDisk ? null : here;
    void download.start(path, name, setStatus, whole);
  }

  /** Shares the page, or stops: the list says how it is then, and what went wrong is told. */
  function changeShare(work: Promise<unknown>, failed: string): void {
    setBusy(true);
    setStatus(null);
    work
      .catch((failure: unknown) => setStatus(`${failed}: ${sayFailure(failure)}`))
      .finally(() => {
        setBusy(false);
        readShares();
      });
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
  /** Of what is folded and unfolded in it, nothing is known once it changed. */
  const version = `${stat.modifiedMs} ${stat.size}`;
  const textual = text !== null;
  const editing = draft !== null;
  /** The word for its other view, which is on the screen while `rendered`. */
  const other = textual && !editing ? OTHER_VIEWS[kind] : undefined;
  const asOther = other !== undefined && rendered;
  const linked = (content: ReactNode) => (
    <LinkPlace client={client} folder={folder} from={parentOf(path)} onOpenFile={onOpenFile}>
      {content}
    </LinkPlace>
  );
  return (
    <View style={styles.screen}>
      <View style={styles.bar}>
        {textual && !asOther ? (
          <Button label="Wrap" on={wrap} onPress={() => setWrap(!wrap)} />
        ) : null}
        {other === undefined ? null : (
          <Button label={rendered ? "Source" : other} onPress={() => setRendered(!rendered)} />
        )}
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
        {page === "share" ? (
          <Button
            label="Share as page"
            disabled={busy}
            onPress={() => changeShare(sharePage(client, folder, path), "Could not share the page")}
          />
        ) : null}
        <Button label="Share" disabled={busy} onPress={() => void share()} />
      </View>
      {typeof page === "string" ? null : (
        <View style={styles.shared} accessibilityLabel="Shared as a page">
          <SharedRow
            key={page.id}
            client={client}
            share={page}
            openLabel="Open in browser"
            onStop={() => changeShare(stopShare(client, page), "Could not stop sharing")}
            onEnded={readShares}
          />
        </View>
      )}
      {deleted ? (
        <Text style={styles.banner}>Deleted on disk. Saving restores the file.</Text>
      ) : null}
      {changedOnDisk ? (
        <View style={styles.bannerRow}>
          <Text style={[styles.banner, styles.grow]}>
            {isAllOfLong
              ? "Changed on disk since it was loaded."
              : "Changed on disk while you were editing."}
          </Text>
          <Button
            tall
            label={isAllOfLong ? "Reload" : "Compare"}
            onPress={() => void (isAllOfLong ? load(true) : compare(draft ?? text ?? ""))}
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
      <DownloadLine downloading={preview.coming} onCancel={preview.cancel} />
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
      ) : asOther && text !== null ? (
        kind === "markdown" ? (
          linked(
            <ScrollView
              automaticallyAdjustsScrollIndicatorInsets={false}
              scrollsToTop={atTop}
              contentContainerStyle={styles.page}
            >
              <Md text={text} />
            </ScrollView>,
          )
        ) : kind === "notebook" ? (
          linked(<NotebookPane text={text} />)
        ) : kind === "table" ? (
          <TablePane text={text} tabs={isTabbed(path)} complete={!shown.partial} name={name} />
        ) : lines !== null ? (
          <JsonPane key={version} lines={lines} name={name} />
        ) : (
          <FramedPage kind={kind === "drawing" ? "drawing" : "html"} text={text} />
        )
      ) : text !== null ? (
        <CodeView text={text} wrap={wrap} name={name} />
      ) : shown.image !== null ? (
        <ImageView uri={shown.image} fit={fit} name={name} />
      ) : preview.uri !== null ? (
        <Preview uri={preview.uri} />
      ) : kind === "archive" ? (
        <ArchivePane key={version} client={client} folder={folder} path={path} />
      ) : (
        <View style={styles.page}>
          <Fact label="Name" value={name} />
          <Fact label="Size" value={sizeText(stat.size)} />
          <Fact label="Changed" value={begun(moment(stat.modifiedMs))} />
          {shown.preview === null ? (
            <Text style={styles.muted}>
              The app cannot display this file. Use Share to open it in another app or save it to
              Files.
            </Text>
          ) : preview.waiting ? null : (
            <View style={styles.offer}>
              {preview.problem === null ? null : (
                <Text style={[styles.problem, styles.atLeft]}>{preview.problem}</Text>
              )}
              <Button
                label={preview.problem === null ? "Show" : "Try again"}
                onPress={preview.bring}
              />
            </View>
          )}
        </View>
      )}
      <Sheet visible={merging !== null} onClose={() => setMerging(null)}>
        {merging === null ? null : (
          <>
            <SheetHead
              title="File changed"
              left={{ label: "Cancel", onPress: () => setMerging(null) }}
              right={{
                label: merging.merged === merging.mine ? "Keep mine" : "Save merged",
                disabled: busy,
                onPress: () => void keepMine(merging),
              }}
            />
            <Text style={styles.status}>
              An agent or another program changed {name}. Your version is on the right, where you
              can edit it before you save.
            </Text>
            {merging.problem === undefined ? null : (
              <Text accessibilityRole="alert" style={styles.problem}>
                {merging.problem}
              </Text>
            )}
            <View style={styles.choices}>
              <Button
                tall
                label="Take theirs"
                disabled={busy}
                onPress={() => void takeTheirs(merging)}
              />
              <Button
                tall
                label="Save mine as copy"
                disabled={busy}
                onPress={() => void copyMine(merging)}
              />
            </View>
            <MergeDom
              key={merging.hash}
              disk={merging.disk}
              mine={merging.mine}
              path={path}
              look={webLook()}
              onChange={async (merged) =>
                setMerging((was) => (was === null ? was : { ...was, merged }))
              }
              dom={{ containerStyle: { flex: 1 } }}
            />
          </>
        )}
      </Sheet>
    </View>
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
  tall = false,
}: {
  label: string;
  onPress: () => void;
  on?: boolean;
  primary?: boolean;
  disabled?: boolean;
  /** As high as a finger needs, where it stands by itself. */
  tall?: boolean;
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
        tall && styles.tall,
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
  offer: { alignItems: "flex-start", gap: 12, paddingTop: 12 },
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
  tall: { minHeight: 44 },
  on: { backgroundColor: colors.surface },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  dim: { opacity: 0.5 },
  buttonLabel: { color: colors.text, fontSize: 14 },
  primaryLabel: { color: colors.onAccent, fontWeight: "600" },
  banner: { color: colors.warning, fontSize: 13, paddingHorizontal: 12, paddingVertical: 6 },
  shared: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  choices: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 8,
  },
  bannerRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingRight: 12 },
  status: { color: colors.muted, fontSize: 13, paddingHorizontal: 12, paddingVertical: 4 },
  muted: { color: colors.muted, fontSize: 14, paddingHorizontal: 12 },
  problem: { color: colors.danger, fontSize: 15, textAlign: "center" },
  atLeft: { textAlign: "left" },
  page: { padding: 12 },
  code: { color: colors.text, fontFamily: "Menlo", fontSize: 12.5, lineHeight: 18 },
  editor: { flex: 1, padding: 12 },
  fit: { flex: 1, width: "100%", minHeight: 240 },
  fact: { flexDirection: "row", gap: 12, paddingVertical: 6 },
  factLabel: { color: colors.muted, fontSize: 15, width: 80 },
  factValue: { color: colors.text, fontSize: 15, flex: 1 },
});
