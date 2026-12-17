import { isTrackId, type TrackId } from "../config";
import { appDb } from "../db";
import { CATALOG, getEffectiveQuestionDetail } from "../catalog";
import { gradeQuestionAnswer } from "../grade";
import type { ErrorType, MasteryLabel } from "../srs";
import {
  buildAdaptiveQueue,
  buildTimeBoxedQueue,
  calibrateLastAttempt,
  findImmediateFollowup,
  recordAttempt,
} from "../adaptive";
import { errRes, jsonRes, readJson, type RouteContext } from "../http";

export async function handlePracticeRoutes(ctx: RouteContext): Promise<Response | null> {
  const { req, url, path, method, user } = ctx;

  // Build adaptive / time-boxed sprint / daily / weak / interleave / random queue
  if (path === "/api/practice/queue" && method === "POST") {
    const body = await readJson<{
      track?: string;
      mode?: "daily" | "weak" | "adaptive" | "random" | "interleave";
      count?: number;
      timeBudgetMin?: number;
      excludeIds?: string[];
      focusKpId?: string;
      examScope?: "primary" | "all";
      realOnly?: boolean;
      skipHardProof?: boolean;
    }>(req);
    const track = body.track || "953";
    if (!isTrackId(track)) return errRes("无效学科", 400);
    if (body.timeBudgetMin && Number(body.timeBudgetMin) > 0) {
      const packed = buildTimeBoxedQueue({
        userId: user.id,
        track,
        timeBudgetMin: Number(body.timeBudgetMin),
        mode: body.mode || "daily",
        excludeIds: Array.isArray(body.excludeIds) ? body.excludeIds.map(String) : [],
        focusKpId: body.focusKpId,
        examScope: body.examScope || "primary",
        realOnly: Boolean(body.realOnly),
        skipHardProof: Boolean(body.skipHardProof),
      });
      return jsonRes({
        track,
        items: packed.items,
        timeBudgetMin: packed.timeBudgetMin,
        totalEstimatedMin: packed.totalEstimatedMin,
      });
    }
    const items = buildAdaptiveQueue({
      userId: user.id,
      track,
      mode: body.mode || "daily",
      count: Math.min(50, Math.max(1, Number(body.count || 12))),
      excludeIds: Array.isArray(body.excludeIds) ? body.excludeIds.map(String) : [],
      focusKpId: body.focusKpId,
      examScope: body.examScope || "primary",
      realOnly: Boolean(body.realOnly),
      skipHardProof: Boolean(body.skipHardProof),
    });
    const totalEstimatedMin =
      Math.round(items.reduce((acc, it) => acc + (it.estimatedMin || 3), 0) * 10) / 10;
    return jsonRes({ track, items, totalEstimatedMin });
  }

  // Submit single question attempt
  if (path === "/api/practice/submit" && method === "POST") {
    const body = await readJson<{
      track?: string;
      questionId?: string;
      mode?: string;
      picked?: string | null;
      selfRating?: MasteryLabel | null;
      errorType?: ErrorType;
      timeSpentMs?: number;
      usedHint?: boolean;
      excludeFollowupIds?: string[];
    }>(req);
    const track = body.track || "";
    const questionId = String(body.questionId || "");
    if (!isTrackId(track)) return errRes("无效学科", 400);
    const q = getEffectiveQuestionDetail(track, questionId);
    if (!q) return errRes("未找到该题目", 404);

    let isCorrect: boolean | null = null;
    if (body.picked != null && String(body.picked).trim() !== "") {
      isCorrect = gradeQuestionAnswer({
        kind: q.kind,
        answer: q.answer,
        picked: String(body.picked),
        gradeable: q.gradeable,
      });
    }

    const state = recordAttempt({
      userId: user.id,
      track,
      questionId,
      mode: body.mode || "adaptive",
      answerText: body.picked ?? null,
      isCorrect,
      selfRating: body.selfRating || null,
      errorType: body.errorType || "",
      timeSpentMs: Number(body.timeSpentMs || 0),
      usedHint: Boolean(body.usedHint),
    });
    const kpRow = appDb
      .query("SELECT mastery_score, weakness_score, attempts, wrong FROM knowledge_mastery WHERE user_id = ? AND track = ? AND kp_id = ?")
      .get(user.id, track, q.kpId) as {
      mastery_score: number;
      weakness_score: number;
      attempts: number;
      wrong: number;
    } | null;

    // If wrong, suggest an immediate in-session sibling follow-up on the same KP.
    // English reading is passage-locked: a same-KP sibling would jump to another
    // passage, so the whole passage already serves as the reinforcement unit.
    const followup =
      track === "en" && q.typeLabel === "阅读"
        ? null
        : isCorrect === false || body.selfRating === "forgot"
          ? findImmediateFollowup({
              userId: user.id,
              track,
              kpId: q.kpId,
              excludeIds: [questionId, ...(Array.isArray(body.excludeFollowupIds) ? body.excludeFollowupIds : [])],
            })
          : null;

    return jsonRes({
      isCorrect,
      expectedAnswer: q.answer,
      state: {
        ...state,
        due_at: state.dueAt,
        attempt_count: state.attemptCount,
        correct_count: state.correctCount,
        wrong_count: state.wrongCount,
      },
      followup,
      kpMastery: kpRow
        ? {
            kpId: q.kpId,
            kpName: q.kpName,
            masteryScore: kpRow.mastery_score,
            weaknessScore: kpRow.weakness_score,
            attempts: kpRow.attempts,
            wrong: kpRow.wrong,
          }
        : null,
    });
  }

  // Post-answer calibration (guessed / error taxonomy tagging)
  if (path === "/api/practice/calibrate" && method === "POST") {
    const body = await readJson<{
      track?: string;
      questionId?: string;
      errorType?: ErrorType;
      masteryOverride?: MasteryLabel;
    }>(req);
    const track = body.track || "";
    const questionId = String(body.questionId || "");
    if (!isTrackId(track)) return errRes("无效学科", 400);
    if (!CATALOG[track].byId.has(questionId)) return errRes("未找到该题目", 404);
    const result = calibrateLastAttempt({
      userId: user.id,
      track,
      questionId,
      errorType: body.errorType || "",
      masteryOverride: body.masteryOverride,
    });
    return jsonRes({ ok: true, ...result });
  }

  // Handwriting / Ink persistence (Apple Pencil scratchpad + stem overlay)
  if (path === "/api/practice/ink" && method === "GET") {
    const track = url.searchParams.get("track") || "";
    const questionId = url.searchParams.get("questionId") || "";
    if (!isTrackId(track)) return errRes("无效学科", 400);
    const row = appDb
      .query(
        "SELECT scratch_strokes_json, stem_strokes_json, paper_style, canvas_height, updated_at FROM question_ink WHERE user_id = ? AND track = ? AND question_id = ?"
      )
      .get(user.id, track, questionId) as {
      scratch_strokes_json: string;
      stem_strokes_json: string;
      paper_style: string;
      canvas_height: number;
      updated_at: number;
    } | null;
    return jsonRes({
      scratchStrokes: row ? JSON.parse(row.scratch_strokes_json || "[]") : [],
      stemStrokes: row ? JSON.parse(row.stem_strokes_json || "[]") : [],
      paperStyle: row?.paper_style || "dot",
      canvasHeight: row?.canvas_height || 560,
      updatedAt: row?.updated_at || null,
    });
  }

  if (path === "/api/practice/ink" && method === "PUT") {
    const body = await readJson<{
      track?: string;
      questionId?: string;
      scratchStrokes?: unknown[];
      stemStrokes?: unknown[];
      paperStyle?: string;
      canvasHeight?: number;
    }>(req);
    const track = body.track || "";
    const questionId = String(body.questionId || "");
    if (!isTrackId(track) || !questionId) return errRes("参数无效", 400);
    const now = Date.now();
    appDb
      .query(
        `INSERT INTO question_ink (user_id, track, question_id, scratch_strokes_json, stem_strokes_json, paper_style, canvas_height, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, track, question_id) DO UPDATE SET
           scratch_strokes_json = excluded.scratch_strokes_json,
           stem_strokes_json = excluded.stem_strokes_json,
           paper_style = excluded.paper_style,
           canvas_height = excluded.canvas_height,
           updated_at = excluded.updated_at`
      )
      .run(
        user.id,
        track,
        questionId,
        JSON.stringify(Array.isArray(body.scratchStrokes) ? body.scratchStrokes : []),
        JSON.stringify(Array.isArray(body.stemStrokes) ? body.stemStrokes : []),
        String(body.paperStyle || "dot"),
        Math.max(360, Math.min(3200, Number(body.canvasHeight || 560))),
        now
      );
    return jsonRes({ ok: true, updatedAt: now });
  }

  // Handwritten Draft Snapshot Archive (personal draft notebook)
  if (path === "/api/practice/ink/snapshots" && method === "GET") {
    const trackParam = url.searchParams.get("track");
    const questionIdParam = url.searchParams.get("questionId");
    const onlyStuck = url.searchParams.get("onlyStuck") === "1";
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 40)));

    const clauses = ["user_id = ?"];
    const args: Array<string | number> = [user.id];
    if (trackParam && isTrackId(trackParam)) {
      clauses.push("track = ?");
      args.push(trackParam);
    }
    if (questionIdParam) {
      clauses.push("question_id = ?");
      args.push(questionIdParam);
    }
    if (onlyStuck) {
      clauses.push("(is_correct = 0 OR thinking_bottleneck != '' OR error_type != '')");
    }
    args.push(limit);

    const rows = appDb
      .query(
        `SELECT * FROM ink_snapshots
         WHERE ${clauses.join(" AND ")}
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(...args) as Array<Record<string, unknown>>;

    const items = rows.map((r) => {
      const tr = r.track as TrackId;
      const qid = String(r.question_id);
      const qSum = CATALOG[tr]?.byId.get(qid);
      return {
        id: Number(r.id),
        track: tr,
        questionId: qid,
        kpId: String(r.kp_id || qSum?.kpId || ""),
        kpName: String(r.kp_name || qSum?.kpName || ""),
        stemPreview: qSum?.stemPreview || qid,
        typeLabel: qSum?.typeLabel || "",
        stageLabel: String(r.stage_label || ""),
        strokes: JSON.parse(String(r.strokes_json || "[]")),
        stemStrokes: JSON.parse(String(r.stem_strokes_json || "[]")),
        imageDataUrl: String(r.image_data_url || ""),
        paperStyle: String(r.paper_style || "dot"),
        canvasHeight: Number(r.canvas_height || 520),
        isCorrect: r.is_correct === null ? null : Number(r.is_correct) === 1,
        errorType: String(r.error_type || ""),
        aiVerdict: String(r.ai_verdict || ""),
        aiScore: r.ai_score === null || r.ai_score === undefined ? null : Number(r.ai_score),
        aiFeedbackMd: String(r.ai_feedback_md || ""),
        thinkingBottleneck: String(r.thinking_bottleneck || ""),
        userReflection: String(r.user_reflection || ""),
        createdAt: Number(r.created_at || 0),
      };
    });
    return jsonRes({ items });
  }

  if (path === "/api/practice/ink/snapshots" && method === "POST") {
    const body = await readJson<{
      track?: string;
      questionId?: string;
      stageLabel?: string;
      strokes?: unknown[];
      stemStrokes?: unknown[];
      imageDataUrl?: string;
      paperStyle?: string;
      canvasHeight?: number;
      isCorrect?: boolean | null;
      errorType?: string;
      thinkingBottleneck?: string;
      userReflection?: string;
    }>(req);
    const track = body.track || "";
    const questionId = String(body.questionId || "");
    if (!isTrackId(track) || !questionId) return errRes("参数无效", 400);

    const strokesJson = JSON.stringify(Array.isArray(body.strokes) ? body.strokes : []);
    const stemJson = JSON.stringify(Array.isArray(body.stemStrokes) ? body.stemStrokes : []);
    const imgUrl = typeof body.imageDataUrl === "string" ? body.imageDataUrl.slice(0, 2_000_000) : "";
    const hashSeed = `${strokesJson.length}:${strokesJson.slice(-64)}:${imgUrl.length}`;
    const now = Date.now();
    const q = CATALOG[track]?.byId.get(questionId);

    // Deduplicate if the exact same draft was archived within the last 5 minutes — update metadata instead
    const recentDup = appDb
      .query(
        `SELECT id FROM ink_snapshots
         WHERE user_id = ? AND track = ? AND question_id = ? AND stroke_hash = ? AND created_at > ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(user.id, track, questionId, hashSeed, now - 5 * 60_000) as { id: number } | null;

    if (recentDup) {
      appDb
        .query(
          `UPDATE ink_snapshots
           SET is_correct = COALESCE(?, is_correct),
               error_type = CASE WHEN ? != '' THEN ? ELSE error_type END,
               thinking_bottleneck = CASE WHEN ? != '' THEN ? ELSE thinking_bottleneck END,
               user_reflection = CASE WHEN ? != '' THEN ? ELSE user_reflection END
           WHERE id = ?`
        )
        .run(
          body.isCorrect === undefined || body.isCorrect === null ? null : body.isCorrect ? 1 : 0,
          String(body.errorType || ""),
          String(body.errorType || ""),
          String(body.thinkingBottleneck || ""),
          String(body.thinkingBottleneck || ""),
          String(body.userReflection || ""),
          String(body.userReflection || ""),
          recentDup.id
        );
      return jsonRes({ ok: true, id: recentDup.id, deduplicated: true });
    }

    const ins = appDb
      .query(
        `INSERT INTO ink_snapshots
         (user_id, track, question_id, kp_id, kp_name, stage_label, strokes_json, stem_strokes_json, image_data_url,
          paper_style, canvas_height, stroke_hash, is_correct, error_type, thinking_bottleneck, user_reflection, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        user.id,
        track,
        questionId,
        q?.kpId || "",
        q?.kpName || "",
        String(body.stageLabel || ""),
        strokesJson,
        stemJson,
        imgUrl,
        String(body.paperStyle || "dot"),
        Math.max(360, Math.min(3200, Number(body.canvasHeight || 520))),
        hashSeed,
        body.isCorrect === undefined || body.isCorrect === null ? null : body.isCorrect ? 1 : 0,
        String(body.errorType || ""),
        String(body.thinkingBottleneck || ""),
        String(body.userReflection || ""),
        now
      );
    return jsonRes({ ok: true, id: Number(ins.lastInsertRowid), createdAt: now });
  }

  const snapMatch = path.match(/^\/api\/practice\/ink\/snapshots\/(\d+)$/);
  if (snapMatch && method === "PATCH") {
    const snapId = Number(snapMatch[1]);
    const body = await readJson<{
      userReflection?: string;
      thinkingBottleneck?: string;
      errorType?: string;
    }>(req);
    const existing = appDb
      .query("SELECT id FROM ink_snapshots WHERE id = ? AND user_id = ?")
      .get(snapId, user.id);
    if (!existing) return errRes("未找到该手稿记录", 404);
    if (typeof body.userReflection === "string") {
      appDb
        .query("UPDATE ink_snapshots SET user_reflection = ? WHERE id = ?")
        .run(body.userReflection.trim(), snapId);
    }
    if (typeof body.thinkingBottleneck === "string") {
      appDb
        .query("UPDATE ink_snapshots SET thinking_bottleneck = ? WHERE id = ?")
        .run(body.thinkingBottleneck.trim(), snapId);
    }
    if (typeof body.errorType === "string") {
      appDb.query("UPDATE ink_snapshots SET error_type = ? WHERE id = ?").run(body.errorType, snapId);
    }
    return jsonRes({ ok: true });
  }

  if (snapMatch && method === "DELETE") {
    const snapId = Number(snapMatch[1]);
    appDb.query("DELETE FROM ink_snapshots WHERE id = ? AND user_id = ?").run(snapId, user.id);
    return jsonRes({ ok: true });
  }

  // Update manual mastery or personal note
  if (path === "/api/practice/mastery" && method === "POST") {
    const body = await readJson<{
      track?: string;
      questionId?: string;
      mastery?: MasteryLabel;
      note?: string;
    }>(req);
    const track = body.track || "";
    const questionId = String(body.questionId || "");
    if (!isTrackId(track)) return errRes("无效学科", 400);
    if (!CATALOG[track].byId.has(questionId)) return errRes("未找到该题目", 404);

    if (body.mastery) {
      const st = recordAttempt({
        userId: user.id,
        track,
        questionId,
        mode: "manual",
        isCorrect: null,
        selfRating: body.mastery,
      });
      if (typeof body.note === "string") {
        appDb
          .query("UPDATE question_state SET note = ?, updated_at = ? WHERE user_id = ? AND track = ? AND question_id = ?")
          .run(body.note, Date.now(), user.id, track, questionId);
      }
      return jsonRes({ ok: true, state: st });
    }

    if (typeof body.note === "string") {
      const now = Date.now();
      appDb
        .query(
          `INSERT INTO question_state (user_id, track, question_id, note, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(user_id, track, question_id) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at`
        )
        .run(user.id, track, questionId, body.note, now);
      return jsonRes({ ok: true });
    }
    return errRes("缺少更新内容", 400);
  }

  return null;
}
