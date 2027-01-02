/**
 * A file as iOS shows it by itself (`previews.ts`), in the web view it has for it: a PDF or a document fits the width, is
 * scrolled and pinched larger, and its words are selected and copied; sound and video have iOS's own controls.
 */

import { DomWebView } from "@expo/dom-webview";
import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  type FolderPath,
  type WorkspaceRelativePath,
  type WorkspaceStatResult,
} from "@omp-app/contracts";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { baseName } from "../../ui/src/panels/files/names";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { serverOrigin } from "./connection";
import type { Downloading } from "./DownloadLine";
import { failureText } from "./fileTransfer";
import { openOutside } from "./outside";
import { bringPages, bringPreview } from "./previews";
import { colors } from "./theme";

/** A longer file is brought with a tap only. */
const AT_ONCE_BYTES = 16 * 1024 * 1024;

// A link tapped in a document leads to its page here, in the document's place and under its name, and the web view asks
// nobody before it goes. So a page that is not the file is stopped before anything of it runs, its address opens outside
// the app, and the document is back.
const LEAVES = `if (/^https?:$/.test(location.protocol)) {
  window.stop();
  window.webkit.messageHandlers.ReactNativeWebView.postMessage(location.href);
  history.back();
}
true;`;

// iOS draws a slide a few points wider than the screen: the page could be moved that far sideways, and the swipe back to
// the chat moved it instead. Nothing of a slide lies there.
const STANDS = `document.documentElement.style.overflowX = "hidden";
`;
const SLIDES = /\.(?:pp[st]|pot)[mx]?$/i;

/** A file that iOS shows, as its folder has it now; `uri` once this version is on the phone. */
export interface Previewed {
  readonly stat: WorkspaceStatResult;
  readonly uri: string | null;
  /** What iOS shows are the pages the server makes of it. */
  readonly pages: boolean;
}

/** Brings the file to the phone when it is not there yet (`file.uri`): at once, or for a longer one when asked to. */
export function usePreview(
  client: AppClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
  file: Previewed | null,
) {
  const stat = file?.stat;
  const pages = file?.pages === true;
  const version = stat === undefined ? null : `${stat.modifiedMs} ${stat.size} ${stat.hash}`;
  const [brought, setBrought] = useState<{ version: string; uri: string } | null>(null);
  const [coming, setComing] = useState<Downloading | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** The person's word on it; none yet, and its length decides. */
  const [asked, setAsked] = useState<boolean | null>(null);
  const uri = file?.uri ?? (brought?.version === version ? (brought?.uri ?? null) : null);
  const waiting = stat !== undefined && uri === null && (asked ?? stat.size <= AT_ONCE_BYTES);
  useWaitProbe(client, "files: a preview", waiting, "files");
  const now = useRef(stat);
  now.current = stat;
  useEffect(() => {
    if (!waiting || version === null || now.current === undefined) return;
    const controller = new AbortController();
    const name = baseName(path);
    setProblem(null);
    setComing({ name, got: 0, size: 0 });
    (pages ? bringPages : bringPreview)(
      client,
      serverOrigin(),
      folder,
      path,
      { stat: now.current },
      (got, size) => setComing({ name, got, size }),
      controller.signal,
    ).then(
      (here) => setBrought({ version, uri: here }),
      (failure: unknown) => {
        if (controller.signal.aborted) return;
        setProblem(`Could not load the preview. ${asSentence(failureText(failure))}`);
        setAsked(false);
      },
    );
    return () => {
      controller.abort();
      setComing(null);
    };
  }, [client, folder, path, version, pages, waiting]);
  return {
    uri,
    waiting,
    coming,
    problem,
    bring: () => setAsked(true),
    cancel: () => setAsked(false),
  };
}

export function Preview({ uri }: { uri: string }) {
  return (
    <View style={styles.fill} testID="file-preview">
      <DomWebView
        source={{ uri }}
        style={styles.page}
        injectedJavaScriptBeforeContentLoaded={SLIDES.test(uri) ? STANDS + LEAVES : LEAVES}
        onMessage={({ nativeEvent }) => openOutside(nativeEvent.data)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { backgroundColor: colors.background },
});
