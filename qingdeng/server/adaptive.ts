import { appDb } from "./db";
import {
  CATALOG,
  expandTreeKpIds,
  isInExamScope,
  isPracticeEligible,
  type QuestionSummary,
} from "./catalog";
import type { TrackId } from "./config";
import {
  applyManualMastery,
  computeRetrievability,
  DAY_MS,
  inferFsrsRating,
  scheduleFsrs,
  stabilityFromBox,
  type ErrorType,
  type FsrsCardState,
  type MasteryLabel,
} from "./srs";

export interface QuestionStateRow {
  question_id: string;
  box: number;
  due_at: number | null;
  mastery: MasteryLabel;
  attempt_count: number;
  correct_count: number;
  wrong_count: number;
  streak: number;
  last_answer: string | null;
  last_correct: number | null;
  last_time_ms: number;
  note: string;
  updated_at: number;
  stability?: number;
  difficulty?: number;
  reps?: number;
  lapses?: number;
  last_review_at?: number | null;
  last_error_type?: string;
}

export interface KnowledgeMasteryItem {
  kpId: string;
  kpName: string;
  parentName: string;
  masteryScore: number;
  weaknessScore: number;
  attempts: number;
  correct: number;
  wrong: number;
  accuracy: number;
  recentStreak: number;
  avgTimeMs: number;
  lastPracticedAt: number | null;
  totalQuestions: number;
}

export type DeliveryStage =
  | "first_learn"
  | "reinforce_sibling"
  | "review"
  | "transfer_verify"
  | "interleave";

export interface RecommendedItem {
  track: TrackId;
  questionId: string;
  reasonType: "weak_kp" | "srs_due" | "wrong_retry" | "daily_explore" | "interleave";
  reason: string;
  kpId: string;
  kpName: string;
  deliveryStage: DeliveryStage;
  retrievability?: number;
  estimatedMin?: number;
  /** English reading passage grouping; other tracks leave these unset. */
  passageId?: string;
  passageTitle?: string;
  priority: number;
}

/**
 * Estimates realistic exam-paced minutes required for a single question.
 */
export function estimateQuestionMinutes(track: TrackId, q: QuestionSummary | undefined): number {
  if (!q) return 3;
  if (track === "953") {
    if (q.kind === "choice" || q.kind === "multi") return 2;
    if (q.kind === "fill") return 3;
    return 7;
  }
  if (track === "math") {
    if (q.kind === "choice" || q.kind === "multi") return 4;
    if (q.kind === "fill") return 4;
    return 12;
  }
  if (track === "pol") {
    if (q.kind === "choice" || q.kind === "multi") return 1.5;
    if (q.kind === "fill") return 2;
    return 10;
  }
  if (track === "en") {
    const tl = q.typeLabel || "";
    if (tl.includes("写作") || tl.includes("作文")) return 18;
    if (tl.includes("翻译")) return 8;
    if (tl.includes("完型") || tl.includes("完形")) return 1.5;
    return 3.5;
  }
  // cs (408)
  if (q.kind === "choice" || q.kind === "multi") return 2;
  return 10;
}

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Interleaves items so consecutive questions avoid repeating the exact same kpId
 * (prevents "blocked chapter cueing" and trains real exam model-recognition).
 */
function interleaveByKp(items: RecommendedItem[]): RecommendedItem[] {
  if (items.length <= 2) return items;
  const remaining = [...items];
  const out: RecommendedItem[] = [];
  while (remaining.length > 0) {
    const lastKp = out.length > 0 ? out[out.length - 1].kpId : "";
    let pickIdx = remaining.findIndex((x) => x.kpId && x.kpId !== lastKp);
    if (pickIdx === -1) pickIdx = 0;
    out.push(remaining.splice(pickIdx, 1)[0]);
  }
  return out;
}

/**
 * Recompute mastery_score (0..100) and weakness_score (0..100) for a single knowledge point
 * using recency-weighted outcomes + error taxonomy calibration + FSRS stability.
 */
