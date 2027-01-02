/**
 * A share's row: Open (in Safari, through a one-time link made at the tap), Copy link, Stop sharing, and the devices it
 * was opened on. In the Ports tab, under an HTML file shared as a page, and under the dashboard's Statistics.
 */
import type { AppClient } from "@omp-app/client";
import { type Share, SharesPort } from "@omp-app/contracts";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { Button, kit } from "./dashboard/kit";
import { isUnknownPort, sayFailure } from "./panelReads";

export function SharedRow({
  client,
  share,
  openLabel = "Open",
  onStop,
  onEnded,
}: {
  client: AppClient;
  share: Share;
  openLabel?: string;
  onStop: () => void;
  /** The server knows this share no more: the list has to be read again. */
  onEnded?: () => void;
}) {
  const [ended, setEnded] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  /** A one-time link, made now: a ticket signs in one device once, within a minute. */
  const link = (then: (url: string) => Promise<unknown>, done: string | null): void => {
    setMaking(true);
    client
      .port(SharesPort)
      .open({ id: share.id })
      .then(({ url }) => then(url))
      .then(
        () => setSaid(done),
        (failure: unknown) => {
          if (isUnknownPort(failure)) {
            setEnded(true);
            onEnded?.();
          } else setSaid(sayFailure(failure));
        },
      )
      .finally(() => setMaking(false));
  };
  if (ended)
    return (
      <Text style={kit.note}>
        {share.kind === "service"
          ? "This share ended because the service stopped."
          : "This share ended."}
      </Text>
    );
  return (
    <View style={styles.shared}>
      <View style={[kit.row, styles.wrap]}>
        <Button
          label={openLabel}
          primary
          disabled={making}
          onPress={() => link((url) => Linking.openURL(url), null)}
        />
        <Button
          label="Copy link"
          disabled={making}
          onPress={() =>
            link((url) => Clipboard.setStringAsync(url), "Copied. Use once, within a minute.")
          }
        />
        <Button label="Stop sharing" onPress={onStop} />
      </View>
      <Text style={kit.note}>
        {share.automatic ? "Shared automatically. " : ""}
        {share.openedBy.length > 0 ? `Opened on ${share.openedBy.join(", ")}.` : "Not opened yet."}
      </Text>
      {said === null ? null : (
        <Text style={kit.note} accessibilityLiveRegion="polite">
          {said}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  shared: { gap: 6 },
  wrap: { flexWrap: "wrap" },
});
