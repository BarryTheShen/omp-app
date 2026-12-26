/**
 * omp's question form (its `ask` tool, omp 18.18.3) in the app. The HTML the model wrote is read with omp's own parser
 * (pi-tui `html-form/parse.ts`) into data a page draws (`FormDialog`): text, pictures and fields, never HTML, so no
 * script, handler or style in it reaches a page. Pictures are loaded here, as omp's terminal loads them (pi-tui
 * `media.ts` since omp 18.22), and sent as `data:` URLs, so no page fetches an address the form names. The page's answer
 * becomes omp's form data by omp's own rules (`html-form/data.ts`).
 */

import {
  cardQuestion,
  cardTitle,
  choiceValue,
  defaultFormData,
  fieldQuestions,
  type HtmlFormData,
  textValue,
} from "@oh-my-pi/pi-coding-agent/tools/html-form/data";
import {
  type HtmlForm,
  type FormBlock as OmpFormBlock,
  type FormField as OmpFormField,
  type FormSpan as OmpFormSpan,
  parseHtmlForm,
} from "@oh-my-pi/pi-coding-agent/tools/html-form/parse";
import type {
  FormAnswer,
  FormBlock,
  FormCard,
  FormDialog,
  FormField,
  FormSpan,
} from "@omp-app/contracts/chat-host";
import { loadMedia, type Media, svgMedia } from "./form-media";

/** A form as omp parsed it, and as a page draws it. */
export interface ReadForm {
  readonly form: HtmlForm;
  readonly dialog: Pick<FormDialog, "sections" | "fields"> & {
    readonly cards: readonly FormCard[];
  };
}

/** A submitted answer: one entry per field, in the form's order. */
type SubmittedFields = Extract<FormAnswer, { readonly fields: unknown }>["fields"];
/** A submitted answer's card verdicts: one per card, in the form's order (`null` skipped). */
type SubmittedCards = NonNullable<Extract<FormAnswer, { readonly fields: unknown }>["cards"]>;

const spansOf = (spans: readonly OmpFormSpan[]): FormSpan[] =>
  spans.map((span) =>
    span.style === undefined ? { text: span.text } : { text: span.text, style: span.style },
  );

function fieldOf(field: OmpFormField, question: string): FormField {
  if (field.kind === "choice") {
    return {
      kind: "choice",
      question,
      multi: field.multi,
      select: field.select,
      other: field.other,
      label: spansOf(field.label),
      options: field.options.map((option) => ({
        label: spansOf(option.label),
        checked: option.checked,
        disabled: option.disabled,
      })),
      required: field.required,
    };
  }
  return {
    kind: "text",
    question,
    type: field.type,
    multiline: field.multiline,
    label: spansOf(field.label),
    value: field.value,
    placeholder: field.placeholder,
    required: field.required,
    ...(field.min === undefined ? {} : { min: field.min }),
    ...(field.max === undefined ? {} : { max: field.max }),
    ...(field.pattern === undefined ? {} : { pattern: field.pattern }),
    ...(field.minLength === undefined ? {} : { minLength: field.minLength }),
    ...(field.maxLength === undefined ? {} : { maxLength: field.maxLength }),
    rows: field.rows,
  };
}

const dataUrl = (media: Media): string =>
  `data:${media.mime};base64,${Buffer.from(media.bytes).toString("base64")}`;

