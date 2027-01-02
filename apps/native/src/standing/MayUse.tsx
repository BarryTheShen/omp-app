/** What an agent's chats may use beside their own folder, and how much, on its page: each part changes where it stands. */
import type { AppClient } from "@omp-app/client";
import {
  type Agent,
  AppPort,
  FolderPath,
  HostMetadataPort,
  type UsableModel,
} from "@omp-app/contracts";
import { memo, type ReactNode, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  foldersOf,
  LIMITS,
  type Limit,
  limitOf,
  modelsToChoose,
  SITE_REFUSED,
  siteOf,
  withFolder,
  withTools,
} from "../../../ui/src/standing/forms";
import { TO_ALL } from "../../../ui/src/standing/toAll";
import { hasToAll } from "../../../ui/src/standing/useToAll";
import { otherTools, REPO, TOOL_GROUPS } from "../../../ui/src/standing/words";
import { AppSwitch } from "../AppSwitch";
import { showSheet } from "../actionSheet";
import { chatCache } from "../chatCache";
import { Icon } from "../chrome";
import { serverOrigin } from "../connection";
import { Button, kit } from "../dashboard/kit";
import { FolderSheet } from "../FolderSheet";
import { keptFolder } from "../keptFolder";
import { Field, Line, Picker } from "../settings/app/kit";
import { useKept, useReading } from "../settings/app/useKept";
import { colors } from "../theme";
import { FormSheet, sendForm } from "./FormSheet";
import { useSaid } from "./useSaid";

type Can = Agent["can"];
type Change = (on: string, how: (agent: Agent) => Agent) => Promise<void>;

const FOLDER_WORDS = { reads: "May read", writes: "May change" } as const;

