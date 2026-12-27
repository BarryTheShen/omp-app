# Copied: omp's Markdown reader

What the web app and the iPhone app draw a reply's Markdown with (`apps/ui/src/vendor/collab-web/components/transcript/Markdown.tsx`): the lexer and renderer (`marked`), how far a growing list may still go on (`marked-list`), and what counts as a formula (`math-delimiters`). It is the app's own copy, so that a page needs no package of omp's.

- **Source:** https://github.com/can1357/oh-my-pi, `packages/utils`, tag `v19.8.14` (commit `b5d5c0788df0edc83b960a1765eae2158de9b53e`).
- **Licence:** MIT, `LICENSE` in this folder (copied from `packages/utils`).
- **Copied:** `src/{marked,marked-list,math-delimiters,ansi-escape}.ts`, `src/marked/`, and their tests, `test/{marked,math-delimiters}.test.ts` with `test/fixtures/marked/goldens.json`.
- **Local changes:** none, in the code and in the tests. Biome leaves both as they are, so that a later release of them can be compared line by line.
