/**
 * What's new, as the web app's list (`apps/ui/src/tour/WhatsNewList.tsx`): every update of the app, newest first, when
 * it came and what it added, and the iPhone's own tours at the top (`tours/tours.ts`). The web's tours walk through its
 * own page, so they are named, to take in a browser. It shows by itself once at launch (`WhatsNewAtLaunch`): on a phone
 * that never had it, offering the basics tour, and after an update, the updates since marked New.
 */
import { FlashList } from "@shopify/flash-list";
import { type ReactNode, useEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { UPDATES } from "../../../ui/src/tour/tours";
import { colors } from "../theme";
import { shownAtLaunch } from "../tours/launch";
import { readSeen, writeSeen } from "../tours/seen";
import { useTour } from "../tours/TourOverlay";
import { PHONE_TOURS, phoneTour, UPDATE_TOURS } from "../tours/tours";

/** An update's time in this phone's time zone: "Oct 30, 9:47 PM". */
const TIME = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** How long a tour waits for the sheet to slide away: iOS shows one sheet at a time. */
const SHEET_GONE_MS = 600;
/** How long after launch What's new shows by itself: the chat is on screen first. */
const LAUNCH_MS = 1500;

const NO_FRESH: ReadonlySet<string> = new Set();

export function WhatsNewSheet({
  open,
  onClose,
  fresh = NO_FRESH,
  welcome = false,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The updates that came since What's new was seen last, marked New. */
  readonly fresh?: ReadonlySet<string>;
  /** The first time on this phone: the basics tour offered at the top. */
  readonly welcome?: boolean;
}): ReactNode {
  const tour = useTour();
  const [done, setDone] = useState<readonly string[]>([]);
  useEffect(() => {
    if (open) setDone(readSeen().toursDone);
  }, [open]);
  // Put away is seen: the newest update is the one seen last, and the basics tour was offered.
  const close = () => {
    writeSeen({ ...readSeen(), update: UPDATES[0]?.id ?? null, basicsOffered: true });
    onClose();
  };
  const take = (id: string) => {
    close();
    setTimeout(() => tour.start(id), SHEET_GONE_MS);
  };
  return (
    <Modal
      visible={open}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={close}
    >
      <View style={styles.sheet}>
        <View style={styles.head}>
          <View style={styles.headWords}>
            <Text style={styles.title} accessibilityRole="header">
              {welcome ? "Welcome to omp" : "What's new"}
            </Text>
            <Text style={styles.small}>
              {welcome
                ? "A short tour shows where things are. What's new lists every update, newest first."
                : fresh.size > 0
                  ? `${fresh.size === 1 ? "One update" : `${fresh.size} updates`} since you last looked, marked New.`
                  : "Every update, newest first."}
            </Text>
          </View>
          <Pressable accessibilityRole="button" onPress={close} hitSlop={8}>
            <Text style={styles.done}>Done</Text>
          </Pressable>
        </View>
        <FlashList
          automaticallyAdjustsScrollIndicatorInsets={false}
          data={UPDATES}
          keyExtractor={(update) => update.id}
          contentContainerStyle={styles.list}
          ListHeaderComponent={
            <View style={styles.tours}>
              <Text style={styles.heading}>Tours of this app</Text>
              {PHONE_TOURS.map((one) => (
                <TourButton
                  key={one.id}
                  title={one.title}
                  steps={one.steps.length}
                  taken={done.includes(one.id)}
                  onPress={() => take(one.id)}
                />
              ))}
            </View>
          }
          renderItem={({ item }) => (
            <View style={styles.row}>
              <View style={styles.rowHead}>
                <Text style={styles.when}>{TIME.format(new Date(item.when))}</Text>
                {fresh.has(item.id) ? <Text style={styles.fresh}>New</Text> : null}
              </View>
              <Text style={styles.summary}>{item.summary}</Text>
              {(UPDATE_TOURS[item.id] ?? []).map((id) => {
                const one = phoneTour(id);
                return one === undefined ? null : (
                  <TourButton
                    key={id}
                    title={one.title}
                    steps={one.steps.length}
                    taken={done.includes(id)}
                    onPress={() => take(id)}
                  />
                );
              })}
              {item.tours.length === 0 ? null : (
                <Text style={styles.small}>
                  Tour in the web app: {item.tours.map((web) => web.title).join(", ")}
                </Text>
              )}
            </View>
          )}
        />
      </View>
    </Modal>
  );
}

function TourButton({
  title,
  steps,
  taken,
  onPress,
}: {
  readonly title: string;
  readonly steps: number;
  readonly taken: boolean;
  readonly onPress: () => void;
}): ReactNode {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Take the tour: ${title}`}
      onPress={onPress}
      style={({ pressed }) => [styles.tour, pressed && styles.pressed]}
    >
      <Text style={styles.tourTitle}>{title}</Text>
      <Text style={styles.small}>
        {steps} steps{taken ? ", taken" : ""}
      </Text>
    </Pressable>
  );
}

/** What's new by itself, once at launch: on a phone that never had it, or after updates came. */
export function WhatsNewAtLaunch(): ReactNode {
  const [shown, setShown] = useState<ReturnType<typeof shownAtLaunch>>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const due = shownAtLaunch(UPDATES, readSeen());
    if (due === null) return;
    const timer = setTimeout(() => {
      setShown(due);
      setOpen(true);
    }, LAUNCH_MS);
    return () => clearTimeout(timer);
  }, []);
  if (shown === null) return null;
  return (
    <WhatsNewSheet
      open={open}
      onClose={() => setOpen(false)}
      welcome={shown.kind === "welcome"}
      fresh={shown.kind === "news" ? new Set(shown.fresh) : NO_FRESH}
    />
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.background },
  head: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    padding: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  headWords: { flex: 1, gap: 2 },
  title: { color: colors.text, fontSize: 20, fontWeight: "700" },
  done: { color: colors.accent, fontSize: 17, fontWeight: "600" },
  list: { paddingHorizontal: 16, paddingBottom: 32 },
  tours: { gap: 8, paddingTop: 16, paddingBottom: 8 },
  heading: { color: colors.muted, fontSize: 13, fontWeight: "600" },
  tour: {
    gap: 2,
    padding: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.accent,
  },
  tourTitle: { color: colors.text, fontSize: 16, fontWeight: "600" },
  row: {
    gap: 4,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  when: { color: colors.muted, fontSize: 12 },
  fresh: { color: colors.accent, fontSize: 12, fontWeight: "700" },
  summary: { color: colors.text, fontSize: 15, lineHeight: 21 },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  pressed: { opacity: 0.6 },
});
