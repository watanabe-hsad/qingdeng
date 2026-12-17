import { isTrackId } from "../config";
import { appDb } from "../db";
import {
  CATALOG,
  detectQuestionDefects,
  expandTreeKpIds,
  findRelevantHandbookEntries,
  getEffectiveQuestionDetail,
  isInExamScope,
} from "../catalog";
import { getCuratedQuestionIdSet } from "../curated";
import {
  getErrorBreakdown,
  getTrackKnowledgeMastery,
  type QuestionStateRow,
} from "../adaptive";
import { errRes, jsonRes, readJson, type RouteContext } from "../http";
import {
  annotateTreeWithMastery,
  buildTrackAnalyticsInsights,
  buildTrackProgress,
  collectNonOrphanTreeIds,
  computeUserOverview,
  normalizeSourceGroup,
} from "../overview";

export async function handleTrackRoutes(ctx: RouteContext): Promise<Response | null> {
  const { req, url, path, method, user } = ctx;

  // Analytics overview
  if (path === "/api/analytics/overview" && method === "GET") {
    return jsonRes(computeUserOverview(user.id));
  }

  // Track knowledge mastery table + timing breakdown + past-paper heatmap
  const masteryMatch = path.match(/^\/api\/analytics\/([^/]+)\/mastery$/);
  if (masteryMatch && method === "GET") {
    const track = masteryMatch[1];
    if (!isTrackId(track)) return errRes("无效学科", 400);
    const insights = buildTrackAnalyticsInsights(user.id, track);
    return jsonRes({
      track,
      items: getTrackKnowledgeMastery(user.id, track),
      errorBreakdown: getErrorBreakdown(user.id, track),
      timeBreakdown: insights.timeBreakdown,
      yearTopicHeatmap: insights.yearTopicHeatmap,
    });
  }

  // Track progress coverage overview (chapters/tree, sources, types, papers)
  const progressMatch = path.match(/^\/api\/tracks\/([^/]+)\/progress$/);
  if (progressMatch && method === "GET") {
    const track = progressMatch[1];
    if (!isTrackId(track)) return errRes("无效学科", 400);
    const examScope = url.searchParams.get("examScope") === "all" ? "all" : "primary";
    return jsonRes(buildTrackProgress(user.id, track, examScope));
  }

  // Track tree
  const treeMatch = path.match(/^\/api\/tracks\/([^/]+)\/tree$/);
  if (treeMatch && method === "GET") {
    const track = treeMatch[1];
    if (!isTrackId(track)) return errRes("无效学科", 400);
    const examScope = url.searchParams.get("examScope") === "all" ? "all" : "primary";
    const masteryItems = getTrackKnowledgeMastery(user.id, track);
    const masteryMap = new Map(masteryItems.map((m) => [m.kpId, { masteryScore: m.masteryScore, attempts: m.attempts }]));
    const stRows = appDb
      .query("SELECT * FROM question_state WHERE user_id = ? AND track = ?")
      .all(user.id, track) as QuestionStateRow[];
    const stateMap = new Map(stRows.map((r) => [r.question_id, r]));
    return jsonRes({
      track,
      tree: annotateTreeWithMastery(CATALOG[track].tree, masteryMap, stateMap, track, examScope),
    });
  }

  // Track questions listing / filtering
  const qListMatch = path.match(/^\/api\/tracks\/([^/]+)\/questions$/);
  if (qListMatch && method === "GET") {
    const track = qListMatch[1];
    if (!isTrackId(track)) return errRes("无效学科", 400);
    const cat = CATALOG[track];
    const kpId = url.searchParams.get("kpId") || "";
    const source = url.searchParams.get("source") || "";
    const sourceName = url.searchParams.get("sourceName") || "";
    const typeLabel = url.searchParams.get("typeLabel") || "";
    const mastery = url.searchParams.get("mastery") || "";
    const kind = url.searchParams.get("kind") || "";
    const quality = url.searchParams.get("quality") || "";
    const examScope = url.searchParams.get("examScope") || "primary";
    const qText = (url.searchParams.get("q") || "").trim().toLowerCase();
    const bookmarkedOnly = url.searchParams.get("bookmarked") === "1";
    const page = Math.max(1, Number(url.searchParams.get("page") || 1));
    const pageSize = Math.min(100, Math.max(10, Number(url.searchParams.get("pageSize") || 30)));
    const refinedSet = getCuratedQuestionIdSet(track);

    const stRows = appDb
      .query("SELECT * FROM question_state WHERE user_id = ? AND track = ?")
      .all(user.id, track) as QuestionStateRow[];
    const stateMap = new Map(stRows.map((r) => [r.question_id, r]));

    const bmRows = appDb
      .query(
        `SELECT ci.question_id FROM collection_items ci
         JOIN collections c ON c.id = ci.collection_id
         WHERE c.user_id = ? AND ci.track = ?`
      )
      .all(user.id, track) as Array<{ question_id: string }>;
    const bmSet = new Set(bmRows.map((r) => r.question_id));

    // Gather descendant KP IDs if a parent tree node is selected (or orphan catch-all)
    let kpFilterSet: Set<string> | null = null;
    let nonOrphanIds: Set<string> | null = null;
    if (kpId === "orphan") {
      nonOrphanIds = collectNonOrphanTreeIds(cat.tree);
    } else if (kpId) {
      kpFilterSet = expandTreeKpIds(cat.tree, kpId);
    }

    const terms = qText ? qText.split(/\s+/).filter(Boolean).slice(0, 6) : [];
    const now = Date.now();
    const scopeMode = examScope === "all" ? "all" : "primary";

    const filtered = cat.summaries.filter((item) => {
      if (!isInExamScope(track, item, scopeMode) && !(track === "en" && kpId)) return false;
      if (nonOrphanIds) {
        const matched = nonOrphanIds.has(item.kpId) || item.kpIds.some((k) => nonOrphanIds!.has(k));
        if (matched) return false;
      } else if (kpFilterSet) {
        const hit = kpFilterSet.has(item.kpId) || item.kpIds.some((k) => kpFilterSet!.has(k));
        if (!hit) return false;
      }
      if (source && source !== "ALL" && item.sourceType !== source) return false;
      if (sourceName && sourceName !== "ALL" && normalizeSourceGroup(track, item.sourceName, item.sourceType) !== sourceName) return false;
      if (typeLabel && typeLabel !== "ALL" && (item.typeLabel || item.kind || "其他").trim() !== typeLabel) return false;
      if (kind && kind !== "ALL" && item.kind !== kind) return false;
      if (bookmarkedOnly && !bmSet.has(item.id)) return false;
      if (quality === "refined" && !refinedSet.has(item.id)) return false;
      if (quality === "defective") {
        if (refinedSet.has(item.id)) return false;
        const det = getEffectiveQuestionDetail(track, item.id);
        if (!det || detectQuestionDefects(det).length === 0) return false;
      }

      const st = stateMap.get(item.id);
      const curMastery = st?.mastery || "not_started";
      if (mastery && mastery !== "ALL") {
        if (mastery === "due") {
          if (!st?.due_at || st.due_at > now) return false;
        } else if (mastery === "wrong") {
          if (!st || st.wrong_count <= 0) return false;
        } else if (curMastery !== mastery) {
          return false;
        }
      }

      if (terms.length) {
        const hay = cat.searchIndex.get(item.id) || "";
        if (!terms.every((t) => hay.includes(t))) return false;
      }
      return true;
    });

    const total = filtered.length;
    const start = (page - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize).map((item) => {
      const st = stateMap.get(item.id);
      const det = getEffectiveQuestionDetail(track, item.id);
      const defects = det ? detectQuestionDefects(det) : [];
      return {
        ...item,
        kind: det?.kind || item.kind,
        isRefined: refinedSet.has(item.id),
        defects,
        state: st
          ? {
              box: st.box,
              mastery: st.mastery,
              dueAt: st.due_at,
              attemptCount: st.attempt_count,
              correctCount: st.correct_count,
              wrongCount: st.wrong_count,
              lastCorrect: st.last_correct === null ? null : st.last_correct === 1,
              note: st.note,
              stability: st.stability || 0,
              lastErrorType: st.last_error_type || "",
            }
          : null,
        bookmarked: bmSet.has(item.id),
      };
    });

    // Return distinct sourceTypes for filter pills
    const sources = [...new Set(cat.summaries.map((s) => s.sourceType))];
    return jsonRes({
      track,
      total,
      page,
      pageSize,
      sources,
      allIds: filtered.slice(0, 500).map((x) => x.id),
      items,
    });
  }

  // Batch question details
  const batchMatch = path.match(/^\/api\/tracks\/([^/]+)\/questions\/batch$/);
  if (batchMatch && method === "POST") {
    const track = batchMatch[1];
    if (!isTrackId(track)) return errRes("无效学科", 400);
    const body = await readJson<{ ids?: string[] }>(req);
    const ids = Array.isArray(body.ids) ? body.ids.map(String).slice(0, 150) : [];
    const cat = CATALOG[track];
    const items = ids
      .map((id) => {
        const detail = getEffectiveQuestionDetail(track, id);
        if (!detail) return null;
        const st = appDb
          .query("SELECT * FROM question_state WHERE user_id = ? AND track = ? AND question_id = ?")
          .get(user.id, track, id) as QuestionStateRow | null;
        const bm = appDb
          .query(
            `SELECT 1 FROM collection_items ci JOIN collections c ON c.id = ci.collection_id
             WHERE c.user_id = ? AND ci.track = ? AND ci.question_id = ? LIMIT 1`
          )
          .get(user.id, track, id);
        return {
          question: detail,
          state: st
            ? {
                box: st.box,
                mastery: st.mastery,
                dueAt: st.due_at,
                attemptCount: st.attempt_count,
                correctCount: st.correct_count,
                wrongCount: st.wrong_count,
                lastAnswer: st.last_answer,
                lastCorrect: st.last_correct === null ? null : st.last_correct === 1,
                note: st.note,
                stability: st.stability || 0,
                lastErrorType: st.last_error_type || "",
              }
            : null,
          bookmarked: Boolean(bm),
        };
      })
      .filter(Boolean);
    return jsonRes({ items });
  }

  // Single question detail
  const qDetailMatch = path.match(/^\/api\/tracks\/([^/]+)\/questions\/(.+)$/);
  if (qDetailMatch && method === "GET") {
    const track = qDetailMatch[1];
    const id = decodeURIComponent(qDetailMatch[2]);
    if (!isTrackId(track)) return errRes("无效学科", 400);
    const detail = getEffectiveQuestionDetail(track, id);
    if (!detail) return errRes("未找到该题目", 404);
    const st = appDb
      .query("SELECT * FROM question_state WHERE user_id = ? AND track = ? AND question_id = ?")
      .get(user.id, track, id) as QuestionStateRow | null;
    const bm = appDb
      .query(
        `SELECT 1 FROM collection_items ci JOIN collections c ON c.id = ci.collection_id
         WHERE c.user_id = ? AND ci.track = ? AND ci.question_id = ? LIMIT 1`
      )
      .get(user.id, track, id);
    const handbookMatches = findRelevantHandbookEntries(
      track,
      {
        subjectCode: detail.subjectCode,
        subjectName: detail.subjectName,
        chapterName: detail.chapterName,
        kpName: detail.kpName,
        typeLabel: detail.typeLabel,
        stem: detail.stem,
      },
      3
    );
    return jsonRes({
      question: detail,
      state: st
        ? {
            box: st.box,
            mastery: st.mastery,
            dueAt: st.due_at,
            attemptCount: st.attempt_count,
            correctCount: st.correct_count,
            wrongCount: st.wrong_count,
            lastAnswer: st.last_answer,
            lastCorrect: st.last_correct === null ? null : st.last_correct === 1,
            note: st.note,
            stability: st.stability || 0,
            lastErrorType: st.last_error_type || "",
          }
        : null,
      bookmarked: Boolean(bm),
      handbookMatches,
    });
  }

  // Track papers list
  const papersMatch = path.match(/^\/api\/tracks\/([^/]+)\/papers$/);
  if (papersMatch && method === "GET") {
    const track = papersMatch[1];
    if (!isTrackId(track)) return errRes("无效学科", 400);
    const sessions = appDb
      .query(
        `SELECT paper_id, MAX(finished_at) AS last_at, COUNT(*) AS runs,
                MAX(correct_count) AS best_correct, MAX(graded_count) AS graded
         FROM paper_sessions WHERE user_id = ? AND track = ? GROUP BY paper_id`
      )
      .all(user.id, track) as Array<{
      paper_id: string;
      last_at: number;
      runs: number;
      best_correct: number;
      graded: number;
    }>;
    const sessMap = new Map(sessions.map((s) => [s.paper_id, s]));

    return jsonRes({
      track,
      papers: CATALOG[track].papers.map((p) => {
        const s = sessMap.get(p.id);
        return {
          ...p,
          history: s
            ? {
                runs: s.runs,
                lastAt: s.last_at,
                bestCorrect: s.best_correct,
                graded: s.graded,
              }
            : null,
        };
      }),
    });
  }

  return null;
}
