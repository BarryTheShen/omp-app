/** App → New chats, as the web app's (`apps/ui/src/settings/NewChatsSection.tsx`): the program they run on. */

import type { AppClient } from "@omp-app/client";
import { asSentence } from "@omp-app/contracts";
import { useState } from "react";
import { Text } from "react-native";
import { newChatsOn, STANDARD, useNewChatsOn } from "../../../../ui/src/chat/newChatsOn";
import { kit } from "../../dashboard/kit";
import { Section } from "../../UsageTab";
import { failureWords, Line, Picker } from "./kit";

export function NewChatsPart({ client }: { client: AppClient }) {
  const { programs, standard } = useNewChatsOn(client);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Section title="New chats">
      <Line title={STANDARD.title} detail={STANDARD.words}>
        <Picker
          label={STANDARD.title}
          choices={programs.map(({ id, name }) => ({ value: id, label: name }))}
          chosen={standard}
          onPick={(next) => {
            setProblem(null);
            newChatsOn(client)
              .set(next)
              .catch((failure: unknown) =>
                setProblem(`Could not save the setting. ${asSentence(failureWords(failure))}`),
              );
          }}
        />
      </Line>
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </Section>
  );
}
