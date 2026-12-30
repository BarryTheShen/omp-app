/**
 * Settings → App → Watches, as the web app's (`WatchesSection.tsx`): the programs the server keeps running for its chats,
 * each with what it is for and what it does now, and a way to stop it.
 */
import type { AppClient } from "@omp-app/client";
import { Text } from "react-native";
import { hasWatches, useWatches } from "../../../../ui/src/watches/useWatches";
import { WATCHES, watchWords } from "../../../../ui/src/watches/words";
import { Button, kit } from "../../dashboard/kit";
import { useMinutes } from "../../inView";
import { Section } from "../../UsageTab";
import { Line } from "./kit";

export function WatchesPart({ client }: { client: AppClient }) {
  const { watches, stop, problem } = useWatches(client);
  const now = useMinutes() * 60_000;
  const words = !hasWatches(client)
    ? "This server is older than watches: update it, and they stand here."
    : watches === null
      ? problem === null
        ? "Reading…"
        : null
      : watches.length === 0
        ? WATCHES.none
        : null;
  return (
    <Section title="Watches">
      <Text style={kit.muted}>{WATCHES.about}</Text>
      {words === null ? null : <Text style={kit.muted}>{words}</Text>}
      {watches?.map((watch) => {
        const { name, about, over } = watch;
        const act = over === null ? WATCHES.stop : WATCHES.remove;
        return (
          <Line key={name} title={about} detail={`${watchWords(watch, now)} · ${name}`}>
            <Button
              label={act}
              accessibilityLabel={`${act} ${about}`}
              onPress={() => stop(watch)}
            />
          </Line>
        );
      })}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </Section>
  );
}
