/**
 * Tools → MCP servers, as the web app's (`apps/ui/src/settings/McpServers.tsx`): every server in your MCP file and the
 * folder's, each with how omp reaches it, where it is kept, its state in the chat on screen, an on/off switch, Test,
 * Sign in again (an address that signs in through a page), Edit and Remove; Add a server opens the editor. Writes go
 * through omp's own config code, then the chat on screen reads its servers again (`/mcp reload`). Servers omp found
 * elsewhere can be turned on or off here, not changed.
 */

import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  type FolderPath,
  type McpCommandServerSummary,
  McpConfigPort,
  type McpConfigServer,
} from "@omp-app/contracts";
import { useCallback, useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import { reachWords } from "../../../ui/src/settings/mcpForm";
import { keepMcpServers, lastMcpServers } from "../../../ui/src/settings/mcpKept";
import { useMcpLive } from "../../../ui/src/settings/mcpLive";
import {
  commandable,
  MCP_KIND_WORDS,
  MCP_STATUS_WORDS,
  signedInWords,
} from "../../../ui/src/settings/mcpWords";
import { openAChat } from "../../../ui/src/settings/openAChat";
import { useGone } from "../../../ui/src/useAtPress";
import { AppSwitch } from "../AppSwitch";
import { Button, Dot, kit } from "../dashboard/kit";
import { useFocusedOmpChat } from "../focusedChat";
import { colors } from "../theme";
import { Section } from "../UsageTab";
import { failureWords } from "./app/kit";
import { McpEditorSheet, type McpSave } from "./McpEditorSheet";
import { SignInProgress } from "./SignInPart";

const STATUS_COLOR: Readonly<Record<McpCommandServerSummary["status"], string>> = {
  configured: colors.muted,
  connecting: colors.warning,
  ready: "#5fb878",
  error: colors.danger,
  disabled: colors.muted,
};

export function McpPart({ client, folder }: { client: AppClient; folder: FolderPath }) {
  const chat = useFocusedOmpChat();
  const [last] = useState(() => lastMcpServers(folder));
  const [servers, setServers] = useState(last.servers);
  /** This run of the app has read the list: what it shows may be changed. */
  const [whole, setWhole] = useState(last.whole);
  const { live, readLive } = useMcpLive(chat);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tested, setTested] = useState<Readonly<Record<string, string>>>({});
  const [signing, setSigning] = useState<string | null>(null);
  /** The rows removed, by key: gone from the press on. */
  const { gone, away } = useGone<string>();
  const [editor, setEditor] = useState<{
    readonly key: number;
    readonly open: boolean;
    readonly editing: McpConfigServer | null;
  }>({ key: 0, open: false, editing: null });

  // The files' list shows as soon as it is read: which of them this chat has, the chat says in its own time.
  const read = useCallback(async (): Promise<void> => {
    const files = client
      .port(McpConfigPort)
      .servers({ folder })
      .then(
        ({ servers: read }) => {
          keepMcpServers(folder, read);
          setServers(read);
          setWhole(true);
        },
        (failure: unknown) =>
          setProblem(`Could not load the MCP files. ${asSentence(failureWords(failure))}`),
      );
    await Promise.all([files, readLive()]);
  }, [client, folder, readLive]);
  useEffect(() => {
    void read();
  }, [read]);

  /** No row takes a press: one of them acts, or what they show is from last time. */
  const held = busy !== null || !whole;
  const changed = async (what: string): Promise<void> => {
    const reload = chat === null ? null : await chat.mcpReload().catch(() => null);
    setDone(
      reload?.message === "MCP servers reloaded."
        ? `${what} This chat has reloaded its MCP servers.`
        : `${what} New chats use the change.`,
    );
    await read();
  };
  const act = async (key: string, run: () => Promise<string>): Promise<void> => {
    setBusy(key);
    setProblem(null);
    setDone(null);
    try {
      await changed(await run());
    } catch (failure) {
      setProblem(failureWords(failure));
    } finally {
      setBusy(null);
    }
  };
  const save = async (change: McpSave): Promise<void> => {
    await client.port(McpConfigPort).save({ folder, ...change });
    setProblem(null);
    await changed(change.previousName === null ? `${change.name} added.` : `${change.name} saved.`);
  };
  const setEnabled = (
    key: string,
    scope: McpConfigServer["scope"],
    name: string,
    enabled: boolean,
  ): Promise<void> =>
    act(key, async () => {
      await client.port(McpConfigPort).setEnabled({ folder, scope, name, enabled });
      return enabled ? `${name} turned on.` : `${name} turned off.`;
    });
  const test = (key: string, name: string, scope: McpConfigServer["scope"]): void => {
    if (chat === null) return;
    setBusy(key);
    setTested(({ [key]: _gone, ...rest }) => rest);
    chat
      .mcpTest(name, scope)
      .then(
        (result) => result.message ?? "Connected.",
        (failure: unknown) => `Not connected. ${asSentence(failureWords(failure))}`,
      )
      .then((answer) => setTested((shown) => ({ ...shown, [key]: answer })))
      .finally(() => {
        setBusy(null);
        void read();
      });
  };
  const signInAgain = (name: string): void => {
    if (chat === null) return;
    setSigning(name);
    setProblem(null);
    setDone(null);
    chat
      .mcpReauth(name)
      .then((result) => {
        if (result.cancelled) setDone(`Sign-in to ${name} canceled.`);
        else if (result.status === "disconnected")
          setProblem(`Signed in to ${name} again, but could not connect.`);
        else setDone(signedInWords(name, result.status));
        void read();
      })
      .catch((failure: unknown) =>
        setProblem(`Could not sign in to ${name}. ${asSentence(failureWords(failure))}`),
      )
      .finally(() => setSigning(null));
  };
  const remove = (server: McpConfigServer): void =>
    Alert.alert(
      `Remove ${server.name}?`,
      `The server is removed from ${server.scope === "project" ? "this folder's MCP file" : "your MCP file"}, including its settings and keys. You can add it again.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () =>
            void away(`${server.scope}\u0000${server.name}`, () =>
              act(`${server.scope}\u0000${server.name}`, async () => {
                await client
                  .port(McpConfigPort)
                  .remove({ folder, scope: server.scope, name: server.name });
                return `${server.name} removed.`;
              }),
            ),
        },
      ],
    );
  const openEditor = (editing: McpConfigServer | null): void =>
    setEditor((shown) => ({ key: shown.key + 1, open: true, editing }));
  const elsewhere = (live ?? []).filter(
    (server) => !(servers ?? []).some((saved) => saved.name === server.name),
  );

  return (
    <Section title="MCP servers">
      <Text style={kit.muted}>
        Programs that give the agent more tools. Your servers are available in all folders. A
        folder's servers are available only in that folder.
        {chat === null ? ` ${openAChat(client, "see which connect.")}` : ""}
      </Text>
      <View style={kit.row}>
        <Button label="Add server" onPress={() => openEditor(null)} />
      </View>
      {servers === null ? (
        problem === null ? (
          <Text style={kit.muted}>Loading the MCP servers…</Text>
        ) : null
      ) : servers.length === 0 && elsewhere.length === 0 ? (
        <Text style={kit.muted}>
          No servers yet. Add one, or paste its JSON from the server's page.
        </Text>
      ) : (
        <View style={{ gap: 8 }}>
          {servers.map((server) => {
            const key = `${server.scope}\u0000${server.name}`;
            if (gone.has(key)) return null;
            const state =
              live?.find((each) => each.name === server.name && each.scope === server.scope) ??
              live?.find((each) => each.name === server.name);
            const on = server.config.enabled !== false;
            const status = !on ? "disabled" : (state?.status ?? null);
            return (
              <View key={key} style={kit.card} accessibilityLabel={server.name}>
                <View style={kit.row}>
                  {status === null ? null : <Dot color={STATUS_COLOR[status]} />}
                  <View style={kit.grow}>
                    <Text style={kit.text}>{server.name}</Text>
                    <Text style={kit.note}>
                      {MCP_KIND_WORDS[server.config.type]} ·{" "}
                      {server.scope === "user" ? "all folders" : "this folder"}
                      {status === null
                        ? live === null || chat === null
                          ? ""
                          : " · not in this chat yet"
                        : MCP_STATUS_WORDS[status] === null
                          ? ""
                          : ` · ${MCP_STATUS_WORDS[status]}`}
                    </Text>
                    <Text style={kit.note} numberOfLines={2}>
                      {reachWords(server.config)}
                    </Text>
                  </View>
                  <AppSwitch
                    accessibilityLabel={`${server.name} on`}
                    value={on}
                    disabled={held}
                    onValueChange={(next) => setEnabled(key, server.scope, server.name, next)}
                  />
                </View>
                <View style={[kit.row, { flexWrap: "wrap" }]}>
                  {chat !== null && on && commandable(server.name) ? (
                    <Button
                      label={busy === key ? "Testing…" : "Test"}
                      accessibilityLabel={`Test ${server.name}`}
                      disabled={held}
                      onPress={() => test(key, server.name, server.scope)}
                    />
                  ) : null}
                  {chat !== null &&
                  on &&
                  server.config.type !== "stdio" &&
                  commandable(server.name) ? (
                    <Button
                      label={signing === server.name ? "Waiting…" : "Sign in again"}
                      disabled={signing !== null}
                      onPress={() => signInAgain(server.name)}
                    />
                  ) : null}
                  <Button
                    label="Edit"
                    accessibilityLabel={`Edit ${server.name}`}
                    disabled={held}
                    onPress={() => openEditor(server)}
                  />
                  <Button
                    label="Remove"
                    accessibilityLabel={`Remove ${server.name}`}
                    disabled={held}
                    onPress={() => remove(server)}
                  />
                </View>
                {tested[key] === undefined ? null : <Text style={kit.muted}>{tested[key]}</Text>}
              </View>
            );
          })}
          {elsewhere.map((server) => {
            const key = `elsewhere\u0000${server.name}`;
            const words = MCP_STATUS_WORDS[server.status];
            return (
              <View key={key} style={kit.card} accessibilityLabel={server.name}>
                <View style={kit.row}>
                  <Dot color={STATUS_COLOR[server.status]} />
                  <View style={kit.grow}>
                    <Text style={kit.text}>{server.name}</Text>
                    <Text style={kit.note}>
                      {MCP_KIND_WORDS[server.transport]}
                      {words === null ? "" : ` · ${words}`}
                    </Text>
                    <Text style={kit.note}>
                      Found in another app's settings. You can turn it on or off here.
                    </Text>
                  </View>
                  <AppSwitch
                    accessibilityLabel={`${server.name} on`}
                    value={server.enabled}
                    disabled={held}
                    onValueChange={(next) => setEnabled(key, server.scope, server.name, next)}
                  />
                </View>
              </View>
            );
          })}
        </View>
      )}
      {signing !== null && chat !== null ? <SignInProgress chat={chat} name={signing} /> : null}
      {done !== null && signing === null ? <Text style={kit.muted}>{done}</Text> : null}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      <McpEditorSheet
        key={editor.key}
        visible={editor.open}
        onClose={() => setEditor((shown) => ({ ...shown, open: false }))}
        editing={editor.editing}
        hasFolder
        onSave={save}
      />
    </Section>
  );
}
