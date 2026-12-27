import { type Harness, Harnesses } from "../harness/harness";

/**
 * A harness as a port's test has it, whose registry makes its own processes: it can run, nothing else has its chats open,
 * nobody signed in and nothing was changed, but for what the test says.
 */
export function harnessStandIn(id: string, own: Partial<Harness> = {}): Harness {
  return {
    id,
    name: id,
    root: `/no/${id}/sessions`,
    program: { version: "0.0.0", methods: [], features: [] },
    start: () => Promise.reject(new Error("the test's registry makes the chat's process")),
    problem: async () => null,
    heldElsewhere: async () => "no",
    signedInAt: async () => null,
    setUpAt: async () => 0,
    ...own,
  };
}

/** A server's harnesses with omp alone. */
export const ompStandIn = (own: Partial<Harness> = {}): Harnesses =>
  new Harnesses(harnessStandIn("omp", own));
