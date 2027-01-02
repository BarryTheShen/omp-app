import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  asSentence,
  type BrowserFrame,
  type BrowserInput,
  BrowserPort,
  BrowserStatus,
  type BrowserTarget,
  DevicesPort,
  type ThreadId,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { ArrowLeft, ArrowRight, Copy, Plus, RotateCw, X } from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { ChatTarget } from "../../chat/controller";
import { writeClipboard } from "../../clipboard";
import { desktopBridge } from "../../desktop/bridge";
import { keepReading } from "../../follow";
import { checkedBy, lastSeen, useLastSeen } from "../../lastSeen";
import { useWaitProbe } from "../../perf/waits";
import { useSidewaysRow } from "../../sidewaysRow";
import { useGone } from "../../useAtPress";
import { InputLine } from "./inputLine";
import { FoldedTabs, UseCards } from "./UseCards";
import { type ChatsInOwnBrowser, useChatsInOwnBrowser } from "./uses";

const failureText = (failure: unknown): string =>
  failure instanceof AppFailure
    ? failure.appError.message
    : failure instanceof Error
      ? failure.message
      : String(failure);

/** The name and major version a relay extension reports ("Edg/151.0.3405.0" → "Edge 151"); others as they are. */
function browserName(reported: string | null): string {
  if (reported === null) return "your browser";
  const named = /^(Edg|Chrome)\/(\d+)/.exec(reported);
  if (named === null) return reported;
  return `${named[1] === "Edg" ? "Edge" : "Chrome"} ${named[2]}`;
}

/** CDP's modifier bits: Alt 1, Ctrl 2, Meta 4, Shift 8. */
export function modifiersOf(event: {
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}): number {
  return (
    (event.altKey ? 1 : 0) |
    (event.ctrlKey ? 2 : 0) |
    (event.metaKey ? 4 : 0) |
    (event.shiftKey ? 8 : 0)
  );
}

/**
 * A key the page gets as the browser's own key event: the text it types (Enter types a carriage return, which submits
 * forms), or none for a key that only acts. Null for a key the app keeps: a lone modifier, one still composing, and the
 * paste key, whose paste brings this device's clipboard into the page as typed text (the page's own paste would read
 * the clipboard of the server's machine).
 */
export function keyInput(
  event: {
    readonly key: string;
    readonly code: string;
    readonly keyCode: number;
    readonly altKey: boolean;
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    readonly shiftKey: boolean;
    readonly isComposing: boolean;
  },
  type: "keyDown" | "keyUp",
): BrowserInput | null {
  if (event.isComposing || ["Shift", "Control", "Alt", "Meta"].includes(event.key)) return null;
  const pastes =
    ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "v") ||
    (event.shiftKey && event.key === "Insert");
  if (pastes) return null;
  const types = event.key.length === 1 && !event.ctrlKey && !event.metaKey;
  const text = event.key === "Enter" ? "\r" : types ? event.key : undefined;
  return {
    kind: "key",
    type,
    key: event.key.slice(0, 40),
    code: event.code.slice(0, 40),
    keyCode: Math.min(255, Math.max(0, event.keyCode)),
    modifiers: modifiersOf(event),
    ...(type === "keyDown" && text !== undefined ? { text } : {}),
  };
}

/** The browser as this device saw it last: it shows at once, and the server's answer replaces it. */
const KEPT = lastSeen<BrowserStatus>("browser", checkedBy(BrowserStatus));

/**
 * The browser chats use. The app's own (Browser and relay control, B3): a Chrome on the server's machine, its tabs, an
 * address bar and the shown page, live. A click, a tap, the wheel, a swipe and the keys go to the page as its own input; a
 * phone types through the field under the page. The page is drawn at the panel's size while the panel is open. Or the
 * person's own: the chats in it, each on a card (`UseCards`).
 */
