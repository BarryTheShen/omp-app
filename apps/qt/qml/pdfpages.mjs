// Where the pages of a PDF stand, which are near what is seen, and the pieces each is drawn in (`PdfPage.qml`), as the web
// lays them out (`apps/ui/src/panels/files/PdfView.tsx`). A size is `{width, height}` in the PDF's points; everything else
// is in the window's pixels but for `pieces`, which are in the screen's. Tested by tools/pdfpages.test.ts.

/** The PDF's own zoom: 1 fits a page to the panel's width. */
export const MIN_ZOOM = 1
export const MAX_ZOOM = 4
/** Each press of Zoom in or Zoom out. */
export const ZOOM_STEP = 1.25
/** Between two pages, and beside them. */
const GAP = 8
/** Over the first page, and over a sheet that was gone to: where the zoom's buttons stand. */
export const ABOVE = 48
/** A workbook's sheet is shown no larger than this at first, in pixels for each of its points: Excel's 100%. */
const SHEET_SIZE = 4 / 3
/** Pages and pieces this far out of sight are drawn ahead, so scrolling meets drawn ones. */
export const AHEAD = 600
/** A piece's sides at most: a page of 14,400 points on one picture was blurred, and took 60 MB and more. */
const PIECE_WIDTH = 2048
const PIECE_HEIGHT = 1024

/** Where each page stands in a view `width` wide, and how large all of them are together. */
export function layOut(sizes, width, zoom, sheets) {
    const room = Math.max(1, width - 2 * GAP)
    const tops = []
    const widths = []
    const heights = []
    let y = ABOVE
    let widest = 0
    for (const size of sizes) {
        const scale = sheets ? Math.min(room / size.width, SHEET_SIZE) : room / size.width
        const wide = Math.max(1, Math.round(size.width * scale * zoom))
        const high = Math.max(1, Math.round((wide * size.height) / size.width))
        tops.push(y)
        widths.push(wide)
        heights.push(high)
        y += high + GAP
        widest = Math.max(widest, wide)
    }
    return { left: GAP, tops: tops, widths: widths, heights: heights, width: widest + 2 * GAP, height: y }
}

/** The largest zoom: a wide sheet goes on until it has its own size. */
export function maxZoom(sizes, width, sheets) {
    if (!sheets) return MAX_ZOOM
    const widest = sizes.reduce((most, size) => Math.max(most, size.width * SHEET_SIZE), 0)
    return Math.max(MAX_ZOOM, widest / Math.max(1, width - 2 * GAP))
}

/** The last page that begins at `y` or over it, the first one over all of them; -1 without pages. */
export function pageAt(layout, y) {
    let low = 0
    let high = layout.tops.length
    while (low < high) {
        const middle = (low + high) >> 1
        if (layout.tops[middle] <= y) low = middle + 1
        else high = middle
    }
    return Math.min(Math.max(0, low - 1), layout.tops.length - 1)
}

/** The first and the last page between `from` and `to`; `[0, -1]` for none. */
export function pagesBetween(layout, from, to) {
    if (layout.tops.length === 0) return [0, -1]
    const first = pageAt(layout, from)
    const over = layout.tops[first] + layout.heights[first] < from
    return [over ? first + 1 : first, layout.tops[0] > to ? -1 : pageAt(layout, to)]
}

/** A point of what is laid out, by the page it is on: the same point stands elsewhere once the pages have another size. */
export function placeAt(layout, x, y) {
    const page = pageAt(layout, y)
    if (page === -1) return { page: -1, across: 0, down: 0, past: 0 }
    const down = y - layout.tops[page]
    const on = Math.min(Math.max(0, down), layout.heights[page])
    return { page: page, across: (x - layout.left) / layout.widths[page], down: on / layout.heights[page], past: down - on }
}

/** Where that point stands in another layout. */
export function pointOf(layout, place) {
    if (place.page < 0 || place.page >= layout.tops.length) return { x: 0, y: 0 }
    return {
        x: layout.left + place.across * layout.widths[place.page],
        y: layout.tops[place.page] + place.down * layout.heights[place.page] + place.past,
    }
}

/** How many pieces a page of `width` by `height` of the screen's pixels is drawn in, beside and under one another. */
export function gridOf(width, height) {
    return { columns: Math.ceil(width / PIECE_WIDTH), rows: Math.ceil(height / PIECE_HEIGHT) }
}

/**
 * The `index`-th piece of such a page: where it is on it, and the size to ask Qt for the whole page in (`sourceSize`). Qt
 * 6.10 and 6.11 draw a page behind a clip (`QPdfDocument::render`) smaller than it was asked to, by one pixel in as many as the
 * piece is wide and high, measured from the page's corner: a thousand pixels down the piece shows what stands a pixel
 * higher, at the foot of a long sheet 20 and more. Asked for that much more, everything is where it belongs.
 */
export function piece(width, height, index) {
    const grid = gridOf(width, height)
    const column = index % grid.columns
    const row = Math.floor(index / grid.columns)
    const left = Math.round((width * column) / grid.columns)
    const top = Math.round((height * row) / grid.rows)
    const wide = Math.round((width * (column + 1)) / grid.columns) - left
    const high = Math.round((height * (row + 1)) / grid.rows) - top
    const whole = (size, part) => (part > 1 ? Math.round((size * part) / (part - 1)) : size)
    return { x: left, y: top, width: wide, height: high, wholeWidth: whole(width, wide), wholeHeight: whole(height, high) }
}

/** The first and the last piece of `count` that show between `from` and `to`, on a page `size` long from `at` on. */
export function piecesBetween(count, at, size, from, to) {
    const on = (y) => Math.floor(((y - at) / size) * count)
    return [Math.max(0, on(from)), Math.min(count - 1, on(to))]
}

/**
 * The sheet to mark, by its place among `sheets` (`{name, page}`), with the view at `top` and `height` high: the last one
 * that begins at its head or over it. The last sheets may be too short to reach the head: at the end of all the one gone
 * to, `before`, stays marked while it is in view. So it does wherever nobody `moved`: a line that came over the pages made
 * the view lower, and its end was not in view any more.
 */
export function sheetAt(sheets, layout, top, height, before, moved) {
    const begins = (sheet) => layout.tops[sheet.page]
    const ends = (at) => (at + 1 < sheets.length ? begins(sheets[at + 1]) : layout.height)
    const stays = !moved || top + height >= layout.height - 1
    if (stays && before < sheets.length && ends(before) > top && begins(sheets[before]) < top + height) return before
    let shown = 0
    for (let at = 1; at < sheets.length; at += 1) if (begins(sheets[at]) <= top + ABOVE + 1) shown = at
    return shown
}
