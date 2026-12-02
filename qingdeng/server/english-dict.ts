import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { APP_ROOT, QINGDENG_DATA } from "./config";

export interface CollocationMatch {
  /** Canonical collocation form, e.g. "give rise to" or "take ... into account" */
  phrase: string;
  /** Concise Chinese meaning */
  meaning: string;
  /** Optional short tag: 动词短语 / 介词搭配 / 固定搭配 / 固定句式 / 常考习语 */
  kind?: string;
  /** Exact surface span matched inside the current sentence (context matches only) */
  matchedText?: string;
  /** "contains" = clicked word is part of the phrase; "nearby" = adjacent to / inside phrase gap */
  relation?: "contains" | "nearby";
}

export interface WordLookupResult {
  found: boolean;
  query: string;
  word: string | null;
  definition: string | null;
  /** Set when the clicked form was resolved to a different dictionary headword. */
  baseWord: string | null;
  exact: boolean;
  suggestions: string[];
  /** Collocations detected around the clicked word in the current sentence */
  contextPhrases: CollocationMatch[];
  /** Common Kaoyan collocations for the clicked content word */
  relatedPhrases: CollocationMatch[];
}

export interface WordLookupOptions {
  context?: string;
  offset?: number;
}

interface RawCollocationEntry {
  phrase: string;
  meaning: string;
  kind?: string;
  maxGap?: number;
  allowComma?: boolean;
}

type PatternElem =
  | { type: "word"; lemma: string; isBe?: boolean; isPossessive?: boolean; isIndefArt?: boolean }
  | { type: "gap"; min: number; max: number; allowComma: boolean };

interface CompiledPattern {
  entry: RawCollocationEntry;
  elems: PatternElem[];
  fixedCount: number;
  hasLeadingBe: boolean;
  hasGapElem: boolean;
  hasContentWord: boolean;
  anchorLemmas: string[];
}

interface SentenceToken {
  text: string;
  lower: string;
  start: number;
  end: number;
  lemmas: string[];
  breakBefore: boolean;
  commaBefore: boolean;
}

// Irregular verb/noun/adjective inflections -> canonical lemma
const IRREGULAR_LEMMAS: Record<string, string> = {
  am: "be",
  is: "be",
  are: "be",
  was: "be",
  were: "be",
  been: "be",
  being: "be",
  has: "have",
  had: "have",
  having: "have",
  does: "do",
  did: "do",
  done: "do",
  doing: "do",
  goes: "go",
  went: "go",
  gone: "go",
  going: "go",
  came: "come",
  coming: "come",
  gave: "give",
  given: "give",
  giving: "give",
  took: "take",
  taken: "take",
  taking: "take",
  made: "make",
  making: "make",
  got: "get",
  gotten: "get",
  getting: "get",
  brought: "bring",
  putting: "put",
  setting: "set",
  cutting: "cut",
  shutting: "shut",
  letting: "let",
  running: "run",
  ran: "run",
  drew: "draw",
  drawn: "draw",
  laid: "lay",
  laying: "lay",
  lain: "lie",
  lying: "lie",
  led: "lead",
  held: "hold",
  kept: "keep",
  left: "leave",
  leaving: "leave",
  lost: "lose",
  losing: "lose",
  found: "find",
  stood: "stand",
  struck: "strike",
  striking: "strike",
  shedding: "shed",
  casting: "cast",
  threw: "throw",
  thrown: "throw",
  fell: "fall",
  fallen: "fall",
  rose: "rise",
  risen: "rise",
  rising: "rise",
  arose: "arise",
  arisen: "arise",
  arising: "arise",
  bore: "bear",
  borne: "bear",
  born: "bear",
  broke: "break",
  broken: "break",
  built: "build",
  caught: "catch",
  chose: "choose",
  chosen: "choose",
  choosing: "choose",
  clung: "cling",
  dealt: "deal",
  drove: "drive",
  driven: "drive",
  driving: "drive",
  ate: "eat",
  eaten: "eat",
  felt: "feel",
  fought: "fight",
  flew: "fly",
  flown: "fly",
  forbade: "forbid",
  forbidden: "forbid",
  forgot: "forget",
  forgotten: "forget",
  forgetting: "forget",
  forgave: "forgive",
  forgiven: "forgive",
  froze: "freeze",
  frozen: "freeze",
  grew: "grow",
  grown: "grow",
  hung: "hang",
  heard: "hear",
  hid: "hide",
  hidden: "hide",
  hiding: "hide",
  knew: "know",
  known: "know",
  lent: "lend",
  lit: "light",
  meant: "mean",
  met: "meet",
  mistook: "mistake",
  mistaken: "mistake",
  overcame: "overcome",
  paid: "pay",
  proven: "prove",
  proving: "prove",
  rang: "ring",
  rung: "ring",
  said: "say",
  saw: "see",
  seen: "see",
  sought: "seek",
  sold: "sell",
  sent: "send",
  shook: "shake",
  shaken: "shake",
  shaking: "shake",
  shone: "shine",
  shot: "shoot",
  shown: "show",
  shrank: "shrink",
  shrunk: "shrink",
  sang: "sing",
  sung: "sing",
  sank: "sink",
  sunk: "sink",
  sat: "sit",
  sitting: "sit",
  slept: "sleep",
  slid: "slide",
  spoke: "speak",
  spoken: "speak",
  sped: "speed",
  spent: "spend",
  spun: "spin",
  sprang: "spring",
  sprung: "spring",
  stole: "steal",
  stolen: "steal",
  stuck: "stick",
  stung: "sting",
  strode: "stride",
  strove: "strive",
  striven: "strive",
  striving: "strive",
  swore: "swear",
  sworn: "swear",
  swept: "sweep",
  swam: "swim",
  swum: "swim",
  swung: "swing",
  taught: "teach",
  tore: "tear",
  torn: "tear",
  told: "tell",
  thought: "think",
  trod: "tread",
  trodden: "tread",
  underwent: "undergo",
  undergone: "undergo",
  understood: "understand",
  undertook: "undertake",
  undertaken: "undertake",
  undid: "undo",
  undone: "undo",
  upheld: "uphold",
  woke: "wake",
  woken: "wake",
  wore: "wear",
  worn: "wear",
  wove: "weave",
  woven: "weave",
  wept: "weep",
  won: "win",
  winning: "win",
  wound: "wind",
  withdrew: "withdraw",
  withdrawn: "withdraw",
  withheld: "withhold",
  withstood: "withstand",
  wrung: "wring",
  wrote: "write",
  written: "write",
  writing: "write",
  became: "become",
  becoming: "become",
  began: "begin",
  begun: "begin",
  beginning: "begin",
  bent: "bend",
  bound: "bind",
  bit: "bite",
  bitten: "bite",
  blew: "blow",
  blown: "blow",
  bred: "breed",
  crept: "creep",
  dug: "dig",
  digging: "dig",
  fed: "feed",
  fled: "flee",
  flung: "fling",
  knelt: "kneel",
  leapt: "leap",
  sowed: "sow",
  sown: "sow",
  spilt: "spill",
  stank: "stink",
  stunk: "stink",
  men: "man",
  women: "woman",
  children: "child",
  feet: "foot",
  teeth: "tooth",
  lives: "life",
  halves: "half",
  criteria: "criterion",
  phenomena: "phenomenon",
  analyses: "analysis",
  crises: "crisis",
  bases: "basis",
  theses: "thesis",
  hypotheses: "hypothesis",
  indices: "index",
};

