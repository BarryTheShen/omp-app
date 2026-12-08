// Made by apps/qt/tools/visuals-qt.ts from packages/visuals (card.ts): do not edit.
globalThis.__compile = {"transforms":["jsx","typescript"],"jsxRuntime":"classic","jsxPragma":"h","jsxFragmentPragma":"Fragment","production":true};

for (const name of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "indexedDB", "caches",
  "Worker", "SharedWorker", "BroadcastChannel", "WebTransport", "Request", "Response", "navigator"]) {
  try { delete self[name]; } catch {}
  try { Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false }); } catch {}
}
let program = null;
let hooks = [];
let at = 0;
let handles = [];
let pending = false;
const post = (message) => globalThis.__post(message);
const Fragment = "Fragment";
function h(type, props, ...children) {
  const all = { ...(props || {}), children };
  if (typeof type === "function") return type(all);
  return { $el: true, type, props: props || {}, children };
}
function useState(initial) {
  const index = at++;
  if (!(index in hooks)) hooks[index] = typeof initial === "function" ? initial() : initial;
  const set = (value) => {
    const next = typeof value === "function" ? value(hooks[index]) : value;
    if (Object.is(next, hooks[index])) return;
    hooks[index] = next;
    schedule();
  };
  return [hooks[index], set];
}
function useMemo(make, deps) {
  const index = at++;
  const last = hooks[index];
  if (last && deps && last.deps && deps.length === last.deps.length && deps.every((d, i) => Object.is(d, last.deps[i]))) {
    return last.value;
  }
  const value = make();
  hooks[index] = { value, deps };
  return value;
}
const useCallback = (fn, deps) => useMemo(() => fn, deps);
function useRef(value) {
  const index = at++;
  if (!(index in hooks)) hooks[index] = { current: value };
  return hooks[index];
}
function useEffect() {}
function schedule() {
  if (pending) return;
  pending = true;
  Promise.resolve().then(() => { pending = false; draw(); });
}
function flat(list, out) {
  for (const item of list) {
    if (Array.isArray(item)) flat(item, out);
    else if (item !== null && item !== undefined && item !== false && item !== true && item !== "") out.push(item);
  }
  return out;
}
function tree(node) {
  if (typeof node === "string") return node;
  if (typeof node === "number") return Number.isFinite(node) ? String(node) : "";
  if (!node || !node.$el) return "";
  const props = {};
  for (const key of Object.keys(node.props)) {
    if (key === "children" || key === "key") continue;
    props[key] = prop(node.props[key]);
  }
  const children = flat(node.children, []).map(tree).filter((child) => child !== "");
  if (node.type === "Fragment") return { type: "Fragment", props: {}, children };
  return { type: String(node.type), props, children };
}
function prop(value) {
  if (typeof value === "function") { handles.push(value); return { $handle: handles.length - 1 }; }
  if (Array.isArray(value)) return value.map(prop);
  if (value && typeof value === "object") {
    if (value.$el) return tree(value);
    const out = {};
    for (const key of Object.keys(value)) out[key] = prop(value[key]);
    return out;
  }
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  return value === undefined ? null : value;
}
function draw() {
  at = 0;
  handles = [];
  try {
    post({ kind: "tree", tree: tree(program()) });
  } catch (error) {
    post({ kind: "error", message: String((error && error.message) || error) });
  }
}
const effect = (kind) => (value) => post({ kind: "effect", effect: kind, value: String(value) });
globalThis.__start = (code, names) => {
  try {
    const make = new Function("h", "Fragment", "useState", "useMemo", "useCallback", "useRef", "useEffect",
      "send", "copy", "open", ...names, code + "\nreturn Card$;");
    program = make(h, Fragment, useState, useMemo, useCallback, useRef, useEffect,
      effect("send"), effect("copy"), effect("open"), ...names);
  } catch (error) {
    post({ kind: "error", message: String((error && error.message) || error) });
    return;
  }
  draw();
};
globalThis.__call = (handle, args) => {
  const fn = handles[handle];
  try { if (fn) fn(...args); }
  catch (error) { post({ kind: "error", message: String((error && error.message) || error) }); }
  Promise.resolve().then(() => post({ kind: "idle" }));
};
