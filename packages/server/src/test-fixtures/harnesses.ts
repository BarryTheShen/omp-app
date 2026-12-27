import { type Harness, Harnesses } from "../harness/harness";

/**
 * omp as a port's test has it, whose registry makes its own processes: it can run, nothing else has its chats open,
 * nobody signed in and nothing was changed, but for what the test says.
 */
export function ompStandIn(own: Partial<Harness> = {}): Harnesses {
  return new Harnesses({
    id: "omp",
    name: "omp",
    root: "/no/omp/sessions",
    program: { version: "0.0.0", methods: [], features: [] },
    start: () => Promise.reject(new Error("the test's registry makes the chat's process")),
    problem: async () => null,
    heldElsewhere: async () => "no",
    signedInAt: async () => null,
    setUpAt: async () => 0,
    ...own,
  });
}