const SPELLING_NORM: Record<string, string> = {
  favour: "favor",
  favours: "favor",
  favoured: "favor",
  favouring: "favor",
  honour: "honor",
  honours: "honor",
  honoured: "honor",
  labour: "labor",
  behaviour: "behavior",
  colour: "color",
  centre: "center",
  centres: "center",
  centred: "center",
  centring: "center",
  analyse: "analyze",
  analysed: "analyze",
  analysing: "analyze",
  realise: "realize",
  realised: "realize",
  criticise: "criticize",
  criticised: "criticize",
  recognise: "recognize",
  recognised: "recognize",
  emphasise: "emphasize",
  emphasised: "emphasize",
  organise: "organize",
  organised: "organize",
  specialise: "specialize",
  specialised: "specialize",
  specialising: "specialize",
  characterise: "characterize",
  characterised: "characterize",
  defence: "defense",
  offence: "offense",
  practise: "practice",
  towards: "toward",
  forwards: "forward",
  backwards: "backward",
  afterwards: "afterward",
  amongst: "among",
  whilst: "while",
  sceptical: "skeptical",
  fulfil: "fulfill",
  fulfilled: "fulfill",
  judgement: "judgment",
  grey: "gray",
  fuelled: "fuel",
  fuelling: "fuel",
  enquire: "inquire",
  enquired: "inquire",
  enquiring: "inquire",
};

const COPULA_SET = new Set([
  "be",
  "am",
  "is",
  "are",
  "was",
  "were",
  "been",
  "being",
  "become",
  "becomes",
  "became",
  "becoming",
  "remain",
  "remains",
  "remained",
  "seem",
  "seems",
  "seemed",
  "appear",
  "appears",
  "appeared",
  "feel",
  "feels",
  "felt",
  "stay",
  "stays",
  "stayed",
  "grow",
  "grows",
  "grew",
  "get",
  "gets",
  "got",
  "gotten",
]);

const POSSESSIVE_SET = new Set(["my", "your", "his", "her", "its", "our", "their", "one's"]);

