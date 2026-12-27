/**
 * The person's own words under what a chat posted, as the web app's (`EntryQuotes.tsx`): the chat only named the place,
 * and the server looked them up there. A tap goes to where they stand.
 */
import type { ThreadId, WorkThreadId, WorkThreadQuote } from "@omp-app/contracts";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { quoteHead, quoteWords } from "../../ui/src/panels/workbench/quotes";
import { colors } from "./theme";

export function EntryQuotes({
  quotes,
  onOpenThread,
  onOpenChat,
}: {
  quotes: readonly WorkThreadQuote[];
  /** Absent where no thread can be opened from: what was said in one only stands there. */
  onOpenThread?: (thread: WorkThreadId, entry: string | undefined) => void;
  onOpenChat: (chat: ThreadId) => void;
}) {
  return (
    <View style={styles.quotes}>
      {quotes.map((quote, index) => {
        const { thread, entry, chat } = quote;
        return (
          <Pressable
            // The places stand as they were given, and one may be given twice.
            // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes its order
            key={index}
            disabled={thread !== undefined && onOpenThread === undefined}
            accessibilityRole="button"
            onPress={() => {
              if (thread !== undefined) onOpenThread?.(thread, entry);
              else if (chat !== undefined) onOpenChat(chat as ThreadId);
            }}
            style={({ pressed }) => [styles.quote, pressed && styles.pressed]}
          >
            <Text style={styles.head}>{quoteHead(quote)}</Text>
            <Text style={quote.words === null ? styles.gone : styles.words}>
              {quoteWords(quote)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  quotes: { gap: 6, paddingHorizontal: 16, paddingBottom: 8 },
  quote: {
    gap: 3,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  pressed: { opacity: 0.7 },
  head: { color: colors.muted, fontSize: 12, lineHeight: 16 },
  words: { color: colors.text, fontSize: 15, lineHeight: 21 },
  gone: { color: colors.muted, fontSize: 15, lineHeight: 21 },
});
