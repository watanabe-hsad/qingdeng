import { appDb } from "./db";
import { lookupEnglishWord } from "./english-dict";
import { scheduleFsrs, type FsrsCardState, type FsrsRating, type MasteryLabel } from "./srs";

export interface VocabItem {
  id: number;
  word: string;
  surface: string;
  definition: string;
  contextSentence: string;
  sourceLabel: string;
  questionId: string;
  lookupCount: number;
  box: number;
  dueAt: number;
  mastery: MasteryLabel;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  lastReviewAt: number | null;
  createdAt: number;
  updatedAt: number;
  isDue: boolean;
}

export interface VocabSummary {
  total: number;
  dueCount: number;
  learningCount: number;
  masteredCount: number;
  reviewedToday: number;
  recentWords: Array<{
    id: number;
    word: string;
    definition: string;
    lookupCount: number;
    isDue: boolean;
  }>;
}

interface VocabRow {
  id: number;
  user_id: number;
  word: string;
  surface: string;
  definition: string;
  context_sentence: string;
  source_label: string;
  question_id: string;
  lookup_count: number;
  box: number;
  due_at: number;
  mastery: string;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  last_review_at: number | null;
  created_at: number;
  updated_at: number;
}

// High-frequency function words skipped during automatic passage click capture
// (users can still add them explicitly via the "+ 记生词" button).
const AUTO_SKIP_STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "if", "so", "as", "at", "by", "for", "from",
  "in", "into", "of", "off", "on", "out", "over", "to", "up", "with", "about", "after",
  "before", "between", "during", "through", "under", "without", "within", "than", "then",
  "be", "am", "is", "are", "was", "were", "been", "being",
  "do", "does", "did", "done", "have", "has", "had",
  "can", "could", "will", "would", "shall", "should", "may", "might", "must",
  "i", "me", "my", "mine", "we", "us", "our", "ours", "you", "your", "yours",
  "he", "him", "his", "she", "her", "hers", "it", "its", "they", "them", "their", "theirs",
  "this", "that", "these", "those", "there", "here", "where", "when", "why", "how",
  "who", "whom", "whose", "which", "what",
  "not", "no", "nor", "yes", "all", "any", "both", "each", "few", "more", "most",
  "other", "some", "such", "only", "own", "same", "too", "very", "just", "also", "now",
  "one", "two", "three", "first", "new", "make", "get", "go", "see", "use", "like",
]);

function rowToVocabItem(row: VocabRow, now = Date.now()): VocabItem {
  const mastery: MasteryLabel =
    row.mastery === "forgot" || row.mastery === "learning" || row.mastery === "mastered"
      ? row.mastery
      : "learning";
  return {
    id: row.id,
    word: row.word,
    surface: row.surface || row.word,
    definition: row.definition,
    contextSentence: row.context_sentence,
    sourceLabel: row.source_label,
    questionId: row.question_id,
    lookupCount: row.lookup_count,
    box: row.box,
    dueAt: row.due_at,
    mastery,
    stability: row.stability,
    difficulty: row.difficulty,
    reps: row.reps,
    lapses: row.lapses,
    lastReviewAt: row.last_review_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isDue: row.due_at <= now,
  };
}

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

export function isAutoSkipStopWord(word: string): boolean {
  const w = word.trim().toLowerCase();
  return w.length <= 2 || AUTO_SKIP_STOPWORDS.has(w);
}

