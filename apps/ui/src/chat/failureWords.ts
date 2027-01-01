import type { AssistantMessage } from "@omp-app/contracts/chat";
import { usedUpFor } from "@omp-app/contracts/chat-host";
import { atMoment } from "../clock";

/** Why a reply failed, as the person reads it; empty where nobody said. */
export const failureWords = ({
  errorMessage = "",
  timestamp,
}: Pick<AssistantMessage, "errorMessage" | "timestamp">): string =>
  usedUpFor(errorMessage, timestamp, atMoment);
