/**
 * The person's saved secrets for the program of a chat that cannot read them itself (`app.secrets`): any harness's but
 * omp's, which reads omp's file. They go over the chat's own line only, and nothing logs them.
 */
import { z } from "zod";

/** `known`: the version the program has. The answer comes at once when there is another, else once there is one. */
export interface SavedSecretsRequest {
  readonly known: string | null;
}

export const SavedSecret = z.object({
  /** What stands for the value in all that a model is sent: the same as in omp's chats. */
  placeholder: z.string().min(1),
  /** As the person named it. */
  name: z.string().optional(),
  value: z.string().min(1),
});
export type SavedSecret = z.infer<typeof SavedSecret>;

export const SavedSecrets = z.object({
  version: z.string(),
  /** omp's Hide Secrets is on; off, a model is sent the values as they are. */
  hiding: z.boolean(),
  secrets: z.array(SavedSecret),
});
export type SavedSecrets = z.infer<typeof SavedSecrets>;
