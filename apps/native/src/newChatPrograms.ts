/**
 * The program chosen for a new chat before its first message ("Runs on", `NewChatChoices.tsx`), by the name its box is
 * kept under (`freeHome`): it is kept on the phone as the words in that box are, so both are there again after a relaunch.
 * A new chat without one runs on the program of the setting (`NewChatsOn`).
 */
import { lastSeen } from "../../ui/src/lastSeen";

const kept = lastSeen<Readonly<Record<string, string>>>("new-chat-programs", (stored) =>
  typeof stored === "object" &&
  stored !== null &&
  Object.values(stored).every((id) => typeof id === "string")
    ? (stored as Readonly<Record<string, string>>)
    : undefined,
);

export const programChosen = (home: string): string | undefined => kept.get()?.[home];

/** null: none any more. */
export function chooseProgram(home: string, program: string | null): void {
  const { [home]: before, ...others } = kept.get() ?? {};
  if (before === (program ?? undefined)) return;
  kept.set(program === null ? others : { ...others, [home]: program });
}
