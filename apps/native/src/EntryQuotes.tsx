/**
 * References to what the person said, under what a chat posted, as the web app's (`EntryQuotes.tsx`): the chat only named
 * the place, and the server looked the words up there. A tap on one shows them; a tap on the words goes to where they
 * stand.
 */
import type { ThreadId, WorkThreadId, WorkThreadQuote } from "@omp-app/contracts";
import { useRecyclingState } from "@shopify/flash-list";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { type Here, quoteHead, quoteRef, quoteWords } from "../../ui/src/panels/workbench/quotes";
import { Icon } from "./chrome";
import { colors } from "./theme";

export function EntryQuotes({
  row,
  quotes,
  here,
  onOpenThread,
  onOpenChat,
}: {
  /** What they stand under: the list gives this view to another row when it scrolls away. */
  row: string;
  quotes: readonly WorkThreadQuote[];
  here: Here;
  /** Absent where no thread can be opened from: what was said in one only stands there. */
  onOpenThread?: (thread: WorkThreadId, entry: string | undefined) => void;
  onOpenChat: (chat: ThreadId) => void;
}) {
  const [shown, setShown] = useRecyclingState<number | null>(null, [row]);
  const quote = shown === null ? undefined : quotes[shown];
  return (
    <View style={styles.quotes}>
      <View style={styles.references}>
        {quotes.map((each, index) => (
          <Pressable
            // The places stand as they were given, and one may be given twice.
            // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes its order
            key={index}
            accessibilityRole="button"
            accessibilityState={{ expanded: shown === index }}
            hitSlop={8}
            onPress={() => setShown(shown === index ? null : index)}
            style={({ pressed }) => [
              styles.reference,
              shown === index && styles.open,
              pressed && styles.pressed,
            ]}
          >
            <Icon name="quote.opening" size={10} color={colors.muted} />
            <Text style={styles.head} numberOfLines={1}>
              {quoteRef(each, here, Date.now())}
            </Text>
          </Pressable>
        ))}
      </View>
      {quote === undefined ? null : (
        <Pressable
          disabled={quote.thread !== undefined && onOpenThread === undefined}
          accessibilityRole="button"
          onPress={() => {
            const { thread, entry, chat } = quote;
            if (thread !== undefined) onOpenThread?.(thread, entry);
            else if (chat !== undefined) onOpenChat(chat as ThreadId);
          }}
          style={({ pressed }) => [styles.quote, pressed && styles.pressed]}
        >
          <Text style={styles.head}>{quoteHead(quote)}</Text>
          <Text style={quote.words === null ? styles.gone : styles.words}>{quoteWords(quote)}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  quotes: { gap: 6, paddingHorizontal: 16, paddingBottom: 8 },
  // Two lines are as far apart as what is tapped of each reaches beyond it (`hitSlop`).
  references: { flexDirection: "row", flexWrap: "wrap", columnGap: 8, rowGap: 16 },
  reference: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    maxWidth: "100%",
    minHeight: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  open: { backgroundColor: colors.surface },
  quote: {
    gap: 3,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  pressed: { opacity: 0.7 },
  head: { flexShrink: 1, color: colors.muted, fontSize: 12, lineHeight: 16 },
  words: { color: colors.text, fontSize: 15, lineHeight: 21 },
  gone: { color: colors.muted, fontSize: 15, lineHeight: 21 },
});
