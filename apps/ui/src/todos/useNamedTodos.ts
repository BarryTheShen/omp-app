import { use, useMemo } from "react";
import { ThreadNamesContext } from "../vendor/collab-web/components/transcript/threadNames";
import { namedTodos, type TodoPhases } from "./progress";

/** omp's todo list with the threads its tasks name by their names (`namedTodos`), for the views that show it. */
export function useNamedTodos(phases: TodoPhases): TodoPhases {
  const threads = use(ThreadNamesContext);
  return useMemo(() => namedTodos(phases, threads), [phases, threads]);
}
