/**
 * The app's own browser, as the omp app's Browser panel shows it: which browser chats use, the pages of the Chrome on
 * the server's machine, an address bar, and the page in front, live. A tap on the page is a click there, a drag scrolls
 * it, and the field under it types into it.
 */

import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  type BrowserFrame,
  type BrowserGo,
  type BrowserInput,
  BrowserPort,
  type BrowserStatus,
  type BrowserTarget,
  type ThreadId,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Keyboard,
  type LayoutChangeEvent,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { InputLine } from "../../ui/src/panels/browser/inputLine";
import { useChatsInOwnBrowser } from "../../ui/src/panels/browser/uses";
import { useGone, usePresses } from "../../ui/src/useAtPress";
import { useAddress } from "./addressTyped";
import { Icon, type IconName } from "./chrome";
import { Button, kit } from "./dashboard/kit";
import { useWatched } from "./inView";
import { useOwnKeyboardKey } from "./KeyboardKey";
import { isUnknownPort, sayFailure, useReadOnChange } from "./panelReads";
import { colors } from "./theme";
import { FoldedTabs, UseCards } from "./UseCards";

const TARGETS: readonly {
  readonly id: BrowserTarget;
  readonly title: string;
  readonly said: string;
}[] = [
  {
    id: "off",
    title: "Hidden browser",
    said: "The agent opens pages in the background on the server. This browser is not signed in to any website.",
  },
  {
    id: "app",
    title: "The app's browser",
    said: "This browser runs on the server and is shown below. You can sign in to websites in it, watch what chats do, and take over.",
  },
  {
    id: "edge",
    title: "Your own browser",
    said: "Chats use Chrome, Edge or another Chromium browser on your own computer, with your sign-ins. The browser needs the relay extension.",
  },
];

