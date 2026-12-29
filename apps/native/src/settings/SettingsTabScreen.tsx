/**
 * One of omp's settings tabs on its own screen, as on the web app's phone layout: omp's lead, Every folder or This
 * folder, the tab's own part first (Providers: sign-in; Tools: MCP servers; Model: where roles are set), then the tab's
 * settings in omp's sections, and behind a fold those only omp's terminal reads.
 */
import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import { useRef } from "react";
import { ScrollView, type ScrollViewInstance, StyleSheet, Text, View } from "react-native";
import type { SettingDef, SettingsTab } from "../../../ui/src/settings/data";
import { changedHere, forTerminal, sections, TERMINAL_FOLD } from "../../../ui/src/settings/model";
import { Button } from "../dashboard/kit";
import { Fold } from "../Fold";
import { usePanePlace } from "../panePlace";
import { ScopeSwitch } from "../SettingsScreen";
import { colors } from "../theme";
import { useToTop } from "../toTop";
import { McpPart } from "./McpPart";
import { ProgramSignIns } from "./ProgramSignIns";
import { SecretsPart } from "./SecretsPart";
import { SettingRow } from "./SettingRow";
import { SignInPart } from "./SignInPart";
import { type Settings, useSettings } from "./useSettings";

export function SettingsTabScreen({
  client,
  folder,
  tabId,
  signIn,
  onRoles,
  onRole,
}: {
  client: AppClient;
  folder: FolderPath | null;
  tabId: string;
  /** Providers: opened at the sign-in of this program (`HarnessInfo.id`), from a chat without a model. */
  signIn?: string | undefined;
  /** Roles and models (omp's model hub). */
  onRoles: () => void;
  /** One role's screen: the web search role for the search engines. */
  onRole: (roleId: string, title: string) => void;
}) {
  const settings = useSettings(client, folder);
  const atTop = useToTop();
  const place = usePanePlace();
  // The program's sign-in is brought to the top, again as what stands over it fills, until the reader moves the page.
  const page = useRef<ScrollViewInstance>(null);
  const at = useRef({ part: 0, sign: null as number | null, moved: false });
  const toSignIn = (): void => {
    const { part, sign, moved } = at.current;
    if (sign !== null && !moved) page.current?.scrollTo({ y: part + sign, animated: false });
  };
  const tab = settings.data?.tabs.find((each) => each.id === tabId);
  const { here, terminal } = forTerminal(settings.visible.filter((def) => def.tab === tabId));
  const changed = terminal.filter((def) =>
    changedHere(settings.config.entries.get(def.key), settings.layer),
  ).length;
  return (
    <ScrollView
      ref={page}
      onScrollBeginDrag={() => {
        at.current.moved = true;
      }}
      automaticallyAdjustsScrollIndicatorInsets={false}
      scrollsToTop={atTop}
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      // In a wide window the keyboard covers half of it, with the field typed in.
      automaticallyAdjustKeyboardInsets={place !== null}
    >
      {tab === undefined ? (
        <Text style={styles.muted}>{settings.problem ?? "Reading the settings…"}</Text>
      ) : (
        <>
          <Text style={styles.lead}>{tab.lead}</Text>
          <ScopeSwitch settings={settings} folder={folder} />
          {settings.config.problem === null ? null : (
            <Text style={styles.problem}>{settings.config.problem}</Text>
          )}
          {tab.id === "providers" ? (
            <View
              style={styles.part}
              onLayout={({ nativeEvent }) => {
                at.current.part = nativeEvent.layout.y;
                toSignIn();
              }}
            >
              <SignInPart client={client} />
              <ProgramSignIns
                client={client}
                folder={folder}
                onPlace={(program, y) => {
                  if (program !== signIn) return;
                  at.current.sign = y;
                  toSignIn();
                }}
              />
              <View style={styles.links}>
                <Button
                  label="Search engines and their keys"
                  onPress={() => onRole("web", "Web search")}
                />
              </View>
              <SecretsPart client={client} />
            </View>
          ) : tab.id === "tools" && folder !== null ? (
            <View style={styles.part}>
              <McpPart client={client} folder={folder} />
            </View>
          ) : tab.id === "model" ? (
            <View style={styles.part}>
              <Text style={styles.note}>
                Which model each role uses (default, slow, smol, …), its thinking level, its
                fallbacks and the presets. A chat's own model and level are also in its ＋ menu.
              </Text>
              <View style={styles.links}>
                <Button label="Roles and models" onPress={onRoles} />
              </View>
            </View>
          ) : null}
          <Groups tab={tab} defs={here} settings={settings} />
          {terminal.length === 0 ? null : (
            <View style={styles.fold}>
              <Fold
                title={TERMINAL_FOLD.title}
                words={TERMINAL_FOLD.words}
                aside={
                  changed > 0 ? `${changed} changed · ${terminal.length}` : `${terminal.length}`
                }
                inset
              >
                <Groups tab={tab} defs={terminal} settings={settings} />
              </Fold>
            </View>
          )}
        </>
      )}
    </ScrollView>
  );
}

/** Settings of one page, in omp's groups. */
function Groups({
  tab,
  defs,
  settings,
}: {
  tab: SettingsTab;
  defs: readonly SettingDef[];
  settings: Settings;
}) {
  return sections(tab, defs).map((section) => (
    <View key={section.group ?? "-"}>
      {section.group === null ? null : <Text style={styles.heading}>{section.group}</Text>}
      {section.defs.map((def) => (
        <SettingRow key={def.key} def={def} settings={settings} />
      ))}
    </View>
  ));
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: 48 },
  lead: { color: colors.muted, fontSize: 14, lineHeight: 20, padding: 16 },
  heading: {
    color: colors.text,
    fontSize: 15,
    fontWeight: "600",
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 6,
  },
  muted: { color: colors.muted, fontSize: 14, padding: 16 },
  problem: { color: colors.danger, fontSize: 13, paddingHorizontal: 16, paddingVertical: 4 },
  part: { gap: 8 },
  note: { color: colors.muted, fontSize: 13, lineHeight: 18, paddingHorizontal: 16 },
  links: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16 },
  fold: { paddingTop: 12 },
});
