/**
 * The services listening on the server's machine and the pages shared from it, as the omp app's Ports panel shows them:
 * the chats' services and the shared ones first, every other port folded under "Other services on this machine". A
 * shared one opens in Safari through a one-time link made when Open is pressed (it signs in this phone once, within a
 * minute); Copy link copies such a link.
 */
import type { AppClient } from "@omp-app/client";
import { type ListeningService, type Share, type SharesList, SharesPort } from "@omp-app/contracts";
import * as Clipboard from "expo-clipboard";
import { useCallback, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { fmtDuration } from "../../ui/src/vendor/collab-web/lib/format";
import { Icon } from "./chrome";
import { Button, kit } from "./dashboard/kit";
import { isUnknownPort, sayFailure, useReadOnChange } from "./panelReads";
import { colors } from "./theme";

type Said = { readonly text: string; readonly failed: boolean };

export function PortsTab({ client }: { client: AppClient }) {
  const [list, setList] = useState<SharesList | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [showOthers, setShowOthers] = useState(false);
  const read = useCallback(() => {
    client
      .port(SharesPort)
      .list({})
      .then(
        (next) => {
          setList(next);
          setProblem(null);
        },
        (failure: unknown) =>
          setProblem(
            isUnknownPort(failure)
              ? "This server can't share pages yet: it needs the app's next update."
              : `Could not list the services: ${sayFailure(failure)}`,
          ),
      );
  }, [client]);
  useReadOnChange(client, SharesPort, read);
  const act = (work: Promise<unknown>, done: string): void => {
    work.then(
      () => {
        setSaid({ text: done, failed: false });
        read();
      },
      (failure: unknown) => setSaid({ text: sayFailure(failure), failed: true }),
    );
  };

  if (problem !== null) return <Text style={kit.muted}>{problem}</Text>;
  if (list === null) return <Text style={kit.muted}>Looking at the ports…</Text>;
  const shareOf = (service: ListeningService): Share | undefined =>
    list.shares.find((share) => share.kind === "service" && share.port === service.port);
  const pages = list.shares.filter((share) => share.kind === "page");
  const ours = list.services.filter(
    (service) => service.threadId !== null || shareOf(service) !== undefined,
  );
  const others = list.services.filter(
    (service) => service.threadId === null && shareOf(service) === undefined,
  );
  const stop = (share: Share) =>
    act(client.port(SharesPort).stop({ id: share.id }), "Stopped sharing.");
  const row = (service: ListeningService) => {
    const share = shareOf(service);
    return (
      <View key={service.port} style={styles.row} accessibilityLabel={`Port ${service.port}`}>
        <View style={kit.row}>
          <Text style={styles.port}>{service.port}</Text>
          <Text style={[kit.muted, kit.grow]} numberOfLines={1}>
            {service.program ?? "another user's program"}
          </Text>
          {service.startedAt === null ? null : (
            <Text style={kit.note}>running {fmtDuration(Date.now() - service.startedAt)}</Text>
          )}
        </View>
        {service.threadId === null ? null : <Text style={kit.note}>Started by a chat</Text>}
        {service.neverShare ? (
          <Text style={kit.note}>Never shared: it is on the never-share list.</Text>
        ) : share === undefined ? (
          <View style={kit.row}>
            <Button
              label="Share"
              disabled={list.address === null}
              accessibilityLabel={`Share port ${service.port}`}
              onPress={() =>
                act(
                  client.port(SharesPort).share({ port: service.port }),
                  `Port ${service.port} is shared.`,
                )
              }
            />
          </View>
        ) : (
          <SharedRow client={client} share={share} onStop={() => stop(share)} />
        )}
      </View>
    );
  };
  return (
    <View style={styles.tab}>
      <Text style={kit.note}>
        {list.address === null
          ? "This machine has no address for shares, so nothing can be shared."
          : "Shared services and pages open only on devices paired with the app, each at an address of its own."}
      </Text>
      {said === null ? null : (
        <Text style={said.failed ? kit.problem : kit.note} accessibilityLiveRegion="polite">
          {said.text}
        </Text>
      )}
      <Text style={styles.heading}>Started by your chats, or shared</Text>
      {ours.length === 0 ? (
        <Text style={kit.muted}>No chat has started a service, and nothing is shared.</Text>
      ) : (
        ours.map(row)
      )}
      {others.length === 0 ? null : (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showOthers }}
            onPress={() => setShowOthers((shown) => !shown)}
            style={[kit.row, styles.fold]}
          >
            <Icon
              name={showOthers ? "chevron.down" : "chevron.right"}
              size={12}
              color={colors.muted}
            />
            <Text style={styles.heading}>Other services on this machine ({others.length})</Text>
          </Pressable>
          {showOthers ? others.map(row) : null}
        </>
      )}
      {pages.length === 0 ? null : (
        <>
          <Text style={styles.heading}>Pages</Text>
          {pages.map((share) => (
            <View key={share.id} style={styles.row} accessibilityLabel={share.path ?? "Page"}>
              <Text style={kit.text} numberOfLines={1}>
                {share.path}
              </Text>
              <SharedRow client={client} share={share} onStop={() => stop(share)} />
            </View>
          ))}
        </>
      )}
    </View>
  );
}

/** A shared service or page: Open, Copy link, Stop sharing, and who opened it; once it ended, a line that says so. */
function SharedRow({
  client,
  share,
  onStop,
}: {
  client: AppClient;
  share: Share;
  onStop: () => void;
}) {
  const [ended, setEnded] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  /** A one-time link, made now: a ticket signs in one device once, within a minute. */
  const link = (then: (url: string) => Promise<unknown>, done: string | null): void => {
    client
      .port(SharesPort)
      .open({ id: share.id })
      .then(({ url }) => then(url))
      .then(
        () => setSaid(done),
        (failure: unknown) => {
          if (isUnknownPort(failure)) setEnded(true);
          else setSaid(sayFailure(failure));
        },
      );
  };
  if (ended)
    return (
      <Text style={kit.note}>
        {share.kind === "service" ? "This share ended: the service stopped." : "This share ended."}
      </Text>
    );
  return (
    <View style={styles.shared}>
      <View style={[kit.row, styles.wrap]}>
        <Button label="Open" primary onPress={() => link((url) => Linking.openURL(url), null)} />
        <Button
          label="Copy link"
          onPress={() =>
            link((url) => Clipboard.setStringAsync(url), "Copied: it works once, within a minute.")
          }
        />
        <Button label="Stop sharing" onPress={onStop} />
      </View>
      <Text style={kit.note}>
        {share.automatic ? "Shared by itself. " : ""}
        {share.openedBy.length > 0 ? `Opened on ${share.openedBy.join(", ")}.` : "Not opened yet."}
      </Text>
      {said === null ? null : <Text style={kit.note}>{said}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  tab: { gap: 10 },
  heading: { color: colors.text, fontSize: 13, fontWeight: "600", marginTop: 6 },
  fold: { gap: 6 },
  row: {
    gap: 6,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  port: { color: colors.text, fontSize: 15, fontWeight: "600" },
  shared: { gap: 6 },
  wrap: { flexWrap: "wrap" },
});
