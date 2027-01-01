/** The chats in the person's own browser, each on a card, as in the omp app's Browser panel (`panels/browser/UseCards.tsx`). */
import type { AppClient } from "@omp-app/client";
import type { BrowserTab, BrowserUse, BrowserUseDoes, ThreadId } from "@omp-app/contracts";
import { useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import {
  awakeWords,
  type ChatsInOwnBrowser,
  cardOf,
  DOES,
  nameOf,
  siteOf,
  type UseCard,
  useChatPicture,
} from "../../ui/src/panels/browser/uses";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { Icon } from "./chrome";
import { Button, kit } from "./dashboard/kit";
import { useWatched } from "./inView";
import { colors } from "./theme";

const SIDE: Record<UseCard["tone"], string> = {
  waits: colors.warning,
  works: colors.accent,
  rests: colors.border,
};

export function UseCards({
  client,
  chats,
  current,
  onOpenChat,
  onShow,
  onFail,
}: {
  client: AppClient;
  chats: ChatsInOwnBrowser;
  /** The chat the panel belongs to: its card does not open it. */
  current: ThreadId | null;
  onOpenChat: (chat: ThreadId) => void;
  /** Brings a tab to the front in the browser. */
  onShow: (tab: string) => void;
  onFail: (failure: unknown) => void;
}) {
  return (
    <>
      {chats.uses.map((use) => (
        <Card
          key={use.chat}
          client={client}
          use={use}
          where={chats.where}
          onOpen={use.chat === current ? undefined : () => onOpenChat(use.chat)}
          onDoes={(does) => void chats.press(use.chat, does).catch(onFail)}
          onShow={onShow}
        />
      ))}
      {chats.awake === null ? null : <Text style={kit.note}>{awakeWords(chats.awake)}</Text>}
    </>
  );
}

function Card({
  client,
  use,
  where,
  onOpen,
  onDoes,
  onShow,
}: {
  client: AppClient;
  use: BrowserUse;
  where: string | null;
  onOpen: (() => void) | undefined;
  onDoes: (does: BrowserUseDoes) => void;
  onShow: (tab: string) => void;
}) {
  const { tone, title, lines, live, tabs, does } = cardOf(use, where);
  const page = use.tabs.find(({ id }) => id === use.at);
  const buttons = does.map((each) => (
    <Button
      key={each}
      label={DOES[each]}
      accessibilityLabel={`${DOES[each]}: ${use.title}`}
      primary={each === "allow" || each === "give"}
      danger={each === "stop"}
      onPress={() => onDoes(each)}
    />
  ));
  return (
    <View style={[kit.card, styles.card, { borderLeftColor: SIDE[tone] }]}>
      <Pressable
        accessibilityRole={onOpen === undefined ? "text" : "button"}
        accessibilityHint={onOpen === undefined ? undefined : "Opens the chat"}
        disabled={onOpen === undefined}
        onPress={onOpen}
      >
        <Text style={kit.text}>{title}</Text>
      </Pressable>
      {lines.map((line) => (
        <Text key={line} style={styles.line}>
          {line}
        </Text>
      ))}
      {live ? (
        <View style={styles.live}>
          <Picture client={client} chat={use.chat} />
          <Text style={kit.text} numberOfLines={1}>
            {page === undefined ? "" : nameOf(page)}
          </Text>
          {use.state === "works" ? (
            <Text style={kit.note} numberOfLines={1}>
              {use.doing}
            </Text>
          ) : null}
        </View>
      ) : null}
      {tabs === null ? null : tabs.folded ? (
        <FoldedTabs title={tabs.title} tabs={use.tabs} onShow={onShow} />
      ) : (
        <View>
          <Text style={kit.note}>{tabs.title}</Text>
          <Tabs tabs={use.tabs} onShow={onShow} />
        </View>
      )}
      <View style={styles.does}>
        {buttons.length > 1 ? buttons[0] : null}
        <View style={styles.rest}>{buttons.length > 1 ? buttons.slice(1) : buttons}</View>
      </View>
    </View>
  );
}

const WIDE = 16 / 9;

/** The tab a chat is in, small; its room is there before the picture. */
function Picture({ client, chat }: { client: AppClient; chat: ThreadId }) {
  const picture = useChatPicture(client, chat, useWatched());
  useWaitProbe(client, "browser: a chat's page", picture === null, "browser");
  return (
    <View style={styles.picture}>
      {picture === null ? null : (
        <Image
          accessibilityLabel="The page now"
          source={{ uri: `data:image/jpeg;base64,${picture.data}` }}
          style={{ width: "100%", aspectRatio: Math.min(picture.width / picture.height, WIDE) }}
          fadeDuration={0}
        />
      )}
    </View>
  );
}

/** A list of tabs behind a line that counts them. */
export function FoldedTabs({
  title,
  tabs,
  onShow,
}: {
  title: string;
  tabs: readonly BrowserTab[];
  onShow: (tab: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.fold, pressed && styles.pressed]}
      >
        <Text style={[kit.muted, kit.grow]}>{title}</Text>
        <Icon name={open ? "chevron.down" : "chevron.right"} size={12} color={colors.muted} />
      </Pressable>
      {open ? <Tabs tabs={tabs} onShow={onShow} /> : null}
    </View>
  );
}

function Tabs({ tabs, onShow }: { tabs: readonly BrowserTab[]; onShow: (tab: string) => void }) {
  return tabs.map((tab) => (
    <Pressable
      key={tab.id}
      accessibilityRole="button"
      accessibilityHint="Shows it in your browser"
      onPress={() => onShow(tab.id)}
      style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
    >
      <Text style={styles.tabName} numberOfLines={1}>
        {nameOf(tab)}
      </Text>
      <Text style={kit.note} numberOfLines={1}>
        {siteOf(tab)}
      </Text>
    </Pressable>
  ));
}

const styles = StyleSheet.create({
  card: { borderLeftWidth: 4 },
  line: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  live: { gap: 2 },
  picture: {
    aspectRatio: WIDE,
    marginBottom: 6,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.background,
    overflow: "hidden",
  },
  fold: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 40 },
  tab: { minHeight: 44, justifyContent: "center", gap: 1 },
  tabName: { color: colors.text, fontSize: 14 },
  pressed: { opacity: 0.55 },
  does: { flexDirection: "row", gap: 8 },
  rest: { flex: 1, flexDirection: "row", justifyContent: "flex-end", gap: 8 },
});
