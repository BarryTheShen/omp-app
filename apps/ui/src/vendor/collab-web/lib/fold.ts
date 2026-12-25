import { createContext, useContext, useState } from "react";

/**
 * omp-app's addition: a pane's request to open or fold every tool card or every thinking block at once (Alt+O and
 * Alt+T). `epoch` numbers the requests (`nextFold`); 0 means none was made, so each card keeps its own default.
 */
export interface Fold {
	readonly open: boolean;
	readonly epoch: number;
}

export interface Folds {
	readonly tools: Fold;
	readonly thinking: Fold;
}

export const NO_FOLDS: Folds = { tools: { open: false, epoch: 0 }, thinking: { open: false, epoch: 0 } };

export const FoldContext = createContext<Folds>(NO_FOLDS);

/** The number of the last request, in any pane. */
let requests = 0;
export const nextFold = (): number => {
	requests += 1;
	return requests;
};

/** What the reader opened or folded in this page, by the part's key, and the last request made before that. */
const chosen = new Map<string, { readonly open: boolean; readonly after: number }>();

/**
 * Whether a part that folds is open, and what its button does. A row scrolled out of sight is taken out of the page and
 * made anew on the way back: what the reader opened is remembered by `key`. Until 2026-12-24 a step, a notice or a
 * thinking opened came back shut, and the text under it jumped by its height.
 */
export function useFold(
	which: keyof Folds,
	key: string | undefined,
	initial = false,
): readonly [open: boolean, toggle: () => void] {
	const fold = useContext(FoldContext)[which];
	const [own, setOwn] = useState(() => (key === undefined ? undefined : chosen.get(key)));
	const open = own !== undefined && own.after >= fold.epoch ? own.open : fold.epoch > 0 ? fold.open : initial;
	const toggle = (): void => {
		const next = { open: !open, after: requests };
		if (key !== undefined) chosen.set(key, next);
		setOwn(next);
	};
	return [open, toggle];
}

/**
 * The key of a reply's thinking, by when the reply began and the part's place in it: the same while it is written and
 * once it is done, so one opened to read along stays open. Undefined for a reply without a time.
 */
export const thinkingKey = (reply: { readonly timestamp?: number }, part: number): string | undefined =>
	reply.timestamp === undefined ? undefined : `thinking:${reply.timestamp}:${part}`;
