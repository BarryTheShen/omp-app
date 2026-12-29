/**
 * What runs in a page, as source: each a function called on one of the page's elements (`this`). They hold no word of the
 * app's code, as a page is another program. What waits for the page waits in it: the browser may be far away, and each
 * question to it takes the way there and back.
 */

/** Whether what is at a place belongs to the element: it is in it, it is its label, or it is the button the element is in. */
const BELONGS = `const belongs = (element, there) => {
  const holds = (outer, inner) => {
    for (let at = inner; at; at = at.parentNode ?? at.host) if (at === outer) return true;
    return false;
  };
  if (holds(element, there) || there?.closest("label")?.control === element) return true;
  const button = there?.closest("a, button, label, summary, [role=button], [role=link], [role=option], [role=tab]");
  return button != null && holds(button, element);
};`;

const TOLD = `for (const kind of ["input", "change"]) this.dispatchEvent(new Event(kind, { bubbles: true }));`;

/**
 * Where a person would press the element: brought into view, and once it stands still there with nothing over it, the
 * middle of what is in view of it, in its own document's measure. `whole`: that document is the page itself. Or why it
 * cannot be pressed; or that it was an option of a list, which is chosen now.
 */
export const REACH = `async function (most) {
  ${BELONGS}
  if (this.localName === "option" && this.closest("select")) {
    const list = this.closest("select");
    this.selected = !list.multiple || !this.selected;
    (function () { ${TOLD} }).call(list);
    return { chosen: true };
  }
  const element = this.getClientRects().length === 0 ? (this.labels?.[0] ?? this) : this;
  const until = performance.now() + most;
  for (let before = null, times = 0; ; times++) {
    if (!element.isConnected) return { why: "is not on the page any more" };
    const seen = [...element.getClientRects()]
      .map((box) => ({
        left: Math.max(box.left, 0),
        top: Math.max(box.top, 0),
        right: Math.min(box.right, innerWidth),
        bottom: Math.min(box.bottom, innerHeight),
      }))
      .find((box) => box.right - box.left >= 1 && box.bottom - box.top >= 1);
    const point = seen && { x: (seen.left + seen.right) / 2, y: (seen.top + seen.bottom) / 2 };
    let there = point ? document.elementFromPoint(point.x, point.y) : null;
    for (let inner; there?.shadowRoot && (inner = there.shadowRoot.elementFromPoint(point.x, point.y)) && inner !== there; ) there = inner;
    const free = there !== null && (belongs(this, there) || belongs(element, there));
    const still = before && point && Math.abs(point.x - before.x) < 1 && Math.abs(point.y - before.y) < 1;
    if (still && free) return { ...point, whole: window === top };
    if (performance.now() > until) {
      const words = (there?.innerText ?? "").replace(/\\s+/g, " ").trim().slice(0, 60);
      return {
        why: !point
          ? "cannot be brought into view"
          : free
            ? "does not stand still"
            : "lies under " + (there === null ? "nothing" : "<" + there.localName + ">" + (words && ' "' + words + '"')),
      };
    }
    // Into the middle, or to an end: from under what stays in its place as the page goes, such as a bar along the top.
    if (!point || (still && !free))
      element.scrollIntoView({ block: ["center", "end", "start"][times % 3], inline: "center", behavior: "instant" });
    before = point;
    await new Promise((done) => setTimeout(done, 50));
  }
}`;

/** Where the element's box begins in its own document, and the element whose box that is: its label where it has none. */
export const PRESSED = `function () {
  return this.getClientRects().length === 0 ? (this.labels?.[0] ?? this) : this;
}`;
export const BEGINS = `function () {
  const { left, top } = this.getBoundingClientRect();
  return { x: left, y: top };
}`;

/** Whether the pointer is on the element now. */
export const POINTED = `function () {
  ${BELONGS}
  let there = null;
  for (let root = document, inner; root && (inner = [...root.querySelectorAll(":hover")].at(-1)); root = there.shadowRoot) there = inner;
  return this.matches(":hover") || belongs(this, there);
}`;

export const SEEN = `function () {
  return this.isConnected && this.checkVisibility({ visibilityProperty: true });
}`;

/** Makes a field ready to be typed in, with what it holds selected; how its words are put there, or why they cannot be. */
export const READY = `function () {
  const input = this.localName === "input";
  if (!input && this.localName !== "textarea" && !this.isContentEditable) return "none";
  if (this.disabled || this.readOnly) return "locked";
  if (input && /^(date|datetime-local|month|week|time|color|range)$/.test(this.type)) return "set";
  if (input && /^(checkbox|radio|file|button|submit|reset|image)$/.test(this.type)) return "none";
  this.focus();
  if (this.isContentEditable) getSelection().selectAllChildren(this);
  else this.select();
  return "type";
}`;

/** Gives a field that nobody types in (a date, a colour) its value; what it has then. */
export const SET = `function (value) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(this, value);
  ${TOLD}
  return this.value;
}`;

/** Chooses in a list by the options' words or values; null: it is no such list. */
export const PICK = `function (wanted) {
  if (this.localName !== "select") return null;
  const words = (option) => option.label.replace(/\\s+/g, " ").trim();
  const options = [...this.options];
  const found = wanted.map(
    (one) =>
      options.find((option) => words(option) === one || option.value === one) ??
      options.find((option) => words(option).toLowerCase().includes(one.toLowerCase())),
  );
  const missing = wanted.filter((_, nth) => found[nth] === undefined);
  if (missing.length > 0) return { missing, options: options.map(words) };
  for (const option of options) option.selected = found.includes(option);
  ${TOLD}
  return { picked: [...this.selectedOptions].map(words) };
}`;

export const IS_ON = `function () {
  if ("checked" in this) return this.checked;
  return (this.getAttribute("aria-checked") ?? this.getAttribute("aria-pressed")) === "true";
}`;

/** Gives files to a field for them, or drops them on anything else. */
export const TAKE = `function (files) {
  const taken = new DataTransfer();
  for (const { name, type, data } of files)
    taken.items.add(new File([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], name, { type }));
  if (this.localName === "input" && this.type === "file") {
    this.files = taken.files;
    ${TOLD}
  } else {
    for (const kind of ["dragenter", "dragover", "drop"])
      this.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: taken }));
  }
}`;

/** The element that says these words: the one that says nothing else before one that says more, and what it belongs to. */
export const byWords = (words: string): string => `((wanted) => {
  const clean = (text) => (text ?? "").replace(/\\s+/g, " ").trim().toLowerCase();
  const words = clean(wanted);
  const says = (element) => clean(element.textContent || element.value || element.getAttribute("aria-label"));
  let best = null;
  let length = Infinity;
  for (const element of document.querySelectorAll("body, body *:not(script, style, noscript, template)")) {
    const said = says(element);
    if (said.length >= length || !said.includes(words)) continue;
    if (!element.checkVisibility({ visibilityProperty: true })) continue;
    if ([...element.children].some((child) => says(child).includes(words))) continue;
    best = element;
    length = said.length;
  }
  return best?.closest("a, button, label, summary, [role]") ?? best;
})(${JSON.stringify(words)})`;

/** Waits until the page stands still, at most this long: it is there, and nothing came or went between two looks. */
export const settled = (most: number): string => `(async () => {
  const until = performance.now() + ${most};
  for (let before = ""; performance.now() < until; ) {
    await new Promise((done) => setTimeout(done, 100));
    const now = [document.readyState, location.href, document.title, document.getElementsByTagName("*").length].join(" ");
    if (now === before && document.readyState !== "loading") return;
    before = now;
  }
})()`;
