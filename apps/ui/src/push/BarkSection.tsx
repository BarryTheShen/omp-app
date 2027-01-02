import type { AppClient } from "@omp-app/client";
import { BarkSetArgs, type BarkSettings, PushPort } from "@omp-app/contracts";
import { type ReactNode, useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BARK_INTRO, barkSetWords, barkTestWords } from "./barkWords";

const words = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/**
 * Settings → App → Notifications → Bark: the Bark server every notification also goes to, for an iPhone app with no
 * notifications of its own (the omp app, signed with a free Apple ID). Its device and encryption keys go to the server and never come back.
 */
export function BarkSection({ client }: { readonly client: AppClient }): ReactNode {
  const ids = { server: useId(), device: useId(), key: useId() };
  const [settings, setSettings] = useState<BarkSettings | undefined>(undefined);
  const [server, setServer] = useState("");
  const [deviceKey, setDeviceKey] = useState("");
  const [encryptionKey, setEncryptionKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    client
      .port(PushPort)
      .bark({})
      .then(
        (read) => alive && setSettings(read),
        // A server older than Bark has no such method: the part is not shown.
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [client]);
  if (settings === undefined) return null;

  const act = (run: () => Promise<string | null>): void => {
    setBusy(true);
    setProblem(null);
    setSaid(null);
    run()
      .then(
        (done) => setSaid(done),
        (failure: unknown) => setProblem(words(failure)),
      )
      .finally(() => setBusy(false));
  };
  const save = (): void => {
    const args = BarkSetArgs.safeParse({
      server: server.trim(),
      deviceKey: deviceKey.trim(),
      ...(encryptionKey === "" ? {} : { encryptionKey }),
    });
    if (!args.success) {
      setProblem(args.error.issues[0]?.message ?? "The app cannot use this Bark server.");
      return;
    }
    act(async () => {
      setSettings(await client.port(PushPort).setBark(args.data));
      setDeviceKey("");
      setEncryptionKey("");
      return null;
    });
  };
  return (
    <fieldset aria-label="Bark" className="mt-3 border-t border-l1 pt-3">
      <p className="text-sm text-t1">Bark</p>
      <p className="mt-0.5 text-xs text-t3">{BARK_INTRO}</p>
      {settings !== null ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 text-sm text-t2">{barkSetWords(settings)}</p>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => act(async () => barkTestWords(await client.port(PushPort).test({})))}
          >
            Send test
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              act(async () => {
                setSettings(await client.port(PushPort).removeBark({}));
                return "Notifications are no longer sent to Bark.";
              })
            }
          >
            Remove
          </Button>
        </div>
      ) : (
        <form
          className="mt-2 flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <label htmlFor={ids.server} className="text-xs text-t2">
            Bark server
          </label>
          <Input
            id={ids.server}
            type="url"
            placeholder="https://api.day.app"
            autoComplete="off"
            spellCheck={false}
            value={server}
            onChange={(event) => setServer(event.target.value)}
          />
          <label htmlFor={ids.device} className="text-xs text-t2">
            Device key
          </label>
          <Input
            id={ids.device}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={deviceKey}
            onChange={(event) => setDeviceKey(event.target.value)}
          />
          <label htmlFor={ids.key} className="text-xs text-t2">
            Encryption key (if set in the Bark app, AES-CBC with 16, 24 or 32 characters)
          </label>
          <Input
            id={ids.key}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={encryptionKey}
            onChange={(event) => setEncryptionKey(event.target.value)}
          />
          <div>
            <Button
              type="submit"
              size="sm"
              variant="outline"
              disabled={busy || server.trim() === "" || deviceKey.trim() === ""}
            >
              Save
            </Button>
          </div>
        </form>
      )}
      {said !== null && (
        <p role="status" className="mt-1 text-xs text-t2">
          {said}
        </p>
      )}
      {problem !== null && (
        <p role="alert" className="mt-1 text-sm text-bad-ink">
          {problem}
        </p>
      )}
    </fieldset>
  );
}
