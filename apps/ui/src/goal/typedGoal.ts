import { useTyped } from "../standing/typed";

interface TypedGoal {
  readonly objective: string;
  readonly budget: string;
}
const NOTHING: TypedGoal = { objective: "", budget: "" };

/** The form for a chat's goal as it is typed (the phone's too): kept until the goal is set or the form is cancelled. */
export function useTypedGoal(chat: string | null) {
  const [typed, setTyped] = useTyped<TypedGoal>(`goal:${chat ?? "new"}`);
  const { objective, budget } = typed ?? NOTHING;
  const tokens = budget.trim() === "" ? undefined : Number(budget);
  return {
    objective,
    budget,
    tokens,
    budgetWrong: tokens !== undefined && (!Number.isInteger(tokens) || tokens <= 0),
    change: (to: Partial<TypedGoal>) => setTyped((now) => ({ ...(now ?? NOTHING), ...to })),
    clear: () => setTyped(null),
  } as const;
}
