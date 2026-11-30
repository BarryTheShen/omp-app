import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { nativeApp } from "../native/app";
import { reloadPage } from "../pageReload";
import {
  type Bridge,
  type DesktopServers,
  desktopBridge,
  desktopServers,
  openDesktopServer,
  refusalText,
  type ServerChoice,
  serverLabel,
} from "./bridge";
import { serverLink } from "./server-link";

/** What the palette and the Server section call this computer's server and another computer's. */
export const LOCAL_SERVER_LABEL = "Use this computer's server";
export const remoteServerLabel = (host: string): string => `Open the server on ${host}`;

/**
 * Where a page in a browser goes for another server: an `https` address, or the app on this computer at a loopback
 * `http` address with its port, as the app serves itself. Only the origin is kept, and a pasted launch link's
 * `#token=…`, which signs the page in there; without it that app pairs this device.
 */
export function otherServer(
  typed: string,
): { readonly address: string } | { readonly problem: string } {
  const text = typed.trim();
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { problem: `"${text}" is not an address: it starts with https://.` };
  }
  const loopback =
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]") &&
    url.port !== "";
  if (url.protocol !== "https:" && !loopback)
    return {
      problem:
        "The address starts with https://, or is http://127.0.0.1 with its port for the app on this computer.",
    };
  return { address: `${url.origin}/${url.hash.startsWith("#token=") ? url.hash : ""}` };
}

/**
 * The App tab's Server section. In the desktop window: this computer's server and the servers on other computers the
 * window opened, each one click away, and a pasted link to another (`focusLink` puts the cursor there). In the iPhone
 * app: the server it paired with, and pairing with another. In a browser: the server the page came from, and another
 * server's address, which the page goes to.
 */
export function ServerSection({ focusLink }: { readonly focusLink: boolean }): ReactNode {
  const bridge = desktopBridge();
  return (
    <section aria-label="Server" data-tour="server">
      <h3 className="mt-6 text-xs font-medium text-t3">Server</h3>
      {bridge !== null ? (
        <WindowServers bridge={bridge} focusLink={focusLink} />
      ) : nativeApp !== null ? (
        <AppServer />
      ) : (
        <PageServer focusLink={focusLink} />
      )}
    </section>
  );
}

/**
 * In the iPhone app: the server it paired with. Its page is not on that server (`capacitor://localhost`), and an address
 * the page goes to would open in Safari, so another server means pairing with it: the app opens one server.
 */
function AppServer(): ReactNode {
  const [origin, setOrigin] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void nativeApp?.server().then((server) => {
      if (alive) setOrigin(server?.origin ?? null);
    });
    return () => {
      alive = false;
    };
  }, []);
  return (
    <>
      <div className="flex items-center gap-4 border-b border-l1 py-3">
        <p className="min-w-0 flex-1 text-sm text-t1">Connected to</p>
        <p className="truncate font-mono text-xs text-t2">
          {origin === null ? "…" : new URL(origin).host}
        </p>
      </div>
      <div className="py-3">
        <p className="text-sm text-t1">Use another server</p>
        <p className="mt-0.5 text-xs text-t3">
          This app opens one server. Pairing with another ends this server's pairing on this iPhone;
          remove the iPhone in this server's Settings → App → Devices too.
        </p>
        <Button
          className="mt-2"
          variant="secondary"
          size="sm"
          onClick={() => void nativeApp?.forgetKey().then(() => reloadPage("pair-another-server"))}
        >
          Pair with another server
        </Button>
      </div>
    </>
  );
}

/**
 * The desktop window's way out of a server it cannot use yet: on the pairing screen, the servers it opened before, each
 * one click away (the App tab, where they otherwise are, opens only once this device is paired). Nothing in a browser.
 */
export function WindowServerChoice(): ReactNode {
  const bridge = desktopBridge();
  if (bridge === null) return null;
  return (
    <section aria-label="Other servers" className="border-t border-l1 pt-4">
      <h2 className="text-xs font-medium text-t3">Or open another server</h2>
      <WindowServers bridge={bridge} focusLink={false} />
    </section>
  );
}

