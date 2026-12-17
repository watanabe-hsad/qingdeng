/**
 * FSRS-5 (Free Spaced Repetition Scheduler) + Error-Aware Scheduling
 *
 * Implements the DSR (Difficulty, Stability, Retrievability) memory model with
 * power-law forgetting curve:
 *   R(t, S) = (1 + FACTOR * t / S) ^ DECAY
 * where DECAY = -0.5, FACTOR = 19/81 so that R(S, S) = 0.9.
 *
 * Ratings:
 *   1 = Again (wrong / forgot)
 *   2 = Hard  (guessed / used hint / hesitant)
 *   3 = Good  (solid recall)
 *   4 = Easy  (fast mastery)
 */

export const DAY_MS = 24 * 3600 * 1000;
export const INTERVAL_DAYS = [0, 1, 3, 7, 16, 35]; // Retained for legacy import mapping

export type MasteryLabel = "not_started" | "forgot" | "learning" | "mastered";
export type FsrsRating = 1 | 2 | 3 | 4;
export type ErrorType = "concept" | "approach" | "calculation" | "careless" | "guessed" | "";

export interface FsrsCardState {
  stability: number; // S in days (0 = new card)
  difficulty: number; // D in [1, 10]
  reps: number;
  lapses: number;
  lastReviewAt: number | null;
}

export interface FsrsScheduleResult {
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  intervalDays: number;
  dueAt: number;
  box: number;
  mastery: MasteryLabel;
  retrievability: number;
}

// Default FSRS-5 weights (open-source benchmark defaults)
const W = [
  0.40255, 1.18385, 3.173, 15.69105, // w0..w3: initial S for Again/Hard/Good/Easy
  7.1949, 0.5345, 1.4604, 0.0046,    // w4..w7: difficulty init & update
  1.54575, 0.1192, 1.01925,          // w8..w10: stability after recall
  1.9395, 0.11, 0.29605, 2.2698,     // w11..w14: stability after lapse
  0.2315, 2.9898,                    // w15..w16: hard penalty, easy bonus
  0.51655, 0.6621,                   // w17..w18: same-day review
];

const DECAY = -0.5;
const FACTOR = 19 / 81;
const DESIRED_RETENTION = 0.9;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function computeRetrievability(stability: number, elapsedDays: number): number {
  if (stability <= 0) return 0;
  const t = Math.max(0, elapsedDays);
  return Math.pow(1 + (FACTOR * t) / stability, DECAY);
}

export function intervalForRetention(stability: number, targetRetention = DESIRED_RETENTION): number {
  if (stability <= 0) return 1;
  const raw = (stability / FACTOR) * (Math.pow(targetRetention, 1 / DECAY) - 1);
  return Math.max(1, Math.min(180, Math.round(raw)));
}

function initDifficulty(rating: FsrsRating): number {
  return clamp(W[4] - Math.exp(W[5] * (rating - 1)) + 1, 1, 10);
}

function nextDifficulty(d: number, rating: FsrsRating): number {
  const d0Easy = initDifficulty(3);
  const delta = -W[6] * (rating - 3);
  const damped = d + delta * ((10 - d) / 9);
  const meanReverted = W[7] * d0Easy + (1 - W[7]) * damped;
  return clamp(meanReverted, 1, 10);
}

function nextRecallStability(d: number, s: number, r: number, rating: FsrsRating): number {
  const hardPenalty = rating === 2 ? W[15] : 1;
  const easyBonus = rating === 4 ? W[16] : 1;
  const factor =
    Math.exp(W[8]) *
    (11 - d) *
    Math.pow(Math.max(0.1, s), -W[9]) *
    (Math.exp((1 - r) * W[10]) - 1) *
    hardPenalty *
    easyBonus;
  return Math.max(0.2, s * (1 + factor));
}

function nextForgetStability(d: number, s: number, r: number): number {
  const sNew =
    W[11] *
    Math.pow(d, -W[12]) *
    (Math.pow(Math.max(0.1, s) + 1, W[13]) - 1) *
    Math.exp((1 - r) * W[14]);
  return clamp(sNew, 0.2, Math.max(0.5, s));
}