export function getVocabSummary(userId: number): VocabSummary {
  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();

  const agg = appDb
    .query(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN due_at <= ? THEN 1 ELSE 0 END) AS due_cnt,
              SUM(CASE WHEN mastery = 'mastered' THEN 1 ELSE 0 END) AS mastered_cnt,
              SUM(CASE WHEN mastery != 'mastered' THEN 1 ELSE 0 END) AS learning_cnt,
              SUM(CASE WHEN last_review_at IS NOT NULL AND last_review_at >= ? THEN 1 ELSE 0 END) AS rev_today
       FROM english_vocab
       WHERE user_id = ?`
    )
    .get(now, todayMs, userId) as {
    total: number;
    due_cnt: number | null;
    mastered_cnt: number | null;
    learning_cnt: number | null;
    rev_today: number | null;
  };

  const recentRows = appDb
    .query(
      `SELECT id, word, definition, lookup_count, due_at
       FROM english_vocab
       WHERE user_id = ?
       ORDER BY (CASE WHEN due_at <= ? THEN 0 ELSE 1 END) ASC, due_at ASC, lookup_count DESC, updated_at DESC
       LIMIT 6`
    )
    .all(userId, now) as Array<{
    id: number;
    word: string;
    definition: string;
    lookup_count: number;
    due_at: number;
  }>;

  return {
    total: agg?.total || 0,
    dueCount: agg?.due_cnt || 0,
    learningCount: agg?.learning_cnt || 0,
    masteredCount: agg?.mastered_cnt || 0,
    reviewedToday: agg?.rev_today || 0,
    recentWords: recentRows.map((r) => ({
      id: r.id,
      word: r.word,
      definition: r.definition,
      lookupCount: r.lookup_count,
      isDue: r.due_at <= now,
    })),
  };
}

export function listVocab(
  userId: number,
  opts: {
    filter?: "due" | "all" | "learning" | "mastered";
    q?: string;
    limit?: number;
    offset?: number;
  } = {}
): { items: VocabItem[]; total: number; summary: VocabSummary } {
  const now = Date.now();
  const filter = opts.filter || "all";
  const q = cleanText(opts.q, 60).toLowerCase();
  const limit = Math.max(1, Math.min(200, Number(opts.limit) || 50));
  const offset = Math.max(0, Number(opts.offset) || 0);

  const where: string[] = ["user_id = ?"];
  const args: Array<string | number> = [userId];

  if (filter === "due") {
    where.push("due_at <= ?");
    args.push(now);
  } else if (filter === "learning") {
    where.push("mastery != 'mastered'");
  } else if (filter === "mastered") {
    where.push("mastery = 'mastered'");
  }

  if (q) {
    where.push("(lower(word) LIKE ? OR lower(surface) LIKE ? OR lower(definition) LIKE ?)");
    const like = `%${q}%`;
    args.push(like, like, like);
  }

  const whereSql = where.join(" AND ");
  const countRow = appDb
    .query(`SELECT COUNT(*) AS cnt FROM english_vocab WHERE ${whereSql}`)
    .get(...args) as { cnt: number };

  const orderSql =
    filter === "due"
      ? "due_at ASC, lookup_count DESC, updated_at DESC"
      : "updated_at DESC, id DESC";

  const rows = appDb
    .query(`SELECT * FROM english_vocab WHERE ${whereSql} ORDER BY ${orderSql} LIMIT ? OFFSET ?`)
    .all(...args, limit, offset) as VocabRow[];

  return {
    items: rows.map((r) => rowToVocabItem(r, now)),
    total: countRow?.cnt || 0,
    summary: getVocabSummary(userId),
  };
}

export function recordVocabLookup(
  userId: number,
  input: {
    word: string;
    surface?: string;
    definition?: string;
    contextSentence?: string;
    sourceLabel?: string;
    questionId?: string;
    auto?: boolean;
  }
): { saved: boolean; skippedStopWord: boolean; item: VocabItem | null; notFound?: boolean } {
  const rawWord = cleanText(input.word, 80);
  if (!rawWord) return { saved: false, skippedStopWord: false, item: null, notFound: true };

  const looked = lookupEnglishWord(rawWord);
  const headword = (looked.word || "").trim().toLowerCase();
  const definition = cleanText(looked.definition || input.definition || "", 500);
  if (!headword || !definition) {
    return { saved: false, skippedStopWord: false, item: null, notFound: true };
  }

  const surface = cleanText(input.surface || rawWord, 80) || headword;
  const contextSentence = cleanText(input.contextSentence, 320);
  const sourceLabel = cleanText(input.sourceLabel, 120);
  const questionId = cleanText(input.questionId, 80);
  const auto = input.auto !== false;
  const now = Date.now();

  const existing = appDb
    .query("SELECT * FROM english_vocab WHERE user_id = ? AND word = ?")
    .get(userId, headword) as VocabRow | null;

  if (existing) {
    // Avoid inflating lookup_count on rapid accidental double-clicks within 8s
    const shouldBump = now - existing.updated_at > 8_000;
    const nextCount = shouldBump ? existing.lookup_count + 1 : existing.lookup_count;
    const nextContext = contextSentence || existing.context_sentence;
    const nextSource = sourceLabel || existing.source_label;
    const nextQid = questionId || existing.question_id;
    const nextSurface = surface || existing.surface;

    // Looking up an already-known word again in reading signals forgetting: pull due_at to now
    const shouldRequeue = auto && shouldBump && existing.due_at > now;
    const nextDue = shouldRequeue ? now : existing.due_at;
    const nextMastery = shouldRequeue && existing.mastery === "mastered" ? "learning" : existing.mastery;

    appDb
      .query(
        `UPDATE english_vocab
         SET surface = ?, definition = ?, context_sentence = ?, source_label = ?, question_id = ?,
             lookup_count = ?, due_at = ?, mastery = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      )
      .run(
        nextSurface,
        definition,
        nextContext,
        nextSource,
        nextQid,
        nextCount,
        nextDue,
        nextMastery,
        now,
        existing.id,
        userId
      );

    const updated = appDb
      .query("SELECT * FROM english_vocab WHERE id = ? AND user_id = ?")
      .get(existing.id, userId) as VocabRow;
    return { saved: true, skippedStopWord: false, item: rowToVocabItem(updated, now) };
  }

  if (auto && isAutoSkipStopWord(headword)) {
    return { saved: false, skippedStopWord: true, item: null };
  }

  const info = appDb
    .query(
      `INSERT INTO english_vocab
         (user_id, word, surface, definition, context_sentence, source_label, question_id,
          lookup_count, box, due_at, mastery, stability, difficulty, reps, lapses, last_review_at,
          created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?, 'learning', 0, 5, 0, 0, NULL, ?, ?)`
    )
    .run(userId, headword, surface, definition, contextSentence, sourceLabel, questionId, now, now, now);

  const inserted = appDb
    .query("SELECT * FROM english_vocab WHERE id = ? AND user_id = ?")
    .get(Number(info.lastInsertRowid), userId) as VocabRow;
  return { saved: true, skippedStopWord: false, item: rowToVocabItem(inserted, now) };
}

