// Made by tools/marked-qt.ts from @oh-my-pi/pi-utils's marked and math-delimiters: do not edit.
// Qt's JavaScript lacks these later built-ins, which the sources call.
const define = (proto, name, value) => { if (!proto[name]) Object.defineProperty(proto, name, { value, writable: true, configurable: true }); };
define(Array.prototype, "at", function (i) { i = Math.trunc(i) || 0; if (i < 0) i += this.length; return this[i]; });
define(String.prototype, "at", function (i) { i = Math.trunc(i) || 0; if (i < 0) i += this.length; return i < 0 || i >= this.length ? undefined : this[i]; });
define(Array.prototype, "findLast", function (f) { for (let i = this.length - 1; i >= 0; i--) if (f(this[i], i, this)) return this[i]; return undefined; });
define(Array.prototype, "findLastIndex", function (f) { for (let i = this.length - 1; i >= 0; i--) if (f(this[i], i, this)) return i; return -1; });
define(String.prototype, "replaceAll", function (a, b) { return typeof a === "string" ? this.split(a).join(b) : this.replace(a, b); });
define(String.prototype, "trimStart", function () { return this.replace(/^\s+/, ""); });
define(String.prototype, "trimEnd", function () { return this.replace(/\s+$/, ""); });
let keyedCaches = 0;
class KeyedCache {
	constructor() { this.key = "__cache" + (++keyedCaches); }
	get(owner) { return Object.prototype.hasOwnProperty.call(owner, this.key) ? owner[this.key] : undefined; }
	has(owner) { return Object.prototype.hasOwnProperty.call(owner, this.key); }
	set(owner, value) { Object.defineProperty(owner, this.key, { value: value, writable: true, configurable: true }); return this; }
	delete(owner) { return delete owner[this.key]; }
}
const LETTER_OR_DIGIT = /[\u0030-\u0039\u0041-\u005a\u0061-\u007a\u00aa\u00b2-\u00b3\u00b5\u00b9-\u00ba\u00bc-\u00be\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u02c1\u02c6-\u02d1\u02e0-\u02e4\u02ec\u02ee\u0370-\u0374\u0376-\u0377\u037a-\u037d\u037f\u0386\u0388-\u038a\u038c\u038e-\u03a1\u03a3-\u03f5\u03f7-\u0481\u048a-\u052f\u0531-\u0556\u0559\u0560-\u0588\u05d0-\u05ea\u05ef-\u05f2\u0620-\u064a\u0660-\u0669\u066e-\u066f\u0671-\u06d3\u06d5\u06e5-\u06e6\u06ee-\u06fc\u06ff\u0710\u0712-\u072f\u074d-\u07a5\u07b1\u07c0-\u07ea\u07f4-\u07f5\u07fa\u0800-\u0815\u081a\u0824\u0828\u0840-\u0858\u0860-\u086a\u0870-\u0887\u0889-\u088f\u08a0-\u08c9\u0904-\u0939\u093d\u0950\u0958-\u0961\u0966-\u096f\u0971-\u0980\u0985-\u098c\u098f-\u0990\u0993-\u09a8\u09aa-\u09b0\u09b2\u09b6-\u09b9\u09bd\u09ce\u09dc-\u09dd\u09df-\u09e1\u09e6-\u09f1\u09f4-\u09f9\u09fc\u0a05-\u0a0a\u0a0f-\u0a10\u0a13-\u0a28\u0a2a-\u0a30\u0a32-\u0a33\u0a35-\u0a36\u0a38-\u0a39\u0a59-\u0a5c\u0a5e\u0a66-\u0a6f\u0a72-\u0a74\u0a85-\u0a8d\u0a8f-\u0a91\u0a93-\u0aa8\u0aaa-\u0ab0\u0ab2-\u0ab3\u0ab5-\u0ab9\u0abd\u0ad0\u0ae0-\u0ae1\u0ae6-\u0aef\u0af9\u0b05-\u0b0c\u0b0f-\u0b10\u0b13-\u0b28\u0b2a-\u0b30\u0b32-\u0b33\u0b35-\u0b39\u0b3d\u0b5c-\u0b5d\u0b5f-\u0b61\u0b66-\u0b6f\u0b71-\u0b77\u0b83\u0b85-\u0b8a\u0b8e-\u0b90\u0b92-\u0b95\u0b99-\u0b9a\u0b9c\u0b9e-\u0b9f\u0ba3-\u0ba4\u0ba8-\u0baa\u0bae-\u0bb9\u0bd0\u0be6-\u0bf2\u0c05-\u0c0c\u0c0e-\u0c10\u0c12-\u0c28\u0c2a-\u0c39\u0c3d\u0c58-\u0c5a\u0c5c-\u0c5d\u0c60-\u0c61\u0c66-\u0c6f\u0c78-\u0c7e\u0c80\u0c85-\u0c8c\u0c8e-\u0c90\u0c92-\u0ca8\u0caa-\u0cb3\u0cb5-\u0cb9\u0cbd\u0cdc-\u0cde\u0ce0-\u0ce1\u0ce6-\u0cef\u0cf1-\u0cf2\u0d04-\u0d0c\u0d0e-\u0d10\u0d12-\u0d3a\u0d3d\u0d4e\u0d54-\u0d56\u0d58-\u0d61\u0d66-\u0d78\u0d7a-\u0d7f\u0d85-\u0d96\u0d9a-\u0db1\u0db3-\u0dbb\u0dbd\u0dc0-\u0dc6\u0de6-\u0def\u0e01-\u0e30\u0e32-\u0e33\u0e40-\u0e46\u0e50-\u0e59\u0e81-\u0e82\u0e84\u0e86-\u0e8a\u0e8c-\u0ea3\u0ea5\u0ea7-\u0eb0\u0eb2-\u0eb3\u0ebd\u0ec0-\u0ec4\u0ec6\u0ed0-\u0ed9\u0edc-\u0edf\u0f00\u0f20-\u0f33\u0f40-\u0f47\u0f49-\u0f6c\u0f88-\u0f8c\u1000-\u102a\u103f-\u1049\u1050-\u1055\u105a-\u105d\u1061\u1065-\u1066\u106e-\u1070\u1075-\u1081\u108e\u1090-\u1099\u10a0-\u10c5\u10c7\u10cd\u10d0-\u10fa\u10fc-\u1248\u124a-\u124d\u1250-\u1256\u1258\u125a-\u125d\u1260-\u1288\u128a-\u128d\u1290-\u12b0\u12b2-\u12b5\u12b8-\u12be\u12c0\u12c2-\u12c5\u12c8-\u12d6\u12d8-\u1310\u1312-\u1315\u1318-\u135a\u1369-\u137c\u1380-\u138f\u13a0-\u13f5\u13f8-\u13fd\u1401-\u166c\u166f-\u167f\u1681-\u169a\u16a0-\u16ea\u16ee-\u16f8\u1700-\u1711\u171f-\u1731\u1740-\u1751\u1760-\u176c\u176e-\u1770\u1780-\u17b3\u17d7\u17dc\u17e0-\u17e9\u17f0-\u17f9\u1810-\u1819\u1820-\u1878\u1880-\u1884\u1887-\u18a8\u18aa\u18b0-\u18f5\u1900-\u191e\u1946-\u196d\u1970-\u1974\u1980-\u19ab\u19b0-\u19c9\u19d0-\u19da\u1a00-\u1a16\u1a20-\u1a54\u1a80-\u1a89\u1a90-\u1a99\u1aa7\u1b05-\u1b33\u1b45-\u1b4c\u1b50-\u1b59\u1b83-\u1ba0\u1bae-\u1be5\u1c00-\u1c23\u1c40-\u1c49\u1c4d-\u1c7d\u1c80-\u1c8a\u1c90-\u1cba\u1cbd-\u1cbf\u1ce9-\u1cec\u1cee-\u1cf3\u1cf5-\u1cf6\u1cfa\u1d00-\u1dbf\u1e00-\u1f15\u1f18-\u1f1d\u1f20-\u1f45\u1f48-\u1f4d\u1f50-\u1f57\u1f59\u1f5b\u1f5d\u1f5f-\u1f7d\u1f80-\u1fb4\u1fb6-\u1fbc\u1fbe\u1fc2-\u1fc4\u1fc6-\u1fcc\u1fd0-\u1fd3\u1fd6-\u1fdb\u1fe0-\u1fec\u1ff2-\u1ff4\u1ff6-\u1ffc\u2070-\u2071\u2074-\u2079\u207f-\u2089\u2090-\u209c\u2102\u2107\u210a-\u2113\u2115\u2119-\u211d\u2124\u2126\u2128\u212a-\u212d\u212f-\u2139\u213c-\u213f\u2145-\u2149\u214e\u2150-\u2189\u2460-\u249b\u24ea-\u24ff\u2776-\u2793\u2c00-\u2ce4\u2ceb-\u2cee\u2cf2-\u2cf3\u2cfd\u2d00-\u2d25\u2d27\u2d2d\u2d30-\u2d67\u2d6f\u2d80-\u2d96\u2da0-\u2da6\u2da8-\u2dae\u2db0-\u2db6\u2db8-\u2dbe\u2dc0-\u2dc6\u2dc8-\u2dce\u2dd0-\u2dd6\u2dd8-\u2dde\u2e2f\u3005-\u3007\u3021-\u3029\u3031-\u3035\u3038-\u303c\u3041-\u3096\u309d-\u309f\u30a1-\u30fa\u30fc-\u30ff\u3105-\u312f\u3131-\u318e\u3192-\u3195\u31a0-\u31bf\u31f0-\u31ff\u3220-\u3229\u3248-\u324f\u3251-\u325f\u3280-\u3289\u32b1-\u32bf\u3400-\u4dbf\u4e00-\ua48c\ua4d0-\ua4fd\ua500-\ua60c\ua610-\ua62b\ua640-\ua66e\ua67f-\ua69d\ua6a0-\ua6ef\ua717-\ua71f\ua722-\ua788\ua78b-\ua7dc\ua7f1-\ua801\ua803-\ua805\ua807-\ua80a\ua80c-\ua822\ua830-\ua835\ua840-\ua873\ua882-\ua8b3\ua8d0-\ua8d9\ua8f2-\ua8f7\ua8fb\ua8fd-\ua8fe\ua900-\ua925\ua930-\ua946\ua960-\ua97c\ua984-\ua9b2\ua9cf-\ua9d9\ua9e0-\ua9e4\ua9e6-\ua9fe\uaa00-\uaa28\uaa40-\uaa42\uaa44-\uaa4b\uaa50-\uaa59\uaa60-\uaa76\uaa7a\uaa7e-\uaaaf\uaab1\uaab5-\uaab6\uaab9-\uaabd\uaac0\uaac2\uaadb-\uaadd\uaae0-\uaaea\uaaf2-\uaaf4\uab01-\uab06\uab09-\uab0e\uab11-\uab16\uab20-\uab26\uab28-\uab2e\uab30-\uab5a\uab5c-\uab69\uab70-\uabe2\uabf0-\uabf9\uac00-\ud7a3\ud7b0-\ud7c6\ud7cb-\ud7fb\uf900-\ufa6d\ufa70-\ufad9\ufb00-\ufb06\ufb13-\ufb17\ufb1d\ufb1f-\ufb28\ufb2a-\ufb36\ufb38-\ufb3c\ufb3e\ufb40-\ufb41\ufb43-\ufb44\ufb46-\ufbb1\ufbd3-\ufd3d\ufd50-\ufd8f\ufd92-\ufdc7\ufdf0-\ufdfb\ufe70-\ufe74\ufe76-\ufefc\uff10-\uff19\uff21-\uff3a\uff41-\uff5a\uff66-\uffbe\uffc2-\uffc7\uffca-\uffcf\uffd2-\uffd7\uffda-\uffdc]/;
// ../../../../../../../../../tmp/marked-qt-6Vmiqy/out/ansi-escape.js
var ESC = 27;
var BEL = 7;
var BACKSLASH = 92;
function escapeLength(text, at) {
  if (text.charCodeAt(at) !== ESC)
    return 0;
  const kind = text.charCodeAt(at + 1);
  switch (kind) {
    case 91:
      return csiLength(text, at);
    case 93:
    case 95:
    case 88:
    case 94:
      return stringLength(text, at, true);
    case 80:
      return stringLength(text, at, false);
    default: {
      if (Number.isNaN(kind))
        return 0;
      let i = at + 1;
      while (i < text.length && isIntermediate(text.charCodeAt(i)))
        i++;
      const final = text.charCodeAt(i);
      return final >= 48 && final <= 126 ? i + 1 - at : 0;
    }
  }
}
function isIntermediate(code) {
  return code >= 32 && code <= 47;
}
function csiLength(text, at) {
  let i = at + 2;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code >= 48 && code <= 63)
      i++;
    else
      break;
  }
  while (i < text.length && isIntermediate(text.charCodeAt(i)))
    i++;
  const final = text.charCodeAt(i);
  return final >= 64 && final <= 126 ? i + 1 - at : 0;
}
function stringLength(text, at, bel) {
  for (let i = at + 2;i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (bel && code === BEL)
      return i + 1 - at;
    if (code !== ESC)
      continue;
    const next = text.charCodeAt(i + 1);
    if (next === BACKSLASH)
      return i + 2 - at;
    if (next === ESC && !bel) {
      i++;
      continue;
    }
    return 0;
  }
  return 0;
}

