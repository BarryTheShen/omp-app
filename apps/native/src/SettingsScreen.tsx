/**
 * Settings, as the omp app shows them on a phone (`docs/using.md`, "Settings"): a search box, then the sections as rows
 * with ›, each a screen of its own: the app's own (App) and omp's tabs (Appearance, Model, Interaction, …), each with
 * how many of its settings this scope's file changes. Every folder or This folder chooses which file a change goes to.
 * As you type, what the search finds shows in the sections' place, under each tab's name. The omp release the settings
 * were read from is named at the foot. A wide window has the same parts beside each other (`settings/SettingsColumns`).
 */
import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useNewChatsOn } from "../../ui/src/chat/newChatsOn";
import { OMP } from "../../ui/src/ompName";
import { appSectionsMatching, findsSharing } from "../../ui/src/settings/appSections";
import { changedHere, firstFound, matches } from "../../ui/src/settings/model";
import { Icon } from "./chrome";
import { Button } from "./dashboard/kit";
import { SearchField } from "./SearchField";
import { ShareSwitch } from "./ShareSwitch";
import { type AppPart, partOf } from "./settings/appParts";
import { SECTIONS } from "./settings/phoneSections";
import { SettingRow } from "./settings/SettingRow";
import { type Settings, setThisFolder, useSettings } from "./settings/useSettings";
import { colors } from "./theme";
import { useToTop } from "./toTop";

export function SettingsScreen({
  client,
  folder,
  onTab,
  onApp,
  onPart,
}: {
  client: AppClient;
  /** The chat list's folder: This folder's `.omp`. */
  folder: FolderPath | null;
  onTab: (tabId: string, label: string) => void;
  /** Settings → App. */
  onApp: () => void;
  /** One of the app's parts, which a search found. */
  onPart: (part: AppPart) => void;
}) {
  const settings = useSettings(client, folder);
  const atTop = useToTop();
  const [query, setQuery] = useState("");
  const searched = query.trim();
  return (
    <ScrollView
      automaticallyAdjustsScrollIndicatorInsets={false}
      scrollsToTop={atTop}
      style={styles.screen}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
    >
      <SearchField words="Search the settings" style={styles.search} onQuery={setQuery} />
      <ScopeSwitch settings={settings} folder={folder} />
      <Problems settings={settings} />
      {searched !== "" ? (
        <SearchResults client={client} settings={settings} query={searched} onPart={onPart} />
      ) : (
        <Sections settings={settings} onApp={onApp} onTab={onTab} />
      )}
    </ScrollView>
  );
}

/** Why the settings could not be read. */
export function Problems({ settings: { problem, config } }: { settings: Settings }) {
  return (
    <>
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      {config.problem === null ? null : <Text style={styles.problem}>{config.problem}</Text>}
    </>
  );
}

/** The sections: App, omp's tabs, and the omp release at the foot. */
export function Sections({
  settings: { data, visible, config, layer },
  chosen,
  onApp,
  onTab,
}: {
  settings: Settings;
  /** The one that shows beside the list (`sectionOf`); absent where each opens over it. */
  chosen?: string;
  onApp: () => void;
  onTab: (tabId: string, label: string) => void;
}) {
  const changedIn = (tabId: string) =>
    visible.filter((def) => def.tab === tabId && changedHere(config.entries.get(def.key), layer))
      .length;
  const lit = (id: string) => (chosen === undefined ? undefined : chosen === id);
  return (
    <View style={styles.list}>
      <SectionRow label="App" chosen={lit("app")} onPress={onApp} />
      <Text style={styles.heading}>{OMP}</Text>
      {(data?.tabs ?? []).map((tab) => {
        const changed = changedIn(tab.id);
        return (
          <SectionRow
            key={tab.id}
            label={tab.label}
            note={changed === 0 ? undefined : `${changed} changed`}
            chosen={lit(tab.id)}
            onPress={() => onTab(tab.id, tab.label)}
          />
        );
      })}
      {data === null ? <Text style={styles.muted}>Loading the settings…</Text> : null}
      {data === null ? null : (
        <Text style={styles.foot}>
          {OMP} {data.omp}
        </Text>
      )}
    </View>
  );
}

