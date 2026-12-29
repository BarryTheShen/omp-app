import { withFilePaths } from "./sent-files";

const SKILL = /^\s*\/skill:(\S+)\s*/;

/**
 * What a person said in the chat with this file, as the model of a harness other than omp is given it, each time: the files
 * sent along by their paths, and a skill they named (`/skill:<name>`) as an order to read it by its address
 * (`withSkillPath`).
 */
export function forModel(text: string, chatFile: string): string {
  const told = withFilePaths(text, chatFile);
  const [typed, skill] = SKILL.exec(told) ?? [];
  if (typed === undefined) return told;
  const rest = told.slice(typed.length);
  const order = `Use the skill "${skill}" for this: read \`skill://${skill}\` first, and do as it says.`;
  return rest === "" ? order : `${order}\n\n${rest}`;
}