const ADVERB_BRIDGE_SET = new Set([
  "not",
  "never",
  "no",
  "also",
  "still",
  "always",
  "often",
  "very",
  "quite",
  "rather",
  "too",
  "so",
  "more",
  "most",
  "less",
  "least",
  "far",
  "much",
  "even",
  "just",
  "only",
  "already",
  "yet",
  "now",
  "ever",
  "both",
  "all",
  "almost",
  "often",
  "seldom",
]);

const FUNCTION_WORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "in",
  "on",
  "at",
  "to",
  "for",
  "by",
  "with",
  "from",
  "into",
  "onto",
  "upon",
  "out",
  "up",
  "down",
  "off",
  "over",
  "under",
  "about",
  "after",
  "before",
  "between",
  "through",
  "without",
  "within",
  "as",
  "be",
  "am",
  "is",
  "are",
  "was",
  "were",
  "been",
  "being",
  "have",
  "has",
  "had",
  "do",
  "does",
  "did",
  "can",
  "could",
  "will",
  "would",
  "shall",
  "should",
  "may",
  "might",
  "must",
  "it",
  "its",
  "one",
  "one's",
  "not",
  "no",
  "nor",
  "or",
  "and",
  "but",
  "so",
  "if",
  "than",
  "then",
  "that",
  "this",
  "these",
  "those",
  "there",
  "here",
  "where",
  "when",
  "why",
  "how",
  "who",
  "whom",
  "whose",
  "which",
  "what",
  "all",
  "any",
  "both",
  "each",
  "few",
  "more",
  "most",
  "other",
  "another",
  "some",
  "such",
  "only",
  "own",
  "same",
  "too",
  "very",
  "just",
  "also",
  "even",
  "still",
  "yet",
  "much",
  "many",
  "either",
  "neither",
  "whether",
]);

let dictionary: Map<string, string> | null = null;
let headwords: string[] = [];
let collocationsLoaded = false;
const collocationByPhrase = new Map<string, RawCollocationEntry>();
const contextIndex = new Map<string, CompiledPattern[]>();
const relatedIndex = new Map<string, RawCollocationEntry[]>();

function normalize(raw: string): string {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizePhraseKey(raw: string): string {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/…/g, "...")
    .replace(/\s+/g, " ")
    .trim();
}

function loadDictionary(): Map<string, string> {
  if (dictionary) return dictionary;
  const candidates = [
    join(QINGDENG_DATA, "en-dict.json"),
    join(APP_ROOT, "bank", "data", "en-dict.json"),
  ];
  const file = candidates.find((path) => existsSync(path));
  const next = new Map<string, string>();
  if (file) {
    try {
      const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
      for (const [key, value] of Object.entries(raw)) {
        const word = normalize(key);
        const def = typeof value === "string" ? value.trim() : "";
        if (!word || !def || next.has(word)) continue;
        next.set(word, def);
      }
    } catch (err) {
      console.warn("[english-dict] failed to load dictionary:", err);
    }
  }
  dictionary = next;
  headwords = [...next.keys()].sort();
  return next;
}

function stripPossessive(word: string): string[] {
  if (word.endsWith("'s")) return [word.slice(0, -2)];
  if (word.endsWith("s'")) return [word.slice(0, -2), `${word.slice(0, -2)}s`];
  if (word.endsWith("'")) return [word.slice(0, -1)];
  return [];
}

/** Conservative morphology fallbacks for words the dictionary lists only as base forms. */
function morphologicalForms(word: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>([word]);
  const add = (candidate: string) => {
    if (candidate && !seen.has(candidate) && candidate.length >= 2) {
      seen.add(candidate);
      out.push(candidate);
    }
  };

  if (SPELLING_NORM[word]) add(SPELLING_NORM[word]);
  if (IRREGULAR_LEMMAS[word]) add(IRREGULAR_LEMMAS[word]);

  if (word.includes("-")) {
    const parts = word.split("-").filter(Boolean);
    for (let i = parts.length - 1; i >= 0; i--) add(parts[i]);
  }
  if (word.includes("'")) {
    add(word.slice(0, word.indexOf("'")));
  }

  if (/[^aeiou]ies$/.test(word)) add(`${word.slice(0, -3)}y`);
  if (/[^aeiou]ied$/.test(word)) add(`${word.slice(0, -3)}y`);
  if (/[^aeiou]ves$/.test(word)) {
    add(`${word.slice(0, -3)}f`);
    add(`${word.slice(0, -3)}fe`);
  }
  if (/(?:ch|sh|x|z|s|o)es$/.test(word)) add(word.slice(0, -2));
  if (/[^aeiou]es$/.test(word)) {
    add(word.slice(0, -2));
    add(word.slice(0, -1));
  }
  if (/[^s]s$/.test(word) && !word.endsWith("ss")) add(word.slice(0, -1));
  if (word.endsWith("ed") && word.length > 3) {
    add(word.slice(0, -2));
    add(`${word.slice(0, -2)}e`);
    if (/([b-df-hj-np-tv-z])\1ed$/.test(word)) add(word.slice(0, -3));
  }
  if (word.endsWith("ing") && word.length > 4) {
    add(word.slice(0, -3));
    add(`${word.slice(0, -3)}e`);
    if (/([b-df-hj-np-tv-z])\1ing$/.test(word)) add(word.slice(0, -4));
    if (word.endsWith("ying")) add(`${word.slice(0, -4)}ie`);
  }
  if (/[^aeiou]er$/.test(word) && word.length > 3) {
    add(word.slice(0, -2));
    add(`${word.slice(0, -2)}e`);
    if (/([b-df-hj-np-tv-z])\1er$/.test(word)) add(word.slice(0, -3));
  }
  if (/[^aeiou]est$/.test(word) && word.length > 4) {
    add(word.slice(0, -3));
    add(`${word.slice(0, -3)}e`);
  }
  if (/[^aeiou]ly$/.test(word) && word.length > 4) {
    add(word.slice(0, -2));
    add(`${word.slice(0, -1)}e`);
  }
  return out;
}

