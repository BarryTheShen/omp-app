/** An id for one asking, the same for each try of it (Hermes has no `crypto.randomUUID`). */
export const callId = (): string =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
