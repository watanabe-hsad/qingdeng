import type {
  AdminUserItem,
  BootstrapData,
  ErrorBreakdown,
  ErrorType,
  HandbookBook,
  InkSnapshotRecord,
  InkStroke,
  KnowledgeMasteryItem,
  LegacySourceInfo,
  MasteryLabel,
  OverviewData,
  PaperSummary,
  QuestionEnvelope,
  QuestionSummary,
  RecommendedItem,
  TrackId,
  TrackProgressOverview,
  TreeNode,
  VocabItem,
  VocabSummary,
  WordLookupResult,
} from "../types";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const msg = (data as { error?: string })?.error || `请求失败 (${res.status})`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

export const api = {
  // Auth
  login: (name: string, password: string) =>
    request<{ user: { id: number; name: string; isAdmin: boolean } }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ name, password }),
    }),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  changeOwnPassword: (payload: { currentPassword: string; newPassword: string }) =>
    request<{ ok: boolean }>("/api/auth/password", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  saveUserPreferences: (payload: { show408Track?: boolean }) =>
    request<{ ok: boolean; show408Track: boolean }>("/api/user/preferences", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  // Admin Account Management
  adminListUsers: () => request<{ users: AdminUserItem[] }>("/api/admin/users"),
  adminCreateUser: (payload: {
    name: string;
    password: string;
    isAdmin?: boolean;
    show408Track?: boolean;
  }) =>
    request<{ user: { id: number; name: string; isAdmin: boolean; show408Track: boolean; createdAt: number } }>(
      "/api/admin/users",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  adminUpdateUser: (id: number, payload: { isAdmin?: boolean; show408Track?: boolean }) =>
    request<{ ok: boolean; user: { id: number; name: string; isAdmin: boolean; show408Track: boolean } }>(
      `/api/admin/users/${id}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),
  adminResetPassword: (id: number, password: string) =>
    request<{ ok: boolean; id: number; name: string }>(`/api/admin/users/${id}/password`, {
      method: "PUT",
      body: JSON.stringify({ password }),
    }),
  adminDeleteUser: (id: number) =>
    request<{ ok: boolean; deleted: { id: number; name: string } }>(`/api/admin/users/${id}`, {
      method: "DELETE",
    }),

  // Bootstrap & Overview
  bootstrap: () => request<BootstrapData>("/api/bootstrap"),
  overview: () => request<OverviewData>("/api/analytics/overview"),

  // English dictionary, collocations & FSRS vocabulary book (local bank; no external call)
  lookupEnglishWord: (word: string, opts?: { context?: string; offset?: number }) => {
    const sp = new URLSearchParams({ word });
    if (opts?.context) sp.set("context", opts.context.slice(0, 480));
    if (typeof opts?.offset === "number" && Number.isFinite(opts.offset) && opts.offset >= 0) {
      sp.set("offset", String(Math.floor(opts.offset)));
    }
    return request<WordLookupResult>(`/api/english/dict?${sp.toString()}`);
  },

  getVocabSummary: () => request<VocabSummary>("/api/english/vocab/summary"),

  listVocab: (params: { filter?: "due" | "all" | "learning" | "mastered"; q?: string; limit?: number; offset?: number } = {}) => {
    const sp = new URLSearchParams();
    if (params.filter) sp.set("filter", params.filter);
    if (params.q) sp.set("q", params.q);
    if (params.limit) sp.set("limit", String(params.limit));
    if (params.offset) sp.set("offset", String(params.offset));
    const qs = sp.toString();
    return request<{ items: VocabItem[]; total: number; summary: VocabSummary }>(
      qs ? `/api/english/vocab?${qs}` : "/api/english/vocab"
    );
  },

  recordVocab: (payload: {
    word: string;
    surface?: string;
    definition?: string;
    contextSentence?: string;
    sourceLabel?: string;
    questionId?: string;
    auto?: boolean;
  }) =>
    request<{ saved: boolean; skippedStopWord: boolean; item: VocabItem | null; summary: VocabSummary }>(
      "/api/english/vocab/record",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  reviewVocab: (id: number, rating: 1 | 2 | 3 | 4) =>
    request<{ item: VocabItem; intervalDays: number; summary: VocabSummary }>(
      `/api/english/vocab/${id}/review`,
      {
        method: "POST",
        body: JSON.stringify({ rating }),
      }
    ),

  deleteVocab: (id: number) =>
    request<{ deleted: boolean; summary: VocabSummary }>(`/api/english/vocab/${id}`, {
      method: "DELETE",
    }),

  // Track Catalog & Progress Coverage
  getTree: (track: TrackId, examScope: "primary" | "all" = "primary") =>
    request<{ track: TrackId; tree: TreeNode[] }>(`/api/tracks/${track}/tree?examScope=${examScope}`),

  getTrackProgress: (track: TrackId, examScope: "primary" | "all" = "primary") =>
    request<TrackProgressOverview>(`/api/tracks/${track}/progress?examScope=${examScope}`),

  getQuestions: (
    track: TrackId,
    params: {
      kpId?: string;
      source?: string;
      sourceName?: string;
      typeLabel?: string;
      mastery?: string;
      kind?: string;
      quality?: string;
      examScope?: "primary" | "all";
      q?: string;
      bookmarked?: boolean;
      page?: number;
      pageSize?: number;
    }
  ) => {
    const sp = new URLSearchParams();
    if (params.kpId) sp.set("kpId", params.kpId);
    if (params.source && params.source !== "ALL") sp.set("source", params.source);
    if (params.sourceName && params.sourceName !== "ALL") sp.set("sourceName", params.sourceName);
    if (params.typeLabel && params.typeLabel !== "ALL") sp.set("typeLabel", params.typeLabel);
    if (params.mastery && params.mastery !== "ALL") sp.set("mastery", params.mastery);
    if (params.kind && params.kind !== "ALL") sp.set("kind", params.kind);
    if (params.quality && params.quality !== "ALL") sp.set("quality", params.quality);
    if (params.examScope) sp.set("examScope", params.examScope);
    if (params.q) sp.set("q", params.q);
    if (params.bookmarked) sp.set("bookmarked", "1");
    if (params.page) sp.set("page", String(params.page));
    if (params.pageSize) sp.set("pageSize", String(params.pageSize));
    return request<{
      track: TrackId;
      total: number;
      page: number;
      pageSize: number;
      sources: string[];
      allIds: string[];
      items: QuestionSummary[];
    }>(`/api/tracks/${track}/questions?${sp.toString()}`);
  },

  getQuestionDetail: (track: TrackId, questionId: string) =>
    request<QuestionEnvelope>(`/api/tracks/${track}/questions/${encodeURIComponent(questionId)}`),

  getQuestionsBatch: (track: TrackId, ids: string[]) =>
    request<{ items: QuestionEnvelope[] }>(`/api/tracks/${track}/questions/batch`, {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),

  getPapers: (track: TrackId) =>
    request<{ track: TrackId; papers: PaperSummary[] }>(`/api/tracks/${track}/papers`),

  getPaperHistory: (track?: TrackId) =>
    request<{
      sessions: Array<{
        id: number;
        track: TrackId;
        paper_id: string;
        paper_title: string;
        correct_count: number;
        graded_count: number;
        total: number;
        duration_sec: number;
        finished_at: number;
      }>;
    }>(track ? `/api/papers/history?track=${track}` : "/api/papers/history"),

  // Practice & FSRS Submission
  buildQueue: (payload: {
    track: TrackId;
    mode: "daily" | "weak" | "interleave" | "adaptive" | "random";
    count?: number;
    timeBudgetMin?: number;
    excludeIds?: string[];
    focusKpId?: string;
    examScope?: "primary" | "all";
    realOnly?: boolean;
    skipHardProof?: boolean;
  }) =>
    request<{
      track: TrackId;
      items: RecommendedItem[];
      timeBudgetMin?: number;
      totalEstimatedMin?: number;
    }>("/api/practice/queue", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  submitAttempt: (payload: {
    track: TrackId;
    questionId: string;
    mode?: string;
    picked?: string | null;
    selfRating?: MasteryLabel | null;
    errorType?: ErrorType;
    timeSpentMs?: number;
    usedHint?: boolean;
    excludeFollowupIds?: string[];
  }) =>
    request<{
      isCorrect: boolean | null;
      expectedAnswer: string | null;
      state: {
        box: number;
        mastery: MasteryLabel;
        due_at: number | null;
        attempt_count: number;
        correct_count: number;
        wrong_count: number;
        stability?: number;
        intervalDays?: number;
      };
      followup?: RecommendedItem | null;
      kpMastery: {
        kpId: string;
        kpName: string;
        masteryScore: number;
        weaknessScore: number;
        attempts: number;
        wrong: number;
      } | null;
    }>("/api/practice/submit", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  calibrateAttempt: (payload: {
    track: TrackId;
    questionId: string;
    errorType?: ErrorType;
    masteryOverride?: MasteryLabel;
  }) =>
    request<{ ok: boolean; intervalDays: number; stability: number; mastery: MasteryLabel }>(
      "/api/practice/calibrate",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  updateMasteryOrNote: (payload: {
    track: TrackId;
    questionId: string;
    mastery?: MasteryLabel;
    note?: string;
  }) =>
    request<{ ok: boolean }>("/api/practice/mastery", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // Ink / Stylus Persistence
  getInk: (track: TrackId, questionId: string) =>
    request<{
      scratchStrokes: InkStroke[];
      stemStrokes: InkStroke[];
      paperStyle: "dot" | "lined" | "blank";
      canvasHeight: number;
      updatedAt: number | null;
    }>(`/api/practice/ink?track=${track}&questionId=${encodeURIComponent(questionId)}`),

  saveInk: (payload: {
    track: TrackId;
    questionId: string;
    scratchStrokes: InkStroke[];
    stemStrokes: InkStroke[];
    paperStyle: "dot" | "lined" | "blank";
    canvasHeight: number;
  }) =>
    request<{ ok: boolean; updatedAt: number }>("/api/practice/ink", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  // Handwritten Draft Snapshots (Archive for Thinking-Bottleneck Review)
  listInkSnapshots: (params?: {
    track?: TrackId;
    questionId?: string;
    onlyStuck?: boolean;
    limit?: number;
  }) => {
    const sp = new URLSearchParams();
    if (params?.track) sp.set("track", params.track);
    if (params?.questionId) sp.set("questionId", params.questionId);
    if (params?.onlyStuck) sp.set("onlyStuck", "1");
    if (params?.limit) sp.set("limit", String(params.limit));
    const q = sp.toString();
    return request<{ items: InkSnapshotRecord[] }>(
      q ? `/api/practice/ink/snapshots?${q}` : "/api/practice/ink/snapshots"
    );
  },

  saveInkSnapshot: (payload: {
    track: TrackId;
    questionId: string;
    stageLabel?: string;
    strokes: InkStroke[];
    stemStrokes?: InkStroke[];
    imageDataUrl: string;
    paperStyle?: "dot" | "lined" | "blank";
    canvasHeight?: number;
    isCorrect?: boolean | null;
    errorType?: ErrorType;
    aiVerdict?: string;
    aiScore?: number | null;
    thinkingBottleneck?: string;
    aiFeedbackMd?: string;
    userReflection?: string;
  }) =>
    request<{ ok: boolean; id: number; deduplicated?: boolean; createdAt?: number }>(
      "/api/practice/ink/snapshots",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  updateInkSnapshot: (
    id: number,
    payload: { userReflection?: string; thinkingBottleneck?: string; errorType?: ErrorType }
  ) =>
    request<{ ok: boolean }>(`/api/practice/ink/snapshots/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  deleteInkSnapshot: (id: number) =>
    request<{ ok: boolean }>(`/api/practice/ink/snapshots/${id}`, {
      method: "DELETE",
    }),

  // Paper Submit & Paper-to-Digital Backfill
  submitPaper: (payload: {
    track: TrackId;
    paperId: string;
    paperTitle: string;
    answers: Record<string, string>;
    selfRatings: Record<string, MasteryLabel>;
    durationSec: number;
  }) =>
    request<{
      sessionId: number;
      paperId: string;
      paperTitle: string;
      correctCount: number;
      gradedCount: number;
      total: number;
      durationSec: number;
      results: Array<{
        questionId: string;
        kpId: string;
        kpName: string;
        picked: string | null;
        answer: string | null;
        isCorrect: boolean | null;
      }>;
    }>("/api/papers/submit", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getPaperDraft: (track: TrackId, paperId: string) =>
    request<{
      draft: {
        track: TrackId;
        paperId: string;
        paperTitle: string;
        answers: Record<string, string>;
        flaggedIds: string[];
        currentIndex: number;
        elapsedSec: number;
        answeredCount: number;
        totalCount: number;
        updatedAt: number;
      } | null;
    }>(`/api/papers/draft?${new URLSearchParams({ track, paperId }).toString()}`),

  savePaperDraft: (payload: {
    track: TrackId;
    paperId: string;
    paperTitle: string;
    answers: Record<string, string>;
    flaggedIds: string[];
    currentIndex: number;
    elapsedSec: number;
    answeredCount: number;
    totalCount: number;
  }) =>
    request<{ ok: boolean; updatedAt: number }>("/api/papers/draft", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  deletePaperDraft: (track: TrackId, paperId: string) =>
    request<{ ok: boolean }>(
      `/api/papers/draft?${new URLSearchParams({ track, paperId }).toString()}`,
      { method: "DELETE" }
    ),

  backfillPaper: (payload: {
    track: TrackId;
    title: string;
    paperId?: string;
    durationSec?: number;
    entries: Array<{
      questionId: string;
      picked?: string | null;
      selfRating?: MasteryLabel | null;
      errorType?: ErrorType;
    }>;
  }) =>
    request<{
      ok: boolean;
      sessionId: number | null;
      recorded: number;
      correctCount: number;
      gradedCount: number;
      results: Array<{
        questionId: string;
        kpId: string;
        kpName: string;
        picked: string | null;
        answer: string | null;
        isCorrect: boolean | null;
      }>;
    }>("/api/papers/backfill", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  toggleBookmark: (track: TrackId, questionId: string, collectionName = "重点收藏") =>
    request<{ bookmarked: boolean }>("/api/collections/toggle", {
      method: "POST",
      body: JSON.stringify({ track, questionId, collectionName }),
    }),

  // Analytics & Diagnosis
  getMastery: (track: TrackId) =>
    request<{ track: TrackId; items: KnowledgeMasteryItem[]; errorBreakdown: ErrorBreakdown }>(
      `/api/analytics/${track}/mastery`
    ),

  // Handbook (Merged + Edit + Pin)
  getHandbook: () => request<{ books: HandbookBook[] }>("/api/handbook"),
  saveHandbookItem: (payload: {
    id?: string;
    bookId: string;
    chapterId: string;
    chapterTitle: string;
    itemIndex: number;
    title: string;
    body: string;
    summary: string;
    isCustom?: boolean;
  }) =>
    request<{ ok: boolean; id: string }>("/api/handbook/item", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  pinToHandbook: (payload: {
    bookId: string;
    chapterId: string;
    itemTitle: string;
    track: TrackId;
    questionId: string;
    note: string;
  }) =>
    request<{ ok: boolean }>("/api/handbook/pin", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  unpinFromHandbook: (payload: {
    bookId: string;
    chapterId: string;
    itemTitle: string;
    track: TrackId;
    questionId: string;
  }) => {
    const sp = new URLSearchParams(payload);
    return request<{ ok: boolean }>(`/api/handbook/pin?${sp.toString()}`, { method: "DELETE" });
  },

  inspectLegacy: () => request<LegacySourceInfo>("/api/legacy/inspect"),

  importLegacy: (fileName?: string) =>
    request<{
      ok: boolean;
      source: string;
      imported: number;
      skipped: number;
      byTrack: Record<TrackId, number>;
    }>("/api/legacy/import", {
      method: "POST",
      body: JSON.stringify({ fileName }),
    }),

};