/** Generate candidate lemmas for matching a surface token inside a sentence. */
function tokenLemmas(rawLower: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (w: string) => {
    if (!w || seen.has(w)) return;
    seen.add(w);
    out.push(w);
  };

  add(rawLower);
  const spelt = SPELLING_NORM[rawLower];
  if (spelt) add(spelt);

  if (rawLower === "an") add("a");
  if (POSSESSIVE_SET.has(rawLower)) add("one's");
  if (COPULA_SET.has(rawLower)) add("be");
  if (IRREGULAR_LEMMAS[rawLower]) add(IRREGULAR_LEMMAS[rawLower]);

  for (const s of stripPossessive(rawLower)) add(s);
  for (const m of morphologicalForms(rawLower)) {
    add(m);
    if (SPELLING_NORM[m]) add(SPELLING_NORM[m]);
    if (IRREGULAR_LEMMAS[m]) add(IRREGULAR_LEMMAS[m]);
  }
  return out;
}

function isAdverbBridge(lower: string): boolean {
  if (ADVERB_BRIDGE_SET.has(lower)) return true;
  if (lower.length >= 4 && lower.endsWith("ly") && !/^(only|rely|apply|supply|comply|reply|imply|ally)$/.test(lower)) {
    return true;
  }
  return false;
}

function phraseSkeleton(phrase: string): string {
  return phrase
    .toLowerCase()
    .replace(/\s*\.\.\.\s*/g, " ")
    .replace(/\b(?:the|a|an)\b/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => SPELLING_NORM[t] || t)
    .join(" ");
}

function compileSingleVariant(
  entry: RawCollocationEntry,
  rawTokens: string[],
  hasLeadingBe: boolean
): CompiledPattern | null {
  const elems: PatternElem[] = [];
  const anchorSet = new Set<string>();
  let fixedCount = 0;
  let hasContentWord = false;
  let hasGapElem = false;
  const defaultGap = entry.maxGap ?? 4;
  const allowComma = Boolean(entry.allowComma);

  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    if (tok === "..." || tok === "…") {
      elems.push({ type: "gap", min: 0, max: defaultGap, allowComma });
      hasGapElem = true;
      continue;
    }
    const norm = SPELLING_NORM[tok] || tok;
    const isBe = i === 0 && hasLeadingBe && norm === "be";
    const isPossessive = norm === "one's";
    const isIndefArt = norm === "a" || norm === "an";
    const canonical = isIndefArt ? "a" : norm;

    elems.push({
      type: "word",
      lemma: canonical,
      isBe,
      isPossessive,
      isIndefArt,
    });
    fixedCount++;
    if (!isBe) {
      anchorSet.add(canonical);
      if (!FUNCTION_WORDS.has(canonical)) hasContentWord = true;
    }
  }

  if (fixedCount < 2 || anchorSet.size === 0) return null;
  return {
    entry,
    elems,
    fixedCount,
    hasLeadingBe,
    hasGapElem,
    hasContentWord,
    anchorLemmas: [...anchorSet],
  };
}

function indexCompiledPattern(pattern: CompiledPattern) {
  for (const lemma of pattern.anchorLemmas) {
    let bucket = contextIndex.get(lemma);
    if (!bucket) {
      bucket = [];
      contextIndex.set(lemma, bucket);
    }
    bucket.push(pattern);
  }
}

