// The palette's rows (Ctrl+K), as the web app's (`apps/ui/src/palette/Palette.tsx`): which show for a scope and the
// typed words, in groups, each group cut to a few rows. A row: `{key, group, label, detail?, keys?, typed?, found?}`;
// `typed` rows (one of omp's commands; the web's themes and tours too) show only once something is typed, `found` rows
// (a chat found by meaning) and files are what a search found already. ES2016, as every qml/*.mjs.

export const SCOPES = ["All", "Commands", "Files", "Chats", "Models"];
const GROUPS = ["Commands", "Files", "Chats", "Models"];

/** A palette is searched, not scrolled: before anything is typed a group shows its first 8 (the commands whole)... */
export const BROWSE_ROWS = 8;
/** ...once something is, its first 30 matches. */
export const FOUND_ROWS = 30;

/** The rows of `items` the scope and the typed words show, in their order. */
export function matching(items, scope, query) {
    const needle = query.trim().toLowerCase();
    return items.filter((item) =>
        (scope === "All" || item.group === scope)
        && (item.group === "Files" || item.found === true
            || (needle === ""
                ? item.typed !== true
                : (item.label + " " + (item.detail === undefined ? "" : item.detail)).toLowerCase().indexOf(needle) !== -1)));
}

/** `[{group, shown, more}]`: each group with rows to show, its rows and how many more it has. */
export function groupsOf(items, scope, query) {
    const browsing = query.trim() === "";
    const found = matching(items, scope, query);
    return GROUPS.map((group) => {
        const members = found.filter((item) => item.group === group);
        const cap = browsing ? (group === "Commands" ? members.length : BROWSE_ROWS) : FOUND_ROWS;
        return { group: group, shown: members.slice(0, cap), more: Math.max(0, members.length - cap) };
    }).filter((each) => each.shown.length > 0);
}

/** The rows shown, in order: what ↑ and ↓ move through and Enter runs. */
export function shownRows(groups) {
    return groups.reduce((all, each) => all.concat(each.shown), []);
}

/** Under a group with more rows than it shows. */
export function moreText(more, query) {
    return query.trim() === ""
        ? "Type to find " + more + " more"
        : more + " more " + (more === 1 ? "match" : "matches") + ": keep typing";
}

/** Under the commands before anything is typed: the rows that show only once something is. */
export function typedHint(scope, query) {
    return query.trim() === "" && (scope === "All" || scope === "Commands")
        ? "Type to find one of the chat's commands"
        : "";
}

/** When nothing shows. */
export function emptyText(scope, query, folder) {
    return scope === "Files" && query.trim() === "" ? "Type to search " + folder + "." : "Nothing matches.";
}