export const MayUsePart = memo(function MayUsePart({
  client,
  name,
  can,
  sends,
  open,
  onChange,
}: {
  client: AppClient;
  name: string;
  can: Can;
  /** Whether it may send a message to all agents and chats. */
  sends: boolean;
  /** Why nothing holds it to this on the server's computer; null: it is held. */
  open: string | null;
  onChange: Change;
}) {
  const [problem, act] = useSaid();
  const [choosing, setChoosing] = useState<"folder" | "repository" | null>(null);
  /** The site being typed; null: its form is shut. */
  const [site, setSite] = useState<string | null>(null);
  const setCan = (on: string, how: (now: Can) => Can): Promise<void> =>
    onChange(on, (now) => ({ ...now, can: how(now.can) }));
  const setRepo = (repo: string | null): Promise<void> =>
    setCan("repo", (now) => ({ ...now, repo }));
  const setFolder = (folder: string, as: "reads" | "writes" | null): void =>
    void act(setCan(`folder:${folder}`, (now) => withFolder(now, folder, as)));
  const folders = foldersOf(can);
  const folderMenu = (folder: string, changes: boolean) => {
    const ways = ["reads", "writes"] as const;
    showSheet(
      {
        title: folder,
        options: [
          ...ways.map((as) => `${changes === (as === "writes") ? "✓ " : ""}${FOLDER_WORDS[as]}`),
          "Remove",
          "Cancel",
        ],
        destructiveButtonIndex: ways.length,
        cancelButtonIndex: ways.length + 1,
      },
      (index) => {
        const as = ways[index];
        if (as !== undefined) setFolder(folder, as);
        else if (index === ways.length) setFolder(folder, null);
      },
    );
  };
  return (
    <>
      {open === null ? null : (
        <Text style={styles.open}>
          On this computer, its jobs can access everything that your own chats can. {open}
        </Text>
      )}
      <Under title="Tools">
        {TOOL_GROUPS.map((group) => (
          <Line key={group.label} title={group.label} detail={group.hint}>
            <AppSwitch
              accessibilityLabel={group.label}
              value={group.tools.every((tool) => can.tools.includes(tool))}
              onValueChange={(on) =>
                act(setCan(`tools:${group.label}`, (now) => withTools(now, group, on)))
              }
            />
          </Line>
        ))}
        {hasToAll(client) ? (
          <Line title={TO_ALL.may} detail={TO_ALL.mayHint}>
            <AppSwitch
              accessibilityLabel={TO_ALL.may}
              value={sends}
              onValueChange={(on) => act(onChange("sends", (now) => ({ ...now, sends: on })))}
            />
          </Line>
        ) : null}
        {otherTools(can.tools).map((tool) => (
          <Taken
            key={tool}
            label={tool}
            onRemove={() =>
              void act(
                setCan(`tool:${tool}`, (now) => ({
                  ...now,
                  tools: now.tools.filter((each) => each !== tool),
                })),
              )
            }
          />
        ))}
      </Under>
      {can.repo === undefined ? null : (
        <Under title={REPO.title}>
          {can.repo === null ? (
            <Text style={kit.muted}>None.</Text>
          ) : (
            <>
              <Taken label={can.repo} path onRemove={() => void act(setRepo(null))} />
              <Text style={styles.note}>{REPO.about}</Text>
            </>
          )}
          <View style={kit.row}>
            <Button
              label={can.repo === null ? REPO.add : REPO.other}
              onPress={() => setChoosing("repository")}
            />
          </View>
        </Under>
      )}
      <Under title="Additional folders">
        {folders.length === 0 ? <Text style={kit.muted}>None.</Text> : null}
        {folders.map(({ folder, changes }) => {
          const may = FOLDER_WORDS[changes ? "writes" : "reads"];
          return (
            <Pressable
              key={folder}
              accessibilityRole="button"
              accessibilityLabel={`${folder}, ${may}`}
              onPress={() => folderMenu(folder, changes)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <Text style={[styles.label, styles.path]} numberOfLines={1} ellipsizeMode="head">
                {folder}
              </Text>
              <Text style={kit.muted}>{may}</Text>
              <Icon name="chevron.up.chevron.down" size={10} color={colors.muted} />
            </Pressable>
          );
        })}
        {folders.some(({ changes }) => changes) ? (
          <Text style={styles.note}>
            Programs that run later in a folder the agent may change can run files that the agent
            left there.
          </Text>
        ) : null}
        <View style={kit.row}>
          <Button label="Add folder" onPress={() => setChoosing("folder")} />
        </View>
      </Under>
      <Under title="Sites its programs and pages can access">
        {can.hosts.length === 0 ? <Text style={kit.muted}>None.</Text> : null}
        {can.hosts.map((host) => (
          <Taken
            key={host}
            label={host === "*" ? "All sites" : host}
            onRemove={() =>
              void act(
                setCan(`site:${host}`, (now) => ({
                  ...now,
                  hosts: now.hosts.filter((each) => each !== host),
                })),
              )
            }
          />
        ))}
        <View style={kit.row}>
          <Button label="Add site" onPress={() => setSite("")} />
        </View>
      </Under>
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      {choosing === null ? null : (
        <FolderSheet
          client={client}
          home={chatCache(serverOrigin()).launch()?.home ?? null}
          start={
            keptFolder() ?? chatCache(serverOrigin()).launch()?.folder ?? FolderPath.parse("/")
          }
          {...(choosing === "repository"
            ? { title: REPO.title, about: REPO.about, action: "Select", onOpen: setRepo }
            : {
                title: "Allow a folder",
                about: `${name} can read the files in this folder. You can allow changes afterwards.`,
                action: "Allow",
                onOpen: async (folder: FolderPath) => {
                  await client.port(HostMetadataPort).read({ folder });
                  if (!can.reads.includes(folder) && !can.writes.includes(folder))
                    setFolder(folder, "reads");
                },
              })}
          onClose={() => setChoosing(null)}
        />
      )}
      {site === null ? null : (
        <FormSheet
          title="Allow a site"
          deed="Add"
          typed={site}
          onCancel={() => setSite(null)}
          onDeed={() => {
            const host = siteOf(site);
            if (host === null) return SITE_REFUSED;
            setSite(null);
            if (!can.hosts.includes(host))
              sendForm(
                setCan(`site:${host}`, (now) => ({
                  ...now,
                  hosts: [...new Set([...now.hosts, host])],
                })),
                () => setSite(site),
              );
            return null;
          }}
        >
          <Field
            label="Site"
            testID="agent-site"
            hint="example.com, *.example.com for all its subdomains, or * for all sites"
            autoFocus
            keyboardType="url"
            value={site}
            onChangeText={setSite}
          />
        </FormSheet>
      )}
    </>
  );
});

/** Its model, and how much it may do: jobs a day, dollars in seven days. */
export const LimitsPart = memo(function LimitsPart({
  client,
  model,
  jobsADay,
  dollarsAWeek,
  onChange,
}: { client: AppClient; onChange: Change } & Pick<Agent, "model" | Limit>) {
  const [problem, act] = useSaid();
  const [models, setModels] = useKept<readonly UsableModel[]>("agent models");
  const [unread, setUnread] = useState(false);
  useReading(client, "models: list", models === null && !unread);
  useEffect(() => {
    let active = true;
    client
      .port(AppPort)
      .usableModels({})
      .then(
        (read) => {
          if (active) setModels(read.models);
        },
        () => {
          if (active) setUnread(true);
        },
      );
    return () => {
      active = false;
    };
  }, [client, setModels]);
  /** The number being typed; null: its form is shut. */
  const [typing, setTyping] = useState<{ readonly limit: Limit; readonly typed: string } | null>(
    null,
  );
  const numbers = { jobsADay, dollarsAWeek };
  return (
    <>
      <Line title="Model">
        <Picker
          label="Model"
          choices={modelsToChoose(models ?? [], model)}
          chosen={model}
          onPick={(next) => void act(onChange("model", (now) => ({ ...now, model: next })))}
        />
      </Line>
      {(["jobsADay", "dollarsAWeek"] as const).map((limit) => {
        const value = numbers[limit];
        const shown =
          value === null ? "No limit" : limit === "dollarsAWeek" ? `$${value}` : String(value);
        const { label, hint } = LIMITS[limit];
        return (
          <Line key={limit} title={label} detail={hint}>
            <Button
              label={shown}
              accessibilityLabel={`${label}: ${shown}`}
              onPress={() => setTyping({ limit, typed: value === null ? "" : String(value) })}
            />
          </Line>
        );
      })}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      {typing === null ? null : (
        <FormSheet
          title="Limits"
          deed="Save"
          typed={typing}
          onCancel={() => setTyping(null)}
          onDeed={() => {
            const how = limitOf(typing.limit, typing.typed);
            if (typeof how === "string") return how;
            setTyping(null);
            sendForm(onChange(typing.limit, how), () => setTyping(typing));
            return null;
          }}
        >
          <Field
            label={LIMITS[typing.limit].label}
            testID="agent-limit"
            hint={LIMITS[typing.limit].hint}
            autoFocus
            selectTextOnFocus
            keyboardType="decimal-pad"
            value={typing.typed}
            onChangeText={(typed) => setTyping({ ...typing, typed })}
          />
        </FormSheet>
      )}
    </>
  );
});

/** What stands together under a small name. */
function Under({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.under}>
      <Text style={styles.small}>{title}</Text>
      {children}
    </View>
  );
}

/** One thing it may use, with what takes it away again. */
function Taken({
  label,
  path = false,
  onRemove,
}: {
  label: string;
  path?: boolean;
  onRemove: () => void;
}) {
  return (
    <View style={styles.row}>
      <Text
        style={[styles.label, path && styles.path]}
        numberOfLines={1}
        ellipsizeMode={path ? "head" : "tail"}
      >
        {label}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove ${label}`}
        onPress={onRemove}
        style={({ pressed }) => [styles.away, pressed && styles.pressed]}
      >
        <Icon name="xmark" size={13} color={colors.muted} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  open: {
    color: colors.warning,
    fontSize: 14,
    lineHeight: 20,
    padding: 12,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  under: { gap: 4, paddingTop: 6 },
  small: { color: colors.muted, fontSize: 13, fontWeight: "600" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 },
  pressed: { opacity: 0.6 },
  label: { flex: 1, color: colors.text, fontSize: 15 },
  path: { fontFamily: "Menlo", fontSize: 13 },
  note: { color: colors.muted, fontSize: 13, lineHeight: 18, paddingBottom: 6 },
  away: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});
