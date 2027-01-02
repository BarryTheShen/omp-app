import type { AppClient } from "@omp-app/client";
import { PushDevices, PushPort } from "@omp-app/contracts";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { desktopBridge } from "../desktop/bridge";
import { checkedBy, lastSeen, useLastSeen } from "../lastSeen";
import { Line } from "../settings/Line";
import { BarkSection } from "./BarkSection";
import {
  currentSubscription,
  disablePush,
  enablePush,
  needsHomeScreen,
  pushSupported,
} from "./push";

const words = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

const kept = lastSeen("push-devices", checkedBy(PushDevices));

/**
 * Settings → App → Notifications: this device gets the app's own notifications (a question waiting, a turn done while
 * no window shows the chat), and tapping one opens the app at that chat. On an iPhone only the Home Screen app can; the
 * desktop window raises its own. Lists the other devices that get them, each removable.
 */
export function PushSection({ client }: { readonly client: AppClient }): ReactNode {
  const supported = pushSupported();
  const [mine, setMine] = useState<string | null | undefined>(undefined);
  const [listed, setListed] = useLastSeen(kept);
  const devices = listed?.devices ?? [];
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void currentSubscription().then(
      (subscription) => alive && setMine(subscription?.endpoint ?? null),
      // A browser whose push service does not answer: turning them on asks it again, and says why it cannot.
      () => alive && setMine(null),
    );
    client
      .port(PushPort)
      .devices({})
      .then(
        (next) => alive && setListed(next),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [client, setListed]);

  const turn = (on: boolean): Promise<void> => {
    setBusy(true);
    setProblem(null);
    setSaid(null);
    // Called straight from the tap: the system asks for the permission only then.
    return (on ? enablePush(client) : disablePush(client))
      .then(async () => {
        setMine((await currentSubscription())?.endpoint ?? null);
        setListed(await client.port(PushPort).devices({}));
      })
      .catch((failure: unknown) => setProblem(words(failure)))
      .finally(() => setBusy(false));
  };
  const test = (): void => {
    if (mine === null || mine === undefined) return;
    setProblem(null);
    client
      .port(PushPort)
      .test({ endpoint: mine })
      .then(
        (result) =>
          setSaid(
            result.sent > 0
              ? "Sent. The notification appears in a moment."
              : "The device's push service rejected the notification.",
          ),
        (failure: unknown) => setProblem(words(failure)),
      );
  };
  const remove = (id: string): void => {
    client
      .port(PushPort)
      .unsubscribe({ id })
      .then(
        (next) => setListed(next),
        (failure: unknown) => setProblem(words(failure)),
      );
  };

  return (
    <section aria-label="Notifications">
      <h3 className="mt-6 text-xs font-medium text-t3">Notifications</h3>
      {desktopBridge() !== null ? (
        <p className="mt-2 text-sm text-t2">
          This desktop app shows its own notifications while its window is in the background.
        </p>
      ) : !supported ? (
        <p className="mt-2 text-sm text-t2">
          {needsHomeScreen()
            ? "On an iPhone or iPad, add the app to the Home Screen (Share → Add to Home Screen). Open it from there, because only the Home Screen app receives notifications that open the app."
            : "This browser cannot receive the app's notifications."}
        </p>
      ) : (
        <Line
          title="Notifications on this device"
          words="Notifies you when a question is waiting for you, or when a turn ends while no window shows its chat. Select a notification to open the chat."
        >
          {mine !== null && mine !== undefined && (
            <Button size="sm" variant="ghost" onClick={test}>
              Send test
            </Button>
          )}
          <Switch
            aria-label="Notifications on this device"
            checked={mine !== null && mine !== undefined}
            disabled={busy || mine === undefined}
            onCheckedChange={turn}
          />
        </Line>
      )}
      {said !== null && (
        <p role="status" className="text-xs text-t2">
          {said}
        </p>
      )}
      {devices.length > 0 && (
        <ul aria-label="Devices with notifications" className="mt-1 flex flex-col">
          {devices.map((each) => (
            <li key={each.id} className="flex items-center gap-3 py-1.5 text-sm text-t2">
              <span className="min-w-0 flex-1 truncate">{each.device}</span>
              <Button size="xs" variant="ghost" className="text-t3" onClick={() => remove(each.id)}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {problem !== null && (
        <p role="alert" className="mt-1 text-sm text-bad-ink">
          {problem}
        </p>
      )}
      <BarkSection client={client} />
    </section>
  );
}
