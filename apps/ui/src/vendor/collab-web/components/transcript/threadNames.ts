import { type ThreadNames, withThreadNames } from "@omp-app/contracts";
import { createContext, use } from "react";

/**
 * omp-app: the Workbench threads the page knows, by id: a word, or a code span, that is one of their ids stands in a text
 * as that thread's name, a link to it (`omp-thread:<id>`), so a reply's "in thread mx7y5amsdbdvu2" says what it is about;
 * the cards of Workbench's tools name theirs too. Any other word of letters and digits stays text. Null: no thread's id
 * is looked for.
 */
export const ThreadNamesContext = createContext<ThreadNames | null>(null);

/** The same for a line of plain text (a step, an answer to choose, a notice's first words), where nothing is a link. */
export function useThreadsNamed(): (text: string) => string {
	const names = use(ThreadNamesContext);
	return (text) => withThreadNames(text, names);
}