function loadCollocations(): void {
  if (collocationsLoaded) return;
  collocationsLoaded = true;

  const curatedEntries: RawCollocationEntry[] = [];
  const collFile = join(APP_ROOT, "data", "curated", "en_collocations.json");
  if (existsSync(collFile)) {
    try {
      const parsed = JSON.parse(readFileSync(collFile, "utf8")) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (!item || typeof item !== "object") continue;
          const phrase = normalizePhraseKey(String((item as any).phrase || ""));
          const meaning = String((item as any).meaning || "").trim();
          if (!phrase || !meaning || !phrase.includes(" ")) continue;
          if (collocationByPhrase.has(phrase)) continue;
          const entry: RawCollocationEntry = {
            phrase,
            meaning,
            kind: typeof (item as any).kind === "string" ? (item as any).kind : undefined,
            maxGap: typeof (item as any).maxGap === "number" ? (item as any).maxGap : undefined,
            allowComma: Boolean((item as any).allowComma),
          };
          collocationByPhrase.set(phrase, entry);
          curatedEntries.push(entry);
        }
      }
    } catch (err) {
      console.warn("[english-dict] failed to load en_collocations.json:", err);
    }
  }

  // Merge any multi-word entries from base en-dict.json that aren't already in curated collocations
  const curatedSkeletons = new Set(curatedEntries.map((e) => phraseSkeleton(e.phrase)));
  const dict = loadDictionary();
  for (const [key, def] of dict.entries()) {
    if (!key.includes(" ")) continue;
    const phrase = normalizePhraseKey(key);
    if (collocationByPhrase.has(phrase)) continue;
    // Skip redundant spelling or contiguous duplicate of an already-curated collocation
    if (curatedSkeletons.has(phraseSkeleton(phrase))) continue;
    const entry: RawCollocationEntry = {
      phrase,
      meaning: def,
      kind: "固定搭配",
    };
    collocationByPhrase.set(phrase, entry);
    curatedEntries.push(entry);
  }

  // Compile patterns & populate inverted indexes
  for (const entry of curatedEntries) {
    const rawTokens = entry.phrase.split(/\s+/).filter(Boolean);
    const startsWithBe = rawTokens[0] === "be" && rawTokens.length >= 3;

    const fullPattern = compileSingleVariant(entry, rawTokens, startsWithBe);
    if (fullPattern) indexCompiledPattern(fullPattern);

    // For `be + adj/participle + prep` (e.g. `be subject to`, `be based on`),
    // also compile a participial/post-modifier variant without leading `be`.
    if (startsWithBe) {
      const bareTokens = rawTokens.slice(1);
      const nonGapCount = bareTokens.filter((t) => t !== "..." && t !== "…").length;
      if (nonGapCount >= 2) {
        const barePattern = compileSingleVariant(entry, bareTokens, false);
        if (barePattern) indexCompiledPattern(barePattern);
      }
    }

    // Index under content words for `relatedPhrases`
    const contentWords = rawTokens
      .filter((t) => t !== "..." && t !== "…")
      .map((t) => SPELLING_NORM[t] || t)
      .filter((t) => !FUNCTION_WORDS.has(t));

    const uniqueContent = [...new Set(contentWords)];
    for (const cw of uniqueContent) {
      let list = relatedIndex.get(cw);
      if (!list) {
        list = [];
        relatedIndex.set(cw, list);
      }
      list.push(entry);
    }
  }

  // Sort each relatedIndex bucket: prefer phrases where the content word appears earlier / shorter iconic phrases
  for (const [cw, list] of relatedIndex.entries()) {
    list.sort((a, b) => {
      const aTokens = a.phrase.split(/\s+/);
      const bTokens = b.phrase.split(/\s+/);
      const aPos = aTokens.findIndex((t) => (SPELLING_NORM[t] || t) === cw);
      const bPos = bTokens.findIndex((t) => (SPELLING_NORM[t] || t) === cw);
      const aLead = aPos === 0 || (aTokens[0] === "be" && aPos === 1) ? 0 : 1;
      const bLead = bPos === 0 || (bTokens[0] === "be" && bPos === 1) ? 0 : 1;
      if (aLead !== bLead) return aLead - bLead;
      return aTokens.length - bTokens.length || a.phrase.localeCompare(b.phrase);
    });
  }
}

