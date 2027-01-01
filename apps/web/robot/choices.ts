/** What the robots that use the app by themselves share: the browser's (`robot.spec.ts`) and the phone's. */

/** The same numbers for the same seed, each from 0 up to 1. */
export function numbers(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** One of `all`, each as likely as `weight` says. */
export function pick<T>(
  random: () => number,
  all: readonly T[],
  weight: (one: T) => number = () => 1,
): T | undefined {
  let left = random() * all.reduce((sum, one) => sum + weight(one), 0);
  return all.find((one) => {
    left -= weight(one);
    return left < 0;
  });
}

/**
 * What ends the run rather than the app's part in it: the pairing, the way to the system's own pages (a picture of the
 * camera, another app's sheet), the server stopped for good. And another's model: the test's made-up key went out to it,
 * and every reply from then on was a refusal.
 */
export const LEFT_ALONE =
  /forget|sign out|unpair|^remove .*(phone|ipad|device|browser|server)|camera|photo|scan|record|dictat|voice|safari|share|update (now|to|the)|restart|shut|^(claude|gpt|gemini|grok)\b/i;

/** A name without what counts up or tells the time in it: "3 min, 2 tool calls" and "4 min, 3 tool calls" are one. */
export const plain = (name: string): string =>
  name.replace(/\d+/g, "0").replace(/\s+/g, " ").slice(0, 60);

/** Words that no screen should show: something that was not there, written out. */
const NOT_WORDS = /\bundefined\b|\bNaN\b|\[object \w+\]|Invalid Date/;
export const notWords = (names: readonly string[]): string[] =>
  names.filter((name) => name.length < 120 && NOT_WORDS.test(name));

/** What a message asks of the fake model, so the chats fill with all it can answer. */
export const ASKED = [
  "",
  "",
  "stream_steady",
  "long_reply_probe",
  "stream_code",
  "stream_figures",
  "stream_reasoning",
  "stream_math",
  "math_shapes",
  "file_links",
  "ask_user",
  "ask_three",
  "make_todos",
  "spawn_subagent",
  "spawn_steps_subagent",
  "run_background_job",
  "long_word_probe",
];

/** What the app told of itself: a wait, a halt, something that moved or did not fit (`moments` of the server's log). */
export interface Moment {
  readonly t: string;
  readonly type: string;
  readonly name?: string;
  readonly px?: number;
  readonly ms?: number;
  readonly screen?: string;
  readonly why?: string;
}

/** A table of these, each kind with how often it came, its worst and its first; many quick taps are the robot's own way. */
export function momentTable(moments: readonly Moment[]): string[] {
  const kinds = new Map<string, Moment[]>();
  for (const moment of moments) {
    if (moment.type === "rage-click") continue;
    const kind = `${moment.type}: ${plain(moment.name ?? moment.screen ?? "")}`;
    kinds.set(kind, [...(kinds.get(kind) ?? []), moment]);
  }
  const size = ({ px, ms }: Moment) => px ?? ms ?? 0;
  return [
    "| What the app told of itself | Times | Most | First |",
    "|---|---|---|---|",
    ...[...kinds.entries()]
      .sort(([, one], [, other]) => other.length - one.length)
      .map(([kind, all]) => {
        const most = all.reduce((worst, each) => (size(each) > size(worst) ? each : worst));
        const unit = most.px === undefined ? "ms" : "px";
        return `| ${kind} | ${all.length} | ${size(most)} ${unit} (${most.t.slice(11, 19)}) | ${all[0]?.t.slice(11, 19)} |`;
      }),
  ];
}
