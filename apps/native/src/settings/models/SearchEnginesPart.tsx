/**
 * The web search role's engines, as the web app's `SearchEngines.tsx` on a phone: the order a search tries them in
 * (the role's choice, then its fallbacks, as omp resolves them; ↑ ↓ change the fallbacks), then every engine omp has,
 * grouped by whether omp can search with it, each saying where its key comes from, with Save a key (kept in omp's own
 * store through the chat's omp; the phone keeps no copy), Remove the key and a real Test search.
 */

import type {
  HubModel,
  HubRole,
  ModelHub,
  SearchEngine,
  SearchEngines,
} from "@omp-app/contracts/chat-host";
import { useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import { ownLastSeen } from "../../../../ui/src/lastSeen";
import {
  engineGroups,
  keylessNote,
  keyWords,
  otherKeyWords,
  testWords,
} from "../../../../ui/src/models/search";
import type { NativeChat } from "../../chat";
import { Button, kit } from "../../dashboard/kit";
import { SearchField } from "../../SearchField";
import { Section } from "../../UsageTab";
import { failureWords } from "../app/kit";

/** omp's engines as this phone read them last: they show at once, and omp's answer replaces them. */
const kept = ownLastSeen<SearchEngines>("search-engines");

export function SearchEnginesPart({
  chat,
  hub,
  role,
  onFallbacks,
}: {
  chat: NativeChat;
  hub: ModelHub;
  role: HubRole;
  onFallbacks: (chain: readonly string[]) => void;
}) {
  const [listed, setListed] = useState<SearchEngines | null>(() => kept.get() ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [words, setWords] = useState<Readonly<Record<string, string>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  // omp's order is its resolution of the role's choice and fallbacks: read again when they change.
  const roleKey = `${role.value ?? ""}\n${role.fallbacks.join("\n")}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the role's choice and fallbacks change what omp answers
  useEffect(() => {
    let alive = true;
    chat.searchEngines().then(
      (read) => {
        kept.set(read);
        if (!alive) return;
        setListed(read);
        setProblem(null);
      },
      (failure: unknown) => alive && setProblem(failureWords(failure)),
    );
    return () => {
      alive = false;
    };
  }, [chat, roleKey]);
  if (listed === null)
    return <Text style={kit.muted}>{problem ?? "Reading omp's search engines…"}</Text>;

  const { engines, order, fallbacksSet } = listed;
  const base = fallbacksSet ? role.fallbacks : order.slice(1);
  const nameOf = (selector: string): string =>
    engines.find((engine) => `web/${engine.id}` === selector)?.name ??
    hub.models.find((model: HubModel) => `${model.provider}/${model.modelId}` === selector)?.name ??
    selector;
  const move = (selector: string, by: -1 | 1): void => {
    const at = base.indexOf(selector);
    const to = at + by;
    if (at < 0 || to < 0 || to >= base.length) return;
    const next = [...base];
    [next[at], next[to]] = [next[to] as string, next[at] as string];
    onFallbacks(next);
  };
  const changed = (next: SearchEngine): void =>
    setListed({ ...listed, engines: engines.map((each) => (each.id === next.id ? next : each)) });
  const run = (engine: SearchEngine, work: () => Promise<string>): void => {
    setBusy(engine.id);
    work()
      .then(
        (said) => setWords((now) => ({ ...now, [engine.id]: said })),
        (failure: unknown) => setWords((now) => ({ ...now, [engine.id]: failureWords(failure) })),
      )
      .finally(() => setBusy(null));
  };
  const saveKey = (engine: SearchEngine): void =>
    Alert.prompt(
      `${engine.name} key`,
      "Kept in omp's own store on the server; this phone keeps no copy.",
      (key) => {
        if (key.trim() === "") return;
        run(engine, async () => {
          changed(await chat.setSearchKey(engine.id, key.trim()));
          return "Key saved.";
        });
      },
      "secure-text",
    );

  return (
    <View style={{ gap: 10 }}>
      <Section title="Search order">
        <Text style={kit.muted}>What a search tries, in this order, until one answers.</Text>
        {order.map((selector, at) => (
          <View key={selector} style={kit.row}>
            <Text style={[kit.text, kit.grow]} numberOfLines={1}>
              {at + 1}. {nameOf(selector)}
            </Text>
            {at === 0 ? (
              <Text style={kit.note}>the role's choice</Text>
            ) : (
              <>
                <Button
                  label="↑"
                  accessibilityLabel={`Earlier: ${nameOf(selector)}`}
                  disabled={base.indexOf(selector) <= 0}
                  onPress={() => move(selector, -1)}
                />
                <Button
                  label="↓"
                  accessibilityLabel={`Later: ${nameOf(selector)}`}
                  disabled={base.indexOf(selector) === base.length - 1}
                  onPress={() => move(selector, 1)}
                />
              </>
            )}
          </View>
        ))}
      </Section>
      <SearchField words="Find an engine" style={{ marginHorizontal: 16 }} onQuery={setQuery} />
      {engineGroups(engines, query).map((group) => (
        <Section key={group.standing} title={group.title}>
          {group.engines.map((engine) => {
            const note = keylessNote(engine) ?? otherKeyWords(engine);
            return (
              <View key={engine.id} style={kit.card} accessibilityLabel={engine.name}>
                <Text style={kit.text}>{engine.name}</Text>
                <Text style={kit.note}>{keyWords(engine)}</Text>
                {note === null ? null : <Text style={kit.note}>{note}</Text>}
                <View style={[kit.row, { flexWrap: "wrap" }]}>
                  {engine.access === "none" ? null : engine.access === "sign_in" ? (
                    <Text style={kit.note}>Sign in under Settings → Providers.</Text>
                  ) : (
                    <Button
                      label={engine.key?.from === "saved" ? "Replace the key" : "Save a key"}
                      accessibilityLabel={`Save a key for ${engine.name}`}
                      disabled={busy !== null}
                      onPress={() => saveKey(engine)}
                    />
                  )}
                  {engine.key?.from === "saved" ? (
                    <Button
                      label="Remove the key"
                      accessibilityLabel={`Remove the key of ${engine.name}`}
                      disabled={busy !== null}
                      onPress={() =>
                        run(engine, async () => {
                          const { engine: after, removed } = await chat.removeSearchKey(engine.id);
                          changed(after);
                          return removed === 1 ? "Key removed." : `${removed} keys removed.`;
                        })
                      }
                    />
                  ) : null}
                  <Button
                    label={busy === engine.id ? "Testing…" : "Test"}
                    accessibilityLabel={`Test ${engine.name}`}
                    disabled={busy !== null}
                    onPress={() =>
                      run(engine, async () => testWords(await chat.testSearch(engine.id)))
                    }
                  />
                </View>
                {words[engine.id] === undefined ? null : (
                  <Text style={kit.muted}>{words[engine.id]}</Text>
                )}
              </View>
            );
          })}
        </Section>
      ))}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </View>
  );
}