export function reviewVocab(
  userId: number,
  vocabId: number,
  rating: FsrsRating
): { item: VocabItem; intervalDays: number; summary: VocabSummary } | null {
  const row = appDb
    .query("SELECT * FROM english_vocab WHERE id = ? AND user_id = ?")
    .get(vocabId, userId) as VocabRow | null;
  if (!row) return null;

  const now = Date.now();
  const prev: FsrsCardState = {
    stability: row.stability || 0,
    difficulty: row.difficulty || 5,
    reps: row.reps || 0,
    lapses: row.lapses || 0,
    lastReviewAt: row.last_review_at ?? null,
  };

  const res = scheduleFsrs(prev, rating, now);

  appDb
    .query(
      `UPDATE english_vocab
       SET box = ?, due_at = ?, mastery = ?, stability = ?, difficulty = ?,
           reps = ?, lapses = ?, last_review_at = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .run(
      res.box,
      res.dueAt,
      res.mastery,
      res.stability,
      res.difficulty,
      res.reps,
      res.lapses,
      now,
      now,
      vocabId,
      userId
    );

  const updated = appDb
    .query("SELECT * FROM english_vocab WHERE id = ? AND user_id = ?")
    .get(vocabId, userId) as VocabRow;

  return {
    item: rowToVocabItem(updated, now),
    intervalDays: res.intervalDays,
    summary: getVocabSummary(userId),
  };
}

export function deleteVocab(userId: number, vocabId: number): { deleted: boolean; summary: VocabSummary } {
  const res = appDb
    .query("DELETE FROM english_vocab WHERE id = ? AND user_id = ?")
    .run(vocabId, userId);
  return {
    deleted: res.changes > 0,
    summary: getVocabSummary(userId),
  };
}

export interface RouteHelpers {
  jsonRes: (data: unknown, status?: number, extraHeaders?: Record<string, string>) => Response;
  errRes: (message: string, status?: number) => Response;
  readJson: <T = Record<string, unknown>>(req: Request) => Promise<T>;
}

/** Handles all authenticated `/api/english/*` endpoints. Returns `null` if path does not match. */
export async function handleEnglishRoutes(
  req: Request,
  url: URL,
  path: string,
  method: string,
  userId: number,
  helpers: RouteHelpers
): Promise<Response | null> {
  if (!path.startsWith("/api/english/")) return null;
  const { jsonRes, errRes, readJson } = helpers;

  // Local dictionary & collocation lookup (no external request)
  if (path === "/api/english/dict" && method === "GET") {
    const raw = (url.searchParams.get("word") || "").trim().slice(0, 80);
    if (!raw) return errRes("缺少单词", 400);
    const context = (url.searchParams.get("context") || "").trim().slice(0, 500);
    const rawOffset = url.searchParams.get("offset");
    const parsedOffset =
      rawOffset !== null && rawOffset !== "" && Number.isFinite(Number(rawOffset))
        ? Math.max(0, Math.min(500, Math.floor(Number(rawOffset))))
        : undefined;
    return jsonRes(
      lookupEnglishWord(raw, context ? { context, offset: parsedOffset } : {}),
      200,
      {
        "cache-control": "private, max-age=3600",
      }
    );
  }

  // Vocabulary book summary
  if (path === "/api/english/vocab/summary" && method === "GET") {
    return jsonRes(getVocabSummary(userId));
  }

  // Vocabulary list / review deck
  if (path === "/api/english/vocab" && method === "GET") {
    const rawFilter = url.searchParams.get("filter") || "all";
    const filter =
      rawFilter === "due" || rawFilter === "learning" || rawFilter === "mastered" ? rawFilter : "all";
    const q = url.searchParams.get("q") || "";
    const limit = Number(url.searchParams.get("limit") || 50);
    const offset = Number(url.searchParams.get("offset") || 0);
    return jsonRes(listVocab(userId, { filter, q, limit, offset }));
  }

  // Record / add word to vocabulary book
  if (path === "/api/english/vocab/record" && method === "POST") {
    const body = await readJson<{
      word?: string;
      surface?: string;
      definition?: string;
      contextSentence?: string;
      sourceLabel?: string;
      questionId?: string;
      auto?: boolean;
    }>(req);
    if (!body.word || !body.word.trim()) return errRes("缺少单词", 400);
    const result = recordVocabLookup(userId, {
      word: body.word,
      surface: body.surface,
      definition: body.definition,
      contextSentence: body.contextSentence,
      sourceLabel: body.sourceLabel,
      questionId: body.questionId,
      auto: body.auto,
    });
    if (result.notFound) return errRes("词典未收录该词", 404);
    return jsonRes({ ...result, summary: getVocabSummary(userId) });
  }

  // FSRS review rating
  const reviewMatch = path.match(/^\/api\/english\/vocab\/(\d+)\/review$/);
  if (reviewMatch && method === "POST") {
    const vocabId = Number(reviewMatch[1]);
    const body = await readJson<{ rating?: number }>(req);
    const rating = Number(body.rating);
    if (![1, 2, 3, 4].includes(rating)) return errRes("评分必须为 1–4", 400);
    const result = reviewVocab(userId, vocabId, rating as FsrsRating);
    if (!result) return errRes("生词不存在", 404);
    return jsonRes(result);
  }

  // Delete from vocabulary book
  const deleteMatch = path.match(/^\/api\/english\/vocab\/(\d+)$/);
  if (deleteMatch && method === "DELETE") {
    const vocabId = Number(deleteMatch[1]);
    const result = deleteVocab(userId, vocabId);
    return jsonRes(result);
  }

  return null;
}
