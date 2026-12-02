import { isTrackId } from "../config";
import { appDb } from "../db";
import { CATALOG, getEffectiveQuestionDetail } from "../catalog";
import { gradeQuestionAnswer } from "../grade";
import type { ErrorType, MasteryLabel } from "../srs";
import { recordAttempt } from "../adaptive";
import { errRes, jsonRes, readJson, type RouteContext } from "../http";

export async function handlePaperRoutes(ctx: RouteContext): Promise<Response | null> {
  const { req, url, path, method, user } = ctx;

  // Resumable paper drafts (answers, position, flags and elapsed exam time)
  if (path === "/api/papers/draft" && method === "GET") {
    const track = url.searchParams.get("track") || "";
    const paperId = url.searchParams.get("paperId") || "";
    if (!isTrackId(track) || !paperId) return errRes("参数无效", 400);
    const row = appDb
      .query("SELECT * FROM paper_drafts WHERE user_id = ? AND track = ? AND paper_id = ?")
      .get(user.id, track, paperId) as {
        paper_title: string;
        answers_json: string;
        flagged_ids_json: string;
        current_index: number;
        elapsed_sec: number;
        answered_count: number;
        total_count: number;
        updated_at: number;
      } | null;
    if (!row) return jsonRes({ draft: null });
    let answers: Record<string, string> = {};
    let flaggedIds: string[] = [];
    try { answers = JSON.parse(row.answers_json || "{}"); } catch {}
    try { flaggedIds = JSON.parse(row.flagged_ids_json || "[]"); } catch {}
    return jsonRes({
      draft: {
        track,
        paperId,
        paperTitle: row.paper_title,
        answers,
        flaggedIds,
        currentIndex: Number(row.current_index || 0),
        elapsedSec: Number(row.elapsed_sec || 0),
        answeredCount: Number(row.answered_count || 0),
        totalCount: Number(row.total_count || 0),
        updatedAt: Number(row.updated_at || 0),
      },
    });
  }

  if (path === "/api/papers/draft" && method === "PUT") {
    const body = await readJson<{
      track?: string;
      paperId?: string;
      paperTitle?: string;
      answers?: Record<string, string>;
      flaggedIds?: string[];
      currentIndex?: number;
      elapsedSec?: number;
      answeredCount?: number;
      totalCount?: number;
    }>(req);
    const track = body.track || "";
    const paperId = String(body.paperId || "");
    if (!isTrackId(track) || !paperId) return errRes("参数无效", 400);
    const answers = body.answers && typeof body.answers === "object" ? body.answers : {};
    const flaggedIds = Array.isArray(body.flaggedIds) ? body.flaggedIds.map(String).slice(0, 200) : [];
    const now = Date.now();
    appDb
      .query(
        `INSERT INTO paper_drafts
         (user_id, track, paper_id, paper_title, answers_json, flagged_ids_json, current_index, elapsed_sec, answered_count, total_count, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, track, paper_id) DO UPDATE SET
           paper_title = excluded.paper_title,
           answers_json = excluded.answers_json,
           flagged_ids_json = excluded.flagged_ids_json,
           current_index = excluded.current_index,
           elapsed_sec = excluded.elapsed_sec,
           answered_count = excluded.answered_count,
           total_count = excluded.total_count,
           updated_at = excluded.updated_at`
      )
      .run(
        user.id,
        track,
        paperId,
        String(body.paperTitle || ""),
        JSON.stringify(answers),
        JSON.stringify(flaggedIds),
        Math.max(0, Number(body.currentIndex || 0)),
        Math.max(0, Number(body.elapsedSec || 0)),
        Math.max(0, Number(body.answeredCount || 0)),
        Math.max(0, Number(body.totalCount || 0)),
        now
      );
    return jsonRes({ ok: true, updatedAt: now });
  }

  if (path === "/api/papers/draft" && method === "DELETE") {
    const track = url.searchParams.get("track") || "";
    const paperId = url.searchParams.get("paperId") || "";
    if (!isTrackId(track) || !paperId) return errRes("参数无效", 400);
    appDb
      .query("DELETE FROM paper_drafts WHERE user_id = ? AND track = ? AND paper_id = ?")
      .run(user.id, track, paperId);
    return jsonRes({ ok: true });
  }

  // Submit full exam paper
  if (path === "/api/papers/submit" && method === "POST") {
    const body = await readJson<{
      track?: string;
      paperId?: string;
      paperTitle?: string;
      answers?: Record<string, string>;
      selfRatings?: Record<string, MasteryLabel>;
      durationSec?: number;
    }>(req);
    const track = body.track || "";
    if (!isTrackId(track)) return errRes("无效学科", 400);
    const paperId = String(body.paperId || "");
    const catalogPaper = CATALOG[track].papers.find((p) => p.id === paperId);
    if (!catalogPaper) return errRes("未找到试卷", 404);
    const paper = {
      id: catalogPaper.id,
      title: catalogPaper.title,
      questionIds: catalogPaper.questionIds,
      questionCount: catalogPaper.questionCount,
    };
    const answers = body.answers || {};
    const selfRatings = body.selfRatings || {};
    const results: Array<{
      questionId: string;
      kpId: string;
      kpName: string;
      picked: string | null;
      answer: string | null;
      isCorrect: boolean | null;
    }> = [];

    let correctCount = 0;
    let gradedCount = 0;

    for (const qid of paper.questionIds) {
      const q = getEffectiveQuestionDetail(track, qid);
      if (!q) continue;
      const picked = answers[qid] ?? null;
      const selfRating = selfRatings[qid] ?? null;
      let isCorrect: boolean | null = null;
      if (picked != null && String(picked).trim() !== "") {
        isCorrect = gradeQuestionAnswer({
          kind: q.kind,
          answer: q.answer,
          picked,
          gradeable: q.gradeable,
        });
      }
      if (isCorrect === null && selfRating) {
        isCorrect = selfRating === "mastered" ? true : selfRating === "forgot" ? false : null;
      }
      if (isCorrect !== null) {
        gradedCount++;
        if (isCorrect) correctCount++;
      }
      if (picked || selfRating) {
        recordAttempt({
          userId: user.id,
          track,
          questionId: qid,
          mode: "paper",
          answerText: picked,
          isCorrect,
          selfRating,
        });
      }
      results.push({
        questionId: qid,
        kpId: q.kpId,
        kpName: q.kpName,
        picked,
        answer: q.answer,
        isCorrect,
      });
    }

    const now = Date.now();
    const saved = appDb
      .query(
        `INSERT INTO paper_sessions
         (user_id, track, paper_id, paper_title, answers_json, results_json, score, total, correct_count, graded_count, duration_sec, status, started_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?)`
      )
      .run(
        user.id,
        track,
        paper.id,
        body.paperTitle || paper.title,
        JSON.stringify(answers),
        JSON.stringify(results),
        correctCount,
        paper.questionCount,
        correctCount,
        gradedCount,
        Number(body.durationSec || 0),
        now - Number(body.durationSec || 0) * 1000,
        now
      );

    appDb
      .query("DELETE FROM paper_drafts WHERE user_id = ? AND track = ? AND paper_id = ?")
      .run(user.id, track, paper.id);

    return jsonRes({
      sessionId: Number(saved.lastInsertRowid),
      paperId: paper.id,
      paperTitle: paper.title,
      correctCount,
      gradedCount,
      total: paper.questionCount,
      durationSec: Number(body.durationSec || 0),
      results,
    });
  }

  if (path === "/api/papers/history" && method === "GET") {
    const track = url.searchParams.get("track");
    const rows =
      track && isTrackId(track)
        ? appDb
            .query(
              "SELECT id, track, paper_id, paper_title, correct_count, graded_count, total, duration_sec, finished_at FROM paper_sessions WHERE user_id = ? AND track = ? AND paper_id NOT LIKE 'smart:%' ORDER BY finished_at DESC LIMIT 20"
            )
            .all(user.id, track)
        : appDb
            .query(
              "SELECT id, track, paper_id, paper_title, correct_count, graded_count, total, duration_sec, finished_at FROM paper_sessions WHERE user_id = ? AND paper_id NOT LIKE 'smart:%' ORDER BY finished_at DESC LIMIT 20"
            )
            .all(user.id);
    return jsonRes({ sessions: rows });
  }

  // Paper-to-Digital Fast Score Backfill (for printed papers & worksheets)
  if (path === "/api/papers/backfill" && method === "POST") {
    const body = await readJson<{
      track?: string;
      title?: string;
      paperId?: string;
      durationSec?: number;
      entries?: Array<{
        questionId: string;
        picked?: string | null;
        selfRating?: MasteryLabel | null;
        errorType?: ErrorType;
      }>;
    }>(req);
    const track = body.track || "";
    if (!isTrackId(track)) return errRes("无效学科", 400);
    const entries = Array.isArray(body.entries) ? body.entries : [];
    if (!entries.length) return errRes("没有需要回录的题目结果", 400);
    let correctCount = 0;
    let gradedCount = 0;
    const results: Array<{
      questionId: string;
      kpId: string;
      kpName: string;
      picked: string | null;
      answer: string | null;
      isCorrect: boolean | null;
    }> = [];

    for (const item of entries) {
      const q = getEffectiveQuestionDetail(track, String(item.questionId));
      if (!q) continue;
      const picked = item.picked ? String(item.picked).trim() : null;
      let isCorrect: boolean | null = null;
      if (picked) {
        isCorrect = gradeQuestionAnswer({
          kind: q.kind,
          answer: q.answer,
          picked,
          gradeable: q.gradeable,
        });
      }
      if (isCorrect === null && item.selfRating) {
        if (item.selfRating === "mastered") isCorrect = true;
        else if (item.selfRating === "forgot") isCorrect = false;
      }
      if (isCorrect !== null) {
        gradedCount++;
        if (isCorrect) correctCount++;
      }
      recordAttempt({
        userId: user.id,
        track,
        questionId: q.id,
        mode: "paper_backfill",
        answerText: picked,
        isCorrect,
        selfRating: item.selfRating || null,
        errorType: item.errorType || "",
        timeSpentMs: 0,
      });
      results.push({
        questionId: q.id,
        kpId: q.kpId,
        kpName: q.kpName,
        picked,
        answer: q.answer,
        isCorrect,
      });
    }

    let sessionId: number | null = null;
    if (body.paperId) {
      const now = Date.now();
      const saved = appDb
        .query(
          `INSERT INTO paper_sessions
           (user_id, track, paper_id, paper_title, answers_json, results_json, score, total, correct_count, graded_count, duration_sec, status, started_at, finished_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?)`
        )
        .run(
          user.id,
          track,
          body.paperId,
          body.title || body.paperId,
          JSON.stringify(Object.fromEntries(entries.map((e) => [e.questionId, e.picked || ""]))),
          JSON.stringify(results),
          correctCount,
          entries.length,
          correctCount,
          gradedCount,
          Number(body.durationSec || 0),
          now - Number(body.durationSec || 0) * 1000,
          now
        );
      sessionId = Number(saved.lastInsertRowid);
    }

    return jsonRes({
      ok: true,
      sessionId,
      recorded: results.length,
      correctCount,
      gradedCount,
      results,
    });
  }

  return null;
}
