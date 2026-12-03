/**
 * What's new, as the web app's list (`apps/ui/src/tour/WhatsNewList.tsx`): every update of the app, newest first, when
 * it came and what it added. The web's tours walk through its own page, so they are named here, to take in a browser.
 */
import { FlashList } from "@shopify/flash-list";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { UPDATES } from "../../../ui/src/tour/tours";
import { colors } from "../theme";

/** An update's time in this phone's time zone: "Oct 30, 9:47 PM". */
const TIME = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function WhatsNewSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal
      visible={open}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={styles.sheet}>
        <View style={styles.head}>
          <View style={styles.headWords}>
            <Text style={styles.title} accessibilityRole="header">
              What's new
            </Text>
            <Text style={styles.small}>Every update, newest first.</Text>
          </View>
          <Pressable accessibilityRole="button" onPress={onClose} hitSlop={8}>
            <Text style={styles.done}>Done</Text>
          </Pressable>
        </View>
        <FlashList
          automaticallyAdjustsScrollIndicatorInsets={false}
          data={UPDATES}
          keyExtractor={(update) => update.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <View style={styles.row}>
              <Text style={styles.when}>{TIME.format(new Date(item.when))}</Text>
              <Text style={styles.summary}>{item.summary}</Text>
              {item.tours.length === 0 ? null : (
                <Text style={styles.small}>
                  Tour in the web app: {item.tours.map((tour) => tour.title).join(", ")}
                </Text>
              )}
            </View>
          )}
        />
      </View>
    </Modal>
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
  row: {
    gap: 4,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  when: { color: colors.muted, fontSize: 12 },
  summary: { color: colors.text, fontSize: 15, lineHeight: 21 },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
});
