import type { Fact } from "./facts.js";

// Checks that a sentence from the AI says only what the data says.

const numberWords: Record<string, string> = {
  two: "2", three: "3", five: "5", seven: "7", eight: "8", nine: "9", ten: "10",
  eleven: "11", twelve: "12", twenty: "20", thirty: "30", forty: "40", fifty: "50",
  hundred: "100", century: "100",
};

/** Every number in a text, written as digits or as words. */
export function numbersIn(text: string): Set<string> {
  const digits = text.match(/\d+(?:\.\d+)?/g) ?? [];
  const words = (text.toLowerCase().match(/[a-z]+/g) ?? []).flatMap((w) => numberWords[w] ?? []);
  // "10.0" and "10" are the same number.
  return new Set([...digits.map((n) => String(Number(n))), ...words]);
}

export const numbersAreFrom = (text: string, allowed: Set<string>) =>
  [...numbersIn(text)].every((n) => allowed.has(n));

/** True if the text uses any part of the player's name. */
export function mentions(text: string, player: string): boolean {
  const words = new Set(text.toLowerCase().match(/[\p{L}]+/gu) ?? []);
  return player.toLowerCase().split(" ").some((part) => words.has(part));
}

/** Things the data does not contain: field positions, shots, types of ball, surroundings. */
const INVENTED =
  /\b(covers?|mid-?(wicket|on|off)|long-?(on|off|leg)|third man|fine leg|square|slips?|gully|point|deep|drives?|driven|pull(s|ed)?|hook(s|ed)?|cuts?|sweeps?|swept|flick(s|ed)?|lofted|yorker|bouncer|googly|full toss|slower ball|short ball|spin(s|ner|ning)?|swing(s|ing)?|seam|edge[ds]?|crowd|stands|pitch|umpire|captain|keeper|fielders?|weather|sun|rain)\b/i;

const CLAIMS_SIX = /\b(six|sixes|maximum)\b/i;
const CLAIMS_FOUR = /\b(four|fours|boundary)\b/i;
const CLAIMS_WICKET =
  /\b(wicket|dismiss(es|ed|al)?|departs?|bowled|caught|lbw|stumped|run out|walks back|is out|out!)/i;

/** Decides if a line of commentary may be shown for this ball. */
export function lineIsGrounded(line: string, fact: Fact, allPlayers: string[]): boolean {
  if (line.length < 5 || line.length > 160 || line.includes("\n")) return false;
  if (INVENTED.test(line)) return false;
  if (CLAIMS_SIX.test(line) && fact.kind !== "six") return false;
  if (CLAIMS_FOUR.test(line) && fact.kind !== "four") return false;
  if (CLAIMS_WICKET.test(line) !== (fact.kind === "wicket")) return false;
  if (!numbersAreFrom(line, numbersIn(fact.text))) return false;
  return allPlayers.every((p) => fact.players.includes(p) || !mentions(line, p));
}