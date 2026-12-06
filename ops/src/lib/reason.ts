// One reason rule (card S4, review item B5). A reason a person gives for a change (a correction, a void, an undo,
// a cancel, a forced re-run, a rule turned off, a key withdrawn) is one line of 3 to 300 characters. Before this
// card the rule was written out in eight places, some counting UTF-16 units (`.length`, so an emoji counted as two)
// and some code points, some refusing U+2028/U+2029 and some not, some making white space single and some not.
// This is the one copy; each caller keeps its own words for a refusal (they are what a person and a test see).
//
// The rule, in order:
//   - text only; anything else is read as "" (so it is refused for its length);
//   - no control character anywhere (C0, DEL, C1, the line and paragraph separators): a line break is refused,
//     not quietly joined;
//   - the direction marks (U+202A to U+202E, U+2066 to U+2069) are dropped: they are invisible and can make a
//     reason read backwards on a screen;
//   - trimmed, and runs of white space made single;
//   - 3 to 300 characters, counted as code points: an emoji is one character.
// The checked text is what is stored.

export const REASON_MIN = 3;
export const REASON_MAX = 300;
// eslint-disable-next-line no-control-regex
export const REASON_CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const DIRECTION = /[\u202a-\u202e\u2066-\u2069]/g;

/** The words most callers give; a caller with its own passes them in `ReasonWords`. */
export const REASON_WORDS = {
  length: `A reason is required: ${REASON_MIN} to ${REASON_MAX} characters.`,
  control: "The reason cannot contain control characters (such as a line break).",
} as const;

export interface ReasonWords {
  /** The refusal of a reason that is too short, too long, blank or not text. */
  length?: string;
  /** The refusal of a reason holding a control character. */
  control?: string;
  /** How a refusal is made (default: a plain Error with the words). */
  fail?: (message: string) => Error;
}

/** How many characters (code points) a text has. */
export const reasonLength = (text: string): number => [...text].length;

/** The one reason checker: the cleaned reason, or a refusal in the caller's words. */
export function checkReason(value: unknown, words: ReasonWords = {}): string {
  const fail = words.fail ?? ((m: string) => new Error(m));
  const raw = typeof value === "string" ? value : "";
  if (REASON_CONTROL.test(raw)) throw fail(words.control ?? REASON_WORDS.control);
  const text = raw.replace(DIRECTION, "").trim().replace(/\s+/g, " ");
  const n = reasonLength(text);
  if (n < REASON_MIN || n > REASON_MAX) throw fail(words.length ?? REASON_WORDS.length);
  return text;
}

/** A reason that may be left out: null when it is (undefined or null), else checked. */
export function checkReasonIfGiven(value: unknown, words: ReasonWords = {}): string | null {
  return value === undefined || value === null ? null : checkReason(value, words);
}