function sameDayStability(s: number, rating: FsrsRating): number {
  return Math.max(0.2, s * Math.exp(W[17] * (rating - 3 + W[18])));
}

export function boxFromStability(stability: number, lapses: number, rating?: FsrsRating): number {
  if (rating === 1) return 1;
  if (stability <= 0) return 0;
  if (stability < 2.2) return 1;
  if (stability < 5.5) return 2;
  if (stability < 12) return 3;
  if (stability < 25) return lapses > 2 ? 3 : 4;
  return 5;
}

export function masteryOfBox(box: number): MasteryLabel {
  const n = Number(box) || 0;
  if (n <= 0) return "not_started";
  if (n <= 1) return "forgot";
  if (n <= 3) return "learning";
  return "mastered";
}

export function masteryFromFsrs(stability: number, rating: FsrsRating): MasteryLabel {
  if (rating === 1) return "forgot";
  if (rating === 2 && stability < 5) return "learning";
  if (stability >= 14) return "mastered";
  if (stability >= 2.5) return "learning";
  return "forgot";
}

export function computeExamIntervalCap(
  examDate?: string | null,
  now = Date.now()
): { maxDays: number; daysUntilExam: number | null } {
  const raw = String(examDate || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return { maxDays: 180, daysUntilExam: null };
  }
  const examMs = new Date(`${raw}T08:30:00`).getTime();
  if (!Number.isFinite(examMs)) return { maxDays: 180, daysUntilExam: null };
  const daysUntilExam = Math.ceil((examMs - now) / DAY_MS);
  if (daysUntilExam <= 0) return { maxDays: 180, daysUntilExam };
  if (daysUntilExam <= 3) return { maxDays: 1, daysUntilExam };
  if (daysUntilExam <= 10) return { maxDays: Math.max(1, Math.min(3, Math.floor(daysUntilExam * 0.35))), daysUntilExam };
  if (daysUntilExam <= 30) return { maxDays: Math.max(2, Math.floor(daysUntilExam * 0.4)), daysUntilExam };
  return { maxDays: Math.max(5, Math.min(180, Math.floor(daysUntilExam * 0.55))), daysUntilExam };
}

export function scheduleFsrs(
  prev: FsrsCardState,
  rating: FsrsRating,
  now = Date.now(),
  opts?: { errorType?: ErrorType; examDate?: string | null }
): FsrsScheduleResult {
  const isNew = prev.reps <= 0 || prev.stability <= 0;
  let stability: number;
  let difficulty: number;
  let reps = prev.reps;
  let lapses = prev.lapses;
  let retrievability = 1;

  if (isNew) {
    stability = W[rating - 1];
    difficulty = initDifficulty(rating);
    reps = 1;
    if (rating === 1) lapses += 1;
  } else {
    const elapsedDays = prev.lastReviewAt ? Math.max(0, (now - prev.lastReviewAt) / DAY_MS) : 1;
    retrievability = computeRetrievability(prev.stability, elapsedDays);
    difficulty = nextDifficulty(prev.difficulty || 5, rating);
    reps = prev.reps + 1;

    if (rating === 1) {
      lapses += 1;
      stability = nextForgetStability(difficulty, prev.stability, retrievability);
      // Careless / calculation slip decays stability less harshly than a conceptual gap
      if (opts?.errorType === "careless" || opts?.errorType === "calculation") {
        stability = Math.max(stability, Math.min(prev.stability * 0.65, 3));
      } else if (opts?.errorType === "concept" || opts?.errorType === "approach") {
        // Conceptual / approach gap signals fragile understanding: tighten stability & nudge difficulty up
        stability = Math.max(0.2, stability * 0.8);
        difficulty = clamp(difficulty + 0.35, 1, 10);
      }
    } else if (elapsedDays < 0.5) {
      stability = sameDayStability(prev.stability, rating);
    } else {
      stability = nextRecallStability(difficulty, prev.stability, retrievability, rating);
    }
  }

  stability = Math.round(clamp(stability, 0.2, 365) * 100) / 100;
  difficulty = Math.round(clamp(difficulty, 1, 10) * 100) / 100;

  let intervalDays: number;
  if (rating === 1) {
    // Conceptual mistakes come back within 1 day (and in-session retry handles immediate follow-up)
    intervalDays = opts?.errorType === "careless" ? 2 : 1;
  } else if (rating === 2) {
    intervalDays = Math.max(1, Math.min(4, intervalForRetention(stability, 0.92)));
  } else {
    intervalDays = intervalForRetention(stability, DESIRED_RETENTION);
  }

  const cap = computeExamIntervalCap(opts?.examDate, now);
  intervalDays = Math.max(1, Math.min(intervalDays, cap.maxDays));

  const dueAt = now + intervalDays * DAY_MS;
  const box = boxFromStability(stability, lapses, rating);
  const mastery = masteryFromFsrs(stability, rating);

  return {
    stability,
    difficulty,
    reps,
    lapses,
    intervalDays,
    dueAt,
    box,
    mastery,
    retrievability: Math.round(retrievability * 1000) / 1000,
  };
}

