import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  type SpeechSettings,
  type SpeechTestResult,
  SpeechToTextPort,
} from "@omp-app/contracts";
import { Plus, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { canCapture } from "../voice/capture";
import { RecentRecordings } from "../voice/RecentRecordings";
import {
  APIS,
  type Draft,
  draftOf,
  KEEP,
  LANGUAGES,
  newDraft,
  SERVERS_MAX,
} from "../voice/serverDrafts";
import { useVoiceSettings, useWords } from "../voice/settings";
import { useVoiceSave } from "../voice/useVoiceSave";
import { Line } from "./Line";

function Choice<T extends string>({
  label,
  value,
  choices,
  onChange,
}: {
  readonly label: string;
  readonly value: T;
  readonly choices: readonly { value: T; label: string }[];
  readonly onChange: (value: T) => void;
}): ReactNode {
  return (
    <Select
      items={choices}
      value={value}
      onValueChange={(next) => {
        if (typeof next === "string") onChange(next as T);
      }}
    >
      <SelectTrigger
        aria-label={label}
        size="sm"
        className="min-w-40 justify-between dark:bg-transparent"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {choices.map((choice) => (
          <SelectItem key={choice.value} value={choice.value}>
            {choice.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * Settings → App → Voice input (V259): off until a transcription server is named. The app ships no model: the user runs
 * one (vLLM, llama.cpp's `llama-server`, or any OpenAI-style service) and names it here; the servers are tried in
 * order. Kept on the server, the same for every device.
 */
export function VoiceSection({ client }: { readonly client: AppClient }): ReactNode {
  const read = useVoiceSettings(client);
  const { settings, save: write } = useVoiceSave(client, read);
  const [drafts, setDrafts] = useState<readonly Draft[] | null>(null);
  const [tests, setTests] = useState<Readonly<Record<string, SpeechTestResult | "testing">>>({});
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState(false);
  const [words, typeWords] = useWords(read?.settings.context ?? "");
  if (settings === null) return null;
  const servers = drafts ?? settings.servers.map(draftOf);
  const editing = drafts !== null;

  const save = async (
    change: Partial<SpeechSettings>,
    nextServers?: readonly Draft[],
  ): Promise<void> => {
    setError(null);
    try {
      await write(change, nextServers);
      // What was typed in them meanwhile stays, to be saved.
      if (nextServers !== undefined) setDrafts((now) => (now === nextServers ? null : now));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  const edit = (id: string, change: Partial<Draft>): void =>
    setDrafts(servers.map((each) => (each.id === id ? { ...each, ...change } : each)));
  const test = (id: string): void => {
    setTests((before) => ({ ...before, [id]: "testing" }));
    void client
      .port(SpeechToTextPort)
      .test({ serverId: id })
      .then(
        (result) => setTests((before) => ({ ...before, [id]: result })),
        (failure: unknown) =>
          setTests((before) => ({
            ...before,
            [id]: {
              ok: false,
              error: failure instanceof Error ? failure.message : String(failure),
              ms: 0,
            },
          })),
      );
  };

  return (
    <section aria-label="Voice input settings">
      <h3 className="mt-6 text-xs font-medium text-t3">Voice input</h3>
      <Line
        title="Voice input"
        words={
          <>
            Adds a microphone to the message box. Your speech is sent to your own transcription
            server, and the text is inserted in the message box. Each part is saved until it is
            transcribed, so nothing is lost if a transcription fails. Alt+V starts recording.
            {!canCapture() &&
              " This browser cannot record. Recording requires the app's https address."}
          </>
        }
      >
        <Switch
          aria-label="Voice input"
          checked={settings.enabled}
          disabled={!settings.enabled && settings.servers.length === 0}
          onCheckedChange={(next) => save({ enabled: next })}
        />
      </Line>
      <div className="py-2">
        <p className="text-sm text-t1">Transcription servers</p>
        <p className="mt-0.5 text-xs text-t3">
          Tried in order. If one server fails, the next one is used. The address ends in /v1.
        </p>
        <ul className="mt-2 flex flex-col gap-2">
          {servers.map((server, place) => {
            const result = tests[server.id];
            return (
              <li key={server.id} className="rounded-lg border border-l2 p-2.5">
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    aria-label="Name"
                    placeholder="Name (my GPU)"
                    value={server.name}
                    onChange={(event) => edit(server.id, { name: event.target.value })}
                  />
                  <Input
                    aria-label="Address"
                    placeholder="http://gpu-box:8080/v1"
                    value={server.url}
                    onChange={(event) => edit(server.id, { url: event.target.value })}
                  />
                  <Choice
                    label="API"
                    value={server.api}
                    choices={APIS}
                    onChange={(api) => edit(server.id, { api })}
                  />
                  <Input
                    aria-label="Model"
                    placeholder="Model (optional)"
                    value={server.model}
                    onChange={(event) => edit(server.id, { model: event.target.value })}
                  />
                  <Input
                    aria-label="Key"
                    type="password"
                    autoComplete="off"
                    placeholder={
                      server.hasKey && !server.removeKey
                        ? "Key saved (type to change)"
                        : "Key (if required)"
                    }
                    value={server.key}
                    onChange={(event) => edit(server.id, { key: event.target.value })}
                  />
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={editing || result === "testing"}
                      title={editing ? "Save first" : "Sends one second of silence"}
                      onClick={() => test(server.id)}
                    >
                      {result === "testing" ? "Testing…" : "Test"}
                    </Button>
                    {server.hasKey && !server.removeKey && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => edit(server.id, { removeKey: true })}
                      >
                        Remove key
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      className="ml-auto text-t3 hover:text-bad-ink"
                      aria-label={`Remove ${server.name || `server ${place + 1}`}`}
                      onClick={() => setDrafts(servers.filter((each) => each.id !== server.id))}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </div>
                {result !== undefined && result !== "testing" && (
                  <p className={`mt-1.5 text-xs ${result.ok ? "text-ok-ink" : "text-bad-ink"}`}>
                    {result.ok
                      ? `Works. Answered in ${result.ms} ms.`
                      : `Failed. ${asSentence(result.error ?? "No answer")}`}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={servers.length >= SERVERS_MAX}
            onClick={() => setDrafts([...servers, newDraft(crypto.randomUUID().slice(0, 8))])}
          >
            <Plus /> Add server
          </Button>
          {editing && (
            <>
              <Button type="button" size="sm" onClick={() => void save({}, servers)}>
                Save servers
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setDrafts(null)}>
                Undo changes
              </Button>
            </>
          )}
        </div>
      </div>
      <Line
        title="Language"
        words="The languages you speak. Text in other languages is treated as noise and removed. Any language keeps all text."
      >
        <Choice
          label="Language"
          value={settings.language}
          choices={LANGUAGES}
          onChange={(language) => void save({ language })}
        />
      </Line>
      <div className="py-2">
        <p className="text-sm text-t1">Words to recognize</p>
        <p className="mt-0.5 text-xs text-t3">
          Names and terms that the server should expect (Kubernetes, Tailscale, Claude). They are
          sent with each part.
        </p>
        <textarea
          aria-label="Words to recognize"
          className="mt-2 w-full rounded-md border border-l2 bg-transparent px-2.5 py-1.5 text-sm text-t1 outline-none focus:border-l4"
          rows={2}
          maxLength={2000}
          value={words}
          onChange={(event) => typeWords(event.target.value)}
          onBlur={() => {
            if (words !== settings.context) void save({ context: words });
          }}
        />
      </div>
      <Line title="Keep recordings for" words="Audio and text of each recording on the server.">
        <Choice
          label="Keep recordings for"
          value={String(settings.keepDays)}
          choices={KEEP}
          onChange={(days) => void save({ keepDays: Number(days) })}
        />
      </Line>
      <div className="border-b border-l1 pb-3">
        <Button type="button" size="sm" variant="outline" onClick={() => setRecent(true)}>
          Recent recordings
        </Button>
      </div>
      {error !== null && <p className="pt-2 text-xs text-bad-ink">{error}</p>}
      <RecentRecordings client={client} open={recent} onOpenChange={setRecent} />
    </section>
  );
}