// ../../../../../../../../../tmp/marked-qt-6Vmiqy/out/marked/inline-closers.js
var PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
function escapedAt(src, index) {
  let at = index - 1;
  while (at >= 0 && src.charCodeAt(at) === 92)
    at--;
  return (index - 1 - at) % 2 === 1;
}
function canOpenDelimiter(src, index, width, marker, previous = `
`) {
  const before = index === 0 ? previous : src[index - 1];
  if (index === 0 && before === marker)
    return false;
  const after = src[index + width];
  if (after === undefined || /\s/.test(after))
    return false;
  if (marker === "_" && LETTER_OR_DIGIT.test(before) && LETTER_OR_DIGIT.test(after))
    return false;
  return true;
}
function canCloseDelimiter(src, index, marker) {
  var _a;
  const before = src[index - 1];
  const after = (_a = src[index + 1]) !== null && _a !== undefined ? _a : `
`;
  if (before === undefined || /\s/.test(before))
    return false;
  if (marker === "_" && LETTER_OR_DIGIT.test(before) && LETTER_OR_DIGIT.test(after))
    return false;
  return !PUNCTUATION.test(before) || /\s/.test(after) || PUNCTUATION.test(after);
}
var URL_AUTOLINK_SCHEME = /<(?:https?:\/\/|ftp:\/\/)/iy;
var ADDRESS_AUTOLINK = /<[^ <>@]+@[^ <>@]+>/y;
var TAG_START = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s|\/?>)/y;
var LINK_DESTINATION = /^(<[^>]*>|\S+?)(?:\s+(?:"([\s\S]*)"|'([\s\S]*)'|\(([\s\S]*)\)))?$/;
function matchDestination(inside) {
  return LINK_DESTINATION.exec(inside.trim());
}
function matchEndAt(pattern, src, at) {
  pattern.lastIndex = at;
  return pattern.test(src) ? pattern.lastIndex : -1;
}
function lowerBound(values, target) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = low + high >>> 1;
    if (values[mid] < target)
      low = mid + 1;
    else
      high = mid;
  }
  return low;
}

class ClosersByDepth {
  constructor() {
    this.__p_offsets = new Map;
  }
  add(depth, offset) {
    let offsets = this.__p_offsets.get(depth);
    if (!offsets)
      this.__p_offsets.set(depth, offsets = []);
    offsets.push(offset);
  }
  first(depth, from) {
    const offsets = this.__p_offsets.get(depth);
    if (!offsets)
      return -1;
    const at = lowerBound(offsets, from);
    return at === offsets.length ? -1 : offsets[at];
  }
}

class Spans {
  constructor() {
    this.starts = [];
    this.ends = [];
  }
  add(start, end) {
    this.starts.push(start);
    this.ends.push(end);
  }
  endAt(at) {
    const span = lowerBound(this.starts, at + 1) - 1;
    return span >= 0 && at < this.ends[span] ? this.ends[span] : -1;
  }
}

class SpaceOrAngle {
  constructor(src) {
    this.__p_space = -1;
    this.__p_angle = -1;
    this.__p_src = src;
  }
  from(from) {
    const src = this.__p_src;
    if (this.__p_space < from) {
      const at = src.indexOf(" ", from);
      this.__p_space = at === -1 ? Infinity : at;
    }
    if (this.__p_angle < from) {
      const at = src.indexOf(">", from);
      this.__p_angle = at === -1 ? Infinity : at;
    }
    return Math.min(this.__p_space, this.__p_angle);
  }
}

class BracketDepths {
  constructor(src, open, close, skipped) {
    var _a, _b, _c;
    this.__p_closers = new ClosersByDepth;
    this.__p_all = [];
    const depth = new Int32Array(src.length + 1);
    let level = 0;
    let span = 0;
    let skipFrom = (_a = skipped === null || skipped === undefined ? undefined : skipped.starts[0]) !== null && _a !== undefined ? _a : Infinity;
    for (let i = 0;i < src.length; i++) {
      if (i === skipFrom) {
        const end = skipped.ends[span];
        depth.fill(level, i, end);
        i = end - 1;
        skipFrom = (_b = skipped.starts[++span]) !== null && _b !== undefined ? _b : Infinity;
        continue;
      }
      depth[i] = level;
      const code = src.charCodeAt(i);
      if (code === 92 && PUNCTUATION.test((_c = src[i + 1]) !== null && _c !== undefined ? _c : "")) {
        depth[++i] = level;
      } else if (code === open) {
        level++;
      } else if (code === close) {
        this.__p_closers.add(level, i);
        this.__p_all.push(i);
        level--;
      }
    }
    depth[src.length] = level;
    this.__p_depth = depth;
  }
  closeAfter(start) {
    return this.__p_closers.first(this.__p_depth[start], start);
  }
  closesWithin(from, to) {
    const at = lowerBound(this.__p_all, from);
    return at < this.__p_all.length && this.__p_all[at] < to;
  }
}

class EmphasisDelimiters {
  constructor(src, marker, width, skipped) {
    this.__p_at = [];
    this.__p_depth = [];
    this.__p_closers = new ClosersByDepth;
    this.__p_src = src;
    this.__p_marker = marker;
    this.__p_width = width;
    let level = 0;
    for (let run = src.indexOf(marker);run !== -1; ) {
      const skippedTo = skipped.endAt(run);
      if (skippedTo !== -1) {
        run = src.indexOf(marker, skippedTo);
        continue;
      }
      let end = run + 1;
      while (src[end] === marker)
        end++;
      for (let at = escapedAt(src, run) ? run + width : run;at + width <= end; at += width) {
        this.__p_at.push(at);
        this.__p_depth.push(level);
        if (canCloseDelimiter(src, at, marker)) {
          this.__p_closers.add(level, at);
          level--;
        } else if (canOpenDelimiter(src, at, width, marker)) {
          level++;
        }
      }
      run = src.indexOf(marker, end);
    }
  }
  closeFor(opener, end) {
    const src = this.__p_src;
    const marker = this.__p_marker;
    const width = this.__p_width;
    const walk = opener + width;
    if (width === 2 && src[walk] === marker && src[walk + 1] === marker)
      return walk + width <= end ? walk : -1;
    const next = lowerBound(this.__p_at, walk);
    if (next === this.__p_at.length)
      return -1;
    const close = this.__p_closers.first(this.__p_depth[next], this.__p_at[next]);
    return close !== -1 && close + width <= end ? close : -1;
  }
}

class CodeRuns {
  constructor(src) {
    this.__p_starts = [];
    this.__p_ends = [];
    this.__p_byWidth = new Map;
    for (let at = src.indexOf("`");at !== -1; ) {
      let end = at + 1;
      while (src.charCodeAt(end) === 96)
        end++;
      this.__p_starts.push(at);
      this.__p_ends.push(end);
      const width = end - at;
      const starts = this.__p_byWidth.get(width);
      if (starts === undefined)
        this.__p_byWidth.set(width, [at]);
      else
        starts.push(at);
      at = src.indexOf("`", end);
    }
  }
  endOf(at) {
    return this.__p_ends[lowerBound(this.__p_starts, at + 1) - 1];
  }
  startsStringAt(at) {
    const run = lowerBound(this.__p_starts, at + 1) - 1;
    return this.__p_starts[run] === at;
  }
  closerAfter(from, width) {
    const starts = this.__p_byWidth.get(width);
    if (starts === undefined)
      return -1;
    const run = lowerBound(starts, from);
    return run < starts.length ? starts[run] : -1;
  }
}

