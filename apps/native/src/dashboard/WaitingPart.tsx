/**
 * What waits for the person, in every chat, at the top of the dashboard (the web's `WaitingSection`): omp's questions
 * that stop a chat and those asked in Workbench's threads, in the order a round asks them. A row opens its chat or its
 * thread; the button answers all of them, one at a time. Nothing waits: nothing shows.
 */
import { Text } from "react-native";
import {
  itemWords,
  type Offer,
  type RoundItem,
  thingsToDo,
} from "../../../ui/src/panels/workbench/round";
import { colors } from "../theme";
import { useThreadsNamed } from "../threadIds";
import { Button, Heading, kit, Row } from "./kit";

/** How many show as rows; the button has them all. */
const SHOWN = 5;

export function WaitingPart({
  offer,
  items,
  toDo,
  onOpen,
  onAnswer,
  onToDo,
}: {
  /** Null with nothing to answer. */
  offer: Offer | null;
  /** The questions; empty until they are read, when `offer` has their number already. */
  items: readonly RoundItem[];
  /** How many things the person has to do themselves. */
  toDo: number;
  onOpen: (item: RoundItem) => void;
  onAnswer: () => void;
  onToDo: () => void;
}) {
  const named = useThreadsNamed();
  if (offer === null && toDo === 0) return null;
  return (
    <>
      <Heading
        right={
          offer === null ? null : <Button tall primary label={offer.title} onPress={onAnswer} />
        }
      >
        Waiting for you
      </Heading>
      {items.slice(0, SHOWN).map((item) => {
        const { title, from } = itemWords(item);
        return (
          <Row
            key={item.key}
            color={colors.warning}
            title={named(title)}
            under={from}
            onPress={() => onOpen(item)}
          />
        );
      })}
      {items.length > SHOWN ? <Text style={kit.note}>{items.length - SHOWN} more</Text> : null}
      {toDo === 0 ? null : <Row title={thingsToDo(toDo)} onPress={onToDo} />}
    </>
  );
}
