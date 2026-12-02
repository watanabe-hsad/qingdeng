import { isTrackId } from "../config";
import { appDb } from "../db";
import { getMergedHandbookBooks } from "../catalog";
import { inspectLegacyProgress, importLegacyProgress } from "../legacy-import";
import { errRes, jsonRes, readJson, type RouteContext } from "../http";

function saveManualHandbookItem(params: {
  id?: string;
  bookId: string;
  chapterId: string;
  chapterTitle: string;
  itemIndex: number;
  title: string;
  body: string;
  summary?: string;
  isCustom?: boolean;
}): { id: string } {
  const isCustom = Boolean(params.isCustom || params.itemIndex < 0);
  const id =
    params.id ||
    (isCustom
      ? `custom:${params.bookId}:${params.chapterId}:${Date.now().toString(36)}`
      : `${params.bookId}:${params.chapterId}:${params.itemIndex}`);
  appDb
    .query(
      `INSERT INTO handbook_overrides
       (id, book_id, chapter_id, chapter_title, item_index, title, body, summary, is_custom, model_used, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         body = excluded.body,
         summary = excluded.summary,
         model_used = 'manual',
         updated_at = excluded.updated_at`
    )
    .run(
      id,
      params.bookId,
      params.chapterId,
      params.chapterTitle || "",
      isCustom ? -1 : params.itemIndex,
      params.title.trim(),
      params.body.trim(),
      (params.summary || "").trim(),
      isCustom ? 1 : 0,
      Date.now()
    );
  return { id };
}
export async function handleMiscRoutes(ctx: RouteContext): Promise<Response | null> {
  const { req, url, path, method, user } = ctx;

  // Handbook (Merged with overrides, custom cards, and pinned wrong questions)
  if (path === "/api/handbook" && method === "GET") {
    return jsonRes({ books: getMergedHandbookBooks(user.id) });
  }


  if (path === "/api/handbook/item" && method === "PUT") {
    if (!user.isAdmin) return errRes("仅管理员可操作", 403);
    const body = await readJson<{
      id?: string;
      bookId?: string;
      chapterId?: string;
      chapterTitle?: string;
      itemIndex?: number;
      title?: string;
      body?: string;
      summary?: string;
      isCustom?: boolean;
    }>(req);
    if (!body.bookId || !body.chapterId || !body.title?.trim() || !body.body?.trim()) {
      return errRes("请填写完整的标题与正文内容", 400);
    }
    const saved = saveManualHandbookItem({
      id: body.id,
      bookId: body.bookId,
      chapterId: body.chapterId,
      chapterTitle: body.chapterTitle || "",
      itemIndex: Number(body.itemIndex ?? -1),
      title: body.title,
      body: body.body,
      summary: body.summary || "",
      isCustom: body.isCustom,
    });
    return jsonRes({ ok: true, id: saved.id });
  }

  if (path === "/api/handbook/pin" && method === "POST") {
    const body = await readJson<{
      bookId?: string;
      chapterId?: string;
      itemTitle?: string;
      track?: string;
      questionId?: string;
      note?: string;
    }>(req);
    if (!body.bookId || !body.chapterId || !body.itemTitle || !body.track || !body.questionId) {
      return errRes("参数不完整", 400);
    }
    if (!isTrackId(body.track)) return errRes("无效学科", 400);
    appDb
      .query(
        `INSERT INTO handbook_links (user_id, book_id, chapter_id, item_title, track, question_id, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, book_id, chapter_id, item_title, track, question_id) DO UPDATE SET
           note = excluded.note,
           created_at = excluded.created_at`
      )
      .run(
        user.id,
        body.bookId,
        body.chapterId,
        body.itemTitle,
        body.track,
        body.questionId,
        String(body.note || "").trim(),
        Date.now()
      );
    return jsonRes({ ok: true });
  }

  if (path === "/api/handbook/pin" && method === "DELETE") {
    const bookId = url.searchParams.get("bookId") || "";
    const chapterId = url.searchParams.get("chapterId") || "";
    const itemTitle = url.searchParams.get("itemTitle") || "";
    const track = url.searchParams.get("track") || "";
    const questionId = url.searchParams.get("questionId") || "";
    appDb
      .query(
        "DELETE FROM handbook_links WHERE user_id = ? AND book_id = ? AND chapter_id = ? AND item_title = ? AND track = ? AND question_id = ?"
      )
      .run(user.id, bookId, chapterId, itemTitle, track, questionId);
    return jsonRes({ ok: true });
  }

  // Collections / Bookmarks
  if (path === "/api/collections" && method === "GET") {
    const cols = appDb
      .query(
        `SELECT c.id, c.name, COUNT(ci.question_id) AS count
         FROM collections c LEFT JOIN collection_items ci ON ci.collection_id = c.id
         WHERE c.user_id = ? GROUP BY c.id ORDER BY c.id`
      )
      .all(user.id);
    return jsonRes({ collections: cols });
  }

  if (path === "/api/collections/toggle" && method === "POST") {
    const body = await readJson<{ track?: string; questionId?: string; collectionName?: string }>(req);
    const track = body.track || "";
    const questionId = String(body.questionId || "");
    if (!isTrackId(track)) return errRes("无效学科", 400);
    const colName = body.collectionName || "重点收藏";
    appDb
      .query("INSERT OR IGNORE INTO collections (user_id, name, created_at) VALUES (?, ?, ?)")
      .run(user.id, colName, Date.now());
    const col = appDb
      .query("SELECT id FROM collections WHERE user_id = ? AND name = ?")
      .get(user.id, colName) as { id: number };
    const exists = appDb
      .query("SELECT 1 FROM collection_items WHERE collection_id = ? AND track = ? AND question_id = ?")
      .get(col.id, track, questionId);
    if (exists) {
      appDb
        .query("DELETE FROM collection_items WHERE collection_id = ? AND track = ? AND question_id = ?")
        .run(col.id, track, questionId);
      return jsonRes({ bookmarked: false });
    }
    appDb
      .query("INSERT INTO collection_items (collection_id, track, question_id, created_at) VALUES (?, ?, ?, ?)")
      .run(col.id, track, questionId, Date.now());
    return jsonRes({ bookmarked: true });
  }

  // Legacy qingdeng progress import (Admin only)
  if (path === "/api/legacy/inspect" && method === "GET") {
    if (!user.isAdmin) return errRes("仅管理员可操作", 403);
    return jsonRes(inspectLegacyProgress());
  }

  if (path === "/api/legacy/import" && method === "POST") {
    if (!user.isAdmin) return errRes("仅管理员可操作", 403);
    const body = await readJson<{ fileName?: string }>(req);
    const res = importLegacyProgress(user.id, body.fileName || "u1.json");
    return jsonRes(res);
  }

  // Export backup
  if (path === "/api/backup/export" && method === "GET") {
    const states = appDb.query("SELECT * FROM question_state WHERE user_id = ?").all(user.id);
    const masteries = appDb.query("SELECT * FROM knowledge_mastery WHERE user_id = ?").all(user.id);
    return jsonRes({
      exportedAt: new Date().toISOString(),
      version: 2,
      states,
      masteries,
    });
  }
  return null;
}
