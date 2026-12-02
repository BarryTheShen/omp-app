/**
 * One of omp's settings tabs on its own screen, as on the web app's phone layout: omp's lead, Every folder or This
 * folder, the tab's own part first (Providers: sign-in; Tools: MCP servers; Model: where roles are set), then the tab's
 * settings in omp's sections.
 */
import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { sections } from "../../../ui/src/settings/model";
import { ScopeSwitch } from "../SettingsScreen";
import { colors } from "../theme";
import { McpPart } from "./McpPart";
import { SecretsPart } from "./SecretsPart";
import { SettingRow } from "./SettingRow";
import { SignInPart } from "./SignInPart";
import { useSettings } from "./useSettings";

export function SettingsTabScreen({
  client,
  folder,
  tabId,
}: {
  client: AppClient;
  folder: FolderPath | null;
  tabId: string;
}) {
  const settings = useSettings(client, folder);
  const tab = settings.data?.tabs.find((each) => each.id === tabId);
  return (
    <ScrollView
      style={styles.screen}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      {tab === undefined ? (
        <Text style={styles.muted}>{settings.problem ?? "Reading omp's settings…"}</Text>
      ) : (
        <>
          <Text style={styles.lead}>{tab.lead}</Text>
          <ScopeSwitch settings={settings} folder={folder} />
          {settings.config.problem === null ? null : (
            <Text style={styles.problem}>{settings.config.problem}</Text>
          )}
          {tab.id === "providers" ? (
            <View style={styles.part}>
              <SignInPart />
              <Text style={styles.note}>
                Keys for omp's web search engines (TinyFish, Brave, Jina and the others) are set in
                the desktop or web app: Models → Web search.
              </Text>
              <SecretsPart client={client} />
            </View>
          ) : tab.id === "tools" && folder !== null ? (
            <View style={styles.part}>
              <McpPart client={client} folder={folder} />
            </View>
          ) : tab.id === "model" ? (
            <View style={styles.part}>
              <Text style={styles.note}>
                Which model each of omp's roles uses (default, slow, smol, …) is set in the desktop
                or web app's model panel. A chat's own model and thinking level are in its ＋ menu.
              </Text>
            </View>
          ) : null}
          {sections(
            tab,
            settings.visible.filter((def) => def.tab === tab.id),
          ).map((section) => (
            <ScrollSection key={section.group ?? "-"} title={section.group}>
              {section.defs.map((def) => (
                <SettingRow key={def.key} def={def} settings={settings} />
              ))}
            </ScrollSection>
          ))}
        </>
      )}
    </ScrollView>
  );
}

function ScrollSection({ title, children }: { title: string | null; children: React.ReactNode }) {
  return (
    <>
      {title === null ? null : <Text style={styles.heading}>{title}</Text>}
      {children}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  lead: { color: colors.muted, fontSize: 14, lineHeight: 20, padding: 16 },
  heading: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: "600",
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 6,
  },
  muted: { color: colors.muted, fontSize: 14, padding: 16 },
  problem: { color: colors.danger, fontSize: 13, paddingHorizontal: 16, paddingVertical: 4 },
  part: { paddingHorizontal: 16, gap: 8 },
  note: { color: colors.muted, fontSize: 13, lineHeight: 18 },
});
