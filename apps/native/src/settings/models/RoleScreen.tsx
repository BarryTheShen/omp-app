/**
 * One of omp's roles, as its page in omp's model hub: the model it resolves to, its thinking level (from the levels the
 * model takes), where its setting is kept and Clear; its fallbacks (↑ ↓, remove, add one from the list); the models it
 * takes, searchable, a tap giving it that model at the level omp's hub would keep (`assignLevel`). The web search role
 * also shows its engines (`SearchEnginesPart`).
 */

import type { AppClient } from "@omp-app/client";
import type { AssignModelRoleParams, HubModel } from "@omp-app/contracts/chat-host";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { assignLevel, modelsFor, roleValueText, windowText } from "../../../../ui/src/models/hub";
import { openAChat } from "../../../../ui/src/settings/openAChat";
import { showSheet } from "../../actionSheet";
import { Icon } from "../../chrome";
import { Button, kit } from "../../dashboard/kit";
import { SearchField } from "../../SearchField";
import { colors } from "../../theme";
import { useToTop } from "../../toTop";
import { Section } from "../../UsageTab";
import { SearchEnginesPart } from "./SearchEnginesPart";
import { useHub } from "./useHub";

/** A long list draws its first rows; the search narrows it. */
const SHOWN = 80;

const selectorOf = (model: Pick<HubModel, "provider" | "modelId">): string =>
  `${model.provider}/${model.modelId}`;

export function RoleScreen({ client, roleId }: { client: AppClient; roleId: string }) {
  const { chat, hub, problem, said, change, busy } = useHub();
  const [query, setQuery] = useState("");
  const atTop = useToTop();
  /** Picking from the list adds a fallback instead of giving the role the model. */
  const [addingFallback, setAddingFallback] = useState(false);
  /** The model tapped for the role, marked until omp has taken it and said so: two answers of the server's later. */
  const [given, setGiven] = useState<string | null>(null);
  const role = hub?.roles.find((each) => each.role === roleId);
  if (chat === null || hub === null || role === undefined)
    return (
      <View style={styles.screen}>
        <Text style={[kit.muted, styles.pad]}>
          {chat === null ? openAChat(client, "set the roles.") : (problem ?? "Loading the models…")}
        </Text>
      </View>
    );
  const current =
    role.model === null
      ? undefined
      : hub.models.find(
          (model) =>
            model.provider === role.model?.provider && model.modelId === role.model?.modelId,
        );
  const assign = (model: HubModel, thinkingLevel: string): void => {
    setGiven(selectorOf(model));
    void change(
      async (each) =>
        (
          await each.assignRole({
            provider: model.provider,
            modelId: model.modelId,
            role: role.role,
            // omp's hub offers only the levels the model takes (`thinkingLevels`), all of them omp's own.
            thinkingLevel: thinkingLevel as AssignModelRoleParams["thinkingLevel"],
          })
        ).status,
    ).finally(() => setGiven(null));
  };
  const setFallbacks = (chain: readonly string[]): void =>
    void change((each) => each.setRoleFallbacks(role.role, chain));
  const pickLevel = (): void => {
    if (current === undefined) return;
    const levels = current.thinkingLevels;
    showSheet(
      { title: "Thinking level", options: [...levels, "Cancel"], cancelButtonIndex: levels.length },
      (index) => {
        const level = levels[index];
        if (level !== undefined) assign(current, level);
      },
    );
  };
  const listed = modelsFor(hub, role.role, query);
  return (
    <ScrollView
      automaticallyAdjustsScrollIndicatorInsets={false}
      scrollsToTop={atTop}
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
    >
      <Section title="Model in use">
        <Text style={kit.text}>{roleValueText(role)}</Text>
        <Text style={kit.note}>
          {role.value === null ? "No setting of its own" : `Set in ${role.provenance}`}
          {role.autoSelected ? " · automatic selection" : ""}
        </Text>
        <View style={[kit.row, { flexWrap: "wrap" }]}>
          {current !== undefined && current.thinkingLevels.length > 0 ? (
            <Button
              label={`Thinking: ${role.thinkingLevel ?? "inherit"}`}
              disabled={busy}
              onPress={pickLevel}
            />
          ) : null}
          {role.value === null ? null : (
            <Button
              label="Clear"
              accessibilityLabel={`Clear ${role.name}`}
              disabled={busy}
              onPress={() =>
                void change(async (each) => (await each.clearRole({ role: role.role })).join("\n"))
              }
            />
          )}
        </View>
        {said === null ? null : <Text style={kit.note}>{said}</Text>}
        {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      </Section>
      {role.role === "web" ? (
        <SearchEnginesPart chat={chat} hub={hub} role={role} onFallbacks={setFallbacks} />
      ) : (
        <Section title="Fallbacks">
          <Text style={kit.muted}>If the role's model fails, these models are tried in order.</Text>
          {role.fallbacks.map((selector, at) => (
            <View key={selector} style={kit.row}>
              <Text style={[kit.text, kit.grow]} numberOfLines={1}>
                {at + 1}. {selector}
              </Text>
              <Button
                label="↑"
                accessibilityLabel={`Move ${selector} up`}
                disabled={busy || at === 0}
                onPress={() => {
                  const next = [...role.fallbacks];
                  [next[at - 1], next[at]] = [next[at] as string, next[at - 1] as string];
                  setFallbacks(next);
                }}
              />
              <Button
                label="✕"
                accessibilityLabel={`Remove the fallback ${selector}`}
                disabled={busy}
                onPress={() => setFallbacks(role.fallbacks.filter((each) => each !== selector))}
              />
            </View>
          ))}
          <View style={kit.row}>
            <Button
              label={addingFallback ? "Select a model below…" : "Add fallback"}
              primary={addingFallback}
              disabled={busy}
              onPress={() => setAddingFallback((now) => !now)}
            />
          </View>
        </Section>
      )}
      <Section title={addingFallback ? "Add fallback" : "Models"}>
        <SearchField words="Search models" onQuery={setQuery} />
        {listed.slice(0, SHOWN).map((model) => {
          const chosen = selectorOf(model) === (given ?? (role.model && selectorOf(role.model)));
          return (
            <Pressable
              key={selectorOf(model)}
              accessibilityRole="button"
              accessibilityLabel={`${model.name}, ${selectorOf(model)}`}
              disabled={busy}
              onPress={() => {
                if (addingFallback) {
                  setAddingFallback(false);
                  if (!role.fallbacks.includes(selectorOf(model)))
                    setFallbacks([...role.fallbacks, selectorOf(model)]);
                } else assign(model, assignLevel(role, model));
              }}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <View style={kit.grow}>
                <Text style={kit.text} numberOfLines={1}>
                  {model.name}
                </Text>
                <Text style={kit.note} numberOfLines={1}>
                  {selectorOf(model)}
                  {windowText(model.contextWindow) === ""
                    ? ""
                    : ` · ${windowText(model.contextWindow)}`}
                </Text>
              </View>
              {chosen ? <Icon name="checkmark" size={14} color={colors.accent} /> : null}
            </Pressable>
          );
        })}
        {listed.length > SHOWN ? (
          <Text style={kit.note}>{listed.length - SHOWN} more. Type to filter the list.</Text>
        ) : null}
      </Section>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { gap: 6, paddingTop: 8, paddingBottom: 48 },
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
