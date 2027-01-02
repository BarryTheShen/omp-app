/**
 * Providers → a sign-in for each program beside omp that has one, as the web app's (`apps/ui/src/settings/ProgramSignIns.tsx`),
 * each in a chat of Settings' own; nothing on a server with omp alone.
 */
import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import { Text, View } from "react-native";
import {
  programSignInWords,
  type SignInProgram,
  useSignInChat,
  useSignInPrograms,
} from "../../../ui/src/settings/programSignIn";
import { Button, kit } from "../dashboard/kit";
import { Section } from "../UsageTab";
import { Providers } from "./SignInPart";

export function ProgramSignIns({
  client,
  folder,
  onPlace,
}: {
  client: AppClient;
  folder: FolderPath | null;
  /** Where a program's sign-in stands among the parts around it. */
  onPlace: (program: string, y: number) => void;
}) {
  return useSignInPrograms(client).map((program) => (
    <View
      key={program.id}
      onLayout={({ nativeEvent }) => onPlace(program.id, nativeEvent.layout.y)}
    >
      <Section title={programSignInWords(program.name).title}>
        <Text style={kit.muted}>{programSignInWords(program.name).words}</Text>
        {folder === null ? (
          <Text style={kit.muted}>Open a chat first. The sign-in runs in its folder.</Text>
        ) : (
          <ProgramSignIn client={client} folder={folder} program={program} />
        )}
      </Section>
    </View>
  ));
}

function ProgramSignIn({
  client,
  folder,
  program,
}: {
  client: AppClient;
  folder: FolderPath;
  program: SignInProgram;
}) {
  const { chat, state } = useSignInChat(client, program.id, folder);
  if (state.kind === "failed")
    return (
      <View style={{ gap: 10 }}>
        <Text style={kit.problem} accessibilityRole="alert">
          {program.name} did not start: {state.problem}
        </Text>
        <View style={kit.row}>
          <Button label="Try again" onPress={() => chat?.retry()} />
        </View>
      </View>
    );
  return chat === null ? null : <Providers chat={chat} program={program} />;
}
