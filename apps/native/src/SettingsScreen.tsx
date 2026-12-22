/**
 * Settings, as the omp app shows them on a phone (`docs/using.md`, "Settings"): a search box, then the sections as rows
 * with ›, each a screen of its own: the app's own (App) and omp's tabs (Appearance, Model, Interaction, …), each with
 * how many of its settings this scope's file changes. Every folder or This folder chooses which file a change goes to.
 * As you type, what the search finds shows in the sections' place, under each tab's name. The omp release the settings
 * were read from is named at the foot.
 */
import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { APP_SECTIONS, appSectionsMatching } from "../../ui/src/settings/appSections";
import { changedHere, matches } from "../../ui/src/settings/model";
import { Icon } from "./chrome";
import { SettingRow } from "./settings/SettingRow";
import { type Settings, setThisFolder, useSettings } from "./settings/useSettings";
import { colors } from "./theme";

/**
 * The web's App sections (`appSections.ts`) that this phone's App screen has: a search finds them by their title or
 * words and opens the App screen at them (it found only omp's settings: "voice" missed Voice input; live test,
 * 2026-12-11). Themes, Set up, Workspaces and Keys are the desktop's.
 */
const PHONE_SECTIONS = new Set([
  "version",
  "look",
  "group-tools",
  "voice",
  "quick-prompts",
  "server",
  "omp",
  "search",
  "devices",
  "notifications",
  "sharing",
  "debug-log",
]);
/** What a search looks through: those, and the ones only this app has. */
const SECTIONS = [
  ...APP_SECTIONS.filter((section) => PHONE_SECTIONS.has(section.id)),
  {
    id: "stay",
    title: "Stay connected",
    words: "connection disconnect background leave away minutes battery reconnect",
  },
];

