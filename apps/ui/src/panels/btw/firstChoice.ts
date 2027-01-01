import { isPlan } from "@omp-app/contracts";

/**
 * What is chosen in a question as it comes: the recommended answer, so that one press sends it. Not in a plan, whose
 * answer lets a chat build: that yes is a press of its own.
 */
export function firstChoice({
  options,
  recommended,
}: {
  readonly options: readonly { readonly label: string }[];
  readonly recommended?: number | undefined;
}): string[] {
  const label = recommended === undefined ? undefined : options[recommended]?.label;
  return label === undefined || isPlan(options) ? [] : [label];
}