async function blockOf(
  block: OmpFormBlock,
  index: ReadonlyMap<OmpFormField, number>,
  cwd: string,
  signal: AbortSignal | undefined,
): Promise<FormBlock> {
  switch (block.kind) {
    case "text":
      return { kind: "text", spans: spansOf(block.spans), heading: block.heading };
    case "list":
      return { kind: "list", items: block.items.map(spansOf), ordered: block.ordered };
    case "pre":
      return { kind: "pre", text: block.text };
    case "table":
      return {
        kind: "table",
        rows: block.rows.map((row) => row.map(spansOf)),
        headerRows: block.headerRows,
      };
    case "image": {
      // One on the web is not fetched: its address, with any words the chat put in it, would be asked for as the question
      // comes, with no click and no question. It shows as its name and address.
      if (/^\s*(?:https?:)?[\\/]{2}/i.test(block.src))
        return { kind: "image", src: null, alt: [block.alt, block.src].filter(Boolean).join(": ") };
      // omp loads only pictures (PNG, JPEG, GIF, WebP, SVG) up to 10 MiB; one it cannot load shows as its alt text.
      const src = await loadMedia(block.src, {
        cwd,
        ...(signal === undefined ? {} : { signal }),
      }).then(dataUrl, () => null);
      return { kind: "image", src, alt: block.alt };
    }
    case "svg":
      // Drawn as a picture: a page shows an SVG picture without running anything in it.
      return { kind: "image", src: dataUrl(svgMedia(block.markup)), alt: block.alt };
    case "mermaid":
      return { kind: "mermaid", source: block.source };
    case "field":
      return { kind: "field", index: index.get(block.field) ?? -1 };
  }
}

/** The form's HTML read with omp's parser; its pictures loaded, relative to `cwd`. */
export async function readForm(html: string, cwd: string, signal?: AbortSignal): Promise<ReadForm> {
  const form = parseHtmlForm(html);
  const index = new Map(form.fields.map((field, position) => [field, position] as const));
  const sections = await Promise.all(
    form.sections.map(async (section) => ({
      title: spansOf(section.title),
      blocks: await Promise.all(section.blocks.map((block) => blockOf(block, index, cwd, signal))),
    })),
  );
  const questions = fieldQuestions(form);
  // A card's question is its first text block (omp's `cardTitle`): shown as its question, not again among its blocks.
  const cards = await Promise.all(
    form.cards.map(async (card) => ({
      name: card.name,
      question: cardQuestion(card),
      blocks: await Promise.all(
        card.blocks
          .filter((_, at) => at !== cardTitle(card))
          .map((block) => blockOf(block, index, cwd, signal)),
      ),
      yes: card.yes,
      no: card.no,
    })),
  );
  return {
    form,
    dialog: {
      sections,
      fields: form.fields.map((field) => fieldOf(field, questions.get(field) ?? field.name)),
      cards,
    },
  };
}

/**
 * The page's answer as omp's form data: the hidden inputs, then each named field's value by omp's rules (a number for
 * a number box, Other…'s text among a choice's values, nothing from an option that cannot be picked), then each named
 * card's verdict (`true` its yes side, `false` its no side, nothing when skipped). An answer that does not fit the form
 * is refused, as the ask dialog's is; a page older than the cards sends none, and every card counts as skipped.
 */
export function formData(
  form: HtmlForm,
  fields: SubmittedFields,
  cards: SubmittedCards = [],
): HtmlFormData {
  if (fields.length !== form.fields.length) {
    throw new Error(`The form's answer must carry ${form.fields.length} fields in form order`);
  }
  const data: HtmlFormData = {};
  for (const [name, value] of form.hidden) data[name] = value;
  form.fields.forEach((field, position) => {
    const given = fields[position];
    if (given === undefined || !field.name) return;
    let value: HtmlFormData[string] | undefined;
    if (field.kind === "text") {
      if (!("text" in given)) throw new Error(`The form's field ${field.name} takes text`);
      value = textValue(field, given.text);
    } else {
      if (!("checked" in given) || given.checked.some((option) => option >= field.options.length)) {
        throw new Error(
          `The form's field ${field.name} takes some of its ${field.options.length} options`,
        );
      }
      value = choiceValue(field, new Set(given.checked), given.other);
    }
    if (value !== undefined) data[field.name] = value;
  });
  if (cards.length > form.cards.length) {
    throw new Error(
      `The form's answer carries ${cards.length} cards; the form has ${form.cards.length}`,
    );
  }
  form.cards.forEach((card, position) => {
    const verdict = cards[position];
    if (card.name && typeof verdict === "boolean") data[card.name] = verdict;
  });
  return data;
}

/** What the form sends untouched, when its time runs out with no answer: omp's defaults. */
export function untouchedFormData(form: HtmlForm): HtmlFormData {
  return defaultFormData(form);
}
