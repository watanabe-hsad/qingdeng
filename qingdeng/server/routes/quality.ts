import { isTrackId, type TrackId } from "../config";
import { appDb } from "../db";
import { CATALOG } from "../catalog";
import { errRes, jsonRes, readJson, type RouteContext } from "../http";

export async function handleQualityRoutes(ctx: RouteContext): Promise<Response | null> {
  const { req, url, path, method, user } = ctx;

  // Submit a question issue / errata report (manual or with AI audit & suggested patch)
  if (path === "/api/quality/issues" && method === "POST") {
    const body = await readJson<{
      track?: string;
      questionId?: string;
      issueType?: string;
      description?: string;
      aiAudit?: unknown;
      suggestedPatch?: Record<string, unknown>;
    }>(req);
    const track = body.track || "";
    const questionId = String(body.questionId || "").trim();
    if (!isTrackId(track) || !questionId) return errRes("无效学科或题号", 400);
    if (!CATALOG[track]?.byId.has(questionId)) return errRes("未找到该题目", 404);

    const issueType = String(body.issueType || "content").slice(0, 32);
    const description = String(body.description || "").trim().slice(0, 2000);
    const aiAuditJson = body.aiAudit ? JSON.stringify(body.aiAudit).slice(0, 16000) : "";
    const suggestedPatchJson =
      body.suggestedPatch && typeof body.suggestedPatch === "object" && Object.keys(body.suggestedPatch).length > 0
        ? JSON.stringify(body.suggestedPatch).slice(0, 16000)
        : "";
    if (!description && !aiAuditJson && !suggestedPatchJson) {
      return errRes("请填写问题描述或先执行 AI 质检", 400);
    }

    const now = Date.now();
    const ins = appDb
      .query(
        `INSERT INTO question_issues
         (user_id, track, question_id, issue_type, description, ai_audit_json, suggested_patch_json, status, reviewer_note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', '', ?, ?)`
      )
      .run(user.id, track, questionId, issueType, description, aiAuditJson, suggestedPatchJson, now, now);

    return jsonRes({ ok: true, id: Number(ins.lastInsertRowid), createdAt: now });
  }

  // List reported issues (admins see all; normal users see their own submissions)
  if (path === "/api/quality/issues" && method === "GET") {
    const trackParam = url.searchParams.get("track") || "";
    const statusParam = url.searchParams.get("status") || "";
    const limit = Math.min(200, Math.max(10, Number(url.searchParams.get("limit") || 100)));

    const clauses: string[] = [];
    const args: Array<string | number> = [];
    if (!user.isAdmin) {
      clauses.push("qi.user_id = ?");
      args.push(user.id);
    }
    if (trackParam && isTrackId(trackParam)) {
      clauses.push("qi.track = ?");
      args.push(trackParam);
    }
    if (statusParam && statusParam !== "all") {
      clauses.push("qi.status = ?");
      args.push(statusParam);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    args.push(limit);

    const rows = appDb
      .query(
        `SELECT qi.*, u.name AS reporter_name
         FROM question_issues qi
         LEFT JOIN users u ON u.id = qi.user_id
         ${whereSql}
         ORDER BY CASE qi.status WHEN 'open' THEN 0 WHEN 'resolved' THEN 1 ELSE 2 END, qi.created_at DESC
         LIMIT ?`
      )
      .all(...args) as Array<Record<string, unknown>>;

    const countsRow = appDb
      .query(
        `SELECT
           SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_cnt,
           SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS resolved_cnt,
           SUM(CASE WHEN status = 'ignored' THEN 1 ELSE 0 END) AS ignored_cnt
         FROM question_issues ${user.isAdmin ? "" : "WHERE user_id = ?"}`
      )
      .get(...(user.isAdmin ? [] : [user.id])) as {
      open_cnt: number | null;
      resolved_cnt: number | null;
      ignored_cnt: number | null;
    };

    const items = rows.map((r) => {
      const tr = r.track as TrackId;
      const qid = String(r.question_id);
      const qSum = CATALOG[tr]?.byId.get(qid);
      let aiAudit: unknown = null;
      let suggestedPatch: Record<string, unknown> | null = null;
      try {
        if (r.ai_audit_json) aiAudit = JSON.parse(String(r.ai_audit_json));
      } catch {}
      try {
        if (r.suggested_patch_json) suggestedPatch = JSON.parse(String(r.suggested_patch_json));
      } catch {}
      return {
        id: Number(r.id),
        userId: Number(r.user_id),
        reporterName: String(r.reporter_name || "未知"),
        track: tr,
        questionId: qid,
        stemPreview: qSum?.stemPreview || qid,
        kpName: qSum?.kpName || "",
        typeLabel: qSum?.typeLabel || "",
        year: qSum?.year ?? null,
        issueType: String(r.issue_type || "content"),
        description: String(r.description || ""),
        aiAudit,
        suggestedPatch,
        status: String(r.status || "open"),
        reviewerNote: String(r.reviewer_note || ""),
        createdAt: Number(r.created_at || 0),
        updatedAt: Number(r.updated_at || 0),
      };
    });

    return jsonRes({
      items,
      summary: {
        open: countsRow?.open_cnt || 0,
        resolved: countsRow?.resolved_cnt || 0,
        ignored: countsRow?.ignored_cnt || 0,
      },
    });
  }

  // Export ready-to-drop data/curated/questions_<track>_fix_export.json (Admin only)
  if (path === "/api/quality/export-patch" && method === "GET") {
    if (!user.isAdmin) return errRes("仅管理员可导出勘误补丁", 403);
    const track = url.searchParams.get("track") || "";
    const status = url.searchParams.get("status") || "open";
    if (!isTrackId(track)) return errRes("请指定有效学科", 400);

    const statusClause = status === "all" ? "status IN ('open', 'resolved')" : "status = ?";
    const args: Array<string> = status === "all" ? [track] : [track, status];
    const rows = appDb
      .query(
        `SELECT question_id, suggested_patch_json, description, reviewer_note
         FROM question_issues
         WHERE track = ? AND ${statusClause} AND suggested_patch_json != ''
         ORDER BY updated_at ASC`
      )
      .all(...args) as Array<{
      question_id: string;
      suggested_patch_json: string;
      description: string;
      reviewer_note: string;
    }>;

    const patch: Record<string, Record<string, unknown>> = {};
    for (const r of rows) {
      try {
        const obj = JSON.parse(r.suggested_patch_json);
        if (obj && typeof obj === "object" && Object.keys(obj).length > 0) {
          patch[r.question_id] = {
            ...(patch[r.question_id] || {}),
            ...obj,
          };
        }
      } catch {}
    }

    const fileName = `questions_${track}_fix_${new Date().toISOString().slice(0, 10).replace(/-/g, "")}.json`;
    return jsonRes({
      fileName,
      track,
      count: Object.keys(patch).length,
      patch,
    });
  }

  // Update / Delete single issue
  const issueMatch = path.match(/^\/api\/quality\/issues\/(\d+)$/);
  if (issueMatch && method === "PATCH") {
    if (!user.isAdmin) return errRes("仅管理员可审核勘误记录", 403);
    const id = Number(issueMatch[1]);
    const existing = appDb.query("SELECT id FROM question_issues WHERE id = ?").get(id);
    if (!existing) return errRes("未找到该勘误记录", 404);
    const body = await readJson<{
      status?: "open" | "resolved" | "ignored";
      reviewerNote?: string;
      suggestedPatch?: Record<string, unknown> | null;
    }>(req);

    const now = Date.now();
    if (body.status && ["open", "resolved", "ignored"].includes(body.status)) {
      appDb
        .query("UPDATE question_issues SET status = ?, updated_at = ? WHERE id = ?")
        .run(body.status, now, id);
    }
    if (typeof body.reviewerNote === "string") {
      appDb
        .query("UPDATE question_issues SET reviewer_note = ?, updated_at = ? WHERE id = ?")
        .run(body.reviewerNote.trim().slice(0, 1000), now, id);
    }
    if (body.suggestedPatch !== undefined) {
      const jsonStr =
        body.suggestedPatch && typeof body.suggestedPatch === "object" && Object.keys(body.suggestedPatch).length > 0
          ? JSON.stringify(body.suggestedPatch).slice(0, 16000)
          : "";
      appDb
        .query("UPDATE question_issues SET suggested_patch_json = ?, updated_at = ? WHERE id = ?")
        .run(jsonStr, now, id);
    }
    return jsonRes({ ok: true, updatedAt: now });
  }

  if (issueMatch && method === "DELETE") {
    const id = Number(issueMatch[1]);
    const existing = appDb
      .query("SELECT id, user_id FROM question_issues WHERE id = ?")
      .get(id) as { id: number; user_id: number } | null;
    if (!existing) return errRes("未找到该勘误记录", 404);
    if (!user.isAdmin && existing.user_id !== user.id) {
      return errRes("无权删除他人提交的勘误记录", 403);
    }
    appDb.query("DELETE FROM question_issues WHERE id = ?").run(id);
    return jsonRes({ ok: true });
  }

  return null;
}
