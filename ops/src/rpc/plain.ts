// A refusal a person can read (card S5, Part C; review: security finding 13, mobile finding 11).
//
// The router sends a plain `Error`'s message to the page as it is: it is the handler's words for the person. A handler
// given no input, or an input of the wrong type, could instead end in a JavaScript fault ("Cannot read properties of
// undefined (reading 'staffId')") that a port of the old code had wrapped in a plain `Error`, or in a message built from
// a missing value ("Staff not found: undefined"). Those are a developer's words. They are replaced here, once, for
// every call, by one sentence; nothing else is touched. The fault's own words are logged (they carry no argument).
//
// A call named in KEPT_AS_OLD answers a parity case with such words, which the old app also gives: its answer is left
// exactly as it is (the parity run compares every answer with the old app's).

export const MISSING_REQUEST = "Something is missing from that request.";

/** The words of a JavaScript fault, or of a value that was never given, inside a message meant for a person. */
const FAULT_WORDS: readonly RegExp[] = [
  /Cannot read propert/i,
  /Cannot destructure/i,
  /Cannot convert/i,
  /is not a function/i,
  /is not iterable/i,
  /is not defined/i,
  /\b(TypeError|ReferenceError|RangeError|SyntaxError)\b/,
  /\bundefined\b/,
  /\bat \S+ \([^)]*\)/,
  /\.(ts|js|mjs):\d+/,
];

/**
 * Calls whose answers to a missing input a parity case compares with the old app's (see the header): each stays as it
 * is. Filled in from the parity run, with the case that reaches it.
 */
export const KEPT_AS_OLD: ReadonlySet<string> = new Set<string>([
  // Each has a parity case that sends no input, a null or a non-object and compares the old app's JavaScript text.
  "rpcCancelScheduledShift",
  "rpcCloseShift",
  "rpcCreateBonus",
  "rpcCreateCommissionRule",
  "rpcEditAttendanceTimes",
  "rpcOpenShift",
  "rpcPayBonus",
  "rpcPayShifts",
  "rpcScheduleShift",
  "rpcUpdateCommissionRule",
]);

/** True when a message meant for a person carries a JavaScript fault's words or says a value was undefined. */
export const carriesFaultWords = (message: string): boolean => FAULT_WORDS.some((re) => re.test(message));

/** The message to send for `rpc`: the handler's own, or the plain refusal when it carries a fault's words. */
export function plainMessage(rpc: string, message: string): string {
  return !KEPT_AS_OLD.has(rpc) && carriesFaultWords(message) ? MISSING_REQUEST : message;
}