export function SettingsScreen({
  client,
  folder,
  onTab,
  onApp,
}: {
  client: AppClient;
  /** The chat list's folder: This folder's `.omp`. */
  folder: FolderPath | null;
  onTab: (tabId: string, label: string) => void;
  /** Settings → App, at one of its sections (`PHONE_SECTIONS`) when a search found it. */
  onApp: (section?: string) => void;
}) {
  const settings = useSettings(client, folder);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const { data, problem, visible, config, layer } = settings;
  const changedIn = (tabId: string) =>
    visible.filter((def) => def.tab === tabId && changedHere(config.entries.get(def.key), layer))
      .length;
  return (
    <ScrollView
      automaticallyAdjustsScrollIndicatorInsets={false}
      style={styles.screen}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      <View style={styles.search}>
        <Icon name="magnifyingglass" size={14} color={colors.muted} />
        <TextInput
          style={styles.searchInput}
          // Uncontrolled: a field given back its own text while the list re-filters lost letters typed fast.
          onChangeText={setQuery}
          placeholder="Search the settings"
          accessibilityLabel="Search the settings"
          placeholderTextColor={colors.muted}
          clearButtonMode="while-editing"
          autoCapitalize="none"
          autoCorrect={false}
        />
      </View>
      <ScopeSwitch settings={settings} folder={folder} />
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      {config.problem === null ? null : <Text style={styles.problem}>{config.problem}</Text>}
      {needle !== "" ? (
        <SearchResults settings={settings} needle={needle} query={query.trim()} onApp={onApp} />
      ) : (
        <View style={styles.list}>
          <SectionRow label="App" onPress={() => onApp()} />
          <Text style={styles.heading}>omp</Text>
          {(data?.tabs ?? []).map((tab) => {
            const changed = changedIn(tab.id);
            return (
              <SectionRow
                key={tab.id}
                label={tab.label}
                note={changed === 0 ? undefined : `${changed} changed`}
                onPress={() => onTab(tab.id, tab.label)}
              />
            );
          })}
          {data === null ? <Text style={styles.muted}>Reading omp's settings…</Text> : null}
          {data === null ? null : <Text style={styles.foot}>omp {data.omp}</Text>}
        </View>
      )}
    </ScrollView>
  );
}

function SectionRow({
  label,
  note,
  onPress,
}: {
  label: string;
  note?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={note === undefined ? label : `${label}, ${note}`}
      onPress={onPress}
      style={({ pressed }) => [styles.section, pressed && styles.pressed]}
    >
      <Text style={styles.sectionText}>{label}</Text>
      {note === undefined ? null : <Text style={styles.note}>{note}</Text>}
      <Icon name="chevron.right" size={12} color={colors.muted} />
    </Pressable>
  );
}

/** Every folder (omp's settings file) or This folder (its `.omp`), and where a change goes. */
export function ScopeSwitch({
  settings,
  folder,
}: {
  settings: Settings;
  folder: FolderPath | null;
}) {
  if (folder === null) return null;
  return (
    <View style={styles.scope}>
      <View style={styles.toggle} accessibilityRole="radiogroup">
        {(
          [
            [false, "Every folder"],
            [true, "This folder"],
          ] as const
        ).map(([here, label]) => (
          <Pressable
            key={label}
            accessibilityRole="radio"
            accessibilityState={{ checked: settings.thisFolder === here }}
            onPress={() => setThisFolder(here)}
            style={[styles.toggleItem, settings.thisFolder === here && styles.toggleOn]}
          >
            <Text style={[styles.toggleText, settings.thisFolder === here && styles.toggleOnText]}>
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.muted}>
        {settings.thisFolder
          ? `Saved in ${folder}/.omp, for this folder only`
          : "Saved in omp's settings file, for every folder"}
      </Text>
    </View>
  );
}

/** What the search finds: the App screen's sections first, then omp's settings under each tab's name in omp's order. */
function SearchResults({
  settings,
  needle,
  query,
  onApp,
}: {
  settings: Settings;
  needle: string;
  query: string;
  onApp: (section?: string) => void;
}) {
  const found = settings.visible.filter((def) => matches(def, needle));
  const sections = appSectionsMatching(needle, true, SECTIONS);
  if (found.length === 0 && sections.length === 0)
    return <Text style={styles.muted}>No settings match “{query}”.</Text>;
  return (
    <View>
      {sections.length === 0 ? null : (
        <View>
          <Text style={styles.heading}>App</Text>
          {sections.map((section) => (
            <SectionRow key={section.id} label={section.title} onPress={() => onApp(section.id)} />
          ))}
        </View>
      )}
      {(settings.data?.tabs ?? []).map((tab) => {
        const inTab = found.filter((def) => def.tab === tab.id);
        if (inTab.length === 0) return null;
        return (
          <View key={tab.id}>
            <Text style={styles.heading}>{tab.label}</Text>
            {inTab.map((def) => (
              <SettingRow key={def.key} def={def} settings={settings} />
            ))}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    margin: 12,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: 16, paddingVertical: 9 },
  list: { paddingBottom: 32 },
  heading: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: "600",
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 6,
  },
  section: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  pressed: { backgroundColor: colors.surface },
  sectionText: { flex: 1, color: colors.text, fontSize: 16 },
  note: { color: colors.accent, fontSize: 13 },
  muted: { color: colors.muted, fontSize: 13, paddingHorizontal: 16, paddingVertical: 6 },
  problem: { color: colors.danger, fontSize: 13, paddingHorizontal: 16, paddingVertical: 4 },
  foot: { color: colors.muted, fontSize: 12, paddingHorizontal: 16, paddingTop: 18 },
  scope: { gap: 2 },
  toggle: {
    flexDirection: "row",
    marginHorizontal: 12,
    padding: 2,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  toggleItem: { flex: 1, alignItems: "center", paddingVertical: 7, borderRadius: 8 },
  toggleOn: { backgroundColor: colors.border },
  toggleText: { color: colors.muted, fontSize: 14 },
  toggleOnText: { color: colors.text, fontWeight: "600" },
});
