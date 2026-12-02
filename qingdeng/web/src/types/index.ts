export type TrackId = "953" | "math" | "en" | "pol" | "cs";

export type MasteryLabel = "not_started" | "forgot" | "learning" | "mastered";

export type ErrorType = "concept" | "approach" | "calculation" | "careless" | "guessed" | "";

export type QuestionKind = "choice" | "multi" | "judge" | "fill" | "subjective";

export type DeliveryStage =
  | "first_learn"
  | "reinforce_sibling"
  | "review"
  | "transfer_verify"
  | "interleave";

export interface TrackMeta {
  id: TrackId;
  name: string;
  shortName: string;
  subtitle: string;
  accent: string;
  primary: boolean;
}

export interface UserInfo {
  id: number;
  name: string;
  isAdmin: boolean;
}

export interface TrackStat {
  total: number;
  practiced: number;
  mastered: number;
  learning: number;
  forgot: number;
  dueCount: number;
  avgMastery: number;
  weakCount: number;
  papersCount: number;
}

export interface WeakKpPreview {
  track: TrackId;
  kpId: string;
  kpName: string;
  parentName: string;
  masteryScore: number;
  weaknessScore: number;
  attempts: number;
  correct: number;
  wrong: number;
  lastPracticedAt: number | null;
}

export interface RecentAttempt {
  id: number;
  track: TrackId;
  question_id: string;
  mode: string;
  kp_name: string | null;
  is_correct: number | null;
  self_rating: string | null;
  time_spent_ms: number;
  created_at: number;
  stemPreview: string;
}

export interface ErrorBreakdown {
  concept: number;
  approach: number;
  calculation: number;
  careless: number;
  guessed: number;
}

export interface OverviewData {
  today: {
    attempts: number;
    correct: number;
    accuracy: number;
  };
  streakDays: number;
  totalDue: number;
  totalPracticed: number;
  totalMastered: number;
  errorBreakdown?: ErrorBreakdown;
  vocab?: VocabSummary;
  heatmap: Array<{ date: string; count: number; correct: number }>;
  trackStats: Record<TrackId, TrackStat>;
  topWeakKps: WeakKpPreview[];
  recentAttempts: RecentAttempt[];
}

export interface LegacySourceInfo {
  available: boolean;
  files: Array<{
    name: string;
    totalRecords: number;
    byTrack: Record<TrackId, number>;
  }>;
  progressDbRows: number;
}

export interface BootstrapData {
  user: UserInfo;
  requireAuth: boolean;
  tracks: TrackMeta[];
  counts: {
    cs: number;
    "953": number;
    math: number;
    en: number;
    pol: number;
    total: number;
    papers: Record<TrackId, number>;
  };
  preferences: {
    show408Track: boolean;
  };
  legacy: LegacySourceInfo;
  overview: OverviewData;
}

export interface TreeNode {
  id: string;
  name: string;
  count: number;
  practiced: number;
  mastered: number;
  learning?: number;
  forgot?: number;
  unstarted?: number;
  dueCount?: number;
  masteryScore: number | null;
  children: TreeNode[];
}

export interface ProgressBucket {
  name: string;
  sourceType?: string;
  kind?: string;
  total: number;
  practiced: number;
  mastered: number;
  learning: number;
  forgot: number;
  unstarted: number;
  dueCount: number;
}

export interface PaperProgressItem {
  id: string;
  title: string;
  year: number | null;
  category: string;
  total: number;
  practiced: number;
  mastered: number;
  learning: number;
  forgot: number;
  unstarted: number;
  dueCount: number;
  completedRuns: number;
  lastFinishedAt: number | null;
  unstartedIds: string[];
  weakIds: string[];
  questionIds: string[];
}

export interface TrackProgressOverview {
  track: TrackId;
  examScope: "primary" | "all";
  summary: {
    total: number;
    practiced: number;
    unstarted: number;
    mastered: number;
    learning: number;
    forgot: number;
    dueCount: number;
    coveragePct: number;
    masteryPct: number;
  };
  tree: TreeNode[];
  bySource: ProgressBucket[];
  byType: ProgressBucket[];
  byPaper: PaperProgressItem[];
}

export interface AdminUserItem {
  id: number;
  name: string;
  isAdmin: boolean;
  show408Track: boolean;
  createdAt: number;
  lastActiveAt: number | null;
  stats: Record<TrackId, { practiced: number; mastered: number; forgot: number }>;
  totalPracticed: number;
  totalMastered: number;
  paperSessions: number;
}

export interface QuestionState {
  box: number;
  mastery: MasteryLabel;
  dueAt: number | null;
  attemptCount: number;
  correctCount: number;
  wrongCount: number;
  lastAnswer?: string | null;
  lastCorrect: boolean | null;
  note?: string;
  stability?: number;
  intervalDays?: number;
  lastErrorType?: ErrorType;
}

