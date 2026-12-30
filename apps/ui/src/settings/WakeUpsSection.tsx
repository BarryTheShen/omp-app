import type { AppClient } from "@omp-app/client";
import type { ReactNode } from "react";
import { useWakeUps } from "../wakeUps/useWakeUps";
import { WakeUps } from "../wakeUps/WakeUps";
import { byChat, WAKE_UPS } from "../wakeUps/words";

/**
 * Settings → App → Wake-ups: the times at which chats get to work by themselves, under the chat each is for. A server
 * without them has none to show.
 */
export function WakeUpsSection({ client }: { readonly client: AppClient }): ReactNode {
  const { wakeUps, unread } = useWakeUps(client, "settings");
  if (wakeUps === null && unread === null) return null;
  return (
    <section aria-label={WAKE_UPS.title} data-tour="wake-ups">
      <h3 className="mt-6 text-xs font-medium text-t3">{WAKE_UPS.title}</h3>
      <p className="mt-2 text-xs text-pretty text-t3">{WAKE_UPS.aboutAll}</p>
      {wakeUps?.length === 0 && <p className="py-3 text-sm text-t2">{WAKE_UPS.none}</p>}
      {wakeUps !== null &&
        byChat(wakeUps).map(({ chat, title, its }) => (
          <section key={chat} aria-label={title} className="flex flex-col gap-2 py-3">
            <h4 className="truncate text-sm text-t1">{title}</h4>
            <WakeUps client={client} chat={chat} its={its} />
          </section>
        ))}
      {unread !== null && (
        <p role="alert" className="pb-2 text-xs text-bad-ink">
          {unread}
        </p>
      )}
    </section>
  );
}