/** In a browser: the server the page came from, and a field to go to another one. */
function PageServer({ focusLink }: { readonly focusLink: boolean }): ReactNode {
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusLink) field.current?.focus();
  }, [focusLink]);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const other = otherServer(typed);
    if ("problem" in other) setProblem(other.problem);
    else window.location.assign(other.address);
  };
  return (
    <>
      <div className="flex items-center gap-4 border-b border-l1 py-3">
        <p className="min-w-0 flex-1 text-sm text-t1">Connected to</p>
        <p className="truncate font-mono text-xs text-t2">{window.location.host}</p>
      </div>
      <form onSubmit={submit} className="py-3">
        <label htmlFor="server-link" className="text-sm text-t1">
          Open another server
        </label>
        <p className="mt-0.5 text-xs text-t3">
          Type its address: this page goes there, and that app pairs this device the first time.
        </p>
        <div className="mt-2 flex gap-2">
          <Input
            ref={field}
            id="server-link"
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              setProblem(null);
            }}
            placeholder="https://omp.example.com"
            spellCheck={false}
            autoComplete="off"
            className="font-mono text-xs"
          />
          <Button type="submit" size="sm" disabled={typed.trim() === ""}>
            Open
          </Button>
        </div>
        {problem !== null && (
          <p role="alert" className="mt-2 text-sm text-bad-ink">
            {problem}
          </p>
        )}
      </form>
    </>
  );
}

function WindowServers({
  bridge,
  focusLink,
}: {
  readonly bridge: Bridge;
  readonly focusLink: boolean;
}): ReactNode {
  const [servers, setServers] = useState<DesktopServers | null>(null);
  const [link, setLink] = useState("");
  const [code, setCode] = useState("");
  /** A move asked for: the window leaves this page when it is done. */
  const [moving, setMoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    desktopServers(bridge).then(
      (found) => alive && setServers(found),
      (failure: unknown) =>
        alive && setProblem(`The window's servers could not be read: ${refusalText(failure)}`),
    );
    return () => {
      alive = false;
    };
  }, [bridge]);

  useEffect(() => {
    if (focusLink) field.current?.focus();
  }, [focusLink]);

  const open = (choice: ServerChoice): void => {
    setProblem(null);
    setMoving(true);
    openDesktopServer(bridge, choice).catch((failure: unknown) => {
      setMoving(false);
      setProblem(refusalText(failure));
    });
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (link.trim() === "") return;
    // Without a code the link goes as typed (a pasted launch link keeps its `#token=…`); with one, the address and
    // `#pair=<code>`, which the server's pairing screen uses at once.
    if (code.trim() === "") {
      open({ kind: "link", link: link.trim() });
      return;
    }
    const paired = serverLink(link, code);
    if (paired === null) setProblem(`"${link.trim()}" is not an address.`);
    else open({ kind: "link", link: paired });
  };
  const row = (
    key: string,
    name: ReactNode,
    current: boolean,
    label: string,
    choice: ServerChoice,
  ) => (
    <div key={key} className="flex items-center gap-4 border-b border-l1 py-3">
      <div className="min-w-0 flex-1 truncate text-sm text-t1">{name}</div>
      {current ? (
        <p className="text-xs text-t3">Open now</p>
      ) : (
        <Button
          variant="outline"
          size="sm"
          aria-label={label}
          disabled={moving}
          onClick={() => open(choice)}
        >
          Open
        </Button>
      )}
    </div>
  );

  return (
    <>
      {servers !== null &&
        row("local", "This computer", servers.current === null, LOCAL_SERVER_LABEL, {
          kind: "local",
        })}
      {servers?.remote.map((host) =>
        row(
          `remote:${host}`,
          servers.names[host] === undefined ? (
            <span className="font-mono text-xs">{host}</span>
          ) : (
            <span className="flex flex-col">
              <span className="truncate">{servers.names[host]}</span>
              <span className="truncate font-mono text-xs text-t3">{host}</span>
            </span>
          ),
          servers.current === host,
          remoteServerLabel(serverLabel(servers, host)),
          { kind: "host", host },
        ),
      )}
      <form onSubmit={submit} className="py-3">
        <label htmlFor="server-link" className="text-sm text-t1">
          Connect to another server
        </label>
        <p className="mt-0.5 text-xs text-t3">
          Type the other computer's address, and a one-time code from it if this window has not
          paired with it: on that server, the code is in Settings → App → Devices → Pair a new
          device.
        </p>
        <div className="mt-2 flex gap-2">
          <Input
            ref={field}
            id="server-link"
            value={link}
            onChange={(event) => setLink(event.target.value)}
            placeholder="https://omp.example.com"
            spellCheck={false}
            autoComplete="off"
            className="font-mono text-xs"
          />
          <Button type="submit" size="sm" disabled={moving || link.trim() === ""}>
            Connect
          </Button>
        </div>
        <label htmlFor="server-code" className="mt-2 block text-xs text-t2">
          One-time code (optional)
        </label>
        <Input
          id="server-code"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          placeholder="ABCD 1234"
          spellCheck={false}
          autoComplete="one-time-code"
          className="mt-1 font-mono text-xs uppercase"
        />
        {problem !== null && (
          <p role="alert" className="mt-2 text-sm text-bad-ink">
            {problem}
          </p>
        )}
      </form>
    </>
  );
}
