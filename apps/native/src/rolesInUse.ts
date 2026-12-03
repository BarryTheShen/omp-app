import type { RoleModel } from "@omp-app/contracts/chat-host";
import type { ChatModel } from "../../ui/src/chat/store";

/**
 * The roles whose model, and level when they name one, the chat runs now (two roles may name the same): the model chip
 * names the first and marks each pill. None when the chat runs a model no role names.
 */
export function rolesInUse(
  roles: readonly RoleModel[],
  model: Pick<ChatModel, "provider" | "id"> | null,
  thinking: string | null,
): readonly RoleModel[] {
  if (model === null) return [];
  return roles.filter(
    (each) =>
      each.provider === model.provider &&
      each.modelId === model.id &&
      (each.thinkingLevel === null || each.thinkingLevel === thinking),
  );
}