class CloserIndexes {
  constructor(src) {
    this.__p_emphasis = new Map;
    this.__p_src = src;
    this.__p_spaceOrAngle = new SpaceOrAngle(src);
  }
  get square() {
    var _a;
    return (_a = this.__p_square) !== null && _a !== undefined ? _a : this.__p_square = new BracketDepths(this.__p_src, 91, 93, this.consumed);
  }
  get round() {
    var _a;
    return (_a = this.__p_round) !== null && _a !== undefined ? _a : this.__p_round = new BracketDepths(this.__p_src, 40, 41);
  }
  emphasis(marker, width) {
    const key = marker.repeat(width);
    let delimiters = this.__p_emphasis.get(key);
    if (!delimiters) {
      delimiters = new EmphasisDelimiters(this.__p_src, marker, width, this.consumed);
      this.__p_emphasis.set(key, delimiters);
    }
    return delimiters;
  }
  get consumed() {
    var _a;
    if (this.__p_consumed)
      return this.__p_consumed;
    const src = this.__p_src;
    const spans = new Spans;
    const runs = this.codeRuns;
    const spaceOrAngle = new SpaceOrAngle(src);
    const special = /[\x1b\\`<[\]]/g;
    let openBrackets = 0;
    for (let match = special.exec(src);match; match = special.exec(src)) {
      const at = match.index;
      let end = at + 1;
      switch (src.charCodeAt(at)) {
        case 27: {
          const len = escapeLength(src, at);
          if (len > 0) {
            end = at + len;
            spans.add(at, end);
          }
          break;
        }
        case 92:
          if (PUNCTUATION.test((_a = src[at + 1]) !== null && _a !== undefined ? _a : ""))
            end = at + 2;
          break;
        case 96: {
          const opener = runs.endOf(at);
          const close = runs.closerAfter(opener, opener - at);
          if (close === -1) {
            end = opener;
          } else {
            end = close + opener - at;
            spans.add(at, end);
          }
          break;
        }
        case 60: {
          const autolink = this.autolinkEnd(at, src.length, spaceOrAngle);
          const close = autolink === -1 ? this.htmlEnd(at, src.length) : autolink;
          if (close !== -1) {
            end = close;
            spans.add(at, end);
          }
          break;
        }
        case 91:
          openBrackets++;
          break;
        case 93: {
          if (openBrackets === 0)
            break;
          openBrackets--;
          if (src.charCodeAt(at + 1) !== 40)
            break;
          const close = this.round.closeAfter(at + 2);
          if (close !== -1 && matchDestination(src.slice(at + 2, close))) {
            end = close + 1;
            spans.add(at + 1, end);
          }
        }
      }
      special.lastIndex = end;
    }
    return this.__p_consumed = spans;
  }
  get tagEnds() {
    if (this.__p_tagEnds)
      return this.__p_tagEnds;
    const src = this.__p_src;
    const ends = new Int32Array(src.length + 1);
    ends[src.length] = -1;
    let nextDouble = -1;
    let nextSingle = -1;
    for (let at = src.length - 1;at >= 0; at--) {
      const code = src.charCodeAt(at);
      if (code === 62) {
        ends[at] = at;
      } else if (code === 34) {
        ends[at] = nextDouble === -1 ? -1 : ends[nextDouble + 1];
        nextDouble = at;
      } else if (code === 39) {
        ends[at] = nextSingle === -1 ? -1 : ends[nextSingle + 1];
        nextSingle = at;
      } else {
        ends[at] = ends[at + 1];
      }
    }
    return this.__p_tagEnds = ends;
  }
  get commentEnds() {
    if (this.__p_commentEnds)
      return this.__p_commentEnds;
    const src = this.__p_src;
    const ends = [];
    for (let at = src.indexOf("-->");at !== -1; at = src.indexOf("-->", at + 1))
      ends.push(at);
    return this.__p_commentEnds = ends;
  }
  get codeRuns() {
    var _a;
    return (_a = this.__p_codeRuns) !== null && _a !== undefined ? _a : this.__p_codeRuns = new CodeRuns(this.__p_src);
  }
  autolinkEnd(at, end, spaceOrAngle = this.__p_spaceOrAngle) {
    const src = this.__p_src;
    const scheme = matchEndAt(URL_AUTOLINK_SCHEME, src, at);
    if (scheme === -1) {
      const address = matchEndAt(ADDRESS_AUTOLINK, src, at);
      return address <= end ? address : -1;
    }
    const close = spaceOrAngle.from(scheme);
    return close > scheme && close < end && src.charCodeAt(close) === 62 ? close + 1 : -1;
  }
  htmlEnd(at, end) {
    const src = this.__p_src;
    if (src.startsWith("<!--", at)) {
      const ends = this.commentEnds;
      const close2 = ends[lowerBound(ends, at + 4)];
      return close2 === undefined || close2 + 3 > end ? -1 : close2 + 3;
    }
    const name = matchEndAt(TAG_START, src, at);
    if (name === -1 || name > end)
      return -1;
    const close = this.tagEnds[at + 1];
    return close === -1 || close >= end ? -1 : close + 1;
  }
  get escapes() {
    var _a;
    if (this.__p_escapes)
      return this.__p_escapes;
    const src = this.__p_src;
    const escapes = [];
    for (let at = src.indexOf("\\");at !== -1; at = src.indexOf("\\", at + 1)) {
      if (PUNCTUATION.test((_a = src[at + 1]) !== null && _a !== undefined ? _a : ""))
        escapes.push(at);
    }
    return this.__p_escapes = escapes;
  }
}

class InlineClosers {
  constructor(indexes, end) {
    this.__p_indexes = indexes;
    this.end = end;
  }
  nested(rest, end) {
    return new InlineClosers(this.__p_indexes, this.end - rest.length + end);
  }
  closeSquare(rest, start) {
    return this.__p_close(this.__p_indexes.square, rest, start);
  }
  closeRound(rest, start) {
    return this.__p_close(this.__p_indexes.round, rest, start);
  }
  squareCloserWithin(rest, from, to) {
    const pos = this.end - rest.length;
    return this.__p_indexes.square.closesWithin(pos + from, pos + to);
  }
  escapeWithin(rest, from, to) {
    const pos = this.end - rest.length;
    const escapes = this.__p_indexes.escapes;
    const at = lowerBound(escapes, pos + from);
    return at < escapes.length && escapes[at] + 1 < pos + to;
  }
  closeEmphasis(rest, marker, width) {
    const pos = this.end - rest.length;
    const close = this.__p_indexes.emphasis(marker, width).closeFor(pos, this.end);
    return close === -1 ? -1 : close - pos;
  }
  codeOpenerWidth(rest, resumed = false) {
    const pos = this.end - rest.length;
    const runs = this.__p_indexes.codeRuns;
    if (!resumed && !runs.startsStringAt(pos))
      return 0;
    return Math.min(runs.endOf(pos), this.end) - pos;
  }
  closeCode(rest, width) {
    const pos = this.end - rest.length;
    const close = this.__p_indexes.codeRuns.closerAfter(pos + width, width);
    return close === -1 || close + width > this.end ? -1 : close - pos;
  }
  autolinkLength(rest) {
    const pos = this.end - rest.length;
    const end = this.__p_indexes.autolinkEnd(pos, this.end);
    return end === -1 ? -1 : end - pos;
  }
  htmlLength(rest) {
    const pos = this.end - rest.length;
    const end = this.__p_indexes.htmlEnd(pos, this.end);
    return end === -1 ? -1 : end - pos;
  }
  findDelimiter(rest, delimiter, from) {
    const pos = this.end - rest.length;
    const consumed = this.__p_indexes.consumed;
    let at = rest.indexOf(delimiter, from);
    while (at !== -1) {
      const skippedTo = consumed.endAt(pos + at);
      if (skippedTo !== -1)
        at = rest.indexOf(delimiter, skippedTo - pos);
      else if (escapedAt(rest, at))
        at = rest.indexOf(delimiter, at + delimiter.length);
      else
        return at;
    }
    return -1;
  }
  __p_close(depths, rest, start) {
    const pos = this.end - rest.length;
    const close = depths.closeAfter(pos + start);
    return close === -1 || close >= this.end ? -1 : close - pos;
  }
}

// ../../../../../../../../../tmp/marked-qt-6Vmiqy/out/marked/inline-text.js
var TOKEN_START_CHAR = /[\\`<[!*_~\n]/g;
var BARE_URL_SCHEME = /https?:\/\/|ftp:\/\/|www\./gi;
var DOTTED_DOMAIN = /[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+/iy;
var UNSEARCHED = -1;
function isMailLocalChar(code) {
  return code >= 97 && code <= 122 || code >= 65 && code <= 90 || code >= 48 && code <= 57 || code === 46 || code === 95 || code === 43 || code === 45;
}
function askStartFrom(extension, startFrom, lexer, src, from) {
  const found = startFrom.call({ lexer }, src, from);
  if (found !== undefined && !(typeof found === "number" && found >= from)) {
    throw new Error(`inline extension "${extension.name}": startFrom returned ${found} for offset ${from}`);
  }
  return found !== null && found !== undefined ? found : Infinity;
}

class RootTextStops {
  constructor(src) {
    this.__p_tokenChar = UNSEARCHED;
    this.__p_scheme = UNSEARCHED;
    this.__p_schemeEnd = UNSEARCHED;
    this.__p_mail = UNSEARCHED;
    this.__p_mailAt = UNSEARCHED;
    this.__p_hardBreak = UNSEARCHED;
    this.__p_hardBreakAt = UNSEARCHED;
    this.__p_src = src;
  }
  tokenCharFrom(from) {
    if (this.__p_tokenChar < from) {
      TOKEN_START_CHAR.lastIndex = from;
      this.__p_tokenChar = TOKEN_START_CHAR.test(this.__p_src) ? TOKEN_START_CHAR.lastIndex - 1 : Infinity;
    }
    return this.__p_tokenChar;
  }
  schemeFrom(from, end) {
    if (this.__p_scheme < from) {
      BARE_URL_SCHEME.lastIndex = from;
      const match = BARE_URL_SCHEME.exec(this.__p_src);
      this.__p_scheme = match ? match.index : Infinity;
      this.__p_schemeEnd = match ? BARE_URL_SCHEME.lastIndex : Infinity;
    }
    return this.__p_schemeEnd <= end ? this.__p_scheme : Infinity;
  }
  get mailAt() {
    return this.__p_mailAt;
  }
  mailFrom(from, end) {
    if (this.__p_mail < from)
      this.__p_mail = from < this.__p_mailAt ? from : this.__p_seekMail(from);
    return this.__p_mailAt < end ? this.__p_mail : Infinity;
  }
  hardBreakFrom(from, end) {
    if (this.__p_hardBreak < from)
      this.__p_hardBreak = this.__p_seekHardBreak(from);
    return this.__p_hardBreakAt < end ? this.__p_hardBreak : Infinity;
  }
  startFrom(extension, startFrom, lexer, from) {
    var _a, _b;
    const starts = (_a = this.__p_extensionStarts) !== null && _a !== undefined ? _a : this.__p_extensionStarts = new Map;
    const cached = (_b = starts.get(extension)) !== null && _b !== undefined ? _b : UNSEARCHED;
    if (cached >= from)
      return cached;
    const start = askStartFrom(extension, startFrom, lexer, this.__p_src, from);
    starts.set(extension, start);
    return start;
  }
  __p_seekMail(from) {
    const src = this.__p_src;
    for (let at = src.indexOf("@", from + 1);at !== -1; at = src.indexOf("@", at + 1)) {
      let start = at;
      while (start > from && isMailLocalChar(src.charCodeAt(start - 1)))
        start--;
      if (start < at) {
        this.__p_mailAt = at;
        return start;
      }
    }
    return Infinity;
  }
  __p_seekHardBreak(from) {
    const src = this.__p_src;
    for (let end = src.indexOf(`
`, from + 1);end !== -1; end = src.indexOf(`
`, end + 1)) {
      let start = end;
      while (start > from && src.charCodeAt(start - 1) === 32)
        start--;
      if (end - start < 2) {
        if (src.charCodeAt(end - 1) !== 92)
          continue;
        start = end - 1;
      }
      this.__p_hardBreakAt = end;
      return start;
    }
    return Infinity;
  }
}

class TextStops {
  constructor(src, lexer, root, end = src.length) {
    this.__p_domainAt = UNSEARCHED;
    this.__p_dottedDomain = false;
    this.__p_src = src;
    this.__p_lexer = lexer;
    this.__p_root = root !== null && root !== undefined ? root : new RootTextStops(src);
    this.__p_start = end - src.length;
    this.__p_end = end;
    this.__p_isRoot = root === undefined;
  }
  nested(src, end) {
    return new TextStops(src, this.__p_lexer, this.__p_root, end);
  }
  bareUrlCanStart(pos) {
    const root = this.__p_root;
    const at = this.__p_start + pos;
    if (root.schemeFrom(at, this.__p_end) === at)
      return true;
    if (root.mailFrom(at, this.__p_end) !== at)
      return false;
    const mailAt = root.mailAt - this.__p_start;
    if (this.__p_domainAt !== mailAt) {
      this.__p_domainAt = mailAt;
      DOTTED_DOMAIN.lastIndex = mailAt + 1;
      this.__p_dottedDomain = DOTTED_DOMAIN.test(this.__p_src);
    }
    return this.__p_dottedDomain;
  }
  textLength(rest) {
    var _a;
    const root = this.__p_root;
    const end = this.__p_end;
    const pos = this.__p_src.length - rest.length;
    const at = this.__p_start + pos;
    const from = at + 1;
    let next = Math.min(end, root.tokenCharFrom(from), root.schemeFrom(from, end), root.mailFrom(from, end), root.hardBreakFrom(from, end)) - at;
    const lexer = this.__p_lexer;
    const extensions = lexer.extensions.inline;
    if (extensions.length !== 0) {
      for (const extension of extensions) {
        const hint = extension.startFrom ? this.__p_startFrom(extension, extension.startFrom, pos) - pos : (_a = extension.start) === null || _a === undefined ? undefined : _a.call({ lexer }, rest);
        if (typeof hint === "number" && hint > 0 && hint < next)
          next = hint;
      }
    }
    return Math.trunc(next);
  }
  __p_startFrom(extension, startFrom, pos) {
    var _a, _b;
    const root = this.__p_root;
    const lexer = this.__p_lexer;
    if (this.__p_isRoot)
      return root.startFrom(extension, startFrom, lexer, pos);
    const starts = (_a = this.__p_extensionStarts) !== null && _a !== undefined ? _a : this.__p_extensionStarts = new Map;
    const cached = (_b = starts.get(extension)) !== null && _b !== undefined ? _b : UNSEARCHED;
    if (cached >= pos)
      return cached;
    const candidate = root.startFrom(extension, startFrom, lexer, this.__p_start + pos) - this.__p_start;
    const start = candidate < this.__p_src.length ? askStartFrom(extension, startFrom, lexer, this.__p_src, candidate) : Infinity;
    starts.set(extension, start);
    return start;
  }
}

class TextRun {
  constructor(src) {
    this.__p_start = 0;
    this.__p_end = 0;
    this.__p_value = "";
    this.__p_src = src;
  }
  append(tokens, start, end) {
    if (end <= start)
      return;
    const previous = tokens.at(-1);
    if ((previous === null || previous === undefined ? undefined : previous.type) === "text" && previous.tokens === undefined && previous.escaped === false) {
      if (previous === this.__p_token && start === this.__p_end && previous.raw === this.__p_value && previous.text === this.__p_value) {
        this.__p_end = end;
        this.__p_value = this.__p_src.slice(this.__p_start, end);
        previous.raw = this.__p_value;
        previous.text = this.__p_value;
        return;
      }
      const raw2 = this.__p_src.slice(start, end);
      previous.raw += raw2;
      previous.text += raw2;
      return;
    }
    const raw = this.__p_src.slice(start, end);
    this.__p_token = { type: "text", raw, text: raw, escaped: false };
    this.__p_start = start;
    this.__p_end = end;
    this.__p_value = raw;
    tokens.push(this.__p_token);
  }
}

// ../../../../../../../../../tmp/marked-qt-6Vmiqy/out/marked/core.js
function isKnownToken(token) {
  switch (token.type) {
    case "blockquote":
    case "br":
    case "checkbox":
    case "code":
    case "codespan":
    case "def":
    case "del":
    case "em":
    case "escape":
    case "heading":
    case "hr":
    case "html":
    case "image":
    case "link":
    case "list":
    case "list_item":
    case "paragraph":
    case "space":
    case "strong":
    case "table":
    case "text":
      return true;
    default:
      return false;
  }
}
var DEFAULTS = {
  async: false,
  breaks: false,
  gfm: true,
  pedantic: false,
  silent: false,
  tokenizer: null,
  renderer: null,
  walkTokens: null,
  extensions: null
};
function tokenList(links = Object.create(null)) {
  const list = [];
  list.links = links;
  return list;
}
function normalizeSource(src) {
  return src.replace(/\r\n|\r/g, `
`).replace(/\t/g, "    ");
}
function unescapeMarkdown(value) {
  return value.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "$1");
}
function cleanUrl(value) {
  return unescapeMarkdown(value.trim().replace(/^<|>$/g, ""));
}
function escapeHtml(value, encode = true) {
  let out = value.replace(/&(?!(?:#\d+|#x[\da-f]+|\w+);)/gi, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  if (!encode)
    out = out.replace(/&amp;(#\d+|#x[\da-f]+|\w+);/gi, "&$1;");
  return out;
}
function findDelimiter(src, delimiter, from) {
  let at = src.indexOf(delimiter, from);
  while (at !== -1 && escapedAt(src, at))
    at = src.indexOf(delimiter, at + delimiter.length);
  return at;
}

class Tokenizer {
  constructor(options = {}) {
    this.options = options;
  }
  del(src) {
    var _a, _b;
    if (!src.startsWith("~~") || /\s/.test((_a = src[2]) !== null && _a !== undefined ? _a : ""))
      return;
    const end = findDelimiter(src, "~~", 2);
    if (end < 2 || /\s/.test((_b = src[end - 1]) !== null && _b !== undefined ? _b : ""))
      return;
    const text = src.slice(2, end);
    return { type: "del", raw: src.slice(0, end + 2), text, tokens: this.lexer.inlineTokens(text) };
  }
}
var offered;
function openInlineSource(src, lexer, output) {
  const offer = offered;
  offered = undefined;
  const shared = (offer === null || offer === undefined ? undefined : offer.lexer) === lexer && offer.nested.src === src ? offer : undefined;
  const closers = shared ? shared.nested.closers : new InlineClosers(new CloserIndexes(src), src.length);
  return {
    src,
    lexer,
    output,
    closers,
    stops: shared ? shared.outer.stops.nested(src, closers.end) : new TextStops(src, lexer),
    textRun: new TextRun(src),
    context: shared ? shared.outer.context : { lexer, source: src, end: src.length },
    rest: src
  };
}
function hasDefinitions(links) {
  if (Object.getPrototypeOf(links) !== null)
    return true;
  for (const _label in links)
    return true;
  return false;
}
function matchLink(src, lexer, closers) {
  var _a, _b, _c, _d, _e;
  const image = src.startsWith("![");
  if (!(image || src.startsWith("[")))
    return;
  const labelStart = image ? 2 : 1;
  const labelEnd = closers.closeSquare(src, labelStart);
  if (labelEnd === -1)
    return;
  const label = src.slice(labelStart, labelEnd);
  if (src[labelEnd + 1] === "(") {
    const destinationEnd = closers.closeRound(src, labelEnd + 2);
    if (destinationEnd === -1)
      return;
    const titleMatch = matchDestination(src.slice(labelEnd + 2, destinationEnd));
    if (!titleMatch)
      return;
    const href = cleanUrl(titleMatch[1]);
    const title = (_c = (_b = (_a = titleMatch[2]) !== null && _a !== undefined ? _a : titleMatch[3]) !== null && _b !== undefined ? _b : titleMatch[4]) !== null && _c !== undefined ? _c : null;
    const raw2 = src.slice(0, destinationEnd + 1);
    return {
      token: image ? {
        type: "image",
        raw: raw2,
        href,
        title,
        text: closers.escapeWithin(src, labelStart, labelEnd) ? unescapeMarkdown(label) : label,
        tokens: []
      } : { type: "link", raw: raw2, href, title, text: label, tokens: [] },
      src: label,
      closers: closers.nested(src, labelEnd)
    };
  }
  let rawEnd = labelEnd + 1;
  let refStart = labelStart;
  let refEnd = labelEnd;
  if (src[rawEnd] === "[") {
    const end = closers.closeSquare(src, rawEnd + 1);
    if (end === -1)
      return;
    if (end > rawEnd + 1) {
      refStart = rawEnd + 1;
      refEnd = end;
    }
    rawEnd = end + 1;
  }
  const links = lexer.tokens.links;
  if (!hasDefinitions(links) || closers.squareCloserWithin(src, refStart, refEnd))
    return;
  const def = links[src.slice(refStart, refEnd).replace(/\s+/g, " ").toLowerCase()];
  if (!def)
    return;
  const raw = src.slice(0, rawEnd);
  return {
    token: image ? {
      type: "image",
      raw,
      href: def.href,
      title: (_d = def.title) !== null && _d !== undefined ? _d : null,
      text: closers.escapeWithin(src, labelStart, labelEnd) ? unescapeMarkdown(label) : label,
      tokens: []
    } : { type: "link", raw, href: def.href, title: (_e = def.title) !== null && _e !== undefined ? _e : null, text: label, tokens: [] },
    src: label,
    closers: closers.nested(src, labelEnd)
  };
}
function matchEmphasis(rest, output, closers) {
  var _a;
  var _b;
  const marker = rest[0];
  const previous = (_b = (_a = output.at(-1)) === null || _a === undefined ? undefined : _a.raw.at(-1)) !== null && _b !== undefined ? _b : `
`;
  if (marker !== "*" && marker !== "_")
    return;
  if (rest.startsWith(marker.repeat(3)) && canOpenDelimiter(rest, 0, 3, marker, previous)) {
    const end2 = closers.findDelimiter(rest, marker.repeat(3), 3);
    if (end2 !== -1 && canCloseDelimiter(rest, end2, marker)) {
      const text2 = rest.slice(1, end2 + 2);
      return {
        token: { type: "em", raw: rest.slice(0, end2 + 3), text: text2, tokens: [] },
        src: text2,
        closers: closers.nested(rest, end2 + 2)
      };
    }
  }
  const width = rest[1] === marker ? 2 : 1;
  if (!canOpenDelimiter(rest, 0, width, marker, previous))
    return;
  const end = closers.closeEmphasis(rest, marker, width);
  if (end === -1)
    return;
  const raw = rest.slice(0, end + width);
  const text = rest.slice(width, end);
  return {
    token: width === 2 ? { type: "strong", raw, text, tokens: [] } : { type: "em", raw, text, tokens: [] },
    src: text,
    closers: closers.nested(rest, end)
  };
}
function trimBareUrl(candidate) {
  let depth = 0;
  let end = candidate.length;
  for (let i = 0;i < end; i++) {
    const char = candidate[i];
    if (char === "(")
      depth++;
    else if (char === ")" && depth > 0)
      depth--;
    else if (char === ")" && i + 1 < end && candidate.charCodeAt(i + 1) > 127)
      end = i;
  }
  candidate = candidate.slice(0, end);
  end = candidate.length;
  while (end > 0 && ".,:;!?".includes(candidate[end - 1]))
    end--;
  let out = candidate.slice(0, end);
  let opens = 0;
  let closes = 0;
  for (const char of out) {
    if (char === "(")
      opens++;
    else if (char === ")")
      closes++;
  }
  while (closes > opens && out.endsWith(")")) {
    out = out.slice(0, -1);
    closes--;
  }
  return out;
}
function inlineTokens(src, lexer, output) {
  const lex = openInlineSource(src, lexer, output);
  for (let nested = lexToNested(lex);nested; nested = lexToNested(lex)) {
    offered = { lexer, nested, outer: lex };
    nested.token.tokens = lexer.inlineTokens(nested.src);
    offered = undefined;
    output.push(nested.token);
  }
  return output;
}
function lexToNested(lex) {
  var _a;
  const { src, lexer, output, closers, stops, textRun, context } = lex;
  context.end = closers.end;
  let rest = lex.rest;
  let resumed = false;
  const consumeToken = (token) => {
    output.push(token);
    rest = rest.slice(token.raw.length);
    resumed = true;
  };
  while (rest !== "") {
    const resumedHere = resumed;
    resumed = false;
    let custom;
    for (const extension of lexer.extensions.inline) {
      custom = extension.tokenizer.call(context, rest, output);
      if (custom === null || custom === undefined ? undefined : custom.raw)
        break;
    }
    if (custom === null || custom === undefined ? undefined : custom.raw) {
      consumeToken(custom);
      continue;
    }
    const escaped = /^\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/.exec(rest);
    if (escaped) {
      consumeToken({ type: "escape", raw: escaped[0], text: escaped[1] });
      continue;
    }
    const br = lexer.options.breaks ? /^(?: {2,}|\\)?\n/.exec(rest) : /^(?: {2,}|\\)\n/.exec(rest);
    if (br) {
      consumeToken({ type: "br", raw: br[0] });
      continue;
    }
    if (rest[0] === "`") {
      const width = closers.codeOpenerWidth(rest, resumedHere);
      const end = closers.closeCode(rest, width);
      if (end !== -1) {
        const raw = rest.slice(0, end + width);
        let text = rest.slice(width, end).replace(/\n/g, " ");
        if (/^ .* $/.test(text) && text.trim() !== "")
          text = text.slice(1, -1);
        consumeToken({ type: "codespan", raw, text });
        continue;
      }
    }
    if (rest.startsWith("<")) {
      const autolink = closers.autolinkLength(rest);
      if (autolink !== -1) {
        const raw = rest.slice(0, autolink);
        const text = raw.slice(1, -1);
        const href = text.includes("@") && !/^[a-z][a-z+.-]*:\/\//i.test(text) ? `mailto:${text}` : text;
        consumeToken({ type: "link", raw, text, href, tokens: [{ type: "text", raw: text, text }] });
        continue;
      }
      const html = closers.htmlLength(rest);
      if (html !== -1) {
        const raw = rest.slice(0, html);
        consumeToken({ type: "html", raw, inLink: false, inRawBlock: false, block: false, text: raw });
        continue;
      }
    }
    const nested = (_a = matchLink(rest, lexer, closers)) !== null && _a !== undefined ? _a : matchEmphasis(rest, output, closers);
    if (nested) {
      lex.rest = rest.slice(nested.token.raw.length);
      return nested;
    }
    if (rest.startsWith("~~")) {
      let del;
      const override = lexer.tokenizerOverrides.del;
      if (override)
        del = override.call(lexer.tokenizer, rest, rest);
      if (del === false || !override)
        del = lexer.tokenizer.del(rest);
      if (del) {
        consumeToken(del);
        continue;
      }
    }
    const pos = src.length - rest.length;
    let url;
    const urlOverride = lexer.tokenizerOverrides.url;
    if (urlOverride)
      url = urlOverride.call(lexer.tokenizer, rest);
    if (!urlOverride || url === false) {
      const match = stops.bareUrlCanStart(pos) ? /^(?:(?:https?:\/\/|ftp:\/\/|www\.)[^\s<]+|[A-Za-z0-9._+-]+@[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+)/i.exec(rest) : null;
      if (match) {
        const text = trimBareUrl(match[0]);
        const href = text.includes("@") && !text.includes("://") ? `mailto:${text}` : text.startsWith("www.") ? `http://${text}` : text;
        url = { type: "link", raw: text, text, href, tokens: [{ type: "text", raw: text, text }] };
      }
    }
    if (url) {
      consumeToken(url);
      continue;
    }
    const next = stops.textLength(rest);
    textRun.append(output, pos, pos + next);
    rest = rest.slice(next);
  }
  lex.rest = rest;
  return;
}
function splitTableRow(line) {
  let value = line.trim();
  if (value.startsWith("|"))
    value = value.slice(1);
  if (value.endsWith("|") && !value.endsWith("\\|"))
    value = value.slice(0, -1);
  const cells = [];
  let cell = "";
  for (let i = 0;i < value.length; i++) {
    const char = value[i];
    if (char === "|" && value[i - 1] !== "\\") {
      cells.push(cell.trim());
      cell = "";
    } else
      cell += char;
  }
  cells.push(cell.trim());
  return cells.map((entry) => entry.replace(/\\\|/g, "|"));
}
function isFence(line) {
  const match = /^ {0,3}(`{3,}|~{3,})([^\n]*?)(?:\n|$)$/.exec(line);
  return match && match[1].startsWith("`") && match[2].includes("`") ? null : match;
}
function isHeading(line) {
  return /^ {0,3}#{1,6}(?:\s|$)/.test(line);
}
function isHr(line) {
  return /^ {0,3}((?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})(?:\n|$)$/.test(line);
}
function isList(line) {
  return /^( {0,3})((?:[*+-])|(?:\d{1,9}[.)]))(?:[ \t]+|(?=\n|$))(.*?)(?:\n|$)$/.exec(line);
}
function isBlockquote(line) {
  return /^ {0,3}>/.test(line);
}
function isDefinition(line) {
  return /^ {0,3}\[[^\]]+\]:/.test(line);
}
function isHtmlStart(line) {
  return /^ {0,3}(?:<!--|<(?:script|pre|style|textarea|address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\s|\/?>))/i.test(line);
}
function leadingSpacesUpTo4(line) {
  let n = 0;
  while (n < 4 && line.charCodeAt(n) === 32)
    n++;
  return n;
}
function isBlankNewline(line) {
  const len = line.length;
  if (len === 0 || line.charCodeAt(len - 1) !== 10)
    return false;
  if (len === 1)
    return true;
  for (let i = 0;i < len - 1; i++) {
    const c = line.charCodeAt(i);
    if (c === 32 || c === 9)
      continue;
    if (c >= 33 && c <= 126)
      return false;
    return /^\s*\n$/.test(line);
  }
  return true;
}
function isBlankLine(line) {
  for (let i = 0;i < line.length; i++) {
    const c = line.charCodeAt(i);
    if (c === 32 || c === 9 || c === 10 || c === 13)
      continue;
    if (c >= 33 && c <= 126)
      return false;
    return line.trim() === "";
  }
  return true;
}
function isSetextUnderline(line) {
  const indent = leadingSpacesUpTo4(line);
  if (indent >= 4)
    return false;
  const ch = line.charCodeAt(indent);
  return (ch === 61 || ch === 45) && /^ {0,3}(?:=+|-+)[ \t]*(?:\n|$)$/.test(line);
}
function extensionStartsAt(lexer, line) {
  var _a;
  for (const extension of lexer.extensions.block) {
    if (((_a = extension.start) === null || _a === undefined ? undefined : _a.call({ lexer }, line)) === 0)
      return true;
  }
  return false;
}
function isBlockStart(lines, index, lexer) {
  var _a;
  const line = (_a = lines[index]) !== null && _a !== undefined ? _a : "";
  if (line === `
` || line.charCodeAt(0) === 10 && /^\n+$/.test(line))
    return true;
  const indent = leadingSpacesUpTo4(line);
  if (indent === 4) {
    if (/^ {4}\S/.test(line))
      return true;
  } else {
    const ch = line.charCodeAt(indent);
    if (ch === 96 || ch === 126) {
      if (isFence(line))
        return true;
    } else if (ch === 35) {
      if (isHeading(line))
        return true;
    } else if (ch === 62) {
      if (isBlockquote(line))
        return true;
    } else if (ch === 60) {
      if (isHtmlStart(line))
        return true;
    } else if (ch === 91) {
      if (isDefinition(line))
        return true;
    } else if (ch === 42 || ch === 45) {
      if (isHr(line) || isList(line))
        return true;
    } else if (ch === 95) {
      if (isHr(line))
        return true;
    } else if (ch === 43 || ch >= 48 && ch <= 57) {
      if (isList(line))
        return true;
    }
  }
  if (index + 1 < lines.length) {
    const next = lines[index + 1];
    if (isSetextUnderline(next))
      return true;
    if (line.includes("|") && next.includes("-") && splitTableRow(next).every((c) => /^:?-{1,}:?$/.test(c)))
      return true;
  }
  return lexer.extensions.block.length > 0 && extensionStartsAt(lexer, line);
}
function scanBlockquote(lines, index, lexer) {
  let raw = "";
  let text = "";
  let i = index;
  while (i < lines.length) {
    const next = lines[i];
    if (isBlockquote(next)) {
      raw += next;
      text += next.replace(/^ {0,3}>[ \t]?/, "");
      i++;
      continue;
    }
    if (!isBlankNewline(next) && !isBlockStart(lines, i, lexer)) {
      raw += next;
      text += next;
      i++;
      continue;
    }
    break;
  }
  return { raw, text: stripFinalNewline(text), end: i };
}
function lineArray(src) {
  const len = src.length;
  if (len === 0)
    return [];
  const lines = [];
  let start = 0;
  while (start < len) {
    const nl = src.indexOf(`
`, start);
    if (nl === -1) {
      lines.push(src.slice(start));
      break;
    }
    lines.push(src.slice(start, nl + 1));
    start = nl + 1;
  }
  return lines;
}
function stripFinalNewline(value) {
  return value.endsWith(`
`) ? value.slice(0, -1) : value;
}
function makeTable(lines, index, lexer) {
  if (index + 1 >= lines.length)
    return;
  const headerLine = lines[index];
  const delimiterLine = lines[index + 1];
  if (!headerLine.includes("|") || !delimiterLine.includes("-"))
    return;
  const headerValues = splitTableRow(stripFinalNewline(headerLine));
  const delimiterValues = splitTableRow(stripFinalNewline(delimiterLine));
  if (headerValues.length !== delimiterValues.length || !delimiterValues.every((c) => /^:?-{1,}:?$/.test(c)))
    return;
  const align = delimiterValues.map((cell2) => cell2.startsWith(":") && cell2.endsWith(":") ? "center" : cell2.startsWith(":") ? "left" : cell2.endsWith(":") ? "right" : null);
  let count = 2;
  const body = [];
  while (index + count < lines.length && !isBlankLine(lines[index + count])) {
    const cells = splitTableRow(stripFinalNewline(lines[index + count]));
    if (cells.length === 1 && !lines[index + count].includes("|"))
      break;
    while (cells.length < headerValues.length)
      cells.push("");
    body.push(cells.slice(0, headerValues.length));
    count++;
  }
  const cell = (text, column, header) => {
    const tokens = [];
    lexer.inline(text, tokens);
    return { text, tokens, header, align: align[column] };
  };
  return {
    token: {
      type: "table",
      raw: lines.slice(index, index + count).join(""),
      header: headerValues.map((text, column) => cell(text, column, true)),
      align,
      rows: body.map((row) => row.map((text, column) => cell(text, column, false)))
    },
    count
  };
}
function parseList(lines, index, lexer) {
  var _a;
  const first = isList(lines[index]);
  if (!first)
    return;
  const ordered = /^\d/.test(first[2]);
  const delimiter = ordered ? first[2].at(-1) : first[2];
  const start = ordered ? Number.parseInt(first[2], 10) : "";
  const rawItems = [];
  let cursor = index;
  while (cursor < lines.length) {
    const match = isList(lines[cursor]);
    if (!match || /^\d/.test(match[2]) !== ordered || (ordered ? match[2].at(-1) !== delimiter : match[2] !== delimiter))
      break;
    const itemStart = cursor;
    const markerWidth = match[1].length + match[2].length + 1;
    let text = (_a = match[3]) !== null && _a !== undefined ? _a : "";
    if (lines[cursor].endsWith(`
`))
      text += `
`;
    cursor++;
    while (cursor < lines.length) {
      const next = lines[cursor];
      const indent = /^ */.exec(next)[0].length;
      if (!/^\s*\n?$/.test(next) && indent <= first[1].length && isBlockStart(lines, cursor, lexer))
        break;
      if (!/^\s/.test(next) && !/^\n$/.test(next))
        break;
      if (/^\s*\n$/.test(next)) {
        let lookahead = cursor + 1;
        while (lookahead < lines.length && /^\s*\n$/.test(lines[lookahead]))
          lookahead++;
        if (lookahead >= lines.length)
          break;
        const following = lines[lookahead];
        const followingIndent = /^ */.exec(following)[0].length;
        if (followingIndent <= first[1].length) {
          const followingList = isList(following);
          const compatible = followingList !== null && /^\d/.test(followingList[2]) === ordered && (ordered ? followingList[2].at(-1) === delimiter : followingList[2] === delimiter);
          if (!compatible)
            break;
        }
        text += next;
      } else {
        const remove = Math.min(indent, markerWidth);
        text += next.slice(remove);
      }
      cursor++;
      if (/\n\s*\n$/.test(text) && cursor < lines.length && !/^\s/.test(lines[cursor]))
        break;
    }
    let raw2 = lines.slice(itemStart, cursor).join("");
    if (cursor === lines.length || cursor < lines.length && /^\s*\n$/.test(lines[cursor]))
      raw2 = stripFinalNewline(raw2);
    let taskRaw;
    let checked;
    const task = /^\[([ xX])\][ \t]+/.exec(text);
    if (task) {
      taskRaw = task[0];
      checked = task[1].toLowerCase() === "x";
      text = text.slice(task[0].length);
    }
    rawItems.push({ raw: raw2, text: stripFinalNewline(text), taskRaw, checked });
  }
  if (rawItems.length === 0)
    return;
  const raw = lines.slice(index, cursor).join("");
  const loose = rawItems.some((item) => /\n\s*\n/.test(item.raw)) || /\n\s*\n/.test(raw);
  const items = rawItems.map((item) => {
    let tokens = lexer.blockTokens(item.text, []);
    if (!loose)
      tokens = tokens.map((token) => token.type === "paragraph" ? { type: "text", raw: token.raw, text: token.text, tokens: token.tokens } : token);
    if (item.taskRaw !== undefined)
      tokens.unshift({ type: "checkbox", raw: item.taskRaw, checked: item.checked === true });
    const listItem = {
      type: "list_item",
      raw: item.raw,
      task: item.taskRaw !== undefined,
      loose,
      text: item.text,
      tokens
    };
    if (item.checked !== undefined)
      listItem.checked = item.checked;
    return listItem;
  });
  return { token: { type: "list", raw, ordered, start, loose, items }, count: cursor - index };
}
function blockTokens(src, lexer, output) {
  var _a, _b;
  var _c, _d, _e, _f;
  const lines = lineArray(src);
  const blockExtensions = lexer.extensions.block;
  const context = { lexer, source: src, end: src.length };
  const lheadingOverride = lexer.tokenizerOverrides.lheading;
  let lineStarts;
  if (blockExtensions.length > 0 || lheadingOverride) {
    lineStarts = [];
    let offset = 0;
    for (let index = 0;index < lines.length; index++) {
      lineStarts.push(offset);
      offset += lines[index].length;
    }
  }
  let i = 0;
  while (i < lines.length) {
    let custom;
    if (blockExtensions.length > 0) {
      const remaining = src.slice(lineStarts[i]);
      for (const extension of blockExtensions) {
        custom = extension.tokenizer.call(context, remaining, output);
        if (custom === null || custom === undefined ? undefined : custom.raw)
          break;
      }
    }
    if (custom === null || custom === undefined ? undefined : custom.raw) {
      output.push(custom);
      let consumed = custom.raw.length;
      while (i < lines.length && consumed > 0) {
        consumed -= lines[i].length;
        i++;
      }
      continue;
    }
    const line = lines[i];
    if (isBlankNewline(line)) {
      let raw2 = "";
      while (i < lines.length && isBlankNewline(lines[i]))
        raw2 += lines[i++];
      if (output.length > 0) {
        const previous = output.at(-1);
        if (previous.raw.endsWith(`
`))
          previous.raw = previous.raw.slice(0, -1);
        raw2 = `
${raw2}`;
      }
      if (raw2.length > 1)
        output.push({ type: "space", raw: raw2 });
      continue;
    }
    const indent = leadingSpacesUpTo4(line);
    if (indent === 4) {
      let raw2 = "";
      let text2 = "";
      while (i < lines.length && leadingSpacesUpTo4(lines[i]) === 4) {
        raw2 += lines[i];
        text2 += lines[i].slice(4);
        i++;
        if (i < lines.length && isBlankNewline(lines[i]) && i + 1 < lines.length && leadingSpacesUpTo4(lines[i + 1]) === 4) {
          raw2 += lines[i];
          text2 += lines[i];
          i++;
        }
      }
      if (i < lines.length && isBlankNewline(lines[i])) {
        raw2 = stripFinalNewline(raw2);
        text2 = stripFinalNewline(text2);
      }
      output.push({ type: "code", raw: raw2, codeBlockStyle: "indented", text: text2.replace(/\n+$/, `
`) });
      continue;
    }
    const ch = line.charCodeAt(indent);
    if (ch === 96 || ch === 126) {
      const fence = isFence(line);
      if (fence) {
        const marker = fence[1];
        let raw2 = line;
        let text2 = "";
        i++;
        const closer = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}[ \\t]*(?:\\n|$)$`);
        while (i < lines.length) {
          const next = lines[i++];
          if (closer.test(next)) {
            raw2 += next;
            break;
          }
          raw2 += next;
          text2 += next;
        }
        text2 = stripFinalNewline(text2);
        const rawToken = i < lines.length && isBlankNewline(lines[i]) ? stripFinalNewline(raw2) : raw2;
        output.push({ type: "code", raw: rawToken, lang: fence[2].trim(), text: text2 });
        continue;
      }
    } else if (ch === 35) {
      const heading = /^ {0,3}(#{1,6})(?:[ \t]+|$)(.*?)(?:\n|$)$/.exec(line);
      if (heading) {
        const text2 = heading[2].replace(/[ \t]+#+[ \t]*$/, "").trim();
        const raw2 = i + 1 < lines.length && isBlankNewline(lines[i + 1]) ? stripFinalNewline(line) : line;
        const tokens2 = [];
        lexer.inline(text2, tokens2);
        output.push({ type: "heading", raw: raw2, depth: heading[1].length, text: text2, tokens: tokens2 });
        i++;
        continue;
      }
    } else if (ch === 42 || ch === 45 || ch === 95) {
      if (isHr(line)) {
        output.push({ type: "hr", raw: line });
        i++;
        continue;
      }
    } else if (ch === 62) {
      const quote = scanBlockquote(lines, i, lexer);
      i = quote.end;
      output.push({
        type: "blockquote",
        raw: quote.raw,
        tokens: lexer.blockTokens(quote.text, []),
        text: quote.text
      });
      continue;
    } else if (ch === 60) {
      if (isHtmlStart(line)) {
        let raw2 = line;
        const tag = (_b = (_a = /^ {0,3}<([A-Za-z][\w-]*)/.exec(line)) === null || _a === undefined ? undefined : _a[1]) === null || _b === undefined ? undefined : _b.toLowerCase();
        i++;
        if (line.trimStart().startsWith("<!--")) {
          while (!raw2.includes("-->") && i < lines.length)
            raw2 += lines[i++];
        } else if (tag) {
          const closeTag = new RegExp(`</${tag}>`, "i");
          if (!closeTag.test(raw2)) {
            while (i < lines.length) {
              const next = lines[i++];
              raw2 += next;
              if (closeTag.test(next))
                break;
            }
          }
        }
        const value = i < lines.length && isBlankNewline(lines[i]) ? stripFinalNewline(raw2) : raw2;
        output.push({
          type: "html",
          block: true,
          raw: value,
          pre: tag === "pre" || tag === "script" || tag === "style",
          text: value
        });
        continue;
      }
    } else if (ch === 91) {
      const def = /^ {0,3}\[([^\]]+)\]:[ \t]*(?:<([^>]+)>|(\S+))(?:[ \t]+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\)))?[ \t]*(?:\n|$)$/.exec(line);
      if (def) {
        const tag = def[1].replace(/\s+/g, " ").toLowerCase();
        const href = cleanUrl((_d = (_c = def[2]) !== null && _c !== undefined ? _c : def[3]) !== null && _d !== undefined ? _d : "");
        const title = (_f = (_e = def[4]) !== null && _e !== undefined ? _e : def[5]) !== null && _f !== undefined ? _f : def[6];
        lexer.tokens.links[tag] = { href, title: title !== null && title !== undefined ? title : null };
        const token = { type: "def", tag, raw: line, href };
        if (title !== undefined)
          token.title = title;
        output.push(token);
        i++;
        continue;
      }
    }
    if (ch === 42 || ch === 43 || ch === 45 || ch >= 48 && ch <= 57) {
      const list = parseList(lines, i, lexer);
      if (list) {
        output.push(list.token);
        i += list.count;
        continue;
      }
    }
    const table = makeTable(lines, i, lexer);
    if (table) {
      output.push(table.token);
      i += table.count;
      continue;
    }
    if (i + 1 < lines.length && isSetextUnderline(lines[i + 1])) {
      let fallback;
      if (lheadingOverride)
        fallback = lheadingOverride.call(lexer.tokenizer, src.slice(lineStarts[i]));
      if (!lheadingOverride || fallback === false) {
        const raw2 = line + lines[i + 1];
        const text2 = stripFinalNewline(line);
        const tokens2 = [];
        lexer.inline(text2, tokens2);
        output.push({ type: "heading", raw: raw2, depth: lines[i + 1].trimStart()[0] === "=" ? 1 : 2, text: text2, tokens: tokens2 });
        i += 2;
        continue;
      }
      if (fallback) {
        output.push(fallback);
        i += Math.max(1, lineArray(fallback.raw).length);
        continue;
      }
    }
    let raw = line;
    i++;
    let prevBlankish = false;
    while (i < lines.length) {
      const next = lines[i];
      const blank = isBlankLine(next);
      const indented = !blank && leadingSpacesUpTo4(next) === 4;
      if (indented ? prevBlankish : isBlockStart(lines, i, lexer))
        break;
      prevBlankish = blank;
      raw += next;
      i++;
    }
    const text = stripFinalNewline(raw);
    const tokens = [];
    lexer.inline(text, tokens);
    output.push({ type: "paragraph", raw, text, tokens });
  }
  return output;
}
var BLOCK_RULES = {
  normal: {
    blockquote: /^ {0,3}>/,
    code: /^ {4}/,
    def: /^ {0,3}\[/,
    fences: /^ {0,3}(?:```|~~~)/,
    heading: /^ {0,3}#/,
    hr: /^ {0,3}(?:\*|_|-)/,
    html: /^ {0,3}</,
    lheading: /^/,
    list: /^ {0,3}(?:[*+-]|\d+[.)])/,
    newline: /^\n+/,
    paragraph: /^/,
    table: /^/,
    text: /^[^\n]+/
  },
  gfm: {},
  pedantic: {}
};
BLOCK_RULES.gfm = Object.assign({}, BLOCK_RULES.normal);
BLOCK_RULES.pedantic = Object.assign({}, BLOCK_RULES.normal);
var INLINE_RULES = {
  normal: {
    _backpedal: /^/,
    anyPunctuation: PUNCTUATION,
    autolink: /^</,
    blockSkip: /^/,
    br: /^(?: {2,}|\\)\n/,
    code: /^`+/,
    del: /^~~/,
    delLDelim: /^~~/,
    delRDelim: /^~~/,
    emStrongLDelim: /^[*_]/,
    emStrongRDelimAst: /\*/,
    emStrongRDelimUnd: /_/,
    escape: /^\\/,
    link: /^!?\[/,
    nolink: /^\[/,
    punctuation: PUNCTUATION,
    reflink: /^\[/,
    reflinkSearch: /\[/,
    tag: /^</,
    text: /^[\s\S]/,
    url: /^(?:https?:|ftp:|www\.)/
  },
  gfm: {},
  breaks: {},
  pedantic: {}
};
INLINE_RULES.gfm = Object.assign({}, INLINE_RULES.normal);
INLINE_RULES.breaks = Object.assign({}, INLINE_RULES.normal);
INLINE_RULES.pedantic = Object.assign({}, INLINE_RULES.normal);

class Lexer {
  constructor(options = {}) {
    var _a, _b, _c;
    this.state = { inLink: false, inRawBlock: false, top: true };
    this.inlineQueue = [];
    this.options = Object.assign(Object.assign({}, DEFAULTS), options);
    this.tokens = tokenList();
    this.extensions = (_a = options.extensions) !== null && _a !== undefined ? _a : { block: [], inline: [], renderers: {}, childTokens: {} };
    this.tokenizer = options.tokenizer instanceof Tokenizer ? options.tokenizer : new Tokenizer(this.options);
    this.tokenizer.lexer = this;
    this.tokenizerOverrides = (_b = options.tokenizerOverrides) !== null && _b !== undefined ? _b : options.tokenizer instanceof Tokenizer ? {} : (_c = options.tokenizer) !== null && _c !== undefined ? _c : {};
  }
  static get rules() {
    return { block: BLOCK_RULES, inline: INLINE_RULES };
  }
  static lex(src, options = {}) {
    return new Lexer(options).lex(src);
  }
  static lexInline(src, options = {}) {
    return new Lexer(options).inlineTokens(src);
  }
  lex(src) {
    this.tokens = tokenList();
    this.inlineQueue = [];
    this.blockTokens(normalizeSource(src), this.tokens);
    for (const queued of this.inlineQueue)
      this.inlineTokens(queued.src, queued.tokens);
    this.inlineQueue = [];
    return this.tokens;
  }
  blockTokens(src, tokens = this.tokens) {
    return blockTokens(src, this, tokens);
  }
  inline(src, tokens = []) {
    this.inlineQueue.push({ src, tokens });
    return tokens;
  }
  inlineTokens(src, tokens = []) {
    return inlineTokens(src, this, tokens);
  }
}

class Renderer {
  constructor(options = {}, overrides = {}) {
    this.options = options;
    this.overrides = overrides;
  }
  space(_token) {
    return "";
  }
  code({ text, lang, escaped }) {
    var _a;
    var _b;
    const code = escaped ? text : escapeHtml(text);
    const language = (_b = (_a = (lang !== null && lang !== undefined ? lang : "").match(/^\S*/)) === null || _a === undefined ? undefined : _a[0]) !== null && _b !== undefined ? _b : "";
    return `<pre><code${language ? ` class="language-${escapeHtml(language)}"` : ""}>${code}${text.endsWith(`
`) ? "" : `
`}</code></pre>
`;
  }
  blockquote({ tokens }) {
    return `<blockquote>
${this.parser.parse(tokens)}</blockquote>
`;
  }
  html({ text }) {
    return text;
  }
  def(_token) {
    return "";
  }
  heading({ tokens, depth }) {
    return `<h${depth}>${this.parser.parseInline(tokens)}</h${depth}>
`;
  }
  hr(_token) {
    return `<hr>
`;
  }
  list(token) {
    const tag = token.ordered ? "ol" : "ul";
    const start = token.ordered && token.start !== 1 ? ` start="${token.start}"` : "";
    return `<${tag}${start}>
${token.items.map((item) => this.parser.renderListItem(item)).join("")}</${tag}>
`;
  }
  listitem(item) {
    return `<li>${this.parser.parse(item.tokens)}</li>
`;
  }
  checkbox({ checked }) {
    return `<input${checked ? ' checked=""' : ""} disabled="" type="checkbox">`;
  }
  paragraph({ tokens }) {
    return `<p>${this.parser.parseInline(tokens)}</p>
`;
  }
  table(token) {
    const row = (cells) => `<tr>
${cells.map((cell) => this.tablecell(cell)).join("")}</tr>
`;
    return `<table>
<thead>
${row(token.header)}</thead>
${token.rows.length ? `<tbody>${token.rows.map(row).join("")}</tbody>` : ""}</table>
`;
  }
  tablerow(text) {
    return `<tr>
${text}</tr>
`;
  }
  tablecell(token) {
    const tag = token.header ? "th" : "td";
    return `<${tag}${token.align ? ` align="${token.align}"` : ""}>${this.parser.parseInline(token.tokens)}</${tag}>
`;
  }
  strong({ tokens }) {
    return `<strong>${this.parser.parseInline(tokens)}</strong>`;
  }
  em({ tokens }) {
    return `<em>${this.parser.parseInline(tokens)}</em>`;
  }
  codespan({ text }) {
    return `<code>${escapeHtml(text)}</code>`;
  }
  br(_token) {
    return "<br>";
  }
  del({ tokens }) {
    return `<del>${this.parser.parseInline(tokens)}</del>`;
  }
  link({ href, title, tokens }) {
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
    return `<a href="${escapeHtml(encodeURI(href))}"${titleAttr}>${this.parser.parseInline(tokens)}</a>`;
  }
  image({ href, title, text }) {
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
    return `<img src="${escapeHtml(encodeURI(href))}" alt="${escapeHtml(text)}"${titleAttr}>`;
  }
  text({ text }) {
    return escapeHtml(text, false);
  }
}

class Parser {
  constructor(options = {}) {
    var _a;
    this.options = options;
    this.extensions = (_a = options.extensions) !== null && _a !== undefined ? _a : { block: [], inline: [], renderers: {}, childTokens: {} };
    const rendererOption = options.renderer;
    this.renderer = rendererOption instanceof Renderer ? rendererOption : new Renderer(options, rendererOption !== null && rendererOption !== undefined ? rendererOption : {});
    this.renderer.parser = this;
  }
  static parse(tokens, options = {}) {
    return new Parser(options).parse(tokens);
  }
  static parseInline(tokens, options = {}) {
    return new Parser(options).parseInline(tokens);
  }
  parse(tokens) {
    let out = "";
    for (const token of tokens) {
      const extension = this.extensions.renderers[token.type];
      if (extension) {
        const rendered = extension.call({ parser: this }, token);
        if (rendered !== false && rendered !== undefined) {
          out += rendered;
          continue;
        }
      }
      if (!isKnownToken(token)) {
        out += this.parseInline([token]);
        continue;
      }
      switch (token.type) {
        case "space":
          out += this.call("space", token, () => this.renderer.space(token));
          break;
        case "checkbox":
          out += `${this.renderer.checkbox(token)} `;
          break;
        case "hr":
          out += this.call("hr", token, () => this.renderer.hr(token));
          break;
        case "heading":
          out += this.call("heading", token, () => this.renderer.heading(token));
          break;
        case "code":
          out += this.call("code", token, () => this.renderer.code(token));
          break;
        case "blockquote":
          out += this.call("blockquote", token, () => this.renderer.blockquote(token));
          break;
        case "html":
          out += this.call("html", token, () => this.renderer.html(token));
          break;
        case "def":
          out += this.renderer.def(token);
          break;
        case "list":
          out += this.call("list", token, () => this.renderer.list(token));
          break;
        case "paragraph":
          out += this.call("paragraph", token, () => this.renderer.paragraph(token));
          break;
        case "table":
          out += this.renderer.table(token);
          break;
        case "text":
          out += token.tokens ? this.parseInline(token.tokens) : this.renderer.text(token);
          break;
        default:
          out += this.parseInline([token]);
      }
    }
    return out;
  }
  parseInline(tokens) {
    let out = "";
    for (const token of tokens) {
      const extension = this.extensions.renderers[token.type];
      if (extension) {
        const rendered = extension.call({ parser: this }, token);
        if (rendered !== false && rendered !== undefined) {
          out += rendered;
          continue;
        }
      }
      if (!isKnownToken(token)) {
        if (token.tokens)
          out += this.parseInline(token.tokens);
        else if (typeof token.text === "string")
          out += escapeHtml(token.text);
        continue;
      }
      switch (token.type) {
        case "escape":
        case "text":
          out += this.call("text", token, () => this.renderer.text(token));
          break;
        case "checkbox":
          out += `${this.renderer.checkbox(token)} `;
          break;
        case "html":
          out += this.call("html", token, () => this.renderer.html(token));
          break;
        case "link":
          out += this.call("link", token, () => this.renderer.link(token));
          break;
        case "image":
          out += this.call("image", token, () => this.renderer.image(token));
          break;
        case "strong":
          out += this.call("strong", token, () => this.renderer.strong(token));
          break;
        case "em":
          out += this.call("em", token, () => this.renderer.em(token));
          break;
        case "codespan":
          out += this.call("codespan", token, () => this.renderer.codespan(token));
          break;
        case "br":
          out += this.call("br", token, () => this.renderer.br(token));
          break;
        case "del":
          out += this.call("del", token, () => this.renderer.del(token));
          break;
        default:
          if ("tokens" in token && token.tokens)
            out += this.parseInline(token.tokens);
          else if ("text" in token && typeof token.text === "string")
            out += escapeHtml(token.text);
      }
    }
    return out;
  }
  renderListItem(item) {
    return this.call("listitem", item, () => this.renderer.listitem(item));
  }
  call(name, token, fallback) {
    const override = this.renderer.overrides[name];
    if (override) {
      const value = override.call(this.renderer, token);
      if (value !== false)
        return value;
    }
    return fallback();
  }
}
function freshExtensions() {
  return { block: [], inline: [], renderers: {}, childTokens: {} };
}
function mergeExtensions(current, additions) {
  const registry = current !== null && current !== undefined ? current : freshExtensions();
  for (const extension of additions !== null && additions !== undefined ? additions : []) {
    if ("tokenizer" in extension) {
      registry[extension.level].unshift(extension);
      if (extension.childTokens)
        registry.childTokens[extension.name] = extension.childTokens;
    }
    if ("renderer" in extension)
      registry.renderers[extension.name] = extension.renderer;
  }
  return registry;
}
function walkTokenTree(tokens, callback, registry) {
  const values = [];
  for (const token of tokens) {
    values.push(callback(token));
    const children = [];
    const childKeys = registry.childTokens[token.type];
    if (!childKeys && "tokens" in token && token.tokens)
      children.push(token.tokens);
    if (isKnownToken(token)) {
      if (token.type === "list")
        for (const item of token.items)
          children.push([item]);
      if (token.type === "table") {
        for (const cell of token.header)
          children.push(cell.tokens);
        for (const row of token.rows)
          for (const cell of row)
            children.push(cell.tokens);
      }
    }
    for (const key of childKeys !== null && childKeys !== undefined ? childKeys : []) {
      const value = Reflect.get(token, key);
      if (Array.isArray(value))
        children.push(value);
    }
    for (const child of children)
      values.push(...walkTokenTree(child, callback, registry));
  }
  return values;
}

class Marked {
  constructor(...extensions) {
    this.defaults = Object.assign(Object.assign({}, DEFAULTS), { extensions: freshExtensions() });
    if (extensions.length)
      this.use(...extensions);
  }
  options(options) {
    return this.setOptions(options);
  }
  setOptions(options) {
    var _a;
    this.defaults = Object.assign(Object.assign(Object.assign({}, this.defaults), options), { extensions: (_a = options.extensions) !== null && _a !== undefined ? _a : this.defaults.extensions });
    return this;
  }
  use(...extensions) {
    for (const extension of extensions) {
      this.defaults.extensions = mergeExtensions(this.defaults.extensions, extension.extensions);
      if (extension.tokenizer) {
        if (this.defaults.tokenizer instanceof Tokenizer) {
          this.defaults.tokenizerOverrides = Object.assign(Object.assign({}, this.defaults.tokenizerOverrides), extension.tokenizer);
        } else {
          this.defaults.tokenizer = Object.assign(Object.assign({}, this.defaults.tokenizer), extension.tokenizer);
        }
      }
      if (extension.renderer)
        this.defaults.renderer = Object.assign(Object.assign({}, this.defaults.renderer instanceof Renderer ? {} : this.defaults.renderer), extension.renderer);
      if (extension.walkTokens) {
        const previous = this.defaults.walkTokens;
        this.defaults.walkTokens = previous ? (token) => {
          var _a;
          previous(token);
          return (_a = extension.walkTokens) === null || _a === undefined ? undefined : _a.call(extension, token);
        } : extension.walkTokens;
      }
      for (const key of ["async", "breaks", "gfm", "pedantic", "silent"])
        if (extension[key] !== undefined)
          this.defaults[key] = extension[key];
    }
    return this;
  }
  lexer(src, options = {}) {
    var _a;
    return Lexer.lex(src, Object.assign(Object.assign(Object.assign({}, this.defaults), options), { extensions: (_a = options.extensions) !== null && _a !== undefined ? _a : this.defaults.extensions }));
  }
  parser(tokens, options = {}) {
    var _a;
    return Parser.parse(tokens, Object.assign(Object.assign(Object.assign({}, this.defaults), options), { extensions: (_a = options.extensions) !== null && _a !== undefined ? _a : this.defaults.extensions }));
  }
  walkTokens(tokens, callback) {
    var _a;
    return walkTokenTree(tokens, callback, (_a = this.defaults.extensions) !== null && _a !== undefined ? _a : freshExtensions());
  }
  parse(src, options = null) {
    var _a, _b;
    const merged = Object.assign(Object.assign(Object.assign({}, this.defaults), options), { extensions: (_a = options === null || options === undefined ? undefined : options.extensions) !== null && _a !== undefined ? _a : this.defaults.extensions });
    const tokens = Lexer.lex(src, merged);
    const walked = merged.walkTokens ? walkTokenTree(tokens, merged.walkTokens, (_b = merged.extensions) !== null && _b !== undefined ? _b : freshExtensions()) : [];
    if (merged.async)
      return Promise.all(walked).then(() => Parser.parse(tokens, merged));
    return Parser.parse(tokens, merged);
  }
  parseInline(src, options = {}) {
    var _a;
    const merged = Object.assign(Object.assign(Object.assign({}, this.defaults), options), { extensions: (_a = options.extensions) !== null && _a !== undefined ? _a : this.defaults.extensions });
    return Parser.parseInline(Lexer.lexInline(src, merged), merged);
  }
}
var shared = new Marked;
var lexer = Lexer.lex;
var parser = Parser.parse;
// ../../../../../../../../../tmp/marked-qt-6Vmiqy/out/math-delimiters.js
var MATH_BLOCK_DOLLAR = / {0,3}\$\$[ \t]*\r?\n([\s\S]+?)\r?\n {0,3}\$\$[ \t]*(?:\r?\n|$)/y;
var MATH_BLOCK_BRACKET = / {0,3}\\\[[ \t]*\r?\n([\s\S]+?)\r?\n {0,3}\\\][ \t]*(?:\r?\n|$)/y;
function mathStartIndex(source, from = 0) {
  for (let at = from;at < source.length; at++) {
    if (mathOpenerAt(source, at) !== undefined)
      return at;
  }
  return;
}
function mathOpenerAt(source, at) {
  const first = source.charCodeAt(at);
  if (first === 36)
    return source.charCodeAt(at + 1) === 36 ? "$$" : "$";
  if (first !== 92)
    return;
  const second = source.charCodeAt(at + 1);
  if (second === 40)
    return "\\(";
  if (second === 91)
    return "\\[";
  return;
}
class MathSpans {
  constructor(source) {
    this.__p_dollarOpen = -1;
    this.__p_dollarStop = -1;
    this.__p_dollarClose = -1;
    this.__p_dollarSolid = -1;
    this.__p_searchedFrom = {
      $$: Infinity,
      "\\(": Infinity,
      "\\[": Infinity
    };
    this.__p_closer = { $$: -1, "\\(": -1, "\\[": -1 };
    this.__p_source = source;
  }
  spanAt(at, end = this.__p_source.length) {
    const source = this.__p_source;
    const opener = mathOpenerAt(source, at);
    if (opener === undefined)
      return;
    const bodyStart = at + opener.length;
    const close = opener === "$" ? this.__p_dollarCloser(at) : this.__p_closerFrom(opener, bodyStart);
    if (close === -1 || close + opener.length > end)
      return;
    return spanOf(source, opener, bodyStart, close);
  }
  __p_dollarCloser(open) {
    const source = this.__p_source;
    if (this.__p_dollarOpen < open && open < this.__p_dollarStop) {
      if (this.__p_dollarClose === -1 || !dollarOpens(source, open))
        return -1;
      return this.__p_dollarSolid > open ? this.__p_dollarClose : -1;
    }
    const { close, stop } = scanDollar(source, open);
    this.__p_dollarOpen = open;
    this.__p_dollarStop = stop;
    this.__p_dollarClose = close;
    if (close !== -1) {
      let solid = close - 1;
      while (WHITESPACE.test(source[solid]))
        solid--;
      this.__p_dollarSolid = solid;
    }
    return close;
  }
  __p_closerFrom(opener, bodyStart) {
    const found = this.__p_closer[opener];
    if (this.__p_searchedFrom[opener] <= bodyStart && (found === -1 || bodyStart <= found))
      return found;
    const close = closerIndex(this.__p_source, opener, bodyStart);
    this.__p_searchedFrom[opener] = bodyStart;
    this.__p_closer[opener] = close;
    return close;
  }
}
var spansByContext = new KeyedCache;
function mathSpanInContext(context, src) {
  var _a, _b;
  const source = (_a = context.source) !== null && _a !== undefined ? _a : src;
  const end = (_b = context.end) !== null && _b !== undefined ? _b : source.length;
  let spans = spansByContext.get(context);
  if (!spans)
    spansByContext.set(context, spans = new MathSpans(source));
  const at = end - src.length;
  const span = spans.spanAt(at, end);
  return span && Object.assign(Object.assign({}, span), { end: span.end - at });
}
function spanOf(source, opener, bodyStart, closeAt) {
  if (closeAt === -1)
    return;
  const body = source.slice(bodyStart, closeAt);
  if (opener === "$$" && body.trim() === "")
    return;
  if ((opener === "$" || opener === "$$") && isWords(body))
    return;
  return { opener, display: opener === "$$" || opener === "\\[", end: closeAt + opener.length, body };
}
var WORD = /^[!-/:-@[-`{-~]*[\u0041-\u005a\u0061-\u007a\u00aa\u00b5\u00ba\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u02c1\u02c6-\u02d1\u02e0-\u02e4\u02ec\u02ee\u0345\u0363-\u0374\u0376-\u0377\u037a-\u037d\u037f\u0386\u0388-\u038a\u038c\u038e-\u03a1\u03a3-\u03f5\u03f7-\u0481\u048a-\u052f\u0531-\u0556\u0559\u0560-\u0588\u05b0-\u05bd\u05bf\u05c1-\u05c2\u05c4-\u05c5\u05c7\u05d0-\u05ea\u05ef-\u05f2\u0610-\u061a\u0620-\u0657\u0659-\u065f\u066e-\u06d3\u06d5-\u06dc\u06e1-\u06e8\u06ed-\u06ef\u06fa-\u06fc\u06ff\u0710-\u073f\u074d-\u07b1\u07ca-\u07ea\u07f4-\u07f5\u07fa\u0800-\u0817\u081a-\u082c\u0840-\u0858\u0860-\u086a\u0870-\u0887\u0889-\u088f\u0897\u08a0-\u08c9\u08d4-\u08df\u08e3-\u08e9\u08f0-\u093b\u093d-\u094c\u094e-\u0950\u0955-\u0963\u0971-\u0983\u0985-\u098c\u098f-\u0990\u0993-\u09a8\u09aa-\u09b0\u09b2\u09b6-\u09b9\u09bd-\u09c4\u09c7-\u09c8\u09cb-\u09cc\u09ce\u09d7\u09dc-\u09dd\u09df-\u09e3\u09f0-\u09f1\u09fc\u0a01-\u0a03\u0a05-\u0a0a\u0a0f-\u0a10\u0a13-\u0a28\u0a2a-\u0a30\u0a32-\u0a33\u0a35-\u0a36\u0a38-\u0a39\u0a3e-\u0a42\u0a47-\u0a48\u0a4b-\u0a4c\u0a51\u0a59-\u0a5c\u0a5e\u0a70-\u0a75\u0a81-\u0a83\u0a85-\u0a8d\u0a8f-\u0a91\u0a93-\u0aa8\u0aaa-\u0ab0\u0ab2-\u0ab3\u0ab5-\u0ab9\u0abd-\u0ac5\u0ac7-\u0ac9\u0acb-\u0acc\u0ad0\u0ae0-\u0ae3\u0af9-\u0afc\u0b01-\u0b03\u0b05-\u0b0c\u0b0f-\u0b10\u0b13-\u0b28\u0b2a-\u0b30\u0b32-\u0b33\u0b35-\u0b39\u0b3d-\u0b44\u0b47-\u0b48\u0b4b-\u0b4c\u0b56-\u0b57\u0b5c-\u0b5d\u0b5f-\u0b63\u0b71\u0b82-\u0b83\u0b85-\u0b8a\u0b8e-\u0b90\u0b92-\u0b95\u0b99-\u0b9a\u0b9c\u0b9e-\u0b9f\u0ba3-\u0ba4\u0ba8-\u0baa\u0bae-\u0bb9\u0bbe-\u0bc2\u0bc6-\u0bc8\u0bca-\u0bcc\u0bd0\u0bd7\u0c00-\u0c0c\u0c0e-\u0c10\u0c12-\u0c28\u0c2a-\u0c39\u0c3d-\u0c44\u0c46-\u0c48\u0c4a-\u0c4c\u0c55-\u0c56\u0c58-\u0c5a\u0c5c-\u0c5d\u0c60-\u0c63\u0c80-\u0c83\u0c85-\u0c8c\u0c8e-\u0c90\u0c92-\u0ca8\u0caa-\u0cb3\u0cb5-\u0cb9\u0cbd-\u0cc4\u0cc6-\u0cc8\u0cca-\u0ccc\u0cd5-\u0cd6\u0cdc-\u0cde\u0ce0-\u0ce3\u0cf1-\u0cf3\u0d00-\u0d0c\u0d0e-\u0d10\u0d12-\u0d3a\u0d3d-\u0d44\u0d46-\u0d48\u0d4a-\u0d4c\u0d4e\u0d54-\u0d57\u0d5f-\u0d63\u0d7a-\u0d7f\u0d81-\u0d83\u0d85-\u0d96\u0d9a-\u0db1\u0db3-\u0dbb\u0dbd\u0dc0-\u0dc6\u0dcf-\u0dd4\u0dd6\u0dd8-\u0ddf\u0df2-\u0df3\u0e01-\u0e3a\u0e40-\u0e46\u0e4d\u0e81-\u0e82\u0e84\u0e86-\u0e8a\u0e8c-\u0ea3\u0ea5\u0ea7-\u0eb9\u0ebb-\u0ebd\u0ec0-\u0ec4\u0ec6\u0ecd\u0edc-\u0edf\u0f00\u0f40-\u0f47\u0f49-\u0f6c\u0f71-\u0f83\u0f88-\u0f97\u0f99-\u0fbc\u1000-\u1036\u1038\u103b-\u103f\u1050-\u108f\u109a-\u109d\u10a0-\u10c5\u10c7\u10cd\u10d0-\u10fa\u10fc-\u1248\u124a-\u124d\u1250-\u1256\u1258\u125a-\u125d\u1260-\u1288\u128a-\u128d\u1290-\u12b0\u12b2-\u12b5\u12b8-\u12be\u12c0\u12c2-\u12c5\u12c8-\u12d6\u12d8-\u1310\u1312-\u1315\u1318-\u135a\u1380-\u138f\u13a0-\u13f5\u13f8-\u13fd\u1401-\u166c\u166f-\u167f\u1681-\u169a\u16a0-\u16ea\u16ee-\u16f8\u1700-\u1713\u171f-\u1733\u1740-\u1753\u1760-\u176c\u176e-\u1770\u1772-\u1773\u1780-\u17b3\u17b6-\u17c8\u17d7\u17dc\u1820-\u1878\u1880-\u18aa\u18b0-\u18f5\u1900-\u191e\u1920-\u192b\u1930-\u1938\u1950-\u196d\u1970-\u1974\u1980-\u19ab\u19b0-\u19c9\u1a00-\u1a1b\u1a20-\u1a5e\u1a61-\u1a74\u1aa7\u1abf-\u1ac0\u1acc-\u1ace\u1b00-\u1b33\u1b35-\u1b43\u1b45-\u1b4c\u1b80-\u1ba9\u1bac-\u1baf\u1bba-\u1be5\u1be7-\u1bf1\u1c00-\u1c36\u1c4d-\u1c4f\u1c5a-\u1c7d\u1c80-\u1c8a\u1c90-\u1cba\u1cbd-\u1cbf\u1ce9-\u1cec\u1cee-\u1cf3\u1cf5-\u1cf6\u1cfa\u1d00-\u1dbf\u1dd3-\u1df4\u1e00-\u1f15\u1f18-\u1f1d\u1f20-\u1f45\u1f48-\u1f4d\u1f50-\u1f57\u1f59\u1f5b\u1f5d\u1f5f-\u1f7d\u1f80-\u1fb4\u1fb6-\u1fbc\u1fbe\u1fc2-\u1fc4\u1fc6-\u1fcc\u1fd0-\u1fd3\u1fd6-\u1fdb\u1fe0-\u1fec\u1ff2-\u1ff4\u1ff6-\u1ffc\u2071\u207f\u2090-\u209c\u2102\u2107\u210a-\u2113\u2115\u2119-\u211d\u2124\u2126\u2128\u212a-\u212d\u212f-\u2139\u213c-\u213f\u2145-\u2149\u214e\u2160-\u2188\u24b6-\u24e9\u2c00-\u2ce4\u2ceb-\u2cee\u2cf2-\u2cf3\u2d00-\u2d25\u2d27\u2d2d\u2d30-\u2d67\u2d6f\u2d80-\u2d96\u2da0-\u2da6\u2da8-\u2dae\u2db0-\u2db6\u2db8-\u2dbe\u2dc0-\u2dc6\u2dc8-\u2dce\u2dd0-\u2dd6\u2dd8-\u2dde\u2de0-\u2dff\u2e2f\u3005-\u3007\u3021-\u3029\u3031-\u3035\u3038-\u303c\u3041-\u3096\u309d-\u309f\u30a1-\u30fa\u30fc-\u30ff\u3105-\u312f\u3131-\u318e\u31a0-\u31bf\u31f0-\u31ff\u3400-\u4dbf\u4e00-\ua48c\ua4d0-\ua4fd\ua500-\ua60c\ua610-\ua61f\ua62a-\ua62b\ua640-\ua66e\ua674-\ua67b\ua67f-\ua6ef\ua717-\ua71f\ua722-\ua788\ua78b-\ua7dc\ua7f1-\ua805\ua807-\ua827\ua840-\ua873\ua880-\ua8c3\ua8c5\ua8f2-\ua8f7\ua8fb\ua8fd-\ua8ff\ua90a-\ua92a\ua930-\ua952\ua960-\ua97c\ua980-\ua9b2\ua9b4-\ua9bf\ua9cf\ua9e0-\ua9ef\ua9fa-\ua9fe\uaa00-\uaa36\uaa40-\uaa4d\uaa60-\uaa76\uaa7a-\uaabe\uaac0\uaac2\uaadb-\uaadd\uaae0-\uaaef\uaaf2-\uaaf5\uab01-\uab06\uab09-\uab0e\uab11-\uab16\uab20-\uab26\uab28-\uab2e\uab30-\uab5a\uab5c-\uab69\uab70-\uabea\uac00-\ud7a3\ud7b0-\ud7c6\ud7cb-\ud7fb\uf900-\ufa6d\ufa70-\ufad9\ufb00-\ufb06\ufb13-\ufb17\ufb1d-\ufb28\ufb2a-\ufb36\ufb38-\ufb3c\ufb3e\ufb40-\ufb41\ufb43-\ufb44\ufb46-\ufbb1\ufbd3-\ufd3d\ufd50-\ufd8f\ufd92-\ufdc7\ufdf0-\ufdfb\ufe70-\ufe74\ufe76-\ufefc\uff21-\uff3a\uff41-\uff5a\uff66-\uffbe\uffc2-\uffc7\uffca-\uffcf\uffd2-\uffd7\uffda-\uffdc]{2,}[!-/:-@[-`{-~]*$/u;
function isWords(body) {
  if (body.includes("\\"))
    return false;
  let afterWord = false;
  for (const token of body.split(/\s+/)) {
    const word = WORD.test(token);
    if (afterWord && word)
      return true;
    afterWord = word;
  }
  return false;
}
function mathBlockAt(source) {
  var _a;
  MATH_BLOCK_DOLLAR.lastIndex = 0;
  MATH_BLOCK_BRACKET.lastIndex = 0;
  return blockOf((_a = MATH_BLOCK_DOLLAR.exec(source)) !== null && _a !== undefined ? _a : MATH_BLOCK_BRACKET.exec(source));
}
function blockOf(match) {
  return match === null || match[1].trim() === "" ? undefined : { raw: match[0], body: match[1] };
}
var MATH_BLOCK_OPENER_LINE_RE = / {0,3}(\$\$|\\\[)[ \t]*(\r?\n|$)/y;

class MathBlockScan {
  constructor(source) {
    this.__p_unclosedDollarFrom = Number.POSITIVE_INFINITY;
    this.__p_unclosedBracketFrom = Number.POSITIVE_INFINITY;
    this.__p_source = source;
  }
  at(from) {
    MATH_BLOCK_OPENER_LINE_RE.lastIndex = from;
    const line = MATH_BLOCK_OPENER_LINE_RE.exec(this.__p_source);
    if (line === null || line[2] === "")
      return;
    const dollar = line[1] === "$$";
    if (from >= (dollar ? this.__p_unclosedDollarFrom : this.__p_unclosedBracketFrom))
      return;
    const grammar = dollar ? MATH_BLOCK_DOLLAR : MATH_BLOCK_BRACKET;
    grammar.lastIndex = from;
    const match = grammar.exec(this.__p_source);
    if (match === null) {
      if (dollar)
        this.__p_unclosedDollarFrom = from;
      else
        this.__p_unclosedBracketFrom = from;
    }
    return blockOf(match);
  }
}
var blockScansByContext = new KeyedCache;
function mathBlockInContext(context, src) {
  var _a;
  const source = context.source;
  if (source === undefined)
    return mathBlockAt(src);
  let scan = blockScansByContext.get(context);
  if (!scan)
    blockScansByContext.set(context, scan = new MathBlockScan(source));
  return scan.at(((_a = context.end) !== null && _a !== undefined ? _a : source.length) - src.length);
}
function closerIndex(source, opener, from) {
  const closer = opener === "\\(" ? "\\)" : opener === "\\[" ? "\\]" : opener;
  for (let at = source.indexOf(closer, from);at !== -1; at = source.indexOf(closer, at + 1)) {
    if (!escapedAt2(source, at, from))
      return at;
  }
  return -1;
}
function escapedAt2(source, index, from) {
  let backslashes = 0;
  for (let at = index - 1;at >= from && source.charCodeAt(at) === 92; at--)
    backslashes++;
  return backslashes % 2 === 1;
}
var WHITESPACE = /\s/;
function dollarOpens(source, open) {
  const after = source[open + 1];
  return !(after === undefined || after === " " || after === "\t" || after === `
` || after === "$");
}
function scanDollar(source, open) {
  if (!dollarOpens(source, open))
    return { close: -1, stop: open + 1 };
  for (let at = open + 1;at < source.length; at++) {
    const char = source[at];
    if (char === "\\") {
      at++;
      continue;
    }
    if (char === `
`)
      return { close: -1, stop: at };
    if (char !== "$")
      continue;
    const before = source[at - 1];
    if (before === " " || before === "\t")
      return { close: -1, stop: at };
    const next = source[at + 1];
    if (next !== undefined && next >= "0" && next <= "9")
      continue;
    if (next === "{")
      return { close: -1, stop: at };
    return { close: source.slice(open + 1, at).trim().length > 0 ? at : -1, stop: at };
  }
  return { close: -1, stop: source.length };
}
export {
  mathStartIndex,
  mathSpanInContext,
  mathBlockInContext,
  Marked,
  Lexer
};
