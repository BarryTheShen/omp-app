/** What is said of a chat whose model its harness does not have any more; `model`: `provider/model`. */
export const modelGoneWords = (model: string, to = "continue"): string =>
  `This chat used ${model}, which is no longer available. Select another model to ${to}.`;