function tokenizeSentence(sentence: string): SentenceToken[] {
  const re = /[A-Za-z]+(?:['’][A-Za-z]+)*(?:-[A-Za-z]+)*/g;
  const tokens: SentenceToken[] = [];
  let prevEnd = 0;
  for (const m of sentence.matchAll(re)) {
    const start = m.index ?? 0;
    const text = m[0];
    const end = start + text.length;
    const gap = tokens.length > 0 ? sentence.slice(prevEnd, start) : "";
    const breakBefore = /[;:.!?()[\]—–\n]/.test(gap);
    const commaBefore = gap.includes(",");
    const lower = text
      .toLowerCase()
      .replace(/[’‘`´]/g, "'")
      .replace(/[‐‑‒–—−]/g, "-");
    tokens.push({
      text,
      lower,
      start,
      end,
      lemmas: tokenLemmas(lower),
      breakBefore,
      commaBefore,
    });
    prevEnd = end;
  }
  return tokens;
}

function matchesElem(tok: SentenceToken, elem: Extract<PatternElem, { type: "word" }>): boolean {
  if (elem.isBe) return COPULA_SET.has(tok.lower);
  if (elem.isPossessive) return POSSESSIVE_SET.has(tok.lower) || tok.lower.endsWith("'s");
  if (elem.isIndefArt) return tok.lower === "a" || tok.lower === "an";
  return tok.lemmas.includes(elem.lemma);
}

interface InternalMatch {
  pattern: CompiledPattern;
  startTok: number;
  endTok: number;
  anchors: number[];
  gapTokens: number;
  relation: "contains" | "nearby";
  enclosing: boolean;
  score: number;
}

/** Recursively match pattern elements starting at `tokIdx` inside `tokens`. */
function matchPatternAt(
  pattern: CompiledPattern,
  tokens: SentenceToken[],
  startIdx: number
): { endTok: number; anchors: number[]; gapTokens: number } | null {
  const elems = pattern.elems;

  function step(
    eIdx: number,
    tIdx: number,
    anchors: number[],
    gapTokens: number
  ): { endTok: number; anchors: number[]; gapTokens: number } | null {
    if (eIdx >= elems.length) {
      return { endTok: anchors[anchors.length - 1] ?? tIdx - 1, anchors, gapTokens };
    }
    const elem = elems[eIdx];

    if (elem.type === "word") {
      if (tIdx >= tokens.length) return null;
      if (anchors.length > 0 && (tokens[tIdx].breakBefore || tokens[tIdx].commaBefore)) return null;
      if (!matchesElem(tokens[tIdx], elem)) return null;

      const nextAnchors = [...anchors, tIdx];
      // After a leading `be` copula, optionally skip 0..2 adverb modifiers (e.g. "are increasingly prone to")
      if (elem.isBe && eIdx === 0 && eIdx + 1 < elems.length && elems[eIdx + 1].type === "word") {
        // Try 0 adverbs first, then 1, then 2
        for (let adv = 0; adv <= 2; adv++) {
          const nextT = tIdx + 1 + adv;
          if (adv > 0) {
            const bridgeTok = tokens[tIdx + adv];
            if (!bridgeTok || bridgeTok.breakBefore || bridgeTok.commaBefore || !isAdverbBridge(bridgeTok.lower)) {
              break;
            }
          }
          const res = step(eIdx + 1, nextT, nextAnchors, gapTokens + adv);
          if (res) return res;
        }
        return null;
      }

      return step(eIdx + 1, tIdx + 1, nextAnchors, gapTokens);
    }

    // Gap wildcard: try shortest gap first (0..elem.max)
    for (let g = elem.min; g <= elem.max; g++) {
      const nextT = tIdx + g;
      if (nextT >= tokens.length) break;
      if (g > 0) {
        const skippedTok = tokens[tIdx + g - 1];
        if (skippedTok.breakBefore) break;
        if (skippedTok.commaBefore && !elem.allowComma) break;
      }
      // Also check punctuation right before the token after the gap
      if (nextT > tIdx && tokens[nextT].breakBefore) break;
      if (nextT > tIdx && tokens[nextT].commaBefore && !elem.allowComma) break;

      const res = step(eIdx + 1, nextT, anchors, gapTokens + g);
      if (res) return res;
    }
    return null;
  }

  return step(0, startIdx, [], 0);
}

function hasHardBreakBetween(tokens: SentenceToken[], a: number, b: number): boolean {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  for (let i = lo + 1; i <= hi; i++) {
    if (tokens[i]?.breakBefore) return true;
  }
  return false;
}

function hasClauseBreakBetween(tokens: SentenceToken[], a: number, b: number): boolean {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  for (let i = lo + 1; i <= hi; i++) {
    if (tokens[i]?.breakBefore || tokens[i]?.commaBefore) return true;
  }
  return false;
}

function findContextCollocations(
  sentence: string,
  clickedQuery: string,
  charOffset?: number
): CollocationMatch[] {
  loadCollocations();
  const cleanSentence = sentence.trim();
  if (!cleanSentence || cleanSentence.length < 3) return [];

  const tokens = tokenizeSentence(cleanSentence);
  if (tokens.length < 2) return [];

  const normClicked = normalize(clickedQuery);
  let targetIdx = -1;

  if (typeof charOffset === "number" && Number.isFinite(charOffset) && charOffset >= 0) {
    // Prefer token covering charOffset, else nearest token matching clicked word
    let bestDist = Infinity;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (charOffset >= t.start && charOffset <= t.end) {
        targetIdx = i;
        break;
      }
      if (t.lower === normClicked || t.lemmas.includes(normClicked)) {
        const dist = Math.abs(t.start - charOffset);
        if (dist < bestDist) {
          bestDist = dist;
          targetIdx = i;
        }
      }
    }
  }

  if (targetIdx < 0) {
    targetIdx = tokens.findIndex((t) => t.lower === normClicked || t.lemmas.includes(normClicked));
  }
  if (targetIdx < 0) return [];

  // Collect candidate compiled patterns indexed by lemmas near targetIdx
  const candidates = new Set<CompiledPattern>();
  const winLo = Math.max(0, targetIdx - 4);
  const winHi = Math.min(tokens.length - 1, targetIdx + 3);
  for (let i = winLo; i <= winHi; i++) {
    if (i !== targetIdx && hasHardBreakBetween(tokens, targetIdx, i)) continue;
    for (const lemma of tokens[i].lemmas) {
      const bucket = contextIndex.get(lemma);
      if (!bucket) continue;
      for (const pat of bucket) candidates.add(pat);
    }
  }

  if (candidates.size === 0) return [];

  const searchLo = Math.max(0, targetIdx - 10);
  const searchHi = Math.min(tokens.length - 1, targetIdx + 3);
  const rawMatches: InternalMatch[] = [];

  for (const pat of candidates) {
    for (let s = searchLo; s <= searchHi; s++) {
      const firstElem = pat.elems[0];
      if (firstElem.type === "word" && !matchesElem(tokens[s], firstElem)) continue;

      const hit = matchPatternAt(pat, tokens, s);
      if (!hit) continue;

      const { endTok, anchors, gapTokens } = hit;
      const contains = anchors.includes(targetIdx);
      const enclosing = !contains && s <= targetIdx && targetIdx <= endTok;
      const edgeDist = contains || enclosing ? 0 : Math.min(Math.abs(targetIdx - s), Math.abs(targetIdx - endTok));

      if (!contains && !enclosing) {
        // Adjacent nearby phrase: within 3 tokens in the same clause (no comma/hard break) with a content word
        if (edgeDist > 3) continue;
        if (!pat.hasContentWord) continue;
        if (hasClauseBreakBetween(tokens, targetIdx, s) || hasClauseBreakBetween(tokens, targetIdx, endTok)) {
          continue;
        }
      }

      const relation: "contains" | "nearby" = contains ? "contains" : "nearby";
      const score =
        (contains ? 1000 : enclosing ? 450 : 200 - edgeDist * 50) +
        pat.fixedCount * 45 +
        (pat.hasLeadingBe ? 18 : 0) +
        (pat.hasContentWord ? 20 : 0) -
        (pat.hasGapElem && gapTokens === 0 ? 15 : 0) -
        gapTokens * 8;

      rawMatches.push({
        pattern: pat,
        startTok: s,
        endTok,
        anchors,
        gapTokens,
        relation,
        enclosing,
        score,
      });
    }
  }

  if (rawMatches.length === 0) return [];

  // Sort best first
  rawMatches.sort((a, b) => b.score - a.score || a.gapTokens - b.gapTokens);

  // Deduplicate by canonical phrase and suppress strictly subsumed shorter spans
  const kept: InternalMatch[] = [];
  const seenPhrases = new Set<string>();

  for (const m of rawMatches) {
    if (seenPhrases.has(m.pattern.entry.phrase)) continue;

    // Drop if every anchor of `m` is already covered by a higher-scored match with more fixed words
    const subsumed = kept.some((prev) => {
      if (prev.startTok > m.startTok || prev.endTok < m.endTok) return false;
      const prevSet = new Set(prev.anchors);
      const allAnchorsCovered = m.anchors.every((a) => prevSet.has(a));
      return allAnchorsCovered && prev.pattern.fixedCount >= m.pattern.fixedCount;
    });
    if (subsumed) continue;

    // Limit nearby noise once we already have direct contains matches
    const containsCount = kept.filter((k) => k.relation === "contains").length;
    const nearbyCount = kept.filter((k) => k.relation === "nearby").length;
    if (m.relation === "nearby") {
      if (containsCount >= 2) continue;
      if (containsCount >= 1 && nearbyCount >= 1) continue;
      if (nearbyCount >= 2) continue;
    }

    seenPhrases.add(m.pattern.entry.phrase);
    kept.push(m);
    if (kept.length >= 4) break;
  }

  return kept.map((m) => ({
    phrase: m.pattern.entry.phrase,
    meaning: m.pattern.entry.meaning,
    kind: m.pattern.entry.kind,
    matchedText: cleanSentence.slice(tokens[m.startTok].start, tokens[m.endTok].end),
    relation: m.relation,
  }));
}

function findRelatedCollocations(
  word: string | null,
  query: string,
  excludePhrases: Set<string>
): CollocationMatch[] {
  loadCollocations();
  const keysToTry: string[] = [];
  const addKey = (k: string | null | undefined) => {
    if (!k) return;
    const norm = SPELLING_NORM[k] || k;
    if (norm && !FUNCTION_WORDS.has(norm) && !keysToTry.includes(norm)) {
      keysToTry.push(norm);
    }
  };

  addKey(word);
  addKey(query);
  for (const m of morphologicalForms(query)) addKey(m);

  const out: CollocationMatch[] = [];
  const seen = new Set<string>(excludePhrases);
  const seenSkeletons = new Set<string>([...excludePhrases].map(phraseSkeleton));

  for (const key of keysToTry) {
    const bucket = relatedIndex.get(key);
    if (!bucket) continue;
    for (const entry of bucket) {
      if (seen.has(entry.phrase)) continue;
      const skel = phraseSkeleton(entry.phrase);
      if (
        seenSkeletons.has(skel) ||
        [...seenSkeletons].some((s) => s.includes(skel) || skel.includes(s))
      ) {
        continue;
      }
      seen.add(entry.phrase);
      seenSkeletons.add(skel);
      out.push({
        phrase: entry.phrase,
        meaning: entry.meaning,
        kind: entry.kind,
      });
      if (out.length >= 4) return out;
    }
  }
  return out;
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  const prev = new Array(b.length + 1).fill(0).map((_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let last = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const old = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1));
      last = old;
    }
  }
  return prev[b.length];
}

function suggestionsFor(word: string): string[] {
  loadDictionary();
  const prefix = word.slice(0, Math.max(2, Math.min(5, word.length - 1)));
  const pool = prefix ? headwords.filter((head) => head.startsWith(prefix)) : [];
  return pool
    .map((head) => ({ head, distance: editDistance(word, head) }))
    .filter((item) => item.distance <= 2)
    .sort((a, b) => a.distance - b.distance || a.head.localeCompare(b.head))
    .slice(0, 5)
    .map((item) => item.head);
}

/** Resolve a canonical collocation phrase (used when adding phrases to the FSRS vocab book). */
export function lookupEnglishCollocation(raw: string): { phrase: string; meaning: string; kind?: string } | null {
  loadCollocations();
  const key = normalizePhraseKey(raw);
  if (!key) return null;
  const direct = collocationByPhrase.get(key);
  if (direct) return { phrase: direct.phrase, meaning: direct.meaning, kind: direct.kind };
  return null;
}

export function lookupEnglishWord(raw: string, opts: WordLookupOptions = {}): WordLookupResult {
  const dict = loadDictionary();
  loadCollocations();

  // First check if raw is an exact multi-word collocation query (e.g. from vocab manual add)
  const phraseKey = normalizePhraseKey(raw);
  if (phraseKey.includes(" ")) {
    const coll = collocationByPhrase.get(phraseKey);
    if (coll) {
      return {
        found: true,
        query: phraseKey,
        word: coll.phrase,
        definition: coll.meaning,
        baseWord: null,
        exact: true,
        suggestions: [],
        contextPhrases: [],
        relatedPhrases: [],
      };
    }
    const dictPhrase = dict.get(phraseKey);
    if (dictPhrase) {
      return {
        found: true,
        query: phraseKey,
        word: phraseKey,
        definition: dictPhrase,
        baseWord: null,
        exact: true,
        suggestions: [],
        contextPhrases: [],
        relatedPhrases: [],
      };
    }
  }

  const query = normalize(raw);
  if (!query) {
    return {
      found: false,
      query,
      word: null,
      definition: null,
      baseWord: null,
      exact: false,
      suggestions: [],
      contextPhrases: [],
      relatedPhrases: [],
    };
  }

  const contextPhrases = opts.context
    ? findContextCollocations(opts.context, query, opts.offset)
    : [];
  const excludeSet = new Set(contextPhrases.map((c) => c.phrase));

  const exact = dict.get(query);
  if (exact) {
    const relatedPhrases = findRelatedCollocations(query, query, excludeSet);
    return {
      found: true,
      query,
      word: query,
      definition: exact,
      baseWord: null,
      exact: true,
      suggestions: [],
      contextPhrases,
      relatedPhrases,
    };
  }

  const candidates = [...stripPossessive(query), ...morphologicalForms(query)];
  for (const candidate of candidates) {
    const definition = dict.get(candidate);
    if (definition) {
      const relatedPhrases = findRelatedCollocations(candidate, query, excludeSet);
      return {
        found: true,
        query,
        word: candidate,
        definition,
        baseWord: candidate,
        exact: false,
        suggestions: [],
        contextPhrases,
        relatedPhrases,
      };
    }
  }

  const relatedPhrases = findRelatedCollocations(null, query, excludeSet);
  return {
    found: false,
    query,
    word: null,
    definition: null,
    baseWord: null,
    exact: false,
    suggestions: suggestionsFor(query),
    contextPhrases,
    relatedPhrases,
  };
}

export function englishDictionarySize(): number {
  return loadDictionary().size;
}

export function englishCollocationCount(): number {
  loadCollocations();
  return collocationByPhrase.size;
}