export function SectionRow({
  label,
  note,
  chosen,
  onPress,
}: {
  label: string;
  note?: string;
  /** Whether its page shows beside the list; undefined: it opens over it (›). */
  chosen?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={note === undefined ? label : `${label}, ${note}`}
      accessibilityState={chosen === undefined ? undefined : { selected: chosen }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.section,
        chosen === true && styles.chosen,
        pressed && styles.pressed,
      ]}
    >
      <Text style={styles.sectionText}>{label}</Text>
      {/* The count gives way to the page's name at the largest text sizes. */}
      {note === undefined ? null : (
        <Text style={styles.note} maxFontSizeMultiplier={1.6}>
          {note}
        </Text>
      )}
      {chosen === undefined ? <Icon name="chevron.right" size={12} color={colors.muted} /> : null}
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
            [false, "All folders"],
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
            <Text
              style={[styles.toggleText, settings.thisFolder === here && styles.toggleOnText]}
              maxFontSizeMultiplier={1.6}
            >
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.muted}>
        {settings.thisFolder
          ? `Saved in ${folder}/.omp for this folder only`
          : "Saved for all folders"}
      </Text>
    </View>
  );
}

/** What the search finds: the App screen's sections first, then omp's settings under each tab's name in omp's order. */
export function SearchResults({
  client,
  settings,
  query,
  onPart,
}: {
  client: AppClient;
  settings: Settings;
  /** What was typed, without spaces around it. */
  query: string;
  onPart: (part: AppPart) => void;
}) {
  const needle = query.toLowerCase();
  /** The search whose finds are all asked for. */
  const [whole, setWhole] = useState<string | null>(null);
  const found = settings.visible.filter((def) => matches(def, needle));
  const first = whole === needle ? found : firstFound(found, needle);
  const { programs } = useNewChatsOn(client);
  const sections = appSectionsMatching(needle, true, SECTIONS, programs.length > 0);
  const sharing = findsSharing(needle);
  if (found.length === 0 && sections.length === 0 && !sharing)
    return <Text style={styles.muted}>No settings match “{query}”.</Text>;
  return (
    <View>
      {sections.length === 0 ? null : (
        <View>
          <Text style={styles.heading}>App</Text>
          {sections.map((section) => (
            <SectionRow
              key={section.id}
              label={section.title}
              onPress={() => onPart(partOf(section.id))}
            />
          ))}
        </View>
      )}
      {sharing ? (
        <View>
          <Text style={styles.heading}>Ports panel</Text>
          <View style={styles.sharing}>
            <ShareSwitch client={client} />
          </View>
        </View>
      ) : null}
      {(settings.data?.tabs ?? []).map((tab) => {
        const inTab = first.filter((def) => def.tab === tab.id);
        if (inTab.length === 0) return null;
        return (
          <View key={tab.id}>
            <Text style={styles.heading}>{tab.label}</Text>
            {inTab.map((def) => (
              <SettingRow key={def.key} def={def} settings={settings} searched />
            ))}
          </View>
        );
      })}
      {first.length === found.length ? null : (
        <View style={styles.rest}>
          <Button
            label={`Show ${found.length - first.length} more`}
            onPress={() => setWhole(needle)}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  search: { marginHorizontal: 16, marginVertical: 12 },
  list: { paddingBottom: 32 },
  heading: {
    color: colors.text,
    fontSize: 15,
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
  chosen: { backgroundColor: colors.surface },
  pressed: { backgroundColor: colors.surface },
  sectionText: { flex: 1, color: colors.text, fontSize: 16 },
  note: { color: colors.accent, fontSize: 13 },
  muted: { color: colors.muted, fontSize: 13, paddingHorizontal: 16, paddingVertical: 6 },
  problem: { color: colors.danger, fontSize: 13, paddingHorizontal: 16, paddingVertical: 4 },
  sharing: { paddingHorizontal: 16 },
  rest: { alignItems: "center", paddingVertical: 16 },
  foot: { color: colors.muted, fontSize: 12, paddingHorizontal: 16, paddingTop: 18 },
  scope: { gap: 2 },
  toggle: {
    flexDirection: "row",
    marginHorizontal: 16,
    padding: 2,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  toggleItem: { flex: 1, alignItems: "center", paddingVertical: 7, borderRadius: 8 },
  toggleOn: { backgroundColor: colors.border },
  toggleText: { color: colors.muted, fontSize: 14 },
  toggleOnText: { color: colors.text, fontWeight: "600" },
});
