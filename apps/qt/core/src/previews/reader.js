// Made by apps/qt/tools/reader-qt.ts from apps/ui/src/panels/files (csv.ts, json.ts, notebook.ts, archive.ts): do not edit.
(() => {
  var MARKS = "_-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";
  function keyOf(text) {
    const base = /^[\x20-\x7e]*$/.test(text) ? text : text.normalize("NFD").replace(/\p{M}/gu, "").replace(/ß/g, "ss");
    return base.toLowerCase().replace(/[0-9]+|[^\p{L}]/gu, (part) => {
      if (/[0-9]/.test(part)) {
        const digits = part.replace(/^0+(?=[0-9])/, "");
        return `\x03${String.fromCharCode(digits.length)}${digits}`;
      }
      if (/\s/.test(part))
        return "\x01";
      const mark = MARKS.indexOf(part);
      return `\x02${mark === -1 ? part : String.fromCharCode(mark + 1)}`;
    });
  }

  class Collated {
    #keys = new Map;
    #key(text) {
      let key = this.#keys.get(text);
      if (key === undefined) {
        key = keyOf(text);
        this.#keys.set(text, key);
      }
      return key;
    }
    compare = (a, b) => {
      const [left, right] = [this.#key(a), this.#key(b)];
      return left < right ? -1 : left > right ? 1 : 0;
    };
  }
  var engine = globalThis;
  if (engine.Intl === undefined)
    engine.Intl = { Collator: Collated };
  var byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  function archiveTree(entries) {
    const top = [];
    const folders = new Map;
    const childrenOf = (names) => {
      const name = names.at(-1);
      if (name === undefined)
        return top;
      const path = names.join("/");
      let folder = folders.get(path);
      if (folder === undefined) {
        folder = { name, path, size: 0, modifiedMs: undefined, children: [] };
        folders.set(path, folder);
        childrenOf(names.slice(0, -1)).push(folder);
      }
      return folder.children ?? top;
    };
    for (const { path, size, modifiedMs, directory } of entries) {
      const names = path.split("/").filter((name2) => name2 !== "" && name2 !== ".");
      const name = names.at(-1);
      if (name === undefined)
        continue;
      if (directory === true) {
        childrenOf(names);
        const folder = folders.get(names.join("/"));
        if (folder !== undefined)
          folder.modifiedMs = modifiedMs;
        continue;
      }
      childrenOf(names.slice(0, -1)).push({
        name,
        path: names.join("/"),
        size,
        modifiedMs,
        children: null
      });
      for (let above = names.length - 1;above > 0; above -= 1) {
        const folder = folders.get(names.slice(0, above).join("/"));
        if (folder !== undefined)
          folder.size += size;
      }
    }
    for (const children of [top, ...[...folders.values()].map((folder) => folder.children ?? [])])
      children.sort((a, b) => Number(a.children === null) - Number(b.children === null) || byName.compare(a.name, b.name));
    return top;
  }
  function archiveRows(nodes, open, depth = 0) {
    return nodes.flatMap((node) => [
      { node, depth },
      ...node.children !== null && open.has(node.path) ? archiveRows(node.children, open, depth + 1) : []
    ]);
  }
  function openAtFirst(top) {
    const open = new Set;
    let nodes = top;
    for (;; ) {
      const only = nodes.length === 1 ? nodes[0] : undefined;
      if (only === undefined || only.children === null)
        return open;
      open.add(only.path);
      nodes = only.children;
    }
  }
  var TABLE_ROWS = 5000;
  var SEPARATORS = [",", ";", "\t"];
  function readRow(text, from, separator) {
    const fields = [];
    let at = from;
    for (;; ) {
      let field = "";
      if (text[at] === '"') {
        at += 1;
        for (;; ) {
          const quote = text.indexOf('"', at);
          const end = quote === -1 ? text.length : quote;
          field += text.slice(at, end);
          at = end + 1;
          if (text[at] !== '"' || quote === -1)
            break;
          field += '"';
          at += 1;
        }
      }
      const start = at;
      while (at < text.length) {
        const letter2 = text[at];
        if (letter2 === separator || letter2 === `
` || letter2 === "\r")
          break;
        at += 1;
      }
      fields.push(field + text.slice(start, at));
      if (at >= text.length)
        return { fields, next: text.length, ended: false };
      const letter = text[at];
      at += letter === "\r" && text[at + 1] === `
` ? 2 : 1;
      if (letter !== separator)
        return { fields, next: at, ended: true };
    }
  }
  function separatorOf(text, start) {
    let best = ",";
    let most = 1;
    for (const separator of SEPARATORS) {
      const { length } = readRow(text, start, separator).fields;
      if (length > most)
        [best, most] = [separator, length];
    }
    return best;
  }
  function readCsv(text, { tabs, partial }) {
    let at = text.startsWith("\uFEFF") ? 1 : 0;
    const separator = tabs ? "\t" : separatorOf(text, at);
    let head = null;
    const rows = [];
    let total = 0;
    let columns = 0;
    while (at < text.length) {
      const { fields, next, ended } = readRow(text, at, separator);
      at = next;
      if (partial && !ended)
        break;
      if (fields.length === 1 && fields[0] === "")
        continue;
      if (head === null)
        head = fields;
      else {
        total += 1;
        if (rows.length === TABLE_ROWS)
          continue;
        rows.push(fields);
      }
      columns = Math.max(columns, fields.length);
    }
    return { head: head ?? [], rows, total, columns, separator };
  }
  var POINT = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:e[-+]?\d+)?\s?%?$/i;
  var COMMA = /^[-+]?(?:\d{1,3}(?:[.\s]\d{3})+|\d+)?(?:,\d+)?\s?%?$/;
  function numberOf(field, comma) {
    const text = field.trim();
    if (!/\d/.test(text) || !(comma ? COMMA : POINT).test(text))
      return null;
    const plain = comma ? text.replace(/[.\s%]/g, "").replace(",", ".") : text.replace(/[,\s%]/g, "");
    return Number(plain);
  }
  function numbersOf({ separator }, rows, column) {
    const comma = separator === ";" && rows.some((row) => /\d,\d/.test(row[column] ?? "") && numberOf(row[column] ?? "", true) !== null);
    return (row) => numberOf(row[column] ?? "", comma);
  }
  function sortRows(table, column, down) {
    const numberIn = numbersOf(table, table.rows, column);
    const words = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    const sign = down ? -1 : 1;
    return table.rows.map((row) => ({ row, word: (row[column] ?? "").trim(), number: numberIn(row) })).sort((a, b) => {
      if (a.word === "" || b.word === "")
        return Number(a.word === "") - Number(b.word === "");
      if (a.number !== null && b.number !== null)
        return sign * (a.number - b.number);
      if (a.number !== null || b.number !== null)
        return a.number !== null ? -sign : sign;
      return sign * words.compare(a.word, b.word);
    }).map(({ row }) => row);
  }
  var TOKEN = /"[^"\\]*(?:\\[\s\S][^"\\]*)*"|[{}[\],:]|[^\s{}[\],:"]+/g;
  function jsonLines(text) {
    try {
      JSON.parse(text);
    } catch {
      return null;
    }
    const lines = [];
    const open = [];
    let name = null;
    const add = (value) => {
      lines.push({ depth: open.length, name, value, comma: false, ends: null, holds: 0 });
      name = null;
    };
    for (const [token] of text.matchAll(TOKEN)) {
      const last = lines.at(-1);
      if (token === "{" || token === "[") {
        add(token);
        open.push(lines.length - 1);
      } else if (token === "}" || token === "]") {
        const begun = open.pop() ?? 0;
        const first = lines[begun];
        if (first === undefined)
          return null;
        if (begun === lines.length - 1)
          first.value += token;
        else {
          first.ends = lines.length;
          first.holds += 1;
          add(token);
        }
      } else if (token === ",") {
        if (last !== undefined)
          last.comma = true;
        const around = lines[open.at(-1) ?? -1];
        if (around !== undefined)
          around.holds += 1;
      } else if (token === ":")
        name = lines.pop()?.value ?? null;
      else
        add(token);
    }
    return lines;
  }
  function jsonlLines(text) {
    const all = [];
    for (const line of text.split(`
`)) {
      if (line.trim() === "")
        continue;
      const from = all.length;
      const own = jsonLines(line);
      if (own === null)
        all.push({ depth: 0, name: null, value: line, comma: false, ends: null, holds: 0 });
      else
        for (const each of own)
          all.push(each.ends === null ? each : { ...each, ends: each.ends + from });
    }
    return all;
  }
  var OPEN_LINES = 300;
  function foldedAtFirst(lines) {
    if (lines.length <= OPEN_LINES)
      return new Set;
    const outermost = lines[0]?.ends === lines.length - 1 ? 0 : -1;
    return new Set(lines.flatMap(({ ends }, at) => ends !== null && at !== outermost ? [at] : []));
  }
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  var ANSI_RE = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;
  function stripAnsi(s) {
    return s.replace(ANSI_RE, "");
  }
  var textOf = (value) => Array.isArray(value) ? value.filter((line) => typeof line === "string").join("") : typeof value === "string" ? value : "";
  var asPrinted = (text) => stripAnsi(text).split(/\r?\n/).map((line) => line.slice(line.lastIndexOf("\r", line.length - 2) + 1)).join(`
`);
  var PICTURES = ["image/svg+xml", "image/png", "image/jpeg", "image/webp", "image/gif"];
  function pictureOf(data) {
    for (const type of PICTURES) {
      const text = textOf(data[type]);
      if (text === "")
        continue;
      return type === "image/svg+xml" ? `data:${type},${encodeURIComponent(text)}` : `data:${type};base64,${text.replace(/\s/g, "")}`;
    }
    return null;
  }
  var showsWithout = (html) => {
    const still = html.replace(/<(script|style)\b[\s\S]*?(<\/\1\s*>|$)/gi, "");
    return /<(img|svg|hr)\b/i.test(still) || still.replace(/<[^>]*>|&nbsp;|\s/g, "") !== "";
  };
  function richOutput(data) {
    const html = textOf(data["text/html"]);
    if (html !== "" && showsWithout(html))
      return { kind: "html", text: html };
    const address = pictureOf(data);
    if (address !== null)
      return { kind: "picture", address };
    const markdown = textOf(data["text/markdown"]) || textOf(data["text/latex"]);
    if (markdown !== "")
      return { kind: "markdown", text: markdown };
    const program = html !== "" || Object.keys(data).some((type) => /javascript|widget-view|plotly|vega|bokeh/.test(type));
    if (program)
      return { kind: "program" };
    const plain = textOf(data["text/plain"]);
    return plain === "" ? null : { kind: "text", text: plain };
  }
  function outputsOf(outputs) {
    const read = [];
    let printed = "";
    const endPrinted = () => {
      if (printed !== "")
        read.push({ kind: "text", text: asPrinted(printed) });
      printed = "";
    };
    for (const output of Array.isArray(outputs) ? outputs.filter(isRecord) : []) {
      if (output.output_type === "stream") {
        printed += textOf(output.text);
        continue;
      }
      endPrinted();
      if (output.output_type === "error") {
        const trace = Array.isArray(output.traceback) ? output.traceback.map(textOf).join(`
`) : "";
        const text = trace || `${textOf(output.ename)}: ${textOf(output.evalue)}`;
        read.push({ kind: "error", text: stripAnsi(text) });
      } else if (isRecord(output.data)) {
        const rich = richOutput(output.data);
        if (rich !== null)
          read.push(rich);
      }
    }
    endPrinted();
    return read;
  }
  function attachmentsOf(attachments) {
    const pictures = new Map;
    if (isRecord(attachments))
      for (const [name, data] of Object.entries(attachments)) {
        const address = isRecord(data) ? pictureOf(data) : null;
        if (address !== null)
          pictures.set(name, address);
      }
    return pictures;
  }
  function readNotebook(text) {
    let file;
    try {
      file = JSON.parse(text);
    } catch {
      return null;
    }
    if (!isRecord(file) || !Array.isArray(file.cells))
      return null;
    const metadata = isRecord(file.metadata) ? file.metadata : {};
    const info = isRecord(metadata.language_info) ? metadata.language_info : {};
    const kernel = isRecord(metadata.kernelspec) ? metadata.kernelspec : {};
    return {
      language: (textOf(info.name) || textOf(kernel.language)).toLowerCase(),
      cells: file.cells.filter(isRecord).map((cell) => ({
        kind: cell.cell_type === "markdown" || cell.cell_type === "code" ? cell.cell_type : "raw",
        source: textOf(cell.source),
        run: typeof cell.execution_count === "number" ? cell.execution_count : null,
        attachments: attachmentsOf(cell.attachments),
        outputs: outputsOf(cell.outputs)
      }))
    };
  }
  function markdownParts({
    source,
    attachments
  }) {
    const parts = [];
    let from = 0;
    const text = (to) => {
      if (source.slice(from, to).trim() !== "")
        parts.push({ kind: "text", text: source.slice(from, to) });
    };
    for (const found of source.matchAll(/!\[([^\]\n]*)\]\((?:attachment:([^)\n]+)|(data:image\/[^)\s]+))\)/g)) {
      const [whole, alt = "", name, data] = found;
      const address = data ?? attachments.get(name ?? "") ?? attachments.get(decoded(name ?? ""));
      if (address === undefined)
        continue;
      text(found.index);
      parts.push({ kind: "picture", address, alt });
      from = found.index + whole.length;
    }
    text(source.length);
    return parts;
  }
  function decoded(name) {
    try {
      return decodeURIComponent(name);
    } catch {
      return name;
    }
  }
  function fenced(code, language) {
    const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map(([ticks]) => ticks.length));
    const fence = "`".repeat(longest + 1);
    return `${fence}${/^[\w+#-]*$/.test(language) ? language : ""}
${code}
${fence}`;
  }
  var CELL_LETTERS = 300;
  var TIP_LETTERS = 2000;
  var MEASURED_ROWS = 100;
  var OUTPUT_LETTERS = 1e5;
  var PIECE = 50;
  var LONG_TABLE = 2 * 1024 * 1024;
  var JSON_LETTERS = 5000000;
  var PAGE_BYTES = 1900000;
  var table = null;
  var pieces = (rows) => {
    const made = [];
    for (let at = 0;at < rows.length; at += PIECE)
      made.push(JSON.stringify(rows.slice(at, at + PIECE)));
    return made;
  };
  function columnsOf(of) {
    const sample = of.rows.slice(0, MEASURED_ROWS);
    return Array.from({ length: of.columns }, (_, column) => {
      const widthOf = (field = "") => field.slice(0, CELL_LETTERS).replace(/[\u2e80-\uffff]/g, "xx").length;
      const longest = Math.max(widthOf(of.head[column]) + 2, ...sample.map((row) => widthOf(row[column])));
      const numberIn = numbersOf(of, sample, column);
      const filled = sample.filter((row) => (row[column] ?? "").trim() !== "");
      return [longest, filled.length > 0 && filled.every((row) => numberIn(row) !== null)];
    });
  }
  var pictures = [];
  var pictureAt = (address) => pictures.push(address) - 1;
  function outputOf(output) {
    if (output.kind === "picture")
      return { kind: "picture", at: pictureAt(output.address) };
    if (output.kind === "html" && encodeURIComponent(output.text).length > PAGE_BYTES)
      return { kind: "long" };
    if (output.kind !== "text" && output.kind !== "error")
      return output;
    const more = Math.max(0, output.text.length - OUTPUT_LETTERS);
    return { kind: output.kind, text: output.text.slice(0, OUTPUT_LETTERS), more };
  }
  function cellOf(cell, language) {
    if (cell.kind === "markdown") {
      const parts = markdownParts(cell).map((part) => part.kind === "picture" ? { kind: "picture", at: pictureAt(part.address), alt: part.alt } : { kind: "markdown", text: part.text });
      return { kind: "markdown", parts };
    }
    if (cell.kind === "raw")
      return { kind: "raw", parts: [outputOf({ kind: "text", text: cell.source })] };
    const source = cell.source.trim() === "" ? "" : fenced(cell.source, language);
    return { kind: "code", run: cell.run, source, parts: cell.outputs.map(outputOf) };
  }
  function foldersOf(nodes, found = new Set) {
    for (const { path, children } of nodes)
      if (children !== null) {
        found.add(path);
        foldersOf(children, found);
      }
    return found;
  }
  var readers = {
    table(text, { tabs, partial }) {
      table = readCsv(text, { tabs, partial });
      const letters = text.length > LONG_TABLE ? CELL_LETTERS : TIP_LETTERS;
      const cut = (row) => row.map((field) => field.slice(0, letters));
      return {
        head: cut(table.head),
        columns: columnsOf(table),
        total: table.total,
        count: table.rows.length,
        piece: PIECE,
        pieces: pieces(table.rows.map(cut))
      };
    },
    order(_, { column, down }) {
      if (table === null)
        return [];
      const at = new Map(table.rows.map((row, index) => [row, index]));
      return sortRows(table, column, down).map((row) => at.get(row));
    },
    json(text, { each }) {
      const lines = text.length > JSON_LETTERS ? null : each ? jsonlLines(text) : jsonLines(text);
      if (lines === null)
        return { unread: true };
      const folded = foldedAtFirst(lines);
      return {
        count: lines.length,
        piece: PIECE,
        pieces: pieces(lines.map(({ depth, name, value, comma }) => [depth, name, value, comma])),
        holders: lines.flatMap(({ ends, holds }, at) => ends === null ? [] : [[at, ends, holds, folded.has(at)]])
      };
    },
    notebook(text) {
      const notebook = readNotebook(text);
      if (notebook === null)
        return { unread: true };
      pictures = [];
      const cells = notebook.cells.map((cell) => JSON.stringify(cellOf(cell, notebook.language)));
      return { cells, pictures };
    },
    archive(answer) {
      const { entries, more } = JSON.parse(answer);
      const tree = archiveTree(entries);
      const first = openAtFirst(tree);
      const rows = archiveRows(tree, foldersOf(tree));
      return {
        rows: rows.map(({ node, depth }) => [
          node.name,
          node.size,
          node.modifiedMs ?? 0,
          depth,
          node.children !== null
        ]),
        open: rows.flatMap(({ node }, index) => first.has(node.path) && node.children !== null ? [index] : []),
        files: entries.filter((entry) => entry.directory !== true).length,
        names: entries.length,
        unpacked: tree.reduce((sum, { size }) => sum + size, 0),
        more
      };
    }
  };
  globalThis.read = (what, text, how) => JSON.stringify(readers[what](text, JSON.parse(how)));
})();
