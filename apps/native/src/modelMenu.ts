/** The model menu's sections (the ＋ sheet): the recent models, in omp's order, then each provider's, as omp lists them. */
import type { ChatModel } from "../../ui/src/chat/store";

export const modelKey = (model: ChatModel): string => `${model.provider}/${model.id}`;

/** `words` narrows both: a model stays when its name, provider or id holds every word. Empty sections go. */
export function modelSections(
  models: readonly ChatModel[],
  recent: readonly string[],
  words: string,
): { title: string; data: ChatModel[] }[] {
  const wanted = words.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (model: ChatModel) =>
    wanted.every((word) =>
      `${model.name} ${model.provider} ${model.id}`.toLowerCase().includes(word),
    );
  const byKey = new Map(models.map((model) => [modelKey(model), model]));
  const sections: { title: string; data: ChatModel[] }[] = [];
  const recentModels = recent
    .map((each) => byKey.get(each))
    .filter((model): model is ChatModel => model !== undefined && matches(model));
  if (recentModels.length > 0) sections.push({ title: "Recent", data: recentModels });
  const providers = new Map<string, ChatModel[]>();
  for (const model of models) {
    if (!matches(model)) continue;
    const list = providers.get(model.provider) ?? [];
    list.push(model);
    providers.set(model.provider, list);
  }
  for (const [provider, data] of providers) sections.push({ title: provider, data });
  return sections;
}
