/**
 * Settings → Model → Roles and models, as omp's model hub (the web app's `ModelHub.tsx`) on a phone: the presets (the
 * one in force, Apply, Save as, Delete), then omp's roles in its two groups, each with the model it resolves to, its
 * thinking level and where its setting is kept; a role opens its own screen. Through the chat on screen, whose omp
 * reads the roles in the chat's folder.
 */

import type { AppClient } from "@omp-app/client";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { roleGroups, roleTag, roleValueText } from "../../../../ui/src/models/hub";
import { openAChat } from "../../../../ui/src/settings/openAChat";
import { showSheet } from "../../actionSheet";
import { Icon } from "../../chrome";
import { Button, kit } from "../../dashboard/kit";
import { colors } from "../../theme";
import { useToTop } from "../../toTop";
import { Section } from "../../UsageTab";
import { useHub } from "./useHub";

export function RolesScreen({
  client,
  onRole,
}: {
  client: AppClient;
  onRole: (role: string, title: string) => void;
}) {
  const { chat, hub, problem, said, change, busy } = useHub();
  const atTop = useToTop();
  if (chat === null)
    return (
      <View style={styles.screen}>
        <Text style={[kit.muted, styles.pad]}>
          {openAChat(client, "set the roles: its model hub reads them in the chat's folder.")}
        </Text>
      </View>
    );
  const presets: NonNullable<typeof hub>["presets"] = hub?.presets ?? { names: [], active: null };
  // omp 19.6.1: a chat is on a preset by name (`current`); older hosts only say which preset the roles match.
  const byName = presets.current !== undefined;
  const on = byName ? (presets.current ?? null) : presets.active;
  const pickPreset = (action: "apply" | "delete"): void => {
    const none = action === "apply" && byName && on !== null;
    const options = none ? [...presets.names, "No preset"] : presets.names;
    showSheet(
      {
        title: action === "apply" ? "Switch to a preset" : "Delete a preset",
        options: [...options, "Cancel"],
        cancelButtonIndex: options.length,
        ...(action === "delete" ? { destructiveButtonIndex: [...presets.names.keys()] } : {}),
      },
      (index) => {
        if (none && index === presets.names.length) {
          void change(async (each) => (await each.modelPreset("clear", "")).status);
          return;
        }
        const name = presets.names[index];
        if (name !== undefined)
          void change(async (each) => (await each.modelPreset(action, name)).status);
      },
    );
  };
  return (
    <ScrollView
      automaticallyAdjustsScrollIndicatorInsets={false}
      scrollsToTop={atTop}
      style={styles.screen}
      contentContainerStyle={styles.content}
    >
      <Text style={styles.words}>
        Which model each role uses (default, slow, smol, …) and at which thinking level
        {hub === null
          ? ""
          : hub.storage === "session"
            ? ", applies only to this chat until you save its preset"
            : hub.storage === "project"
              ? ", saved for this folder"
              : ", saved for all folders"}
        .
      </Text>
      {hub === null ? (
        <Text style={styles.words}>{problem ?? "Loading the models…"}</Text>
      ) : (
        <>
          <Section title="Presets">
            <Text style={kit.muted}>
              {!byName
                ? presets.active === null
                  ? "The roles do not match a saved preset."
                  : `The roles match the preset ${presets.active}.`
                : on === null
                  ? "This chat uses no preset, only the configured roles."
                  : presets.edited === true
                    ? `This chat uses the preset ${on} with its own role changes. Save as ${on} saves them.`
                    : `This chat uses the preset ${on}.`}
            </Text>
            <View style={[kit.row, { flexWrap: "wrap" }]}>
              {presets.names.length > 0 ? (
                <Button label="Switch to…" disabled={busy} onPress={() => pickPreset("apply")} />
              ) : null}
              <Button
                label="Save as…"
                disabled={busy}
                onPress={() =>
                  Alert.prompt("Save roles as preset", "Preset name:", (name) => {
                    if (name.trim() !== "")
                      void change(
                        async (each) => (await each.modelPreset("save", name.trim())).status,
                      );
                  })
                }
              />
              {presets.names.length > 0 ? (
                <Button label="Delete…" disabled={busy} onPress={() => pickPreset("delete")} />
              ) : null}
            </View>
          </Section>
          {roleGroups(hub).map((group) => (
            <Section key={group.title} title={group.title}>
              {group.roles.map((role) => (
                <Pressable
                  key={role.role}
                  accessibilityRole="button"
                  accessibilityLabel={`${role.name}: ${roleValueText(role)}`}
                  onPress={() => onRole(role.role, role.name)}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <View style={kit.grow}>
                    <Text style={kit.text}>
                      {role.name}
                      {roleTag(role) === null ? "" : `  ${roleTag(role)}`}
                    </Text>
                    <Text style={kit.note} numberOfLines={1}>
                      {roleValueText(role)}
                      {role.thinkingLevel === null || role.thinkingLevel === "inherit"
                        ? ""
                        : ` · ${role.thinkingLevel}`}
                      {role.fallbacks.length === 0
                        ? ""
                        : ` · ${role.fallbacks.length} fallback${role.fallbacks.length === 1 ? "" : "s"}`}
                    </Text>
                  </View>
                  <Icon name="chevron.right" size={12} color={colors.muted} />
                </Pressable>
              ))}
            </Section>
          ))}
        </>
      )}
      {said === null ? null : <Text style={styles.words}>{said}</Text>}
      {problem === null || hub === null ? null : (
        <Text style={[kit.problem, styles.pad]}>{problem}</Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { gap: 6, paddingTop: 8, paddingBottom: 48 },
  words: { color: colors.muted, fontSize: 14, lineHeight: 20, paddingHorizontal: 16 },
  pad: { padding: 16 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  pressed: { opacity: 0.6 },
});