export function BrowserPanel({
  client,
  current = null,
  openChat,
}: {
  readonly client: AppClient;
  /** The chat open beside the panel. */
  readonly current?: ThreadId | null;
  readonly openChat?: ((target: ChatTarget) => void) | undefined;
}): ReactNode {
  const [status, setStatus] = useLastSeen(KEPT);
  const chats = useChatsInOwnBrowser(client);
  const [problem, setProblem] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const pageRow = useSidewaysRow(shown);
  // "New page" puts the cursor in the address at once, like a browser's new tab, and an address entered before the page
  // is listed opens there; the panel shows the page once its list has it (the list can come after the open's answer), so
  // the address bar never goes in between.
  const opened = useRef<string | null>(null);
  const [opening, setOpening] = useState<Promise<string> | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const [starting, setStarting] = useState(false);
  /**
   * Reads may answer out of order (the panel reads again at every change, about every 2 s while your browser is
   * connected): only the newest asked shows, and none asked before something chosen here (a browser, a page), which
   * would put the old choice back for a moment.
   */
  const asked = useRef(0);
  const chosenAt = useRef(0);
  /** The browser just chosen, shown at once while the server switches (starting your browser's relay takes seconds). */
  const [choosing, setChoosing] = useState<BrowserTarget | null>(null);
  /** The page just picked, kept shown until the browser has it in front. */
  const picked = useRef<{ readonly id: string; readonly at: number } | null>(null);
  const read = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const next = await client.port(BrowserPort).status({});
      if (mine !== asked.current || mine < chosenAt.current) return;
      setStatus(next);
      setProblem(null);
      const { tabs, front } = next.app;
      const listed = (id: string | null): id is string =>
        id !== null && tabs.some((tab) => tab.id === id);
      const wanted = opened.current;
      if (listed(wanted)) {
        opened.current = null;
        setShown(wanted);
        setOpening(null);
        return;
      }
      const pick = picked.current;
      if (pick !== null) {
        if (front === pick.id || !listed(pick.id) || Date.now() - pick.at > 3_000)
          picked.current = null;
        else return;
      }
      // The panel shows the tab the browser has in front, the only one that draws and takes input: a page a chat opens
      // comes forward here too. A tab just opened is shown once the list has it.
      if (listed(front)) {
        setShown(front);
        return;
      }
      if (front !== null) return;
      // None is known to be in front (the browser just started, or the one in front closed): the one shown is brought
      // there.
      const chosen = listed(shownRef.current) ? shownRef.current : (tabs[0]?.id ?? null);
      setShown(chosen);
      if (chosen !== null)
        void client
          .port(BrowserPort)
          .show({ id: chosen })
          .catch(() => undefined);
    } catch (failure) {
      if (mine !== asked.current) return;
      setProblem(
        failure instanceof AppFailure && failure.appError.code === "not_found"
          ? `This server does not have the browser yet. Update ${brand.name} on the server.`
          : `Could not load the browser. ${asSentence(failureText(failure))}`,
      );
    }
  }, [client, setStatus]);
  useWaitProbe(client, "browser", status === null && problem === null, "browser");
  /** Chooses the browser chats use: shown chosen at once, and the server's answer taken over every read before it. */
  const choose = useCallback(
    (target: BrowserTarget): void => {
      setChoosing(target);
      chosenAt.current = ++asked.current;
      client
        .port(BrowserPort)
        .setTarget({ target })
        .then(
          (next) => {
            chosenAt.current = ++asked.current;
            setStatus(next);
          },
          (failure: unknown) => setProblem(failureText(failure)),
        )
        .finally(() => setChoosing(null));
    },
    [client, setStatus],
  );
  useEffect(() => keepReading(client, BrowserPort, () => void read()), [client, read]);
  const act = (work: Promise<unknown>): void => {
    work.catch((failure: unknown) => setProblem(failureText(failure)));
  };
  // A page closed is gone from the press on, until the list is read without it.
  const { gone: closed, away } = useGone<string>();
  const close = (id: string): void =>
    act(
      away(id, async () => {
        await client.port(BrowserPort).close({ id });
        await read();
      }),
    );

  if (status === null)
    return (
      <p data-tour="browser-panel" className="px-4 py-3 text-[0.8125rem] text-t3">
        {problem ?? "Loading the browser…"}
      </p>
    );
  const { app } = status;
  const target = choosing ?? status.target;
  const tabs = app.tabs.filter((page) => !closed.has(page.id));
  const tab = tabs.find((candidate) => candidate.id === shown) ?? null;
  return (
    <section
      data-tour="browser-panel"
      aria-label="Browser"
      className="flex h-full min-h-0 flex-col"
    >
      {problem !== null && (
        <p role="alert" className="px-4 pt-2 text-xs text-bad-ink">
          {problem}
        </p>
      )}
      <div className="flex flex-col gap-1.5 border-b border-l2 px-4 py-2 text-xs text-t2">
        <span>Browser for chats</span>
        {/* Three equal columns as wide as the panel: a name too long for its column takes two lines. */}
        <ToggleGroup
          aria-label="Browser for chats"
          size="sm"
          spacing={0.5}
          className="grid w-full grid-cols-3 rounded-lg border border-l2 p-0.5"
          value={[target]}
          onValueChange={(next) => {
            const pick = next[0];
            if (pick !== "off" && pick !== "app" && pick !== "edge") return;
            // Leaving your own browser: this desktop app stops carrying it too, so nothing stays connected unseen.
            if (status.target === "edge" && pick !== "edge") stopCarrying();
            choose(pick);
          }}
        >
          <ToggleGroupItem
            value="off"
            className="h-auto min-h-7 px-1.5 py-1 leading-tight whitespace-normal text-t3 hover:text-t1 aria-pressed:bg-l2 aria-pressed:text-t1"
          >
            Hidden browser
          </ToggleGroupItem>
          <ToggleGroupItem
            value="app"
            disabled={!app.available}
            className="h-auto min-h-7 px-1.5 py-1 leading-tight whitespace-normal text-t3 hover:text-t1 aria-pressed:bg-l2 aria-pressed:text-t1"
          >
            The app's browser
          </ToggleGroupItem>
          <ToggleGroupItem
            value="edge"
            className="h-auto min-h-7 px-1.5 py-1 leading-tight whitespace-normal text-t3 hover:text-t1 aria-pressed:bg-l2 aria-pressed:text-t1"
          >
            Your own browser
          </ToggleGroupItem>
        </ToggleGroup>
        {/* What the chosen one is (#2797). */}
        <p className="text-t3">
          {target === "off"
            ? "The agent opens pages in the background on the server. This browser is not signed in to any website."
            : target === "app"
              ? "This browser runs on the server and is shown below. You can sign in to websites in it, watch what chats do, and take over."
              : "Chats use Chrome, Edge or another Chromium browser on your own computer, with your sign-ins. The browser needs the relay extension."}
        </p>
      </div>
      {(target === "edge" || status.edge.problem !== null) && (
        <EdgeSection
          client={client}
          edge={status.edge}
          chats={chats}
          current={current}
          openChat={openChat}
          onFail={(failure) => setProblem(failureText(failure))}
          chosen={target === "edge"}
          onChoose={() => choose("edge")}
          onStop={() => {
            stopCarrying();
            choose("off");
          }}
        />
      )}
      {!app.running ? (
        <div className="flex flex-col gap-2 px-4 py-3">
          <p className="text-[0.8125rem] text-t2">
            {app.available
              ? "The app's browser runs on the server. You can sign in to websites in it, and your chats can use it."
              : (app.problem ?? "The app's browser is not available here.")}
          </p>
          {app.available && (
            <div>
              <Button
                size="sm"
                disabled={starting}
                onClick={() => {
                  setStarting(true);
                  client
                    .port(BrowserPort)
                    .start({})
                    .then(setStatus, (failure: unknown) => setProblem(failureText(failure)))
                    .finally(() => setStarting(false));
                }}
              >
                {starting ? "Starting…" : "Start browser"}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* The app's own browser, labelled: with your own browser chosen, it is still here to use by hand. */}
          <div className="flex items-center border-b border-l2">
            <span className="shrink-0 pr-2 pl-4 text-xs text-t3">The app's browser</span>
            <div
              ref={pageRow}
              role="tablist"
              aria-label="Pages"
              className="row-scroll flex min-w-0 flex-1 items-center gap-1 py-1 pr-2"
            >
              {tabs.map((page) => (
                <div key={page.id} className="flex shrink-0 items-center">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={page.id === shown}
                    className={`max-w-40 truncate rounded px-2 py-1 text-xs ${page.id === shown ? "bg-l2 text-t1" : "text-t2 hover:bg-l1"}`}
                    onClick={() => {
                      picked.current = { id: page.id, at: Date.now() };
                      chosenAt.current = ++asked.current;
                      setShown(page.id);
                      act(client.port(BrowserPort).show({ id: page.id }));
                    }}
                  >
                    {page.title || page.url || "New page"}
                  </button>
                  <button
                    type="button"
                    aria-label={`Close ${page.title || "the page"}`}
                    className="rounded p-1 text-t3 hover:bg-l1"
                    onClick={() => close(page.id)}
                  >
                    <X className="size-3" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                aria-label="New page"
                className="shrink-0 rounded p-1 text-t2 hover:bg-l1"
                onClick={() => {
                  const page = client
                    .port(BrowserPort)
                    .open({ url: "" })
                    .then(({ id }) => {
                      opened.current = id;
                      void read();
                      return id;
                    });
                  setOpening(page);
                  setFocusTick((tick) => tick + 1);
                  page.catch((failure: unknown) => {
                    setOpening(null);
                    setProblem(failureText(failure));
                  });
                }}
              >
                <Plus className="size-4" />
              </button>
            </div>
          </div>
          <AddressBar
            client={client}
            id={tab?.id ?? null}
            url={tab?.url ?? ""}
            opening={opening}
            focusTick={focusTick}
            onFail={setProblem}
          />
          {tab !== null ? (
            // Beside your own browser's chats, which scroll then, it keeps a height to work in.
            <div className={`flex flex-1 flex-col ${target === "edge" ? "min-h-60" : "min-h-0"}`}>
              <LiveView client={client} id={tab.id} title={tab.title} onFail={setProblem} />
            </div>
          ) : (
            tabs.length === 0 && (
              <p className="px-4 py-3 text-[0.8125rem] text-t3">No page is open.</p>
            )
          )}
        </>
      )}
    </section>
  );
}

/** Whether this page is on the app's own computer, where the browser's own relay (omp's helper) serves the chats. */
const onAppComputer = (): boolean =>
  ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname);

/** This desktop app stops carrying this computer's browser to this server, and forgets it chose to (`relay_stop`). */
function stopCarrying(): void {
  const bridge = desktopBridge();
  if (bridge === null || onAppComputer()) return;
  const here = window.location.origin;
  void bridge
    .invoke("relay_state")
    .then((state) => {
      if ((state as { server?: string | null }).server === here) return bridge.invoke("relay_stop");
    })
    .catch(() => undefined);
}

/**
 * "Your own browser": the relay's state (none running yet, waiting for the browser, or connected), the chats in it, and
 * its tabs. On the app's own computer the extension connects to the relay there with the relay's token; from another computer a
 * carrier brings its connection: the desktop app there, or `omp-app relay <this address>`. Chosen, it stays until
 * another browser is chosen here, or until **Stop using your browser**, which also ends this desktop app's carrying.
 */
function EdgeSection({
  client,
  edge,
  chats,
  current,
  openChat,
  chosen,
  onChoose,
  onStop,
  onFail,
}: {
  readonly client: AppClient;
  readonly edge: BrowserStatus["edge"];
  readonly chats: ChatsInOwnBrowser | null;
  readonly current: ThreadId | null;
  readonly openChat: ((target: ChatTarget) => void) | undefined;
  readonly chosen: boolean;
  /** Chooses your own browser again: starts the relay. */
  readonly onChoose: () => void;
  /** Chats stop using your browser (the hidden browser instead), and this desktop app stops carrying it. */
  readonly onStop: () => void;
  readonly onFail: (failure: unknown) => void;
}): ReactNode {
  const show = (id: string): void => void client.port(BrowserPort).showOwn({ id }).catch(onFail);
  const [copied, setCopied] = useState<string | null>(null);
  const [carrying, setCarrying] = useState<"idle" | "starting" | "on">("idle");
  const [carryFailed, setCarryFailed] = useState<string | null>(null);
  const bridge = desktopBridge();
  const here = window.location.origin;
  const copy = (text: string): void => {
    void writeClipboard(text).then(() => {
      setCopied(text);
      setTimeout(() => setCopied(null), 3_000);
    });
  };
  // The desktop app may carry this computer's browser already (started with the app, or by an earlier click).
  useEffect(() => {
    if (bridge === null || onAppComputer()) return;
    void bridge.invoke("relay_state").then((state) => {
      if ((state as { server?: string | null }).server === here) setCarrying("on");
    });
  }, [bridge, here]);
  const carry = (): void => {
    if (bridge === null) return;
    setCarrying("starting");
    setCarryFailed(null);
    client
      .port(DevicesPort)
      .newCode({})
      .then(({ code }) => bridge.invoke("relay_carry", { code }))
      .then(
        () => setCarrying("on"),
        (failure: unknown) => {
          setCarrying("idle");
          setCarryFailed(typeof failure === "string" ? failure : failureText(failure));
        },
      );
  };
  const command = `omp-app relay ${here}`;
  return (
    <section
      aria-label="Your own browser"
      className="flex min-h-0 flex-col gap-2 overflow-y-auto border-b border-l2 px-4 py-3 text-[0.8125rem]"
    >
      {edge.problem !== null ? (
        <p role="alert" className="text-bad-ink">
          {edge.problem}
        </p>
      ) : edge.connected ? (
        <p className="text-t1">
          Connected to {chats?.where ?? browserName(edge.browser)}. Each chat requests access before
          it uses the browser.
        </p>
      ) : !edge.running ? (
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 text-t2">The relay is not running.</p>
          <Button size="sm" variant="secondary" onClick={onChoose}>
            Start relay
          </Button>
        </div>
      ) : onAppComputer() ? (
        <p className="text-t2">
          Waiting for your browser. Open Chrome or Edge with the relay extension on this computer.
          It connects automatically.
        </p>
      ) : bridge !== null ? (
        <>
          {carrying === "on" ? (
            <p className="text-t2">
              Waiting for your browser. Open the browser with the relay extension on this computer.
              This desktop app connects it to the server.
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-48 flex-1 text-t2">
                Waiting for your browser. This desktop app can connect the browser on this computer
                to the server, as a paired device.
              </p>
              <Button
                size="sm"
                variant="secondary"
                disabled={carrying === "starting"}
                onClick={carry}
              >
                {carrying === "starting" ? "Connecting…" : "Use this computer's browser"}
              </Button>
            </div>
          )}
          {carryFailed !== null && (
            <p role="alert" className="text-xs text-bad-ink">
              {carryFailed}
            </p>
          )}
        </>
      ) : (
        <>
          <p className="text-t2">
            Waiting for your browser. On its computer, open this panel in the desktop app and select
            Use this computer's browser. You can also run this command there and keep it running. It
            pairs once with a code from Settings → App → Devices.
          </p>
          <div className="flex items-center gap-1">
            <code className="min-w-0 flex-1 rounded bg-l1 px-2 py-1 text-xs break-words">
              {command}
            </code>
            <Button size="sm" variant="ghost" onClick={() => copy(command)}>
              <Copy /> {copied === command ? "Copied" : "Copy"}
            </Button>
          </div>
        </>
      )}
      {chats !== null && (
        <UseCards
          client={client}
          chats={chats}
          current={current}
          openChat={openChat}
          onShow={show}
          onFail={onFail}
        />
      )}
      {edge.connected && edge.tabs.length > 0 && (
        <FoldedTabs title={`All tabs (${edge.tabs.length})`} tabs={edge.tabs} onShow={show} />
      )}
      {!edge.connected && edge.running && (
        <p className="text-xs text-t3">
          Your browser needs the relay extension. To set it up, run{" "}
          <code>omp browser-relay install</code> once on its computer. Use a separate browser
          profile for the extension, and sign in only to websites that your chats may use.
        </p>
      )}
      {chosen && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-48 flex-1 text-xs text-t3">
            Chats use your browser until you select another one.
          </p>
          <Button size="sm" variant="secondary" onClick={onStop}>
            Stop using your browser
          </Button>
        </div>
      )}
    </section>
  );
}

function AddressBar({
  client,
  id,
  url,
  opening,
  focusTick,
  onFail,
}: {
  readonly client: AppClient;
  /** The page shown; null when none is open, and an address entered then opens one. */
  readonly id: string | null;
  readonly url: string;
  /** The page "New page" is opening: an address entered before it is listed goes to it. */
  readonly opening: Promise<string> | null;
  /** Counts "New page" presses: each puts the cursor here. */
  readonly focusTick: number;
  readonly onFail: (text: string) => void;
}): ReactNode {
  const [typed, setTyped] = useState(url);
  const [editing, setEditing] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const focused = useRef(focusTick);
  useEffect(() => {
    if (!editing && opening === null) setTyped(url === "about:blank" ? "" : url);
  }, [url, editing, opening]);
  // In the press's own commit, so the very next key lands here.
  useLayoutEffect(() => {
    if (focusTick === focused.current) return;
    focused.current = focusTick;
    setTyped("");
    field.current?.focus();
  }, [focusTick]);
  const go = (
    page: string,
    to: Parameters<ReturnType<typeof client.port<typeof BrowserPort>>["go"]>[0]["to"],
  ) => {
    client
      .port(BrowserPort)
      .go({ id: page, to })
      .catch((failure: unknown) => onFail(failureText(failure)));
  };
  const enter = (address: string) => {
    if (opening !== null) {
      // A failed open is already said in the panel.
      opening.then(
        (page) => go(page, { kind: "url", url: address }),
        () => undefined,
      );
    } else if (id === null) {
      client
        .port(BrowserPort)
        .open({ url: address })
        .catch((failure: unknown) => onFail(failureText(failure)));
    } else go(id, { kind: "url", url: address });
  };
  return (
    <form
      className="flex items-center gap-1 border-b border-l2 px-2 py-1"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (typed.trim() !== "") enter(typed.trim());
        setEditing(false);
        (document.activeElement as HTMLElement | null)?.blur();
      }}
    >
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Back"
        disabled={id === null}
        onClick={() => id !== null && go(id, { kind: "back" })}
      >
        <ArrowLeft />
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Forward"
        disabled={id === null}
        onClick={() => id !== null && go(id, { kind: "forward" })}
      >
        <ArrowRight />
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Reload"
        disabled={id === null}
        onClick={() => id !== null && go(id, { kind: "reload" })}
      >
        <RotateCw />
      </Button>
      <input
        ref={field}
        aria-label="Address"
        value={typed}
        placeholder="Enter an address"
        spellCheck={false}
        autoCapitalize="off"
        className="min-w-0 flex-1 rounded border border-l2 bg-transparent px-2 py-1 text-xs text-t1"
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        onChange={(event) => setTyped(event.target.value)}
      />
    </form>
  );
}

