/**
 * Settings in a wide window: the search and the sections at the left, and at the right the page of the chosen one, or
 * what the search finds, in its place. The pages are the phone's own. Which one is open comes from the screen's route
 * (`place.ts`); a page opened from a page takes its place, with a line at its top that goes back, and the first waits
 * under it as it was.
 */
import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import {
  memo,
  type ReactNode,
  type Ref,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  type TextInputInstance,
  View,
} from "react-native";
import { Icon } from "../chrome";
import { SightContext } from "../inView";
import { useLatest } from "../latest";
import { gutterOf, LIST_WIDTH } from "../layout";
import { type PanePlace, PanePlaceContext } from "../panePlace";
import { SearchField } from "../SearchField";
import { Problems, ScopeSwitch, SearchResults, Sections } from "../SettingsScreen";
import { Sight } from "../sight";
import { colors } from "../theme";
import { useToTop } from "../toTop";
import { AppPartScreen, AppScreen } from "./AppScreen";
import { RoleScreen } from "./models/RoleScreen";
import { RolesScreen } from "./models/RolesScreen";
import {
  APP,
  nameOf,
  type OpenSettings,
  openAt,
  partPage,
  ROLES,
  type SettingsPage,
  sectionOf,
} from "./place";
import { SettingsTabScreen } from "./SettingsTabScreen";
import { useSettings } from "./useSettings";

export function SettingsColumns({
  client,
  origin,
  folder,
  room,
  open,
  onOpen,
  onForget,
}: {
  client: AppClient;
  origin: string;
  folder: FolderPath | null;
  /** The place of both columns together. */
  room: PanePlace;
  open: OpenSettings;
  onOpen: (open: OpenSettings) => void;
  onForget: () => void;
}) {
  const [query, setQuery] = useState("");
  const searched = query.trim();
  const field = useRef<TextInputInstance>(null);
  // (The same functions from one letter to the next: a page is drawn again only for what it shows.)
  const show = useLatest((next: OpenSettings) => {
    // The field typed in may be on the page that goes out of sight, or in the search.
    Keyboard.dismiss();
    onOpen(next);
  });
  const pick = useLatest((page: SettingsPage) => {
    field.current?.clear();
    setQuery("");
    show(openAt([page]));
  });
  const place = useMemo(
    (): PanePlace => ({ left: room.left + LIST_WIDTH, width: room.width - LIST_WIDTH }),
    [room],
  );
  return (
    <View style={styles.columns}>
      <SectionsColumn
        client={client}
        folder={folder}
        chosen={sectionOf(open)}
        field={field}
        onQuery={setQuery}
        onPick={pick}
      />
      <PanePlaceContext.Provider value={place}>
        <View style={styles.page}>
          <Layer shown={searched === ""}>
            <PagesColumn
              client={client}
              origin={origin}
              folder={folder}
              open={open}
              gutter={gutterOf(place.width)}
              onOpen={show}
              onForget={onForget}
            />
          </Layer>
          {searched === "" ? null : (
            <View style={[styles.layer, { paddingHorizontal: gutterOf(place.width) }]}>
              <FoundColumn client={client} folder={folder} query={searched} onPick={pick} />
            </View>
          )}
        </View>
      </PanePlaceContext.Provider>
    </View>
  );
}

const SectionsColumn = memo(function SectionsColumn({
  client,
  folder,
  chosen,
  field,
  onQuery,
  onPick,
}: {
  client: AppClient;
  folder: FolderPath | null;
  chosen: string;
  field: Ref<TextInputInstance>;
  onQuery: (query: string) => void;
  onPick: (page: SettingsPage) => void;
}) {
  const settings = useSettings(client, folder);
  const atTop = useToTop();
  return (
    <ScrollView
      automaticallyAdjustsScrollIndicatorInsets={false}
      scrollsToTop={atTop}
      style={styles.sections}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      <SearchField
        words="Search the settings"
        field={field}
        style={styles.search}
        onQuery={onQuery}
      />
      <Problems settings={settings} />
      <Sections
        settings={settings}
        chosen={chosen}
        onApp={() => onPick(APP)}
        onTab={(tabId, title) => onPick({ name: "SettingsTab", params: { tabId, title } })}
      />
    </ScrollView>
  );
});