export function recomputeKnowledgeMastery(userId: number, track: TrackId, kpId: string) {
  const cat = CATALOG[track];
  const kpMeta = cat.kpNameMap.get(kpId);
  const kpName = kpMeta?.name || kpId;
  const parentName = kpMeta?.parentName || "";
  const kpSet = expandTreeKpIds(cat.tree, kpId);
  const kpList = [...kpSet];

  const events = (
    kpList.length === 1
      ? appDb
          .query(
            `SELECT is_correct, used_hint, time_spent_ms, error_type, created_at
             FROM attempt_events
             WHERE user_id = ? AND track = ? AND kp_id = ? AND is_correct IS NOT NULL
             ORDER BY created_at DESC LIMIT 40`
          )
          .all(userId, track, kpList[0])
      : appDb
          .query(
            `SELECT is_correct, used_hint, time_spent_ms, error_type, created_at
             FROM attempt_events
             WHERE user_id = ? AND track = ? AND kp_id IN (${kpList.map(() => "?").join(",")}) AND is_correct IS NOT NULL
             ORDER BY created_at DESC LIMIT 40`
          )
          .all(userId, track, ...kpList)
  ) as Array<{
    is_correct: number;
    used_hint: number;
    time_spent_ms: number;
    error_type: string;
    created_at: number;
  }>;

  const stateRows = appDb
    .query(
      `SELECT question_id, box, stability, attempt_count, correct_count, wrong_count, last_correct, updated_at
       FROM question_state
       WHERE user_id = ? AND track = ?`
    )
    .all(userId, track) as Array<{
    question_id: string;
    box: number;
    stability: number;
    attempt_count: number;
    correct_count: number;
    wrong_count: number;
    last_correct: number | null;
    updated_at: number;
  }>;

  let attempts = 0;
  let correct = 0;
  let wrong = 0;
  let lastPracticedAt: number | null = null;
  let stabNormSum = 0;
  let stabCnt = 0;

  for (const r of stateRows) {
    const q = cat.byId.get(r.question_id);
    if (!q) continue;
    if (!kpSet.has(q.kpId) && !q.kpIds.some((k) => kpSet.has(k))) continue;
    attempts += Math.max(r.attempt_count, r.correct_count + r.wrong_count);
    correct += r.correct_count;
    wrong += r.wrong_count;
    const effStab = r.stability > 0 ? r.stability : stabilityFromBox(r.box);
    if (effStab > 0) {
      stabNormSum += Math.min(1, Math.log1p(effStab) / Math.log1p(30));
      stabCnt++;
    }
    if (r.updated_at && (!lastPracticedAt || r.updated_at > lastPracticedAt)) {
      lastPracticedAt = r.updated_at;
    }
  }

  let recencyWeightedAcc = 0.5;
  let recentStreak = 0;
  let avgTimeMs = 0;
  let conceptualErrorPenalty = 0;

  if (events.length > 0) {
    let wSum = 0;
    let wCorrect = 0;
    let timeSum = 0;
    let timeCnt = 0;
    events.forEach((ev, idx) => {
      const decay = Math.pow(0.86, idx);
      wSum += decay;
      let credit = 0;
      if (ev.is_correct) {
        if (ev.error_type === "guessed") credit = 0.5;
        else if (ev.used_hint) credit = 0.72;
        else credit = 1.0;
      } else {
        // Careless slip hurts concept mastery slightly less than concept/approach failure
        if (ev.error_type === "careless") credit = 0.25;
        else if (ev.error_type === "calculation") credit = 0.15;
        else {
          credit = 0;
          if (idx < 5) conceptualErrorPenalty += 2.8 * decay;
        }
      }
      wCorrect += decay * credit;
      if (ev.time_spent_ms > 0 && ev.time_spent_ms < 600_000) {
        timeSum += ev.time_spent_ms;
        timeCnt++;
      }
    });
    recencyWeightedAcc = wSum > 0 ? wCorrect / wSum : 0.5;
    avgTimeMs = timeCnt > 0 ? Math.round(timeSum / timeCnt) : 0;

    const first = events[0].is_correct;
    for (const ev of events) {
      if (ev.is_correct === first) recentStreak += first ? 1 : -1;
      else break;
    }
    if (!lastPracticedAt || events[0].created_at > lastPracticedAt) {
      lastPracticedAt = events[0].created_at;
    }
  } else if (attempts > 0) {
    recencyWeightedAcc = (correct + 1) / (attempts + 2);
  }

  const avgStabNorm = stabCnt > 0 ? stabNormSum / stabCnt : recencyWeightedAcc;
  const laplaceAcc = (correct + 1.5) / (attempts + 3);
  const rawMastery =
    events.length > 0
      ? 0.55 * recencyWeightedAcc + 0.23 * laplaceAcc + 0.22 * avgStabNorm
      : 0.58 * laplaceAcc + 0.42 * avgStabNorm;

  const masteryScore = Math.round(Math.max(0, Math.min(100, rawMastery * 100)) * 10) / 10;

  const daysSince = lastPracticedAt ? (Date.now() - lastPracticedAt) / DAY_MS : 14;
  const stalenessBoost = Math.min(12, Math.max(0, daysSince - 2) * 1.15);
  const streakPenalty = recentStreak < 0 ? Math.min(18, Math.abs(recentStreak) * 6.5) : 0;
  const wrongRatioBoost = attempts > 0 ? (wrong / attempts) * 15 : 0;
  const weaknessScore =
    Math.round(
      Math.max(
        0,
        Math.min(
          100,
          100 - masteryScore + streakPenalty + wrongRatioBoost * 0.35 + stalenessBoost * 0.35 + conceptualErrorPenalty
        )
      ) * 10
    ) / 10;

  appDb
    .query(
      `INSERT INTO knowledge_mastery
       (user_id, track, kp_id, kp_name, parent_name, mastery_score, weakness_score, attempts, correct, wrong, recent_streak, avg_time_ms, last_practiced_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, track, kp_id) DO UPDATE SET
         kp_name = excluded.kp_name,
         parent_name = excluded.parent_name,
         mastery_score = excluded.mastery_score,
         weakness_score = excluded.weakness_score,
         attempts = excluded.attempts,
         correct = excluded.correct,
         wrong = excluded.wrong,
         recent_streak = excluded.recent_streak,
         avg_time_ms = excluded.avg_time_ms,
         last_practiced_at = excluded.last_practiced_at,
         updated_at = excluded.updated_at`
    )
    .run(
      userId,
      track,
      kpId,
      kpName,
      parentName,
      masteryScore,
      weaknessScore,
      attempts,
      correct,
      wrong,
      recentStreak,
      avgTimeMs,
      lastPracticedAt,
      Date.now()
    );
}

export function rebuildTrackKnowledgeMastery(userId: number, track: TrackId) {
  const cat = CATALOG[track];
  const touched = new Set<string>();

  // Re-align historical attempt_events kp_id / kp_name to current catalog taxonomy
  const evRows = appDb
    .query("SELECT id, question_id, kp_id, kp_name FROM attempt_events WHERE user_id = ? AND track = ?")
    .all(userId, track) as Array<{ id: number; question_id: string; kp_id: string | null; kp_name: string | null }>;
  const updateEv = appDb.query("UPDATE attempt_events SET kp_id = ?, kp_name = ? WHERE id = ?");
  appDb.transaction(() => {
    for (const ev of evRows) {
      const q = cat.byId.get(ev.question_id);
      if (!q) continue;
      if (q.kpId) touched.add(q.kpId);
      if (ev.kp_id !== q.kpId || ev.kp_name !== q.kpName) {
        updateEv.run(q.kpId, q.kpName, ev.id);
      }
    }
  })();

  const rows = appDb
    .query("SELECT question_id FROM question_state WHERE user_id = ? AND track = ?")
    .all(userId, track) as Array<{ question_id: string }>;
  for (const r of rows) {
    const q = cat.byId.get(r.question_id);
    if (q?.kpId) touched.add(q.kpId);
  }

  // Remove stale KP rows that no longer map to any practiced question in this track
  const existingKps = appDb
    .query("SELECT kp_id FROM knowledge_mastery WHERE user_id = ? AND track = ?")
    .all(userId, track) as Array<{ kp_id: string }>;
  const delStmt = appDb.query("DELETE FROM knowledge_mastery WHERE user_id = ? AND track = ? AND kp_id = ?");
  for (const row of existingKps) {
    if (!touched.has(row.kp_id)) {
      delStmt.run(userId, track, row.kp_id);
    }
  }

  for (const kpId of touched) {
    recomputeKnowledgeMastery(userId, track, kpId);
  }
}

