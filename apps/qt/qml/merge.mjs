// Compare after a save's conflict (#10, the web's `MergeCompare.tsx` over CodeMirror's merge view): which lines differ
// between the disk's text (left) and the person's (right), so each side can mark its changed lines. Lines are matched
// as their longest common run; the same start and end are left out first, and a middle too large to match is marked
// changed whole.

/** Lines matched past this many pairs (the middle's lines on each side multiplied) are marked changed whole. */
const MATCH_LIMIT = 4000000;

/** Each side's changed lines: `{left: [i], right: [j]}`, 0-based, in order. */
export function changedLines(left, right) {
    const a = left.split("\n");
    const b = right.split("\n");
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
    let endA = a.length;
    let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
        endA -= 1;
        endB -= 1;
    }
    const n = endA - start;
    const m = endB - start;
    const changed = { left: [], right: [] };
    if (n * m > MATCH_LIMIT || n === 0 || m === 0) {
        for (let i = start; i < endA; i += 1) changed.left.push(i);
        for (let j = start; j < endB; j += 1) changed.right.push(j);
        return changed;
    }
    // lengths[i][j]: the longest common run of a[start+i..] and b[start+j..].
    const lengths = [];
    for (let i = 0; i <= n; i += 1) lengths.push(new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1) {
        for (let j = m - 1; j >= 0; j -= 1) {
            lengths[i][j] = a[start + i] === b[start + j]
                ? lengths[i + 1][j + 1] + 1
                : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
        }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
        if (a[start + i] === b[start + j]) {
            i += 1;
            j += 1;
        } else if (lengths[i + 1][j] >= lengths[i][j + 1]) {
            changed.left.push(start + i);
            i += 1;
        } else {
            changed.right.push(start + j);
            j += 1;
        }
    }
    for (; i < n; i += 1) changed.left.push(start + i);
    for (; j < m; j += 1) changed.right.push(start + j);
    return changed;
}