function FoundColumn({
  client,
  folder,
  query,
  onPick,
}: {
  client: AppClient;
  folder: FolderPath | null;
  query: string;
  onPick: (page: SettingsPage) => void;
}) {
  const settings = useSettings(client, folder);
  const atTop = useToTop();
  return (
    <ScrollView
      automaticallyAdjustsScrollIndicatorInsets={false}
      scrollsToTop={atTop}
      style={styles.found}
      contentContainerStyle={styles.foundRows}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
    >
      {/* Which file a change to what is found goes to. */}
      <ScopeSwitch settings={settings} folder={folder} />
      <SearchResults
        client={client}
        settings={settings}
        query={query}
        onPart={(part) => onPick(partPage(part))}
      />
    </ScrollView>
  );
}

const PagesColumn = memo(function PagesColumn({
  client,
  origin,
  folder,
  open,
  gutter,
  onOpen,
  onForget,
}: {
  client: AppClient;
  origin: string;
  folder: FolderPath | null;
  open: OpenSettings;
  /** The empty room at each side of the page. */
  gutter: number;
  onOpen: (open: OpenSettings) => void;
  onForget: () => void;
}) {
  const { at, pages } = open;
  const upTo = (count: number, ...more: readonly SettingsPage[]) =>
    onOpen({ at, pages: [...pages.slice(0, count), ...more] });
  return pages.map((page, index) => {
    const before = pages[index - 1];
    const onRole = (roleId: string, title: string) =>
      upTo(index + 1, { name: "SettingsRole", params: { roleId, title } });
    return (
      <Layer
        // biome-ignore lint/suspicious/noArrayIndexKey: a page keeps its place among those that lead to it
        key={`${at}:${index}`}
        shown={index === pages.length - 1}
        gutter={gutter}
      >
        {before === undefined ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Back to ${nameOf(before)}`}
            onPress={() => upTo(index)}
            style={({ pressed }) => [styles.back, pressed && styles.pressed]}
          >
            <Icon name="chevron.left" size={14} color={colors.accent} />
            <Text style={styles.backText}>{nameOf(before)}</Text>
          </Pressable>
        )}
        {page.name === "SettingsApp" ? (
          <AppScreen client={client} onPart={(part) => upTo(index + 1, partPage(part))} />
        ) : page.name === "SettingsPart" ? (
          <AppPartScreen
            client={client}
            origin={origin}
            part={page.params.part}
            onForget={onForget}
          />
        ) : page.name === "SettingsTab" ? (
          <SettingsTabScreen
            client={client}
            folder={folder}
            tabId={page.params.tabId}
            signIn={page.params.signIn}
            onRoles={() => upTo(index + 1, ROLES)}
            onRole={onRole}
          />
        ) : page.name === "SettingsRoles" ? (
          <RolesScreen client={client} onRole={onRole} />
        ) : (
          <RoleScreen client={client} roleId={page.params.roleId} />
        )}
      </Layer>
    );
  });
});

/** What fills the right column; while something else shows there it stays as it was left, out of sight. */
function Layer({
  shown,
  gutter = 0,
  children,
}: {
  shown: boolean;
  gutter?: number;
  children: ReactNode;
}) {
  const around = useContext(SightContext);
  const sight = useMemo(() => new Sight(around), [around]);
  useLayoutEffect(() => sight.hide("covered", !shown), [sight, shown]);
  return (
    <SightContext.Provider value={sight}>
      <View
        pointerEvents={shown ? "auto" : "none"}
        accessibilityElementsHidden={!shown}
        style={[styles.layer, { paddingHorizontal: gutter }, !shown && styles.hidden]}
      >
        {children}
      </View>
    </SightContext.Provider>
  );
}

const styles = StyleSheet.create({
  columns: { flex: 1, flexDirection: "row", backgroundColor: colors.background },
  sections: {
    flexGrow: 0,
    flexShrink: 0,
    width: LIST_WIDTH,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: colors.border,
  },
  search: { marginHorizontal: 16, marginVertical: 12 },
  page: { flex: 1 },
  layer: { ...StyleSheet.absoluteFill, backgroundColor: colors.background },
  hidden: { opacity: 0 },
  found: { flex: 1 },
  foundRows: { paddingTop: 12, paddingBottom: 32 },
  back: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 16,
  },
  backText: { color: colors.accent, fontSize: 16 },
  pressed: { opacity: 0.6 },
});