export function inferFsrsRating(params: {
  isCorrect: boolean | null;
  selfRating?: MasteryLabel | null;
  usedHint?: boolean;
  errorType?: ErrorType;
  timeSpentMs?: number;
}): FsrsRating {
  const { isCorrect, selfRating, usedHint, errorType, timeSpentMs = 0 } = params;
  if (errorType === "guessed") return 2;
  if (selfRating === "forgot") return 1;
  if (selfRating === "learning") return 2;
  if (selfRating === "mastered") return 3;

  if (isCorrect === false) return 1;
  if (isCorrect === true) {
    if (usedHint) return 2;
    if (timeSpentMs > 240_000) return 2;
    return 3;
  }
  return 2;
}

// Legacy compatibility helpers (for old progress import)
export function boxFromLegacy(mastery: unknown): number {
  if (mastery === "mastered" || mastery === 1) return 4;
  if (mastery === "learning" || mastery === 2 || mastery === "weak") return 2;
  if (mastery === "forgot" || mastery === 3 || mastery === "poor") return 1;
  return 0;
}

export function stabilityFromBox(box: number): number {
  const map = [0, 1, 3.2, 7.5, 16, 35];
  return map[clamp(Math.round(box), 0, 5)];
}

export function dueForBox(box: number, fromMs: number): number {
  const n = Math.max(0, Math.min(5, Number(box) || 0));
  return fromMs + INTERVAL_DAYS[n] * DAY_MS;
}

export function applyAnswerSrs(
  currentBox: number,
  isCorrect: boolean,
  usedHint = false,
  now = Date.now()
): { box: number; dueAt: number; mastery: MasteryLabel } {
  const prev: FsrsCardState = {
    stability: stabilityFromBox(currentBox),
    difficulty: 5,
    reps: currentBox > 0 ? currentBox : 0,
    lapses: isCorrect ? 0 : 1,
    lastReviewAt: currentBox > 0 ? now - stabilityFromBox(currentBox) * DAY_MS : null,
  };
  const rating: FsrsRating = !isCorrect ? 1 : usedHint ? 2 : 3;
  const res = scheduleFsrs(prev, rating, now);
  return { box: res.box, dueAt: res.dueAt, mastery: res.mastery };
}

export function applyManualMastery(
  mastery: MasteryLabel | number,
  now = Date.now(),
  examDate?: string | null
): { box: number; dueAt: number | null; mastery: MasteryLabel; stability: number; difficulty: number } {
  const cap = computeExamIntervalCap(examDate, now).maxDays;
  if (mastery === "mastered" || mastery === 1) {
    return { box: 5, dueAt: now + Math.min(21, cap) * DAY_MS, mastery: "mastered", stability: 21, difficulty: 4 };
  }
  if (mastery === "learning" || mastery === 2) {
    return { box: 2, dueAt: now + Math.min(3, cap) * DAY_MS, mastery: "learning", stability: 3, difficulty: 6 };
  }
  if (mastery === "forgot" || mastery === 3) {
    return { box: 1, dueAt: now, mastery: "forgot", stability: 0.8, difficulty: 7.5 };
  }
  return { box: 0, dueAt: null, mastery: "not_started", stability: 0, difficulty: 5 };
}
