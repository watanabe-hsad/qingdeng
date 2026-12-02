import { existsSync, readFileSync, readdirSync } from "fs";
import { join } from "path";
import { APP_ROOT, type TrackId } from "./config";

export interface CuratedQuestionOverlay {
  stem?: string | null;
  options?: Record<string, string> | null;
  answer?: string | null;
  analysis?: string | null;
  hint?: string | null;
  /** Override the base item's missing-figure flag after a figure-free rewrite. */
  missingImage?: boolean | null;
  /** Exclude an unrecoverable source item from the bank entirely. */
  hide?: boolean;
  notes?: string;
}

export interface CuratedHandbookItem {
  t: string;
  f: string;
  n: string;
}

export interface CuratedHandbookChapter {
  id: string;
  t: string;
  items: CuratedHandbookItem[];
}

export interface CuratedHandbookBook {
  id: string;
  name: string;
  blurb: string;
  chapters: CuratedHandbookChapter[];
}

export interface MathKpOverride {
  subjectName: string;
  chapterName: string;
  kpId: string;
  kpName: string;
  kpIds: string[];
}

export const CURATED_DIR = join(APP_ROOT, "data", "curated");

const questionCache: Record<TrackId, Map<string, CuratedQuestionOverlay>> = {
  "953": new Map(),
  math: new Map(),
  en: new Map(),
  pol: new Map(),
  cs: new Map(),
};

const mathKpOverrides = new Map<string, MathKpOverride>();

const handbookBookOverrides = new Map<string, CuratedHandbookBook>();
const handbookItemOverrides = new Map<string, CuratedHandbookItem>();
const handbookMetaOverrides = new Map<string, { name?: string; blurb?: string }>();

function safeReadJson<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf-8")) as T;
  } catch (err) {
    console.warn(`[curated] Failed to parse ${filePath}:`, err);
    return null;
  }
}

export function loadCuratedOverlays() {
  for (const t of ["953", "math", "en", "pol", "cs"] as TrackId[]) {
    questionCache[t].clear();
    const singleFile = join(CURATED_DIR, `questions_${t}.json`);
    const single = safeReadJson<Record<string, CuratedQuestionOverlay>>(singleFile);
    if (single && typeof single === "object" && !Array.isArray(single)) {
      for (const [qid, ov] of Object.entries(single)) {
        if (ov && typeof ov === "object") questionCache[t].set(qid, ov);
      }
    }
    // Also support sharded curated files: questions_<track>_*.json
    if (existsSync(CURATED_DIR)) {
      const prefix = `questions_${t}_`;
      for (const fname of readdirSync(CURATED_DIR).sort()) {
        if (fname.startsWith(prefix) && fname.endsWith(".json")) {
          const shard = safeReadJson<Record<string, CuratedQuestionOverlay>>(join(CURATED_DIR, fname));
          if (shard && typeof shard === "object" && !Array.isArray(shard)) {
            for (const [qid, ov] of Object.entries(shard)) {
              if (ov && typeof ov === "object") {
                // Merge shards field-by-field so a later cleanup shard can
                // refine one field without discarding earlier stem/answer work.
                const prev = questionCache[t].get(qid);
                questionCache[t].set(qid, prev ? { ...prev, ...ov } : ov);
              }
            }
          }
        }
      }
    }
  }

  mathKpOverrides.clear();
  if (process.env.SKIP_MATH_KP_OVERRIDES !== "1") {
    const mathKpFile = safeReadJson<Record<string, MathKpOverride>>(join(CURATED_DIR, "math_kp_overrides.json"));
    if (mathKpFile && typeof mathKpFile === "object") {
      for (const [qid, ov] of Object.entries(mathKpFile)) {
        if (ov && ov.kpId && Array.isArray(ov.kpIds)) {
          mathKpOverrides.set(qid, ov);
        }
      }
    }
  }

  handbookBookOverrides.clear();
  handbookItemOverrides.clear();
  handbookMetaOverrides.clear();

  if (existsSync(CURATED_DIR)) {
    for (const fname of readdirSync(CURATED_DIR).sort()) {
      if (
        fname.startsWith("handbook_") &&
        fname.endsWith(".json") &&
        fname !== "handbook_overrides.json" &&
        fname !== "handbook_meta.json"
      ) {
        const book = safeReadJson<CuratedHandbookBook>(join(CURATED_DIR, fname));
        if (book && book.id && Array.isArray(book.chapters)) {
          handbookBookOverrides.set(book.id, book);
        }
      }
    }
    const itemOvs = safeReadJson<Record<string, CuratedHandbookItem>>(join(CURATED_DIR, "handbook_overrides.json"));
    if (itemOvs && typeof itemOvs === "object") {
      for (const [k, v] of Object.entries(itemOvs)) {
        if (v && v.t && v.f) handbookItemOverrides.set(k, v);
      }
    }
    const metaOvs = safeReadJson<Record<string, { name?: string; blurb?: string }>>(
      join(CURATED_DIR, "handbook_meta.json")
    );
    if (metaOvs && typeof metaOvs === "object") {
      for (const [k, v] of Object.entries(metaOvs)) {
        if (v && typeof v === "object") handbookMetaOverrides.set(k, v);
      }
    }
  }
}

loadCuratedOverlays();

export function getCuratedQuestionOverlay(track: TrackId, questionId: string): CuratedQuestionOverlay | null {
  return questionCache[track]?.get(questionId) || null;
}

export function getCuratedQuestionIdSet(track: TrackId): Set<string> {
  return new Set(questionCache[track]?.keys() || []);
}

export function getCuratedHandbookBook(bookId: string): CuratedHandbookBook | null {
  return handbookBookOverrides.get(bookId) || null;
}

export function getAllCuratedHandbookBooks(): CuratedHandbookBook[] {
  return [...handbookBookOverrides.values()];
}

export function getCuratedHandbookItem(bookId: string, chapterId: string, itemIndex: number): CuratedHandbookItem | null {
  return handbookItemOverrides.get(`${bookId}::${chapterId}::${itemIndex}`) || null;
}

export function getCuratedHandbookMeta(bookId: string): { name?: string; blurb?: string } | null {
  return handbookMetaOverrides.get(bookId) || null;
}

export function getMathKpOverride(questionId: string): MathKpOverride | null {
  return mathKpOverrides.get(questionId) || null;
}
