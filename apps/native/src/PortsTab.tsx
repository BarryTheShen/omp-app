/**
 * The services listening on the server's machine and the pages shared from it, as the omp app's Ports panel shows them:
 * the chats' services and the shared ones first, every other port folded under "Other services on this machine". A
 * shared one opens in Safari through a one-time link made when Open is pressed (it signs in this phone once, within a
 * minute); Copy link copies such a link.
 */
import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  type ListeningService,
  type Share,
  SharesList,
  SharesPort,
} from "@omp-app/contracts";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { checkedBy, lastSeen, useLastSeen } from "../../ui/src/lastSeen";
import { useGone } from "../../ui/src/useAtPress";
import { fmtDuration } from "../../ui/src/vendor/collab-web/lib/format";
import { Icon } from "./chrome";
import { Button, kit } from "./dashboard/kit";
import { isUnknownPort, sayFailure, useReadOnChange } from "./panelReads";
import { SharedRow } from "./SharedRow";
import { ShareSwitch } from "./ShareSwitch";
import { colors } from "./theme";

/** The ports as this phone saw them last: they show at once, and the server's answer replaces them. */
const kept = lastSeen<SharesList>("ports", checkedBy(SharesList));

type Said = { readonly text: string; readonly failed: boolean };

export function PortsTab({ client }: { client: AppClient }) {
  const [list, setList] = useLastSeen(kept);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [showOthers, setShowOthers] = useState(false);
  const read = useCallback(
    () =>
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
                ? "This server cannot share pages yet. Update the server."
                : `Could not list the services. ${asSentence(sayFailure(failure))}`,
            ),
        ),
    [client, setList],
  );
  useReadOnChange(client, SharesPort, read);
  // A share stopped is gone from the press on, and a port being shared says so, until the list is read with it.
  const { gone: pressed, away } = useGone<string>();
  const act = (on: string, send: () => Promise<unknown>, done: string): void => {
    setSaid(null);
    away(on, async () => {
      await send();
      setSaid({ text: done, failed: false });
      await read();
    }).catch((failure: unknown) => setSaid({ text: sayFailure(failure), failed: true }));
  };

  if (list === null) return <Text style={kit.muted}>{problem ?? "Loading the ports…"}</Text>;
  const shares = list.shares.filter((share) => !pressed.has(share.id));
  const shareOf = (service: ListeningService): Share | undefined =>
    shares.find((share) => share.kind === "service" && share.port === service.port);
  /** Its share is being stopped: Share stands where Stop was, and waits, so that a double tap never shares it again. */
  const stopping = (service: ListeningService): boolean =>
    shareOf(service) === undefined &&
    list.shares.some((share) => share.kind === "service" && share.port === service.port);
  const pages = shares.filter((share) => share.kind === "page");
  const ours = list.services.filter(
    (service) => service.threadId !== null || shareOf(service) !== undefined,
  );
  const others = list.services.filter(
    (service) => service.threadId === null && shareOf(service) === undefined,
  );
  const stop = (share: Share) =>
    act(share.id, () => client.port(SharesPort).stop({ id: share.id }), "Stopped sharing.");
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
          <Text style={kit.note}>Never shared, because it is on the never-share list.</Text>
        ) : share === undefined ? (
          <View style={kit.row}>
            <Button
              label={pressed.has(`port ${service.port}`) ? "Sharing…" : "Share"}
              disabled={
                list.address === null || pressed.has(`port ${service.port}`) || stopping(service)
              }
              accessibilityLabel={`Share port ${service.port}`}
              onPress={() =>
                act(
                  `port ${service.port}`,
                  () => client.port(SharesPort).share({ port: service.port }),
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
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      <Text style={kit.note}>
        {list.address === null
          ? "The server has no address for shares, so nothing can be shared."
          : "Shared services and pages open only on devices paired with the app. Each one has its own address."}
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
            <Text style={styles.heading}>Other services on the server ({others.length})</Text>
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
      <ShareSwitch client={client} />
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
});