export function BrowserTab({
  client,
  current,
  onOpenChat,
}: {
  client: AppClient;
  /** The chat the panel belongs to. */
  current: ThreadId | null;
  onOpenChat: (chat: ThreadId) => void;
}) {
  const [status, setStatus] = useState<BrowserStatus | null>(null);
  const chats = useChatsInOwnBrowser(client);
  const [problem, setProblem] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<BrowserTarget | null>(null);
  const [starting, setStarting] = useState(false);
  /** A new page is on its way. */
  const [opening, setOpening] = useState(false);
  // Reads may answer out of order: only the newest asked shows.
  const asked = useRef(0);
  const read = useCallback(() => {
    const mine = ++asked.current;
    return client
      .port(BrowserPort)
      .status({})
      .then(
        (next) => {
          if (mine !== asked.current) return;
          setStatus(next);
          setProblem(null);
        },
        (failure: unknown) => {
          if (mine !== asked.current) return;
          setProblem(
            isUnknownPort(failure)
              ? `This server does not have the browser yet. Update ${brand.name} on the server.`
              : `Could not load the browser. ${asSentence(sayFailure(failure))}`,
          );
        },
      );
  }, [client]);
  useReadOnChange(client, BrowserPort, read);
  const fail = useCallback((failure: unknown) => setProblem(sayFailure(failure)), []);
  const choose = (target: BrowserTarget): void => {
    setChoosing(target);
    asked.current += 1;
    client
      .port(BrowserPort)
      .setTarget({ target })
      .then(setStatus, fail)
      .finally(() => setChoosing(null));
  };

  // A page picked is shown from the press on, and one closed is gone, until the list is read with it.
  const [pressed, picks] = usePresses<string, true>();
  const { gone: closed, away } = useGone<string>();
  const browser = client.port(BrowserPort);
  const show = (id: string): void => {
    pressed
      .press(id, true, async () => {
        await browser.show({ id });
        await read();
      })
      .catch(fail);
  };
  const close = (id: string): void => {
    away(id, async () => {
      await browser.close({ id });
      await read();
    }).catch(fail);
  };

  if (status === null)
    return <Text style={[kit.muted, styles.pad]}>{problem ?? "Loading the browser…"}</Text>;
  const { app, edge } = status;
  const target = choosing ?? status.target;
  const tabs = app.tabs.filter((page) => !closed.has(page.id));
  // The page in front is the one that draws and takes input, or the one just picked; none known: the first.
  const front = picks.at(-1)?.on ?? app.front;
  const shown = tabs.find((each) => each.id === front) ?? tabs[0] ?? null;
  const own = target === "edge";
  const showOwn = (id: string): void => void browser.showOwn({ id }).catch(fail);
  return (
    <View style={styles.tab}>
      <View style={styles.pad}>
        {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
        <Text style={kit.note}>Browser for chats</Text>
        <View style={styles.segments} accessibilityRole="radiogroup">
          {TARGETS.map((each) => (
            <Pressable
              key={each.id}
              accessibilityRole="radio"
              accessibilityState={{
                selected: each.id === target,
                disabled: each.id === "app" && !app.available,
              }}
              disabled={each.id === "app" && !app.available}
              onPress={() => each.id !== target && choose(each.id)}
              style={[styles.segment, each.id === target && styles.segmentOn]}
            >
              <Text
                style={[styles.segmentText, each.id === target && styles.segmentTextOn]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
              >
                {each.title}
              </Text>
            </Pressable>
          ))}
        </View>
        <Text style={kit.note}>{TARGETS.find((each) => each.id === target)?.said}</Text>
        {own || edge.problem !== null ? (
          <Text style={edge.problem === null ? kit.note : kit.problem}>
            {edge.problem ??
              (edge.connected
                ? chats?.where
                  ? `Connected to ${chats.where}. Each chat requests access before it uses the browser.`
                  : `Your browser is connected${edge.browser === null ? "" : ` (${edge.browser})`}.`
                : edge.carried
                  ? "Waiting for the relay extension of the browser."
                  : "Waiting for your computer. Open the desktop app there, or run omp-app relay with the address of this server.")}
          </Text>
        ) : null}
      </View>
      {own ? (
        <ScrollView
          automaticallyAdjustsScrollIndicatorInsets={false}
          style={styles.own}
          contentContainerStyle={styles.pad}
        >
          {chats === null ? null : (
            <UseCards
              client={client}
              chats={chats}
              current={current}
              onOpenChat={onOpenChat}
              onShow={showOwn}
              onFail={fail}
            />
          )}
          {edge.connected && edge.tabs.length > 0 ? (
            <FoldedTabs
              title={`All tabs (${edge.tabs.length})`}
              tabs={edge.tabs}
              onShow={showOwn}
            />
          ) : null}
        </ScrollView>
      ) : null}
      {!app.running ? (
        <View style={styles.pad}>
          <Text style={kit.muted}>
            {app.available
              ? "The app's browser runs on the server. You can sign in to websites in it, and your chats can use it."
              : (app.problem ?? "The app's browser is not available here.")}
          </Text>
          {app.available ? (
            <View style={kit.row}>
              <Button
                label={starting ? "Starting…" : "Start browser"}
                primary
                disabled={starting}
                onPress={() => {
                  setStarting(true);
                  client
                    .port(BrowserPort)
                    .start({})
                    .then(setStatus, fail)
                    .finally(() => setStarting(false));
                }}
              />
            </View>
          ) : null}
        </View>
      ) : (
        <>
          <ScrollView
            automaticallyAdjustsScrollIndicatorInsets={false}
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={styles.pagesBar}
            contentContainerStyle={styles.pages}
            accessibilityRole="tablist"
            accessibilityLabel="Pages"
          >
            {tabs.map((page) => (
              <View key={page.id} style={[styles.page, page.id === shown?.id && styles.pageOn]}>
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected: page.id === shown?.id }}
                  onPress={() => show(page.id)}
                >
                  <Text style={styles.pageText} numberOfLines={1}>
                    {page.title || page.url || "New page"}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Close ${page.title || "the page"}`}
                  hitSlop={6}
                  onPress={() => close(page.id)}
                >
                  <Icon name="xmark" size={10} color={colors.muted} />
                </Pressable>
              </View>
            ))}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="New page"
              accessibilityState={{ busy: opening }}
              disabled={opening}
              hitSlop={6}
              onPress={() => {
                setOpening(true);
                void client
                  .port(BrowserPort)
                  .open({ url: "" })
                  .then(read, fail)
                  .finally(() => setOpening(false));
              }}
              style={styles.newPage}
            >
              {opening ? (
                <ActivityIndicator size="small" color={colors.muted} />
              ) : (
                <Icon name="plus" size={14} color={colors.text} />
              )}
            </Pressable>
          </ScrollView>
          <AddressBar client={client} id={shown?.id ?? null} url={shown?.url ?? ""} onFail={fail} />
          {shown === null ? (
            <Text style={[kit.muted, styles.pad]}>No page is open.</Text>
          ) : (
            // Beside your own browser's chats, which scroll then, it keeps a height to work in.
            <View style={[styles.shownPage, own && styles.beside]}>
              <LiveView
                key={shown.id}
                client={client}
                id={shown.id}
                title={shown.title}
                onFail={fail}
              />
            </View>
          )}
        </>
      )}
    </View>
  );
}

function AddressBar({
  client,
  id,
  url,
  onFail,
}: {
  client: AppClient;
  /** The page shown; null when none is open, and an address entered then opens one. */
  id: string | null;
  url: string;
  onFail: (failure: unknown) => void;
}) {
  const field = useAddress(url);
  const go = (to: BrowserGo): void => {
    if (id !== null) void client.port(BrowserPort).go({ id, to }).catch(onFail);
  };
  const enter = (): void => {
    const address = field.text.trim();
    if (address === "") return;
    field.send();
    if (id === null) void client.port(BrowserPort).open({ url: address }).catch(onFail);
    else go({ kind: "url", url: address });
  };
  const arrow = (icon: IconName, label: string, to: BrowserGo) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: id === null }}
      disabled={id === null}
      hitSlop={6}
      onPress={() => go(to)}
      style={({ pressed }) => [styles.arrow, (pressed || id === null) && styles.dim]}
    >
      <Icon name={icon} size={15} color={colors.text} />
    </Pressable>
  );
  return (
    <View style={styles.address}>
      {arrow("chevron.left", "Back", { kind: "back" })}
      {arrow("chevron.right", "Forward", { kind: "forward" })}
      {arrow("arrow.clockwise", "Reload", { kind: "reload" })}
      <TextInput
        accessibilityLabel="Address"
        value={field.text}
        placeholder="Enter an address"
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="go"
        selectTextOnFocus
        onFocus={field.focus}
        onBlur={field.blur}
        onChangeText={field.type}
        onSubmitEditing={enter}
        style={styles.field}
      />
    </View>
  );
}

/** A point of a view `box` big in the page's pixels, as `drawn` was drawn. */
function pageAt(
  drawn: BrowserFrame | null,
  box: { readonly width: number; readonly height: number },
  x: number,
  y: number,
): { x: number; y: number } {
  if (drawn === null || box.width === 0 || box.height === 0) return { x: 0, y: 0 };
  return { x: (x / box.width) * drawn.width, y: (y / box.height) * drawn.height };
}

const ENTER_DOWN: BrowserInput = {
  kind: "key",
  type: "keyDown",
  key: "Enter",
  code: "Enter",
  keyCode: 13,
  text: "\r",
  modifiers: 0,
};
const ENTER_UP: BrowserInput = {
  kind: "key",
  type: "keyUp",
  key: "Enter",
  code: "Enter",
  keyCode: 13,
  modifiers: 0,
};

/**
 * The page in front, live: drawn at the tab's size, a tap clicks it, a drag scrolls it, the field types into it. While
 * the keyboard is up the page keeps its size, and the part of it tapped last stays in view.
 */
export function LiveView({
  client,
  id,
  title,
  onFail,
  below = 8,
}: {
  client: AppClient;
  id: string;
  title: string;
  onFail: (failure: unknown) => void;
  /** The room under the field while the keyboard is down: the home indicator's, on a whole screen. */
  below?: number;
}) {
  const [frame, setFrame] = useState<BrowserFrame | null>(null);
  const [typing, setTyping] = useState("");
  /** The room the page has here, and the page's own size: the keyboard takes of the one, never of the other. */
  const room = useRef({ width: 0, height: 0 });
  const box = useRef(room.current);
  const [page, setPage] = useState(box.current);
  const keyboardUp = useRef(Keyboard.isVisible());
  useOwnKeyboardKey();
  const [covered, setCovered] = useState(keyboardUp.current);
  /** How much of the page's height shows, and where it was tapped last. */
  const [seen, setSeen] = useState(0);
  const [tapped, setTapped] = useState(0);
  const up = Math.max(0, Math.min(tapped - seen / 2, page.height - seen));
  const upNow = useRef(up);
  upNow.current = up;
  const frameRef = useRef(frame);
  frameRef.current = frame;
  // A finger's moves add up while the line is slow, as the web's do. Words that did not get through come back into the
  // field.
  const inputs = useMemo(
    () =>
      new InputLine((input) =>
        client
          .port(BrowserPort)
          .input({ id, input })
          .catch((failure: unknown) => {
            if (input.kind === "text") setTyping((now) => (now === "" ? input.text : now));
            onFail(failure);
          }),
      ),
    [client, id, onFail],
  );
  const send = useCallback((input: BrowserInput) => inputs.add(input), [inputs]);
  // Its frames, while it is looked at; the last one stays meanwhile.
  const watched = useWatched();
  useEffect(() => {
    if (!watched) return;
    let live = true;
    let stop: (() => void) | null = null;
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
  }, [client, id, watched]);
  // The page is drawn at the view's size (the server takes 200 points at least).
  const sizeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(sizeTimer.current), []);
  const fit = useCallback(() => {
    const { width, height } = room.current;
    const now = box.current;
    if (width === now.width && (keyboardUp.current || height === now.height)) return;
    box.current = room.current;
    setPage(box.current);
    clearTimeout(sizeTimer.current);
    sizeTimer.current = setTimeout(() => {
      void client
        .port(BrowserPort)
        .view({
          id,
          width: Math.max(200, Math.round(width)),
          height: Math.max(200, Math.round(height)),
        })
        .catch(() => undefined);
    }, 150);
  }, [client, id]);
  const onLayout = (event: LayoutChangeEvent): void => {
    const { width, height } = event.nativeEvent.layout;
    room.current = { width, height };
    setSeen(height);
    fit();
  };
  useEffect(() => {
    const heard = [
      Keyboard.addListener("keyboardWillShow", () => {
        keyboardUp.current = true;
        setCovered(true);
      }),
      Keyboard.addListener("keyboardWillHide", () => setCovered(false)),
      Keyboard.addListener("keyboardDidHide", () => {
        keyboardUp.current = false;
        fit();
      }),
    ];
    return () => {
      for (const each of heard) each.remove();
    };
  }, [fit]);
  const last = useRef({ x: 0, y: 0 });
  const gestures = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        // The page keeps the gesture: the panel's scroll and swipe do not take it over.
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (event) => {
          last.current = { x: event.nativeEvent.locationX, y: event.nativeEvent.locationY };
        },
        onPanResponderMove: (event, state) => {
          if (Math.hypot(state.dx, state.dy) < 8) return;
          const { locationX, locationY } = event.nativeEvent;
          const deltaX = last.current.x - locationX;
          const deltaY = last.current.y - locationY;
          last.current = { x: locationX, y: locationY };
          const at = pageAt(frameRef.current, box.current, locationX, locationY + upNow.current);
          send({ kind: "wheel", ...at, deltaX, deltaY, modifiers: 0 });
        },
        onPanResponderRelease: (event, state) => {
          if (Math.hypot(state.dx, state.dy) >= 8) return;
          const { locationX, locationY } = event.nativeEvent;
          const y = locationY + upNow.current;
          setTapped(y);
          const at = pageAt(frameRef.current, box.current, locationX, y);
          const click = { button: "left", clickCount: 1, modifiers: 0, ...at } as const;
          send({ kind: "mouse", type: "mousePressed", ...click });
          send({ kind: "mouse", type: "mouseReleased", ...click });
        },
      }),
    [send],
  );
  const type = (): void => {
    if (typing !== "") send({ kind: "text", text: typing });
    setTyping("");
  };
  return (
    <View style={[styles.live, { paddingBottom: covered ? 8 : Math.max(below, 8) }]}>
      <View
        style={styles.screen}
        onLayout={onLayout}
        accessibilityLabel={`Page: ${title || "new page"}`}
        {...gestures.panHandlers}
      >
        {frame === null ? (
          <Text style={[kit.note, styles.pad]}>Loading the page…</Text>
        ) : (
          // Not to be touched itself: a touch's place is told in the view it landed on.
          <View pointerEvents="none" style={[styles.picture, { top: -up, height: page.height }]}>
            <Image
              source={{ uri: `data:image/jpeg;base64,${frame.data}` }}
              style={StyleSheet.absoluteFill}
              resizeMode="stretch"
              fadeDuration={0}
            />
          </View>
        )}
      </View>
      <View style={styles.typeRow}>
        <TextInput
          accessibilityLabel="Type in the page"
          value={typing}
          placeholder="Type in the page, then press Return"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="send"
          onChangeText={setTyping}
          onSubmitEditing={() => {
            type();
            send(ENTER_DOWN);
            send(ENTER_UP);
          }}
          style={styles.field}
        />
        {/* Into the page without Return: a name and a password on one page, each in its field. */}
        {typing === "" ? null : <Button label="Type" onPress={type} />}
        {covered ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Hide keyboard"
            onPress={Keyboard.dismiss}
            hitSlop={8}
          >
            <Icon name="keyboard.chevron.compact.down" size={20} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  tab: { flex: 1, gap: 8 },
  pad: { paddingHorizontal: 16, gap: 8 },
  segments: {
    flexDirection: "row",
    gap: 2,
    padding: 2,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  segment: {
    flex: 1,
    minHeight: 34,
    paddingHorizontal: 4,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  segmentOn: { backgroundColor: colors.surface },
  segmentText: { color: colors.muted, fontSize: 12, textAlign: "center" },
  segmentTextOn: { color: colors.text, fontWeight: "600" },
  pagesBar: { flexGrow: 0, flexShrink: 0 },
  pages: { gap: 6, paddingHorizontal: 16, alignItems: "center" },
  page: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: 180,
    paddingHorizontal: 10,
    minHeight: 30,
    borderRadius: 8,
  },
  pageOn: { backgroundColor: colors.surface },
  pageText: { color: colors.text, fontSize: 12, maxWidth: 140 },
  newPage: { padding: 6 },
  address: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 12,
  },
  arrow: { padding: 6 },
  dim: { opacity: 0.4 },
  field: {
    flex: 1,
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    fontSize: 13,
  },
  own: { flexGrow: 0, flexShrink: 1 },
  shownPage: { flex: 1 },
  beside: { minHeight: 240 },
  live: { flex: 1, gap: 6 },
  screen: {
    flex: 1,
    marginHorizontal: 12,
    borderRadius: 8,
    overflow: "hidden",
    backgroundColor: "#ffffff",
  },
  picture: { position: "absolute", left: 0, right: 0 },
  typeRow: { flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: 12 },
});
