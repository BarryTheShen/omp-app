/**
 * What is inside a ZIP, TAR or TAR.GZ, as the web app's Files panel lists it (`ArchiveView.tsx`): the server reads its
 * names, and nothing is unpacked. A tap opens and shuts a folder.
 */
import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  type WorkspaceArchiveEntry,
  WorkspaceFilesPort,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { FlashList } from "@shopify/flash-list";
import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useAnswer } from "../../ui/src/panels/files/answer";
import { archiveRows, archiveTree, openAtFirst } from "../../ui/src/panels/files/archive";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { sizeText } from "./attachments";
import { Icon } from "./chrome";
import { colors } from "./theme";

export function ArchivePane({
  client,
  folder,
  path,
}: {
  client: AppClient;
  folder: FolderPath;
  path: WorkspaceRelativePath;
}) {
  const ask = useCallback(
    () => client.port(WorkspaceFilesPort).archive({ folder, path }),
    [client, folder, path],
  );
  const { answer, failure } = useAnswer(ask);
  useWaitProbe(client, "files: an archive", answer === null && failure === null, "files");
  if (failure !== null) return <Text style={styles.said}>Could not list it: {failure}</Text>;
  if (answer === null)
    return (
      <View style={styles.waits}>
        <ActivityIndicator color={colors.muted} />
        <Text style={styles.said}>Reading what is inside…</Text>
      </View>
    );
  if (answer.state === "damaged")
    return (
      <Text style={styles.said}>
        What is inside cannot be listed: this archive is damaged, or a part of it is missing.
      </Text>
    );
  if (answer.entries.length === 0 && !answer.more)
    return <Text style={styles.said}>This archive is empty.</Text>;
  return <Entries entries={answer.entries} more={answer.more} />;
}

function Entries({ entries, more }: { entries: readonly WorkspaceArchiveEntry[]; more: boolean }) {
  const tree = useMemo(() => archiveTree(entries), [entries]);
  const [open, setOpen] = useState(() => openAtFirst(tree));
  const rows = useMemo(() => archiveRows(tree, open), [tree, open]);
  const files = entries.filter(({ directory }) => directory !== true).length;
  const unpacked = tree.reduce((sum, { size }) => sum + size, 0);
  const toggle = (path: string): void => {
    const next = new Set(open);
    if (!next.delete(path)) next.add(path);
    setOpen(next);
  };
  return (
    <View style={styles.fill}>
      <View style={styles.fill}>
        <FlashList
          data={rows}
          extraData={open}
          automaticallyAdjustsScrollIndicatorInsets={false}
          keyExtractor={({ node }, at) => `${at} ${node.path}`}
          renderItem={({ item: { node, depth } }) => {
            const isFolder = node.children !== null;
            const isOpen = open.has(node.path);
            return (
              <Pressable
                disabled={!isFolder}
                accessibilityRole={isFolder ? "button" : "text"}
                accessibilityState={isFolder ? { expanded: isOpen } : {}}
                onPress={() => toggle(node.path)}
                style={({ pressed }) => [
                  styles.row,
                  { paddingLeft: 12 + Math.min(depth, 10) * 16 },
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.arrow}>
                  {isFolder ? (
                    <Icon
                      name={isOpen ? "chevron.down" : "chevron.right"}
                      size={11}
                      color={colors.muted}
                    />
                  ) : null}
                </View>
                <Icon name={isFolder ? "folder" : "doc"} size={16} color={colors.muted} />
                <Text style={styles.name} numberOfLines={1} ellipsizeMode="middle">
                  {node.name}
                </Text>
                <Text style={styles.size}>{sizeText(node.size)}</Text>
              </Pressable>
            );
          }}
        />
      </View>
      <Text style={styles.foot}>
        {more
          ? `The first ${entries.length.toLocaleString()} names; there are more.`
          : `${files.toLocaleString()} ${files === 1 ? "file" : "files"}, ${sizeText(unpacked)} unpacked.`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  waits: { flexDirection: "row", alignItems: "center", paddingLeft: 12 },
  said: { color: colors.muted, fontSize: 14, padding: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, paddingRight: 12 },
  pressed: { opacity: 0.6 },
  arrow: { width: 14, alignItems: "center" },
  name: { flex: 1, color: colors.text, fontSize: 15 },
  size: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  foot: {
    color: colors.muted,
    fontSize: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
});
