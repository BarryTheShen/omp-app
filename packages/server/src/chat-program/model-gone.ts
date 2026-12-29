/** What is said of a chat whose model its harness does not have any more; `model`: `provider/model`. */
export const modelGoneWords = (model: string, to = "go on"): string =>
  `This chat used ${model}, which is not available any more. Pick another model to ${to}.`;
