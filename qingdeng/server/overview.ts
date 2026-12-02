import { VALID_TRACKS, type TrackId } from "./config";
import { appDb } from "./db";
import { CATALOG, isInExamScope, type TreeNode } from "./catalog";
import { getVocabSummary } from "./vocab";
import { DAY_MS } from "./srs";
import { getErrorBreakdown, getTrackKnowledgeMastery, type QuestionStateRow } from "./adaptive";

export function computeUserOverview(userId: number) {
  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();

  const todayStats = appDb
    .query(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS correct
       FROM attempt_events WHERE user_id = ? AND created_at >= ?`
    )
    .get(userId, todayMs) as { total: number; correct: number | null };

  // Compute daily streak + 84-day heatmap
  const since84 = todayMs - 83 * DAY_MS;
  const dayRows = appDb
    .query(
      `SELECT date(created_at / 1000, 'unixepoch', 'localtime') AS day,
              COUNT(*) AS count,
              SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS correct
       FROM attempt_events
       WHERE user_id = ? AND created_at >= ?
       GROUP BY day ORDER BY day ASC`
    )
    .all(userId, since84) as Array<{ day: string; count: number; correct: number | null }>;

  const dayMap = new Map(dayRows.map((r) => [r.day, { count: r.count, correct: r.correct || 0 }]));
  const heatmap: Array<{ date: string; count: number; correct: number }> = [];
  for (let i = 83; i >= 0; i--) {
    const d = new Date(todayMs - i * DAY_MS);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const v = dayMap.get(key);
    heatmap.push({ date: key, count: v?.count || 0, correct: v?.correct || 0 });
  }

  let streakDays = 0;
  for (let i = heatmap.length - 1; i >= 0; i--) {
    if (heatmap[i].count > 0) streakDays++;
    else if (i === heatmap.length - 1) continue; // Today not finished yet doesn't break streak
    else break;
  }

  // Per-track stats
  const trackStats: Record<
    TrackId,
    {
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
  > = {} as never;

  let totalDue = 0;
  let totalPracticed = 0;
  let totalMastered = 0;

  for (const t of VALID_TRACKS) {
    const cat = CATALOG[t];
    const agg = appDb
      .query(
        `SELECT COUNT(*) AS practiced,
                SUM(CASE WHEN mastery = 'mastered' THEN 1 ELSE 0 END) AS mastered,
                SUM(CASE WHEN mastery = 'learning' THEN 1 ELSE 0 END) AS learning,
                SUM(CASE WHEN mastery = 'forgot' THEN 1 ELSE 0 END) AS forgot,
                SUM(CASE WHEN due_at IS NOT NULL AND due_at <= ? THEN 1 ELSE 0 END) AS due_cnt
         FROM question_state WHERE user_id = ? AND track = ?`
      )
      .get(now, userId, t) as {
      practiced: number;
      mastered: number | null;
      learning: number | null;
      forgot: number | null;
      due_cnt: number | null;
    };

    const kmAgg = appDb
      .query(
        `SELECT AVG(mastery_score) AS avg_m,
                SUM(CASE WHEN weakness_score >= 55 THEN 1 ELSE 0 END) AS weak_c
         FROM knowledge_mastery WHERE user_id = ? AND track = ? AND attempts > 0`
      )
      .get(userId, t) as { avg_m: number | null; weak_c: number | null };

    const dueCount = agg.due_cnt || 0;
    const practiced = agg.practiced || 0;
    const mastered = agg.mastered || 0;
    totalDue += dueCount;
    totalPracticed += practiced;
    totalMastered += mastered;

    trackStats[t] = {
      total: cat.summaries.length,
      practiced,
      mastered,
      learning: agg.learning || 0,
      forgot: agg.forgot || 0,
      dueCount,
      avgMastery: Math.round(kmAgg.avg_m ?? 0),
      weakCount: kmAgg.weak_c || 0,
      papersCount: cat.papers.length,
    };
  }

  // Top weak KPs across all tracks
  const topWeakKps = appDb
    .query(
      `SELECT track, kp_id, kp_name, parent_name, mastery_score, weakness_score, attempts, correct, wrong, last_practiced_at
       FROM knowledge_mastery
       WHERE user_id = ? AND attempts > 0
       ORDER BY weakness_score DESC, wrong DESC
       LIMIT 10`
    )
    .all(userId) as Array<{
    track: TrackId;
    kp_id: string;
    kp_name: string;
    parent_name: string;
    mastery_score: number;
    weakness_score: number;
    attempts: number;
    correct: number;
    wrong: number;
    last_practiced_at: number | null;
  }>;

  // Recent attempts
  const recentAttempts = appDb
    .query(
      `SELECT id, track, question_id, mode, kp_name, is_correct, self_rating, time_spent_ms, created_at
       FROM attempt_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 15`
    )
    .all(userId) as Array<{
    id: number;
    track: TrackId;
    question_id: string;
    mode: string;
    kp_name: string | null;
    is_correct: number | null;
    self_rating: string | null;
    time_spent_ms: number;
    created_at: number;
  }>;

  return {
    today: {
      attempts: todayStats.total || 0,
      correct: todayStats.correct || 0,
      accuracy: todayStats.total ? Math.round(((todayStats.correct || 0) / todayStats.total) * 100) : 0,
    },
    streakDays,
    totalDue,
    totalPracticed,
    totalMastered,
    errorBreakdown: getErrorBreakdown(userId),
    vocab: getVocabSummary(userId),
    heatmap,
    trackStats,
    topWeakKps: topWeakKps.map((k) => ({
      track: k.track,
      kpId: k.kp_id,
      kpName: k.kp_name,
      parentName: k.parent_name,
      masteryScore: k.mastery_score,
      weaknessScore: k.weakness_score,
      attempts: k.attempts,
      correct: k.correct,
      wrong: k.wrong,
      lastPracticedAt: k.last_practiced_at,
    })),
    recentAttempts: recentAttempts.map((a) => ({
      ...a,
      stemPreview: CATALOG[a.track]?.byId.get(a.question_id)?.stemPreview || a.question_id,
    })),
  };
}

export interface AnnotatedTreeNode extends TreeNode {
  practiced: number;
  mastered: number;
  learning: number;
  forgot: number;
  unstarted: number;
  dueCount: number;
  masteryScore: number | null;
  children: AnnotatedTreeNode[];
}

export function collectNonOrphanTreeIds(nodes: TreeNode[]): Set<string> {
  const ids = new Set<string>();
  const walk = (list: TreeNode[]) => {
    for (const n of list) {
      if (n.id !== "orphan") ids.add(n.id);
      if (n.children.length) walk(n.children);
    }
  };
  walk(nodes);
  return ids;
}

export function annotateTreeWithMastery(
  nodes: TreeNode[],
  masteryMap: Map<string, { masteryScore: number; attempts: number }>,
  stateMap: Map<string, QuestionStateRow>,
  track: TrackId,
  examScope: "primary" | "all" = "primary"
): AnnotatedTreeNode[] {
  const cat = CATALOG[track];
  const now = Date.now();
  const nonOrphanTreeIds = collectNonOrphanTreeIds(nodes);

  const kpToQids = new Map<string, string[]>();
  const orphanQids: string[] = [];

  for (const q of cat.summaries) {
    if (!isInExamScope(track, q, examScope)) continue;
    const keys = new Set<string>([q.kpId, ...q.kpIds].filter(Boolean));
    let matchedTree = false;
    for (const kid of keys) {
      let arr = kpToQids.get(kid);
      if (!arr) {
        arr = [];
        kpToQids.set(kid, arr);
      }
      arr.push(q.id);
      if (nonOrphanTreeIds.has(kid)) matchedTree = true;
    }
    if (!matchedTree) orphanQids.push(q.id);
  }

  const walk = (n: TreeNode): { node: AnnotatedTreeNode; qids: Set<string> } => {
    const filteredChildren =
      track === "en" && examScope === "primary"
        ? n.children.filter((c) => c.name !== "英语二")
        : n.children;
    const childResults = filteredChildren.map(walk);

    const qids = new Set<string>();
    if (n.id === "orphan") {
      for (const id of orphanQids) qids.add(id);
    } else {
      const direct = kpToQids.get(n.id);
      if (direct) {
        for (const id of direct) qids.add(id);
      }
    }
    for (const cr of childResults) {
      for (const id of cr.qids) qids.add(id);
    }

    let practiced = 0;
    let mastered = 0;
    let learning = 0;
    let forgot = 0;
    let dueCount = 0;

    for (const qid of qids) {
      const st = stateMap.get(qid);
      if (!st || st.mastery === "not_started") continue;
      practiced++;
      if (st.mastery === "mastered") mastered++;
      else if (st.mastery === "forgot") forgot++;
      else learning++;
      if (st.due_at && st.due_at <= now) dueCount++;
    }

    const total = qids.size;
    const unstarted = Math.max(0, total - practiced);
    const km = masteryMap.get(n.id);
    let masteryScore: number | null = null;
    if (childResults.length > 0 && practiced > 0) {
      let weightedSum = 0;
      let weightTotal = 0;
      const childQids = new Set<string>();
      for (const cr of childResults) {
        for (const id of cr.qids) childQids.add(id);
        if (cr.node.practiced > 0 && cr.node.masteryScore != null) {
          weightedSum += cr.node.masteryScore * cr.node.practiced;
          weightTotal += cr.node.practiced;
        }
      }
      let directPracticed = 0;
      for (const id of qids) {
        if (childQids.has(id)) continue;
        const st = stateMap.get(id);
        if (st && st.mastery !== "not_started") directPracticed++;
      }
      if (directPracticed > 0 && km) {
        weightedSum += km.masteryScore * directPracticed;
        weightTotal += directPracticed;
      }
      if (weightTotal > 0) {
        masteryScore = Math.round(weightedSum / weightTotal);
      }
    }
    if (masteryScore == null && km) {
      masteryScore = Math.round(km.masteryScore);
    }
    if (masteryScore == null && practiced > 0) {
      masteryScore = Math.round(((mastered + learning * 0.55) / practiced) * 100);
    }

    return {
      qids,
      node: {
        id: n.id,
        name: n.name,
        count: total,
        practiced,
        mastered,
        learning,
        forgot,
        unstarted,
        dueCount,
        masteryScore,
        children: childResults.map((c) => c.node),
      },
    };
  };

  return nodes
    .filter((n) => !(track === "en" && examScope === "primary" && n.name === "英语二"))
    .map((n) => walk(n).node)
    .filter((n) => n.count > 0 || n.children.length > 0);
}

export function normalizeSourceGroup(track: TrackId, sourceName: string, sourceType: string): string {
  const raw = (sourceName || sourceType || "其他").trim();
  if (track !== "math") return raw || "其他";
  let s = raw.split(/[；;]/)[0].trim();
  s = s.replace(/[（(][^）)]*\d+[^）)]*[）)]\s*$/, "");
  s = s.replace(/[·\s]+第[一二三四五六七八九十\d]+章.*$/, "");
  s = s.replace(/[·\s]+(?:基础|强化|提高|冲刺|真题)?[·\s]*(?:选择|填空|解答|多选|判断|计算|证明)?[·\s]*第?\d+题.*$/, "");
  s = s.replace(/[·\s]+(?:选择|填空|解答|多选|判断|计算|证明)\s*\d+.*$/, "");
  s = s.replace(/[·\s]+T\d+.*$/i, "");
  return s.trim() || "其他";
}

export function buildTrackProgress(userId: number, track: TrackId, examScope: "primary" | "all" = "primary") {
  const cat = CATALOG[track];
  const now = Date.now();
  const stRows = appDb
    .query("SELECT * FROM question_state WHERE user_id = ? AND track = ?")
    .all(userId, track) as QuestionStateRow[];
  const stateMap = new Map(stRows.map((r) => [r.question_id, r]));
  const masteryItems = getTrackKnowledgeMastery(userId, track);
  const masteryMap = new Map(masteryItems.map((m) => [m.kpId, { masteryScore: m.masteryScore, attempts: m.attempts }]));

  const inScope = cat.summaries.filter((q) => isInExamScope(track, q, examScope));

  let mastered = 0;
  let learning = 0;
  let forgot = 0;
  let dueCount = 0;

  type BucketAcc = {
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
  };

  const sourceMap = new Map<string, BucketAcc>();
  const typeMap = new Map<string, BucketAcc>();

  const bumpBucket = (
    map: Map<string, BucketAcc>,
    key: string,
    extra: Partial<BucketAcc>,
    st: QuestionStateRow | undefined
  ) => {
    let b = map.get(key);
    if (!b) {
      b = {
        name: key,
        ...extra,
        total: 0,
        practiced: 0,
        mastered: 0,
        learning: 0,
        forgot: 0,
        unstarted: 0,
        dueCount: 0,
      };
      map.set(key, b);
    }
    b.total++;
    if (!st || st.mastery === "not_started") {
      b.unstarted++;
    } else {
      b.practiced++;
      if (st.mastery === "mastered") b.mastered++;
      else if (st.mastery === "forgot") b.forgot++;
      else b.learning++;
      if (st.due_at && st.due_at <= now) b.dueCount++;
    }
  };

  for (const q of inScope) {
    const st = stateMap.get(q.id);
    if (st && st.mastery !== "not_started") {
      if (st.mastery === "mastered") mastered++;
      else if (st.mastery === "forgot") forgot++;
      else learning++;
      if (st.due_at && st.due_at <= now) dueCount++;
    }
    const srcKey = normalizeSourceGroup(track, q.sourceName, q.sourceType);
    bumpBucket(sourceMap, srcKey, { sourceType: q.sourceType }, st);
    const typeKey = (q.typeLabel || q.kind || "其他").trim();
    bumpBucket(typeMap, typeKey, { kind: q.kind }, st);
  }

  const total = inScope.length;
  const practiced = mastered + learning + forgot;
  const unstarted = Math.max(0, total - practiced);

  const tree = annotateTreeWithMastery(cat.tree, masteryMap, stateMap, track, examScope);

  const paperSessions = appDb
    .query(
      `SELECT paper_id, COUNT(*) AS runs, MAX(finished_at) AS last_at,
              MAX(correct_count) AS best_correct, MAX(graded_count) AS graded
       FROM paper_sessions WHERE user_id = ? AND track = ? GROUP BY paper_id`
    )
    .all(userId, track) as Array<{
    paper_id: string;
    runs: number;
    last_at: number;
    best_correct: number;
    graded: number;
  }>;
  const sessMap = new Map(paperSessions.map((s) => [s.paper_id, s]));

  const byPaper = cat.papers
    .filter(
      (p) =>
        !(
          track === "en" &&
          examScope === "primary" &&
          (p.category.includes("英语二") || p.title.includes("英语二"))
        )
    )
    .map((p) => {
      const seenIds = new Set<string>();
      let pTotal = 0;
      let pMastered = 0;
      let pLearning = 0;
      let pForgot = 0;
      let pDue = 0;
      const unstartedIds: string[] = [];
      const weakIds: string[] = [];

      for (const qid of p.questionIds) {
        if (seenIds.has(qid) || !cat.byId.has(qid)) continue;
        seenIds.add(qid);
        pTotal++;
        const st = stateMap.get(qid);
        if (!st || st.mastery === "not_started") {
          unstartedIds.push(qid);
        } else {
          if (st.mastery === "mastered") pMastered++;
          else if (st.mastery === "forgot") {
            pForgot++;
            weakIds.push(qid);
          } else {
            pLearning++;
          }
          if (st.due_at && st.due_at <= now) pDue++;
        }
      }

      const pPracticed = pMastered + pLearning + pForgot;
      const sess = sessMap.get(p.id);
      return {
        id: p.id,
        title: p.title,
        year: p.year,
        category: p.category,
        total: pTotal,
        practiced: pPracticed,
        mastered: pMastered,
        learning: pLearning,
        forgot: pForgot,
        unstarted: Math.max(0, pTotal - pPracticed),
        dueCount: pDue,
        completedRuns: sess?.runs || 0,
        lastFinishedAt: sess?.last_at || null,
        unstartedIds,
        weakIds,
        questionIds: [...seenIds],
      };
    });

  return {
    track,
    examScope,
    summary: {
      total,
      practiced,
      unstarted,
      mastered,
      learning,
      forgot,
      dueCount,
      coveragePct: total > 0 ? Math.round((practiced / total) * 1000) / 10 : 0,
      masteryPct: total > 0 ? Math.round((mastered / total) * 1000) / 10 : 0,
    },
    tree,
    bySource: [...sourceMap.values()]
      .filter((b) => track !== "math" || b.total >= 3 || b.practiced > 0)
      .sort((a, b) => b.total - a.total),
    byType: [...typeMap.values()].sort((a, b) => b.total - a.total),
    byPaper,
  };
}
