import { Text } from "react-native";
import { COPY_BACK_STEPS, endsOnServer } from "../../ui/src/chat/signInHref";
import { kit } from "./dashboard/kit";

/**
 * What to do on a sign-in's page and after it, in Settings and in the chat's question. A page that ends on the server's
 * own computer opens on no phone, and its address is what to bring back (`endsOnServer`); otherwise omp's words for it.
 */
export function SignInWords({
  url,
  instructions,
}: {
  url: string;
  instructions?: string | undefined;
}) {
  if (!endsOnServer(url))
    return instructions === undefined ? null : <Text style={kit.muted}>{instructions}</Text>;
  return COPY_BACK_STEPS.map((step, at) => (
    <Text key={step} style={kit.muted}>
      {at + 1}. {step}
    </Text>
  ));
}
