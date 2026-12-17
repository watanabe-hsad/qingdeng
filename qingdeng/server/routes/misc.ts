import { randomBytes } from "crypto";
import { isTrackId, type TrackId } from "../config";
import { appDb } from "../db";
import { CATALOG, getMergedHandbookBooks } from "../catalog";
import { inspectLegacyProgress, importLegacyProgress } from "../legacy-import";
import { errRes, jsonRes, readJson, type RouteContext } from "../http";

function generateShareCode(): string {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const bytes = randomBytes(6);
  let body = "";
  for (let i = 0; i < 6; i++) {
    body += alphabet[bytes[i] % alphabet.length];
  }
  return `QD-${body}`;
}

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

  // Collections / Custom Question Lists (with QD-XXXX share & independent copy import)
  if (path === "/api/collections" && method === "GET") {
    const cols = appDb
      .query(
        `SELECT c.id, c.name, c.description, c.share_code, c.created_at, COUNT(ci.question_id) AS count
         FROM collections c LEFT JOIN collection_items ci ON ci.collection_id = c.id
         WHERE c.user_id = ? GROUP BY c.id ORDER BY c.id ASC`
      )
      .all(user.id) as Array<{
      id: number;
      name: string;
      description: string;
      share_code: string;
      created_at: number;
      count: number;
    }>;
    const trackRows = appDb
      .query(
        `SELECT ci.collection_id, ci.track, COUNT(*) AS cnt
         FROM collection_items ci
         JOIN collections c ON c.id = ci.collection_id
         WHERE c.user_id = ?
         GROUP BY ci.collection_id, ci.track`
      )
      .all(user.id) as Array<{ collection_id: number; track: TrackId; cnt: number }>;
    const trackMap = new Map<number, Record<string, number>>();
    for (const tr of trackRows) {
      let rec = trackMap.get(tr.collection_id);
      if (!rec) {
        rec = {};
        trackMap.set(tr.collection_id, rec);
      }
      rec[tr.track] = tr.cnt;
    }
    return jsonRes({
      collections: cols.map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description || "",
        shareCode: c.share_code || "",
        count: c.count || 0,
        trackCounts: trackMap.get(c.id) || {},
        createdAt: c.created_at,
      })),
    });
  }

  if (path === "/api/collections" && method === "POST") {
    const body = await readJson<{ name?: string; description?: string }>(req);
    const name = String(body.name || "").trim().slice(0, 40);
    if (!name) return errRes("请输入题单名称", 400);
    const description = String(body.description || "").trim().slice(0, 200);
    const exists = appDb
      .query("SELECT id FROM collections WHERE user_id = ? AND name = ?")
      .get(user.id, name);
    if (exists) return errRes("已存在同名题单", 409);
    const now = Date.now();
    const ins = appDb
      .query("INSERT INTO collections (user_id, name, description, share_code, created_at) VALUES (?, ?, ?, '', ?)")
      .run(user.id, name, description, now);
    return jsonRes({
      ok: true,
      collection: {
        id: Number(ins.lastInsertRowid),
        name,
        description,
        shareCode: "",
        count: 0,
        trackCounts: {},
        createdAt: now,
      },
    });
  }

  const colItemsMatch = path.match(/^\/api\/collections\/(\d+)\/items$/);
  if (colItemsMatch && method === "GET") {
    const colId = Number(colItemsMatch[1]);
    const trackFilter = url.searchParams.get("track") || "";
    const col = appDb
      .query("SELECT id, name, description, share_code FROM collections WHERE id = ? AND user_id = ?")
      .get(colId, user.id) as { id: number; name: string; description: string; share_code: string } | null;
    if (!col) return errRes("未找到该题单", 404);
    const rows = (
      trackFilter && isTrackId(trackFilter)
        ? appDb
            .query("SELECT track, question_id, created_at FROM collection_items WHERE collection_id = ? AND track = ? ORDER BY created_at DESC")
            .all(colId, trackFilter)
        : appDb
            .query("SELECT track, question_id, created_at FROM collection_items WHERE collection_id = ? ORDER BY created_at DESC")
            .all(colId)
    ) as Array<{ track: TrackId; question_id: string; created_at: number }>;

    const items = rows
      .map((r) => {
        const sum = CATALOG[r.track]?.byId.get(r.question_id);
        if (!sum) return null;
        return {
          track: r.track,
          questionId: r.question_id,
          stemPreview: sum.stemPreview,
          kpName: sum.kpName,
          typeLabel: sum.typeLabel,
          year: sum.year,
          addedAt: r.created_at,
        };
      })
      .filter(Boolean);
    return jsonRes({
      collection: {
        id: col.id,
        name: col.name,
        description: col.description || "",
        shareCode: col.share_code || "",
      },
      items,
    });
  }

  if (path === "/api/collections/add-batch" && method === "POST") {
    const body = await readJson<{
      collectionId?: number;
      collectionName?: string;
      track?: string;
      questionIds?: string[];
    }>(req);
    const track = body.track || "";
    if (!isTrackId(track)) return errRes("无效学科", 400);
    const ids = Array.isArray(body.questionIds) ? body.questionIds.map(String).slice(0, 200) : [];
    if (ids.length === 0) return errRes("请至少选择一道题", 400);

    let colId = Number(body.collectionId || 0);
    if (!colId) {
      const name = String(body.collectionName || "重点收藏").trim().slice(0, 40) || "重点收藏";
      appDb
        .query("INSERT OR IGNORE INTO collections (user_id, name, created_at) VALUES (?, ?, ?)")
        .run(user.id, name, Date.now());
      const c = appDb
        .query("SELECT id FROM collections WHERE user_id = ? AND name = ?")
        .get(user.id, name) as { id: number };
      colId = c.id;
    } else {
      const owns = appDb.query("SELECT id FROM collections WHERE id = ? AND user_id = ?").get(colId, user.id);
      if (!owns) return errRes("未找到目标题单", 404);
    }

    const now = Date.now();
    const stmt = appDb.query(
      "INSERT OR IGNORE INTO collection_items (collection_id, track, question_id, created_at) VALUES (?, ?, ?, ?)"
    );
    let added = 0;
    appDb.transaction(() => {
      for (const qid of ids) {
        if (!CATALOG[track].byId.has(qid)) continue;
        const r = stmt.run(colId, track, qid, now);
        if (r.changes > 0) added++;
      }
    })();
    return jsonRes({ ok: true, collectionId: colId, added });
  }

  const colShareMatch = path.match(/^\/api\/collections\/(\d+)\/share$/);
  if (colShareMatch && method === "POST") {
    const colId = Number(colShareMatch[1]);
    const col = appDb
      .query("SELECT id, name, share_code FROM collections WHERE id = ? AND user_id = ?")
      .get(colId, user.id) as { id: number; name: string; share_code: string } | null;
    if (!col) return errRes("未找到该题单", 404);
    let code = col.share_code;
    if (!code) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const candidate = generateShareCode();
        const dup = appDb.query("SELECT 1 FROM collections WHERE share_code = ?").get(candidate);
        if (!dup) {
          code = candidate;
          break;
        }
      }
      if (!code) code = generateShareCode();
      appDb.query("UPDATE collections SET share_code = ? WHERE id = ?").run(code, colId);
    }
    return jsonRes({ ok: true, shareCode: code, name: col.name });
  }

  if (path === "/api/collections/import" && method === "POST") {
    const body = await readJson<{ shareCode?: string; name?: string }>(req);
    const code = String(body.shareCode || "").trim().toUpperCase();
    if (!code) return errRes("请输入题单分享码（如 QD-XXXXXX）", 400);
    const src = appDb
      .query(
        `SELECT c.id, c.name, c.description, u.name AS owner_name
         FROM collections c LEFT JOIN users u ON u.id = c.user_id
         WHERE UPPER(c.share_code) = ? LIMIT 1`
      )
      .get(code) as { id: number; name: string; description: string; owner_name: string } | null;
    if (!src) return errRes("未找到对应的分享码，请核对后重试", 404);

    const srcItems = appDb
      .query("SELECT track, question_id FROM collection_items WHERE collection_id = ?")
      .all(src.id) as Array<{ track: string; question_id: string }>;
    if (srcItems.length === 0) return errRes("该分享题单当前为空", 400);

    const baseName = String(body.name || `${src.name}（副本）`).trim().slice(0, 36) || "导入题单";
    let finalName = baseName;
    let suffix = 2;
    while (appDb.query("SELECT 1 FROM collections WHERE user_id = ? AND name = ?").get(user.id, finalName)) {
      finalName = `${baseName.slice(0, 32)} ${suffix++}`;
    }

    const now = Date.now();
    const desc = src.description
      ? `${src.description}（导入自 ${code}）`
      : `独立副本 · 导入自 ${src.owner_name || "同服用户"}（${code}）`;

    let newColId = 0;
    appDb.transaction(() => {
      const ins = appDb
        .query("INSERT INTO collections (user_id, name, description, share_code, created_at) VALUES (?, ?, ?, '', ?)")
        .run(user.id, finalName, desc.slice(0, 200), now);
      newColId = Number(ins.lastInsertRowid);
      const itemStmt = appDb.query(
        "INSERT OR IGNORE INTO collection_items (collection_id, track, question_id, created_at) VALUES (?, ?, ?, ?)"
      );
      for (const it of srcItems) {
        itemStmt.run(newColId, it.track, it.question_id, now);
      }
    })();

    return jsonRes({
      ok: true,
      collection: {
        id: newColId,
        name: finalName,
        description: desc,
        count: srcItems.length,
      },
    });
  }

  const colDelMatch = path.match(/^\/api\/collections\/(\d+)$/);
  if (colDelMatch && method === "DELETE") {
    const colId = Number(colDelMatch[1]);
    const col = appDb
      .query("SELECT id, name FROM collections WHERE id = ? AND user_id = ?")
      .get(colId, user.id) as { id: number; name: string } | null;
    if (!col) return errRes("未找到该题单", 404);
    appDb.query("DELETE FROM collections WHERE id = ?").run(colId);
    return jsonRes({ ok: true, deleted: col.name });
  }

  if (path === "/api/collections/toggle" && method === "POST") {
    const body = await readJson<{ track?: string; questionId?: string; collectionName?: string; collectionId?: number }>(req);
    const track = body.track || "";
    const questionId = String(body.questionId || "");
    if (!isTrackId(track)) return errRes("无效学科", 400);
    let colId = Number(body.collectionId || 0);
    if (!colId) {
      const colName = body.collectionName || "重点收藏";
      appDb
        .query("INSERT OR IGNORE INTO collections (user_id, name, created_at) VALUES (?, ?, ?)")
        .run(user.id, colName, Date.now());
      const col = appDb
        .query("SELECT id FROM collections WHERE user_id = ? AND name = ?")
        .get(user.id, colName) as { id: number };
      colId = col.id;
    } else {
      const owns = appDb.query("SELECT id FROM collections WHERE id = ? AND user_id = ?").get(colId, user.id);
      if (!owns) return errRes("未找到该题单", 404);
    }
    const exists = appDb
      .query("SELECT 1 FROM collection_items WHERE collection_id = ? AND track = ? AND question_id = ?")
      .get(colId, track, questionId);
    if (exists) {
      appDb
        .query("DELETE FROM collection_items WHERE collection_id = ? AND track = ? AND question_id = ?")
        .run(colId, track, questionId);
      return jsonRes({ bookmarked: false });
    }
    appDb
      .query("INSERT INTO collection_items (collection_id, track, question_id, created_at) VALUES (?, ?, ?, ?)")
      .run(colId, track, questionId, Date.now());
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
