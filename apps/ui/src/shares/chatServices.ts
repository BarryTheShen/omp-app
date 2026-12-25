import type { AppClient } from "@omp-app/client";
import { SharesPort, type ThreadId } from "@omp-app/contracts";
import { follow } from "../follow";
import { keepShareLink } from "./link";

/** A service a chat started that is shared by itself (#2788), and its one-time link: null while one is made. */
export interface ChatService {
  readonly id: string;
  readonly program: string | null;
  readonly port: number;
  readonly url: string | null;
}

/** A chat's row links to this many of its services; a server that shares more by itself is older than that rule. */
const LINKED = 3;
/** Changes that come together (three services started at once) have the links looked at once. */
const LOOK_AFTER_MS = 300;

/** The services a chat's row links to: the newest. */
export const linkedServices = (services: readonly ChatService[]): readonly ChatService[] =>
  services.slice(-LINKED);

/** What a chat's row says of its services, however many they are. */
export function servicesWords(services: readonly ChatService[]): string {
  const [first] = services;
  if (first === undefined) return "";
  if (services.length === 1)
    return `${first.program ?? "A service"} is listening on port ${first.port}. It opens on your paired devices.`;
  const linked = linkedServices(services).map(({ port }) => String(port));
  const more = services.length - linked.length;
  const named = more > 0 ? [...linked, `${more} more`] : linked;
  const ports = `${named.slice(0, -1).join(", ")} and ${named.at(-1)}`;
  const one = services.every(({ program }) => program === first.program) ? first.program : null;
  return `${one === null ? `${services.length} services are` : `${one} is`} listening on ports ${ports}. They open on your paired devices.`;
}

/**
 * Follows the services a chat starts that are shared by themselves (#2788): `show` gets every one that still runs, the
 * newest last, as one comes, one stops, or a link is made again. When the shares change each link is looked at, so one
 * whose service stopped goes at once (#2836). `chat`: the chat's id as it is now (a new chat gets its own with its first
 * message).
 */
export function followChatServices(
  client: AppClient,
  chat: () => ThreadId | null,
  show: (services: readonly ChatService[]) => void,
): {
  /** A service's link was followed: its ticket is taken, so a new one is made. */
  readonly used: (id: string) => void;
  /** The person closed the row: the services in it are not shown again, one that starts later is. */
  readonly close: () => void;
  readonly stop: () => void;
} {
  const services = new Map<string, ChatService>();
  const links = new Map<string, ReturnType<typeof keepShareLink>>();
  const seen = new Set<string>();
  let look: ReturnType<typeof setTimeout> | undefined;
  const forget = (): void => {
    for (const link of links.values()) link.stop();
    links.clear();
    services.clear();
  };
  const stopShared = follow(client.subscribe(SharesPort, "sharedForChat"), (shared) => {
    const { id, port } = shared.share;
    if (shared.threadId !== chat() || port === null || seen.has(id)) return;
    seen.add(id);
    services.set(id, { id, program: shared.program, port, url: null });
    show([...services.values()]);
    links.set(
      id,
      keepShareLink(client, id, (url, ended) => {
        const service = services.get(id);
        if (service === undefined) return;
        if (ended) {
          services.delete(id);
          links.delete(id);
        } else services.set(id, { ...service, url });
        show([...services.values()]);
      }),
    );
  });
  const stopChanged = follow(client.subscribe(SharesPort, "changed"), () => {
    clearTimeout(look);
    look = setTimeout(() => {
      for (const link of links.values()) link.refresh();
    }, LOOK_AFTER_MS);
  });
  return {
    used: (id) => links.get(id)?.used(),
    close: forget,
    stop: () => {
      clearTimeout(look);
      stopShared();
      stopChanged();
      forget();
    },
  };
}