function getUserExamDate(userId: number): string {
  const row = appDb.query("SELECT exam_date FROM users WHERE id = ?").get(userId) as { exam_date: string } | null;
  return String(row?.exam_date || "");
}

export function recordAttempt(params: {
  userId: number;
  track: TrackId;
  questionId: string;
  mode?: string;
  answerText?: string | null;
  isCorrect: boolean | null;
  selfRating?: MasteryLabel | null;
  errorType?: ErrorType;
  timeSpentMs?: number;
  usedHint?: boolean;
}) {
  const {
    userId,
    track,
    questionId,
    mode = "adaptive",
    answerText = null,
    isCorrect,
    selfRating = null,
    errorType = "",
    timeSpentMs = 0,
    usedHint = false,
  } = params;

  const now = Date.now();
  const q = CATALOG[track]?.byId.get(questionId);
  const kpId = q?.kpId || "";
  const kpName = q?.kpName || "";

  const cur = appDb
    .query("SELECT * FROM question_state WHERE user_id = ? AND track = ? AND question_id = ?")
    .get(userId, track, questionId) as QuestionStateRow | null;

  const prevFsrs: FsrsCardState = {
    stability: cur?.stability && cur.stability > 0 ? cur.stability : stabilityFromBox(cur?.box || 0),
    difficulty: cur?.difficulty && cur.difficulty > 0 ? cur.difficulty : 5,
    reps: cur?.reps || cur?.attempt_count || 0,
    lapses: cur?.lapses || cur?.wrong_count || 0,
    lastReviewAt: cur?.last_review_at || cur?.updated_at || null,
  };

  let nextBox = cur?.box ?? 0;
  let nextDue = cur?.due_at ?? null;
  let nextMastery: MasteryLabel = (cur?.mastery as MasteryLabel) || "not_started";
  let nextStreak = cur?.streak ?? 0;
  let nextStability = prevFsrs.stability;
  let nextDifficulty = prevFsrs.difficulty;
  let nextReps = prevFsrs.reps;
  let nextLapses = prevFsrs.lapses;
  let intervalDays = 1;

  if (isCorrect !== null || selfRating) {
    const rating = inferFsrsRating({
      isCorrect,
      selfRating,
      usedHint,
      errorType,
      timeSpentMs,
    });
    const examDate = getUserExamDate(userId);
    const res = scheduleFsrs(prevFsrs, rating, now, { errorType, examDate });
    nextBox = res.box;
    nextDue = res.dueAt;
    nextMastery = res.mastery;
    nextStability = res.stability;
    nextDifficulty = res.difficulty;
    nextReps = res.reps;
    nextLapses = res.lapses;
    intervalDays = res.intervalDays;
    nextStreak = rating >= 3 ? Math.max(0, nextStreak) + 1 : rating === 2 ? Math.max(0, nextStreak) : 0;
  }

  const effectiveCorrect =
    isCorrect !== null ? isCorrect : selfRating === "mastered" ? true : selfRating === "forgot" ? false : null;

  const attemptCount = (cur?.attempt_count ?? 0) + 1;
  const correctCount = (cur?.correct_count ?? 0) + (effectiveCorrect === true ? 1 : 0);
  const wrongCount = (cur?.wrong_count ?? 0) + (effectiveCorrect === false ? 1 : 0);

  appDb
    .query(
      `INSERT INTO question_state
       (user_id, track, question_id, box, due_at, mastery, attempt_count, correct_count, wrong_count, streak, last_answer, last_correct, last_time_ms, note, updated_at, stability, difficulty, reps, lapses, last_review_at, last_error_type)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, track, question_id) DO UPDATE SET
         box = excluded.box,
         due_at = excluded.due_at,
         mastery = excluded.mastery,
         attempt_count = excluded.attempt_count,
         correct_count = excluded.correct_count,
         wrong_count = excluded.wrong_count,
         streak = excluded.streak,
         last_answer = COALESCE(excluded.last_answer, question_state.last_answer),
         last_correct = COALESCE(excluded.last_correct, question_state.last_correct),
         last_time_ms = excluded.last_time_ms,
         updated_at = excluded.updated_at,
         stability = excluded.stability,
         difficulty = excluded.difficulty,
         reps = excluded.reps,
         lapses = excluded.lapses,
         last_review_at = excluded.last_review_at,
         last_error_type = CASE WHEN excluded.last_error_type != '' THEN excluded.last_error_type ELSE question_state.last_error_type END`
    )
    .run(
      userId,
      track,
      questionId,
      nextBox,
      nextDue,
      nextMastery,
      attemptCount,
      correctCount,
      wrongCount,
      nextStreak,
      answerText,
      effectiveCorrect === null ? null : effectiveCorrect ? 1 : 0,
      timeSpentMs,
      cur?.note ?? "",
      now,
      nextStability,
      nextDifficulty,
      nextReps,
      nextLapses,
      now,
      errorType
    );

  appDb
    .query(
      `INSERT INTO attempt_events
       (user_id, track, question_id, mode, kp_id, kp_name, is_correct, self_rating, answer_text, time_spent_ms, used_hint, error_type, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      userId,
      track,
      questionId,
      mode,
      kpId,
      kpName,
      effectiveCorrect === null ? null : effectiveCorrect ? 1 : 0,
      selfRating,
      answerText,
      timeSpentMs,
      usedHint ? 1 : 0,
      errorType,
      now
    );

  if (kpId) {
    recomputeKnowledgeMastery(userId, track, kpId);
  }

  return {
    box: nextBox,
    dueAt: nextDue,
    mastery: nextMastery,
    attemptCount,
    correctCount,
    wrongCount,
    streak: nextStreak,
    stability: nextStability,
    difficulty: nextDifficulty,
    intervalDays,
  };
}

/**
 * Calibrate the most recent attempt on a question (e.g., user clicks "蒙对/不稳" or tags an error reason after submission).
 */
export function calibrateLastAttempt(params: {
  userId: number;
  track: TrackId;
  questionId: string;
  errorType?: ErrorType;
  masteryOverride?: MasteryLabel;
}) {
  const { userId, track, questionId, errorType = "", masteryOverride } = params;
  const now = Date.now();
  const cur = appDb
    .query("SELECT * FROM question_state WHERE user_id = ? AND track = ? AND question_id = ?")
    .get(userId, track, questionId) as QuestionStateRow | null;

  const prevFsrs: FsrsCardState = {
    stability: cur?.stability && cur.stability > 0 ? cur.stability : stabilityFromBox(cur?.box || 0),
    difficulty: cur?.difficulty && cur.difficulty > 0 ? cur.difficulty : 5,
    reps: Math.max(0, (cur?.reps || 1) - 1),
    lapses: cur?.lapses || 0,
    lastReviewAt: cur?.last_review_at || cur?.updated_at || null,
  };

  let box = cur?.box ?? 1;
  let dueAt = cur?.due_at ?? now + DAY_MS;
  let mastery: MasteryLabel = (cur?.mastery as MasteryLabel) || "learning";
  let stability = prevFsrs.stability;
  let difficulty = prevFsrs.difficulty;
  let intervalDays = 1;

  const examDate = getUserExamDate(userId);
  if (errorType === "guessed") {
    const res = scheduleFsrs(prevFsrs, 2, now, { errorType: "guessed", examDate });
    box = res.box;
    dueAt = res.dueAt;
    mastery = res.mastery;
    stability = res.stability;
    difficulty = res.difficulty;
    intervalDays = res.intervalDays;
  } else if (masteryOverride) {
    const m = applyManualMastery(masteryOverride, now, examDate);
    box = m.box;
    dueAt = m.dueAt || now;
    mastery = m.mastery;
    stability = m.stability;
    difficulty = m.difficulty;
    intervalDays = Math.max(1, Math.round((dueAt - now) / DAY_MS));
  } else if (errorType === "careless" || errorType === "calculation" || errorType === "concept" || errorType === "approach") {
    const res = scheduleFsrs(prevFsrs, 1, now, { errorType, examDate });
    box = res.box;
    dueAt = res.dueAt;
    mastery = res.mastery;
    stability = res.stability;
    difficulty = res.difficulty;
    intervalDays = res.intervalDays;
  }

  if (cur) {
    appDb
      .query(
        `UPDATE question_state
         SET box = ?, due_at = ?, mastery = ?, stability = ?, difficulty = ?, last_error_type = ?, updated_at = ?
         WHERE user_id = ? AND track = ? AND question_id = ?`
      )
      .run(box, dueAt, mastery, stability, difficulty, errorType || cur.last_error_type || "", now, userId, track, questionId);
  }

  // Update most recent attempt_event's error_type
  if (errorType) {
    const latest = appDb
      .query(
        "SELECT id FROM attempt_events WHERE user_id = ? AND track = ? AND question_id = ? ORDER BY created_at DESC LIMIT 1"
      )
      .get(userId, track, questionId) as { id: number } | null;
    if (latest) {
      appDb.query("UPDATE attempt_events SET error_type = ? WHERE id = ?").run(errorType, latest.id);
    }
  }

  const q = CATALOG[track]?.byId.get(questionId);
  if (q?.kpId) recomputeKnowledgeMastery(userId, track, q.kpId);

  return { box, dueAt, mastery, stability, intervalDays };
}

export function getTrackKnowledgeMastery(userId: number, track: TrackId): KnowledgeMasteryItem[] {
  const cat = CATALOG[track];
  const kpTotals = new Map<string, number>();
  for (const q of cat.summaries) {
    const uniq = new Set<string>([q.kpId, ...(q.kpIds || [])]);
    for (const id of uniq) {
      if (id) kpTotals.set(id, (kpTotals.get(id) || 0) + 1);
    }
  }

  const rows = appDb
    .query(
      `SELECT kp_id, kp_name, parent_name, mastery_score, weakness_score, attempts, correct, wrong,
              recent_streak, avg_time_ms, last_practiced_at
       FROM knowledge_mastery
       WHERE user_id = ? AND track = ? AND attempts > 0
       ORDER BY weakness_score DESC, attempts DESC`
    )
    .all(userId, track) as Array<{
    kp_id: string;
    kp_name: string;
    parent_name: string;
    mastery_score: number;
    weakness_score: number;
    attempts: number;
    correct: number;
    wrong: number;
    recent_streak: number;
    avg_time_ms: number;
    last_practiced_at: number | null;
  }>;

  return rows.map((r) => ({
    kpId: r.kp_id,
    kpName: r.kp_name,
    parentName: r.parent_name,
    masteryScore: r.mastery_score,
    weaknessScore: r.weakness_score,
    attempts: r.attempts,
    correct: r.correct,
    wrong: r.wrong,
    accuracy: r.attempts > 0 ? Math.round((r.correct / r.attempts) * 100) : 0,
    recentStreak: r.recent_streak,
    avgTimeMs: r.avg_time_ms,
    lastPracticedAt: r.last_practiced_at,
    totalQuestions: kpTotals.get(r.kp_id) || 0,
  }));
}

export function getErrorBreakdown(userId: number, track?: TrackId) {
  const sql = track
    ? `SELECT error_type, COUNT(*) AS cnt FROM attempt_events
       WHERE user_id = ? AND track = ? AND error_type != '' GROUP BY error_type`
    : `SELECT error_type, COUNT(*) AS cnt FROM attempt_events
       WHERE user_id = ? AND error_type != '' GROUP BY error_type`;
  const rows = (track ? appDb.query(sql).all(userId, track) : appDb.query(sql).all(userId)) as Array<{
    error_type: string;
    cnt: number;
  }>;
  const out: Record<string, number> = {
    concept: 0,
    approach: 0,
    calculation: 0,
    careless: 0,
    guessed: 0,
  };
  for (const r of rows) {
    if (r.error_type in out) out[r.error_type] = r.cnt;
  }
  return out;
}

/**
 * Computes the delivery stage for a question based on its FSRS review history.
 */
function decideDeliveryStage(st: QuestionStateRow | undefined): DeliveryStage {
  if (!st || st.attempt_count <= 0) {
    return "first_learn";
  }
  const stab = st.stability && st.stability > 0 ? st.stability : stabilityFromBox(st.box);
  const reps = st.reps || st.attempt_count;
  if (reps >= 2 && stab >= 7 && st.last_correct === 1) {
    return "transfer_verify";
  }
  return "review";
}

/**
 * Finds an immediate in-session follow-up sibling question on the same KP after a mistake.
 */
export function findImmediateFollowup(params: {
  userId: number;
  track: TrackId;
  kpId: string;
  excludeIds: string[];
}): RecommendedItem | null {
  const { userId, track, kpId, excludeIds } = params;
  const cat = CATALOG[track];
  if (!cat || !kpId) return null;
  const excluded = new Set(excludeIds);
  const states = new Map<string, QuestionStateRow>();
  const rows = appDb
    .query("SELECT * FROM question_state WHERE user_id = ? AND track = ?")
    .all(userId, track) as QuestionStateRow[];
  for (const r of rows) states.set(r.question_id, r);

  const kpSet = expandTreeKpIds(cat.tree, kpId);
  const siblings = cat.summaries.filter(
    (q) =>
      !excluded.has(q.id) &&
      (kpSet.has(q.kpId) || q.kpIds.some((k) => kpSet.has(k))) &&
      isPracticeEligible(q) &&
      isInExamScope(track, q, "primary")
  );
  const unseen = siblings.filter((q) => !states.has(q.id));
  const pick = unseen.length > 0 ? shuffle(unseen)[0] : shuffle(siblings)[0];
  if (!pick) return null;
  const seen = (states.get(pick.id)?.attempt_count || 0) > 0;
  return {
    track,
    questionId: pick.id,
    reasonType: "wrong_retry",
    reason: `当堂同考点加固 · ${pick.kpName}`,
    kpId: pick.kpId,
    kpName: pick.kpName,
    deliveryStage: seen ? "review" : "reinforce_sibling",
    priority: 100,
  };
}

export function isRecentRealExam(track: TrackId, q: QuestionSummary): boolean {
  if (track === "math") {
    return Boolean(q.year && q.year >= 2016 && q.paper && q.paper.startsWith("数一:") && !q.outOfMath1Syllabus);
  }
  if (track === "953") {
    return Boolean(
      q.year &&
        q.year >= 2018 &&
        q.paper &&
        (/^(953|951|952):\d{4}$/.test(q.paper) || /^\d{4}\s*综合$/.test(q.paper))
    );
  }
  if (track === "en") {
    return Boolean(q.year && q.year >= 2021 && q.paper && q.paper.startsWith("en:英语一:"));
  }
  if (track === "pol") {
    return true;
  }
  return Boolean(q.year && q.year >= 2016);
}

export function isHardMathSprintTrap(q: QuestionSummary): boolean {
  if (q.track !== "math") return false;
  if (q.kind !== "subjective" || q.subjectName !== "高等数学") return false;
  return /证明|中值定理|曲面积分|曲线积分|高斯公式|斯托克斯公式|格林公式|旋度|散度/.test(
    `${q.kpName} ${q.stemPreview}`
  );
}

/**
 * Generates an adaptive practice queue backed by FSRS-5 retrievability,
 * silent anti-overfitting variant staging, and cross-topic interleaving.
 */
function buildAdaptiveQueueBase(params: {
  userId: number;
  track: TrackId;
  count?: number;
  mode?: "daily" | "weak" | "adaptive" | "random" | "interleave";
  excludeIds?: string[];
  focusKpId?: string;
  examScope?: "primary" | "all";
  realOnly?: boolean;
  skipHardProof?: boolean;
}): RecommendedItem[] {
  const {
    userId,
    track,
    count = 12,
    mode = "daily",
    excludeIds = [],
    focusKpId,
    examScope = "primary",
    realOnly = false,
    skipHardProof = false,
  } = params;
  const cat = CATALOG[track];
  if (!cat || !cat.summaries.length) return [];

  const now = Date.now();
  const excluded = new Set(excludeIds);
  const picked = new Set<string>();
  const result: RecommendedItem[] = [];

  const states = new Map<string, QuestionStateRow>();
  const stateRows = appDb
    .query("SELECT * FROM question_state WHERE user_id = ? AND track = ?")
    .all(userId, track) as QuestionStateRow[];
  for (const r of stateRows) states.set(r.question_id, r);

  const matchesFilter = (q: QuestionSummary): boolean => {
    if (!isPracticeEligible(q) || !isInExamScope(track, q, examScope)) return false;
    if (realOnly && !isRecentRealExam(track, q)) return false;
    if (skipHardProof && isHardMathSprintTrap(q)) return false;
    return true;
  };

  // Respect exam scope, real-exam filter & question quality eligibility across all adaptive modes
  const pool: QuestionSummary[] = cat.summaries.filter((q) => !excluded.has(q.id) && matchesFilter(q));

  const pushItem = (item: RecommendedItem) => {
    if (picked.has(item.questionId) || excluded.has(item.questionId)) return false;
    picked.add(item.questionId);
    result.push(item);
    return true;
  };

  const finalizeQueue = (items: RecommendedItem[], interleave = false): RecommendedItem[] => {
    const ordered = interleave ? interleaveByKp(items) : items;
    for (const item of ordered) {
      item.estimatedMin = estimateQuestionMinutes(track, cat.byId.get(item.questionId));
    }
    return ordered;
  };

  const retrievabilityOf = (st: QuestionStateRow | undefined): number => {
    if (!st) return 1;
    const stab = st.stability && st.stability > 0 ? st.stability : stabilityFromBox(st.box);
    const lastAt = st.last_review_at || st.updated_at || now;
    return stab > 0 ? computeRetrievability(stab, (now - lastAt) / DAY_MS) : 0.4;
  };

  // Focus on a specific KP (or parent chapter/subject node via tree expansion)
  if (focusKpId) {
    const focusSet = expandTreeKpIds(cat.tree, focusKpId);
    const kpPool = pool.filter((q) => focusSet.has(q.kpId) || q.kpIds.some((k) => focusSet.has(k)));
    const urgentDue = kpPool
      .filter((q) => {
        const st = states.get(q.id);
        return st && (st.mastery === "forgot" || (st.due_at != null && st.due_at <= now));
      })
      .sort((a, b) => retrievabilityOf(states.get(a.id)) - retrievabilityOf(states.get(b.id)));
    const urgentIds = new Set(urgentDue.map((q) => q.id));

    const unseenAll = shuffle(kpPool.filter((q) => !states.has(q.id)));
    const unseenOrdered = [
      ...unseenAll.filter((q) => q.isCore || (q.year && q.year >= 2016)),
      ...unseenAll.filter((q) => !q.isCore && !(q.year && q.year >= 2016)),
    ];
    const rest = kpPool
      .filter((q) => states.has(q.id) && !urgentIds.has(q.id))
      .sort((a, b) => retrievabilityOf(states.get(a.id)) - retrievabilityOf(states.get(b.id)));

    const ordered = [...urgentDue, ...unseenOrdered, ...rest];
    for (const q of ordered) {
      if (result.length >= count) break;
      const st = states.get(q.id);
      const stage = decideDeliveryStage(st);
      const isUrgent = urgentIds.has(q.id);
      const retPct = st ? Math.round(retrievabilityOf(st) * 100) : undefined;
      pushItem({
        track,
        questionId: q.id,
        reasonType: isUrgent ? (st?.mastery === "forgot" ? "wrong_retry" : "srs_due") : "weak_kp",
        reason: isUrgent
          ? st?.mastery === "forgot"
            ? `定向错题回访 · ${q.kpName}`
            : `定向到期复习（保留率 ${retPct}%）· ${q.kpName}`
          : st
            ? `定向巩固复测 · ${q.kpName}`
            : `定向新题强化 · ${q.kpName}`,
        kpId: q.kpId,
        kpName: q.kpName,
        deliveryStage: stage,
        retrievability: retPct,
        priority: isUrgent ? 98 : !st ? 92 : 84,
      });
    }
    return finalizeQueue(result, false);
  }

  // Pure random discovery
  if (mode === "random") {
    const unseen = pool.filter((q) => !states.has(q.id));
    const base = unseen.length >= count ? unseen : pool;
    for (const q of shuffle(base).slice(0, count)) {
      const st = states.get(q.id);
      const stage = decideDeliveryStage(st);
      pushItem({
        track,
        questionId: q.id,
        reasonType: "daily_explore",
        reason: `随机抽题 · ${q.subjectName} / ${q.chapterName}`,
        kpId: q.kpId,
        kpName: q.kpName,
        deliveryStage: stage,
        priority: 60,
      });
    }
    return finalizeQueue(result, true);
  }

  // Interleave mode: pull 1-2 questions across many distinct chapters/KPs to train exam model recognition
  if (mode === "interleave") {
    const byKp = new Map<string, QuestionSummary[]>();
    for (const q of pool) {
      if (!byKp.has(q.kpId)) byKp.set(q.kpId, []);
      byKp.get(q.kpId)!.push(q);
    }
    const kpKeys = shuffle([...byKp.keys()]);
    for (const kp of kpKeys) {
      if (result.length >= count) break;
      const list = byKp.get(kp)!;
      const unseen = list.filter((q) => !states.has(q.id));
      const pick = unseen.length > 0 ? shuffle(unseen)[0] : shuffle(list)[0];
      if (!pick) continue;
      const st = states.get(pick.id);
      const stage = decideDeliveryStage(st);
      pushItem({
        track,
        questionId: pick.id,
        reasonType: "interleave",
        reason: `跨章交错识别 · ${pick.subjectName}`,
        kpId: pick.kpId,
        kpName: pick.kpName,
        deliveryStage: st && st.attempt_count > 0 ? stage : "interleave",
        priority: 82,
      });
    }
    return finalizeQueue(result, true);
  }

  const weakKps = getTrackKnowledgeMastery(userId, track).filter((k) => k.weaknessScore >= 38);
  const dueQuota = mode === "weak" ? Math.ceil(count * 0.2) : Math.ceil(count * 0.35);
  const weakQuota = mode === "weak" ? Math.ceil(count * 0.75) : Math.ceil(count * 0.45);

  // 1) FSRS Due / Low-Retrievability Review Items (prioritize lowest retrievability near forgetting edge!)
  const dueCandidates = stateRows
    .filter((r) => {
      const q = cat.byId.get(r.question_id);
      if (!q || excluded.has(r.question_id)) return false;
      if (!matchesFilter(q)) return false;
      if (r.due_at != null && r.due_at <= now) return true;
      const stab = r.stability && r.stability > 0 ? r.stability : stabilityFromBox(r.box);
      const lastAt = r.last_review_at || r.updated_at;
      if (stab > 0 && lastAt) {
        const ret = computeRetrievability(stab, (now - lastAt) / DAY_MS);
        return ret <= 0.88;
      }
      return false;
    })
    .map((r) => {
      const stab = r.stability && r.stability > 0 ? r.stability : stabilityFromBox(r.box);
      const lastAt = r.last_review_at || r.updated_at || now;
      const ret = stab > 0 ? computeRetrievability(stab, (now - lastAt) / DAY_MS) : 0.5;
      return { r, ret };
    })
    .sort((a, b) => a.ret - b.ret);

  for (const { r, ret } of dueCandidates) {
    if (result.length >= dueQuota) break;
    const q = cat.byId.get(r.question_id)!;
    const stage = decideDeliveryStage(r);
    const retPct = Math.round(ret * 100);
    pushItem({
      track,
      questionId: q.id,
      reasonType: r.mastery === "forgot" ? "wrong_retry" : "srs_due",
      reason:
        r.mastery === "forgot"
          ? `错题回访 · ${q.kpName}`
          : `FSRS 记忆临界点（保留率 ${retPct}%）· ${q.kpName}`,
      kpId: q.kpId,
      kpName: q.kpName,
      deliveryStage: stage,
      retrievability: retPct,
      priority: r.mastery === "forgot" ? 98 : 90,
    });
  }

  // 2) Targeted Weak Knowledge Points (prefer UNSEEN sibling questions first!)
  if (weakKps.length > 0) {
    for (const kp of weakKps) {
      if (result.length >= dueQuota + weakQuota) break;
      const kpQuestions = pool.filter((q) => (q.kpId === kp.kpId || q.kpIds.includes(kp.kpId)) && q.hasAnswer);
      const unseen = shuffle(kpQuestions.filter((q) => !states.has(q.id) && !picked.has(q.id)));
      const seen = shuffle(kpQuestions.filter((q) => states.has(q.id) && !picked.has(q.id)));

      let addedForKp = 0;
      for (const q of [...unseen, ...seen]) {
        if (result.length >= dueQuota + weakQuota || addedForKp >= 2) break;
        const st = states.get(q.id);
        const stage = decideDeliveryStage(st);
        const isRevisit = Boolean(st && st.attempt_count > 0);
        const pushed = pushItem({
          track,
          questionId: q.id,
          reasonType: "weak_kp",
          reason:
            isRevisit
              ? `薄弱考点复测（掌握 ${Math.round(kp.masteryScore)}%）· ${kp.kpName}`
              : `薄弱考点新题（掌握 ${Math.round(kp.masteryScore)}%）· ${kp.kpName}`,
          kpId: kp.kpId,
          kpName: kp.kpName,
          deliveryStage: isRevisit ? stage : "reinforce_sibling",
          priority: 85,
        });
        if (pushed) addedForKp++;
      }
    }
  }

  // 3) Fill remaining with fresh unseen questions spread across chapters (interleaved)
  const unseenPool = shuffle(pool.filter((q) => !states.has(q.id) && !picked.has(q.id) && q.hasAnswer));
  const coreFirst = [
    ...unseenPool.filter((q) => q.isCore || (q.year && q.year >= 2016)),
    ...unseenPool.filter((q) => !q.isCore && !(q.year && q.year >= 2016)),
  ];

  for (const q of coreFirst) {
    if (result.length >= count) break;
    pushItem({
      track,
      questionId: q.id,
      reasonType: "daily_explore",
      reason: `新题拓展 · ${q.subjectName} / ${q.chapterName}`,
      kpId: q.kpId,
      kpName: q.kpName,
      deliveryStage: "first_learn",
      priority: 65,
    });
  }

  // Fallback if entire bank was seen
  if (result.length < count) {
    const rest = shuffle(pool.filter((q) => !picked.has(q.id)));
    for (const q of rest) {
      if (result.length >= count) break;
      const st = states.get(q.id);
      const stage = decideDeliveryStage(st);
      pushItem({
        track,
        questionId: q.id,
        reasonType: "srs_due",
        reason: `综合复测 · ${q.kpName}`,
        kpId: q.kpId,
        kpName: q.kpName,
        deliveryStage: stage,
        priority: 50,
      });
    }
  }

  return finalizeQueue(result, true);
}

type AdaptiveQueueParams = Parameters<typeof buildAdaptiveQueueBase>[0];

function isEnglishReading(q: QuestionSummary | undefined): boolean {
  return Boolean(q && q.typeLabel === "阅读" && q.passageId);
}

function passageTitle(q: QuestionSummary): string {
  const text = String(q.passageId || "").split(":").pop() || "阅读";
  return `${q.sourceName} · ${text}`;
}

/**
 * English reading is a single comprehension unit. The generic scheduler picks
 * individual questions by FSRS/weakness, which can scatter one day's plan across
 * several passages. This wrapper keeps the chosen passage intact and fills the
 * remaining slots with non-reading English items.
 */
function cohereEnglishReadingQueue(
  params: AdaptiveQueueParams,
  items: RecommendedItem[]
): RecommendedItem[] {
  if (params.track !== "en" || items.length === 0) return items;
  const cat = CATALOG.en;
  if (!cat) return items;

  const readingItems = items.filter((item) => isEnglishReading(cat.byId.get(item.questionId)));
  if (readingItems.length === 0) return items;

  const groups = new Map<string, RecommendedItem[]>();
  for (const item of readingItems) {
    const q = cat.byId.get(item.questionId)!;
    const pid = String(q.passageId);
    if (!groups.has(pid)) groups.set(pid, []);
    groups.get(pid)!.push(item);
  }
  const [chosenPid, chosenItems] = [...groups.entries()].sort(
    (a, b) =>
      b[1].length - a[1].length ||
      Math.max(...b[1].map((x) => x.priority)) - Math.max(...a[1].map((x) => x.priority))
  )[0];
  if (!chosenPid || !chosenItems.length) return items;

  const excluded = new Set(params.excludeIds || []);
  const focusSet = params.focusKpId ? expandTreeKpIds(cat.tree, params.focusKpId) : null;
  const siblings = cat.summaries
    .filter((q) => {
      if (String(q.passageId || "") !== chosenPid) return false;
      if (excluded.has(q.id)) return false;
      if (!isPracticeEligible(q)) return false;
      if (!isInExamScope("en", q, params.examScope || "primary")) return false;
      if (params.realOnly && !isRecentRealExam("en", q)) return false;
      if (focusSet && !focusSet.has(q.kpId) && !q.kpIds.some((id) => focusSet.has(id))) return false;
      return true;
    })
    .sort((a, b) => (a.questionIndex || 0) - (b.questionIndex || 0) || a.id.localeCompare(b.id));
  if (siblings.length <= 1) return items;

  const states = new Map<string, QuestionStateRow>();
  const stateRows = appDb
    .query("SELECT * FROM question_state WHERE user_id = ? AND track = ?")
    .all(params.userId, "en") as QuestionStateRow[];
  for (const row of stateRows) states.set(row.question_id, row);

  const existing = new Map(items.map((item) => [item.questionId, item]));
  const template = chosenItems[0];
  const siblingIds = new Set(siblings.map((q) => q.id));
  const block = siblings.map((q) => {
    const already = existing.get(q.id);
    if (already) {
      already.estimatedMin = estimateQuestionMinutes("en", q);
      return already;
    }
    const state = states.get(q.id);
    const stage = decideDeliveryStage(state);
    return {
      track: "en" as const,
      questionId: q.id,
      reasonType: template.reasonType,
      reason: `同篇连贯精读 · ${q.sourceName}`,
      kpId: q.kpId,
      kpName: q.kpName,
      deliveryStage: stage,
      estimatedMin: estimateQuestionMinutes("en", q),
      priority: template.priority - 0.1,
    };
  });

  const firstReadPos = items.findIndex((item) => isEnglishReading(cat.byId.get(item.questionId)));
  const before = items
    .slice(0, Math.max(0, firstReadPos))
    .filter((item) => !siblingIds.has(item.questionId) && !isEnglishReading(cat.byId.get(item.questionId)));
  const after = items
    .slice(Math.max(0, firstReadPos))
    .filter((item) => !siblingIds.has(item.questionId) && !isEnglishReading(cat.byId.get(item.questionId)));
  const nonReading = [...before, ...after];
  const count = Math.max(1, params.count || 12);
  const keepNon = nonReading.slice(0, Math.max(0, count - block.length));
  const beforeCount = Math.min(before.length, keepNon.length);
  const ordered = [...keepNon.slice(0, beforeCount), ...block, ...keepNon.slice(beforeCount)];

  for (const item of ordered) {
    const q = cat.byId.get(item.questionId);
    if (isEnglishReading(q)) {
      item.passageId = String(q!.passageId);
      item.passageTitle = passageTitle(q!);
    }
  }
  return ordered;
}

export function buildAdaptiveQueue(params: AdaptiveQueueParams): RecommendedItem[] {
  const items = buildAdaptiveQueueBase(params);
  if (params.track !== "en") return items;
  return cohereEnglishReadingQueue(params, items);
}

/**
 * Packs a strictly time-bounded sprint queue for fragmented study sessions
 * (e.g. 10 / 20 / 30 / 45 min), giving learners a clear finish line.
 */
export function buildTimeBoxedQueue(params: {
  userId: number;
  track: TrackId;
  timeBudgetMin: number;
  mode?: "daily" | "weak" | "adaptive" | "random" | "interleave";
  excludeIds?: string[];
  focusKpId?: string;
  examScope?: "primary" | "all";
  realOnly?: boolean;
  skipHardProof?: boolean;
}): {
  items: RecommendedItem[];
  timeBudgetMin: number;
  totalEstimatedMin: number;
} {
  const budget = Math.max(5, Math.min(90, Math.round(params.timeBudgetMin)));
  const candidates = buildAdaptiveQueue({
    userId: params.userId,
    track: params.track,
    mode: params.mode || "daily",
    count: Math.min(48, Math.max(18, Math.ceil(budget * 1.4))),
    excludeIds: params.excludeIds,
    focusKpId: params.focusKpId,
    examScope: params.examScope || "primary",
    realOnly: params.realOnly,
    skipHardProof: params.skipHardProof,
  });

  // For short sprints (<= 15 min), prioritize quick objective/fill items before long proofs/essays
  const prioritized =
    budget <= 15
      ? [
          ...candidates.filter((c) => (c.estimatedMin || 3) <= 6),
          ...candidates.filter((c) => (c.estimatedMin || 3) > 6),
        ]
      : candidates;

  const packed: RecommendedItem[] = [];
  let accMin = 0;

  if (params.track === "en") {
    // Keep every reading passage atomic. A 20-minute English sprint fits one
    // complete five-question passage (17.5 min), then a short cloze/translation.
    const groups: RecommendedItem[][] = [];
    let current: RecommendedItem[] | null = null;
    let currentPid = "";
    for (const item of candidates) {
      const q = CATALOG.en.byId.get(item.questionId);
      if (isEnglishReading(q)) {
        const pid = String(q!.passageId);
        if (current && currentPid === pid) {
          current.push(item);
        } else {
          if (current) groups.push(current);
          current = [item];
          currentPid = pid;
        }
      } else {
        if (current) {
          groups.push(current);
          current = null;
          currentPid = "";
        }
        groups.push([item]);
      }
    }
    if (current) groups.push(current);

    const readingGroups = groups.filter((group) => isEnglishReading(CATALOG.en.byId.get(group[0].questionId)));
    const otherGroups = groups.filter((group) => !readingGroups.includes(group));
    for (const group of [...readingGroups, ...otherGroups]) {
      const est = group.reduce((sum, item) => sum + (item.estimatedMin || 3), 0);
      if (accMin + est <= budget + 1.5) {
        packed.push(...group);
        accMin += est;
      }
      if (accMin >= budget - 0.5) break;
    }
    if (packed.length === 0 && groups.length > 0) {
      const smallest = [...groups].sort(
        (a, b) =>
          a.reduce((sum, item) => sum + (item.estimatedMin || 3), 0) -
          b.reduce((sum, item) => sum + (item.estimatedMin || 3), 0)
      )[0];
      packed.push(...smallest);
      accMin = smallest.reduce((sum, item) => sum + (item.estimatedMin || 3), 0);
    }
  } else {
    for (const item of prioritized) {
      const est = item.estimatedMin || 3;
      if (packed.length === 0) {
        packed.push(item);
        accMin += est;
        continue;
      }
      if (accMin + est <= budget + 1.5) {
        packed.push(item);
        accMin += est;
      }
      if (accMin >= budget - 0.5) break;
    }
  }

  return {
    items: packed,
    timeBudgetMin: budget,
    totalEstimatedMin: Math.round(accMin * 10) / 10,
  };
}

