// Fast checks that need no AI. They must only catch words that are abusive in any
// sentence. Words that can also be harmless are left to the AI.

const ZERO_WIDTH = /[\u200b-\u200f\u2060\ufeff\u00ad]/g;
const LATIN_ACCENTS = /[\u0300-\u036f]/g; // Hindi vowel signs are outside this range
const lookalikes: Record<string, string> = {
  "@": "a", "4": "a", "3": "e", "1": "i", "!": "i", "0": "o", $: "s", "5": "s", "7": "t",
};

/** Lower case, without accents or invisible characters. */
export const normalise = (text: string) =>
  text.normalize("NFKD").replace(LATIN_ACCENTS, "").normalize("NFC")
    .replace(ZERO_WIDTH, "").toLowerCase().replace(/\s+/g, " ").trim();

const squeeze = (word: string) => word.replace(/(.)\1+/gu, "$1");

/** Blocked when a word is exactly one of these, with or without a plural s. */
const exactWords = [
  "bitch", "bastard", "cunt", "slut", "whore", "asshole", "arsehole", "dickhead", "wanker",
  "retard", "retarded", "faggot", "kys", "rape", "rapist",
  "gandu", "gaand", "randi", "harami", "haramkhor", "lodu",
  "चूतिया", "चुतिया", "मादरचोद", "भेनचोद", "बहनचोद", "गांडू", "गाण्डू", "रंडी", "हरामी", "भोसड़ीके",
];
/** Blocked when a word starts with one of these. */
const wordStarts = [
  "fuck", "motherfuck", "chutiy", "chutia", "madarcho", "maderchod", "bhencho", "behencho",
  "benchod", "bhosdi", "bhosad",
];
/** Not "beat you" or "kill it", which are normal cricket talk. */
const threats = [
  /\b(i|we)( will|'ll|ll| am going to| are going to| gonna| wanna| want to)? (kill|murder|stab|shoot|rape) (you|u|ya|your (family|mother|mom|sister|kids))\b/,
  /\b(kill|hang|shoot) (yourself|urself|yourselves)\b/,
  /\b(go|hope you|you should) die\b/,
  /\u{1f595}/u, // Middle finger
];

const exact = new Set(exactWords.flatMap((w) => [w, `${w}s`]).map((w) => squeeze(normalise(w))));
const starts = wordStarts.map(squeeze);
const allWords = [...exactWords, ...wordStarts];

function wordIsAbusive(word: string): boolean {
  // f**k: a star can stand for any letter. One letter alone is too little to go on.
  if (word.includes("*") && word.length >= 4 && (word.match(/[a-z]/g) ?? []).length >= 2) {
    const pattern = new RegExp(`^${word.replace(/[^a-z*]/g, "").replace(/\*/g, ".")}`);
    if (allWords.some((w) => pattern.test(w))) return true;
  }
  const letters = word.replace(/[@4310!$57]/g, (c) => lookalikes[c] ?? c);
  // Not squeezed, because "Niger" is a country.
  if (/^nigg(er|a)s?$/.test(letters)) return true;
  const short = squeeze(letters);
  return exact.has(short) || starts.some((start) => short.startsWith(start));
}

export function isAbusive(text: string): boolean {
  const clean = normalise(text);
  if (threats.some((threat) => threat.test(clean))) return true;
  const words = clean.match(/[\p{L}\p{M}\p{N}@!$*]+/gu) ?? [];
  // "f u c k" and "f.u.c.k" arrive as single letters.
  const spelledOut = words.map((w) => (w.length === 1 ? w : " ")).join("").split(/ +/);
  return [...words, ...spelledOut.filter((w) => w.length > 2)].some(wordIsAbusive);
}

const safeWords = new Set(
  (`a about again ahead all am amazing an and another are at away back bad ball balls bat batsman
  batter batters batting beautiful best better big bold boom boundary bouncer bowl bowled bowler
  bowlers bowling brilliant but can captain catch caught chase chennai class classic clean close
  come congrats congratulations cover cricket crowd cut day defend delhi delivery did do done dot
  down drive drop dropped easy eden edge end enough every everyone excellent extra fan fans
  fantastic fast field fielder fielding final finish first five for form four fours from full game
  get go going gone good great guys half happy has have he hello here hey hi hit hits hitting how
  howzat huge hundred i in india innings is it its just keep keeper kolkata last lbw leg let lets
  look lost lovely luck magic man match maiden middle more much mumbai need needs needed never new
  next nice no not now of off ok okay on one only orange our out over overs partnership perfect
  pitch play played player players playing please point powerplay pressure pull ready required
  review run runs saved score scored seven shot shots sir six sixer sixes slow so spin spinner
  start still stop strike striker stumped stumps super superb swing target team ten thank thanks
  that the their them then there they this three time to today too toss total tough two umpire
  under up us very wait want was watch watching way we well what when who why wicket wickets wide
  will win winning wins with won wow yes yesterday yorker you your accha achha arre bahut bhai chalo
  gaya hai haan hoga jeet jeetega kya maza mast nahi nahin shabash wah yaar zabardast`)
    .split(/\s+/),
);

/** True for short, everyday cricket talk made only of harmless words, numbers and emoji. */
export function isPlainlySafe(text: string): boolean {
  const words = normalise(text).replace(/['\u2019]/g, "").match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  if (/[@*$]|https?:|www\./i.test(text)) return false;
  return words.length <= 12 && words.every((w) => safeWords.has(w) || /^\d{1,3}$/.test(w));
}