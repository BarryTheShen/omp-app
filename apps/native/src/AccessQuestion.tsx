/**
 * A chat's request for a computer, answered on this device: in Agent access, and where the app asks for it as a question
 * of a Workbench thread (`omp-app access ask --thread`).
 */
import type { AppClient } from "@omp-app/client";
import {
  type AccessAsk,
  type AccessWork,
  DeviceAccessPort,
  type WorkThreadQuestion,
} from "@omp-app/contracts";
import { type ReactNode, useState } from "react";
import { Text } from "react-native";
import type { Points } from "../../ui/src/panels/access/points";
import { useAccessWork } from "../../ui/src/panels/access/work";
import { RequestCard } from "./AccessCards";
import { canAllow, useThisDevice } from "./AccessPhone";
import type { Outcome } from "./accessKeys";
import { kit } from "./dashboard/kit";
import { sayFailure } from "./panelReads";
import { accessKeys } from "./scanning";

/** Allows a request with Face ID, or denies it. */
export function accessAnswers(
  client: AppClient,
  /** What the server knows once it was answered. */
  take: (work: AccessWork) => void,
  /** The key may be gone, and this device is then to be added again. */
  onKeyLost: () => void,
  onFailed: (words: string) => void,
) {
  const port = client.port(DeviceAccessPort);
  return {
    allow: async (ask: AccessAsk, points: Points, sending: () => void): Promise<Outcome> => {
      const came = await accessKeys().allowRequest(client, ask, points, sending);
      if (came === "done") port.work({}).then(take, () => undefined);
      else onKeyLost();
      return came;
    },
    deny: ({ id }: AccessAsk): void => {
      port.deny({ id }).then(take, (failure: unknown) => onFailed(sayFailure(failure)));
    },
  };
}

/** The phones a computer takes allowances from; undefined while it is not connected, or takes none. */
export const phonesOf = (work: AccessWork, machineId: string) =>
  work.phones.find((each) => each.machineId === machineId)?.phones;

/** The chats that have access to a computer beside the one that asks. */
export const othersOn = (work: AccessWork, { machineId, threadId }: AccessAsk): string[] =>
  work.jobs
    .filter((job) => job.machineId === machineId && job.threadId !== threadId)
    .map(({ chat }) => chat);

/**
 * The request a question stands for, to be allowed in its place; null for any other, and where it cannot be. Nothing is
 * written to one: it has its own Allow and Deny.
 */
export function useAccessQuestion(
  client: AppClient,
  asked: {
    readonly thread: string;
    readonly ask: string;
    readonly question: Pick<WorkThreadQuestion, "id">;
  } | null,
  /** What the person did with it, as it goes to the computer; null when it did not come about. */
  onDid?: (words: string | null) => void,
): ReactNode | null {
  // The id the app gives its own question; an agent's may have it too, and belongs to no request then.
  const { work, take } = useAccessWork(asked?.question.id === "access" ? client : null);
  const { device, readAgain } = useThisDevice();
  const [problem, setProblem] = useState<{ readonly of: string; readonly words: string } | null>(
    null,
  );
  const request = work.asks.find(
    (each) => each.question?.thread === asked?.thread && each.question?.ask === asked?.ask,
  );
  if (
    asked === null ||
    request === undefined ||
    !canAllow(device, request.machineId, phonesOf(work, request.machineId))
  )
    return null;
  const { allow, deny } = accessAnswers(client, take, readAgain, (words) =>
    setProblem({ of: request.id, words }),
  );
  return (
    <>
      {problem?.of === request.id ? <Text style={kit.problem}>{problem.words}</Text> : null}
      <RequestCard
        key={request.id}
        client={client}
        ask={request}
        others={othersOn(work, request)}
        onAllow={async (points, sending) => {
          const came = await allow(request, points, () => {
            onDid?.("Allowed");
            sending();
          });
          if (came !== "done") onDid?.(null);
          return came;
        }}
        onDeny={() => {
          onDid?.("Denied");
          deny(request);
        }}
      />
    </>
  );
}