/**
 * The shown page, live: its frames drawn into the panel, and the viewer's input sent back in the page's own pixels. A
 * touch tap is a click and a swipe scrolls; the field under the page types into it from a phone.
 */
export function LiveView({
  client,
  id,
  title,
  onFail,
}: {
  readonly client: AppClient;
  readonly id: string;
  readonly title: string;
  readonly onFail: (text: string) => void;
}): ReactNode {
  const box = useRef<HTMLDivElement | null>(null);
  const [frame, setFrame] = useState<BrowserFrame | null>(null);
  const [typing, setTyping] = useState("");
  const inputs = useMemo(
    () =>
      new InputLine((input) =>
        client
          .port(BrowserPort)
          .input({ id, input })
          .catch((failure: unknown) => onFail(failureText(failure))),
      ),
    [client, id, onFail],
  );
  const send = (input: BrowserInput): void => inputs.add(input);
  // The page is drawn at the panel's size.
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tell = () => {
      const width = Math.max(200, Math.round(element.clientWidth));
      const height = Math.max(200, Math.round(element.clientHeight));
      client
        .port(BrowserPort)
        .view({ id, width, height })
        .catch(() => undefined);
    };
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(tell, 150);
    });
    observer.observe(element);
    tell();
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [client, id]);
  // Its frames, while the panel shows it.
  useEffect(() => {
    let live = true;
    let stop: (() => void) | null = null;
    setFrame(null);
    client
      .subscribe(BrowserPort, "frame", { scope: id, onEvent: (next) => live && setFrame(next) })
      .then((subscription) => {
        stop = () => void subscription.unsubscribe();
        if (!live) stop();
      })
      .catch(() => undefined);
    return () => {
      live = false;
      stop?.();
    };
  }, [client, id]);

  /** A point of the panel in the page's pixels. */
  const pageAt = (event: { clientX: number; clientY: number }) => {
    const rect = box.current?.getBoundingClientRect();
    if (rect === undefined || frame === null) return { x: 0, y: 0 };
    return {
      x: ((event.clientX - rect.left) / rect.width) * frame.width,
      y: ((event.clientY - rect.top) / rect.height) * frame.height,
    };
  };
  const type = (): void => {
    if (typing !== "") send({ kind: "text", text: typing });
    setTyping("");
  };
  const touch = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const button = (event: PointerEvent) =>
    event.button === 2 ? "right" : event.button === 1 ? "middle" : "left";
  /** The mouse's last press and how many came in a row: a second one selects a word, a third the paragraph. */
  const presses = useRef({ at: 0, x: 0, y: 0, count: 1 });
  const countPress = ({ timeStamp: at, clientX: x, clientY: y }: PointerEvent): number => {
    const last = presses.current;
    const again = at - last.at < 500 && Math.hypot(x - last.x, y - last.y) < 5 && last.count < 3;
    presses.current = { at, x, y, count: again ? last.count + 1 : 1 };
    return presses.current.count;
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={box}
        role="application"
        aria-label={`Page: ${title || "new page"}`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the live page is one widget (role application) that takes the keys
        tabIndex={0}
        className="relative min-h-0 flex-1 touch-none overflow-hidden bg-white outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onContextMenu={(event) => event.preventDefault()}
        onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
          box.current?.focus();
          if (event.pointerType === "touch") {
            touch.current = { x: event.clientX, y: event.clientY, moved: false };
            return;
          }
          const at = pageAt(event);
          send({
            kind: "mouse",
            type: "mousePressed",
            ...at,
            button: button(event),
            clickCount: countPress(event),
            modifiers: modifiersOf(event),
          });
        }}
        onPointerUp={(event: PointerEvent<HTMLDivElement>) => {
          const at = pageAt(event);
          if (event.pointerType === "touch") {
            const was = touch.current;
            touch.current = null;
            if (was === null || was.moved) return;
            send({
              kind: "mouse",
              type: "mousePressed",
              ...at,
              button: "left",
              clickCount: 1,
              modifiers: 0,
            });
            send({
              kind: "mouse",
              type: "mouseReleased",
              ...at,
              button: "left",
              clickCount: 1,
              modifiers: 0,
            });
            return;
          }
          send({
            kind: "mouse",
            type: "mouseReleased",
            ...at,
            button: button(event),
            clickCount: presses.current.count,
            modifiers: modifiersOf(event),
          });
        }}
        onPointerMove={(event: PointerEvent<HTMLDivElement>) => {
          if (event.pointerType === "touch") {
            const was = touch.current;
            if (was === null) return;
            const deltaX = was.x - event.clientX;
            const deltaY = was.y - event.clientY;
            if (!was.moved && Math.hypot(deltaX, deltaY) < 8) return;
            touch.current = { x: event.clientX, y: event.clientY, moved: true };
            send({ kind: "wheel", ...pageAt(event), deltaX, deltaY, modifiers: 0 });
            return;
          }
          send({
            kind: "mouse",
            type: "mouseMoved",
            ...pageAt(event),
            button: event.buttons === 1 ? "left" : "none",
            clickCount: 0,
            modifiers: modifiersOf(event),
          });
        }}
        onWheel={(event) => {
          send({
            kind: "wheel",
            ...pageAt(event),
            deltaX: event.deltaX,
            deltaY: event.deltaY,
            modifiers: modifiersOf(event),
          });
        }}
        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
          const input = keyInput(event.nativeEvent, "keyDown");
          if (input === null) return;
          event.preventDefault();
          event.stopPropagation();
          send(input);
        }}
        onKeyUp={(event: KeyboardEvent<HTMLDivElement>) => {
          const input = keyInput(event.nativeEvent, "keyUp");
          if (input === null) return;
          event.preventDefault();
          event.stopPropagation();
          send(input);
        }}
        onPaste={(event) => {
          const text = event.clipboardData.getData("text/plain");
          if (text === "") return;
          event.preventDefault();
          send({ kind: "text", text: text.slice(0, 10_000) });
        }}
      >
        {frame === null ? (
          <p className="p-4 text-xs text-t3">Loading the page…</p>
        ) : (
          <img
            alt=""
            draggable={false}
            src={`data:image/jpeg;base64,${frame.data}`}
            className="pointer-events-none h-full w-full select-none object-fill"
          />
        )}
      </div>
      <form
        className="flex items-center gap-1 border-t border-l2 px-2 py-1"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          type();
          send({
            kind: "key",
            type: "keyDown",
            key: "Enter",
            code: "Enter",
            keyCode: 13,
            text: "\r",
            modifiers: 0,
          });
          send({
            kind: "key",
            type: "keyUp",
            key: "Enter",
            code: "Enter",
            keyCode: 13,
            modifiers: 0,
          });
        }}
      >
        <input
          aria-label="Type in the page"
          value={typing}
          placeholder="Type in the page, then press Enter"
          autoCapitalize="off"
          className="min-w-0 flex-1 rounded border border-l2 bg-transparent px-2 py-1 text-xs text-t1"
          onChange={(event) => setTyping(event.target.value)}
        />
        {/* Into the page without Enter: a name and a password on one page, each in its field. */}
        {typing !== "" && (
          <Button type="button" size="xs" variant="secondary" onClick={type}>
            Type
          </Button>
        )}
      </form>
    </div>
  );
}