export interface QuestionSummary {
  id: string;
  track: TrackId;
  questionIndex: number | null;
  sourceType: string;
  sourceName: string;
  subjectCode: string;
  subjectName: string;
  chapterName: string;
  kpId: string;
  kpName: string;
  kpIds: string[];
  stemPreview: string;
  kind: QuestionKind;
  typeLabel: string;
  year: number | null;
  paper: string | null;
  isCore?: boolean;
  passageId?: string | null;
  hasAnswer: boolean;
  gradeable: boolean;
  state?: QuestionState | null;
  bookmarked?: boolean;
  isRefined?: boolean;
  defects?: string[];
}

export interface QuestionDetail extends QuestionSummary {
  stem: string;
  stemIsHtml: boolean;
  options: Record<string, string> | null;
  optionsAreHtml: boolean;
  answer: string | null;
  answerIsHtml: boolean;
  analysis: string | null;
  analysisIsHtml: boolean;
  images: string[];
  passage?: string | null;
  passageZh?: string | null;
  sents?: Array<{ en: string; zh: string; lines?: Array<{ en: string; zh: string }> }> | null;
  stemZh?: string | null;
  optZh?: Record<string, string> | null;
  missingImage?: boolean;
  missingPage?: boolean;
  verificationStatus?: string | null;
  hint?: string | null;
  isRefined?: boolean;
  refineStatus?: string | null;
  refineNotes?: string | null;
}

export interface HandbookMatch {
  book: string;
  chapter: string;
  title: string;
  body: string;
  summary?: string;
}

export interface QuestionEnvelope {
  question: QuestionDetail;
  state: QuestionState | null;
  bookmarked: boolean;
  variantCount?: number;
  handbookMatches?: HandbookMatch[];
}

export interface PaperSummary {
  id: string;
  track: TrackId;
  title: string;
  year: number | null;
  category: string;
  durationMin: number;
  questionCount: number;
  questionIds: string[];
  note?: string;
  isReview?: boolean;
  history: {
    runs: number;
    lastAt: number;
    bestCorrect: number;
    graded: number;
  } | null;
}

export interface RecommendedItem {
  track: TrackId;
  questionId: string;
  reasonType: "weak_kp" | "srs_due" | "wrong_retry" | "daily_explore" | "interleave";
  reason: string;
  kpId: string;
  kpName: string;
  suggestedVariantLevel: number;
  deliveryStage?: DeliveryStage;
  retrievability?: number;
  estimatedMin?: number;
  passageId?: string;
  passageTitle?: string;
  priority: number;
}

export interface CollocationMatch {
  phrase: string;
  meaning: string;
  kind?: string;
  matchedText?: string;
  relation?: "contains" | "nearby";
}

export interface WordLookupResult {
  found: boolean;
  query: string;
  word: string | null;
  definition: string | null;
  baseWord: string | null;
  exact: boolean;
  suggestions: string[];
  contextPhrases?: CollocationMatch[];
  relatedPhrases?: CollocationMatch[];
}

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

export interface PinnedQuestionLink {
  track: TrackId;
  questionId: string;
  note: string;
  stemPreview: string;
  createdAt: number;
}

export interface HandbookItem {
  t: string;
  f: string;
  n?: string;
  overrideId?: string;
  isRefined?: boolean;
  isCustom?: boolean;
  pinnedQuestions?: PinnedQuestionLink[];
}

export interface HandbookChapter {
  id: string;
  t: string;
  items: HandbookItem[];
}

export interface HandbookBook {
  id: string;
  name: string;
  blurb?: string;
  chapters: HandbookChapter[];
}

export interface InkPoint {
  x: number;
  y: number;
  p: number; // pressure 0..1
}

export interface InkStroke {
  id: string;
  tool: "pen" | "highlighter";
  color: string;
  width: number;
  points: InkPoint[];
}

export interface InkSnapshotRecord {
  id: number;
  track: TrackId;
  questionId: string;
  kpId: string;
  kpName: string;
  stemPreview: string;
  typeLabel: string;
  stageLabel: string;
  strokes: InkStroke[];
  stemStrokes: InkStroke[];
  imageDataUrl: string;
  paperStyle: "dot" | "lined" | "blank";
  canvasHeight: number;
  isCorrect: boolean | null;
  errorType: ErrorType;
  thinkingBottleneck: string;
  userReflection: string;
  createdAt: number;
}

export type AppRoute = "dashboard" | "bank" | "papers" | "handbook" | "analytics" | "settings";

export interface PracticeLaunchConfig {
  mode: "daily" | "weak" | "interleave" | "random" | "series" | "paper";
  track: TrackId;
  title: string;
  questionIds?: string[];
  focusKpId?: string;
  timeBudgetMin?: number;
  paper?: PaperSummary;
  startIndex?: number;
  realOnly?: boolean;
  skipHardProof?: boolean;
}

export interface PrintJobConfig {
  kind: "paper" | "worksheet" | "handbook";
  title: string;
  subtitle?: string;
  track?: TrackId;
  paperId?: string;
  questionIds?: string[];
  examMeta?: {
    durationMin?: number;
    totalScore?: number;
    year?: number | null;
    subjectCode?: string;
  };
  handbookBook?: HandbookBook;
  handbookChapterId?: string;
}
