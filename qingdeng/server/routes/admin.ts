import { isTrackId, VALID_TRACKS, type TrackId } from "../config";
import { appDb } from "../db";
import { errRes, getCookie, jsonRes, readJson, type RouteContext } from "../http";

export async function handleAdminRoutes(ctx: RouteContext): Promise<Response | null> {
  const { req, url, path, method, user } = ctx;

  // Self-service password change
  if (path === "/api/auth/password" && method === "POST") {
    const body = await readJson<{ currentPassword?: string; newPassword?: string }>(req);
    const curPass = String(body.currentPassword || "");
    const nextPass = String(body.newPassword || "");
    if (nextPass.length < 6) return errRes("新口令至少 6 位", 400);
    const row = appDb
      .query("SELECT pass_hash FROM users WHERE id = ?")
      .get(user.id) as { pass_hash: string } | null;
    if (!row || !(await Bun.password.verify(curPass, row.pass_hash))) {
      return errRes("当前口令不正确", 403);
    }
    const nextHash = await Bun.password.hash(nextPass);
    const curToken = getCookie(req, "qd2_session");
    appDb.query("UPDATE users SET pass_hash = ? WHERE id = ?").run(nextHash, user.id);
    if (curToken) {
      appDb.query("DELETE FROM sessions WHERE user_id = ? AND token != ?").run(user.id, curToken);
    } else {
      appDb.query("DELETE FROM sessions WHERE user_id = ?").run(user.id);
    }
    return jsonRes({ ok: true });
  }

  // Admin Account Management
  if (path === "/api/admin/users" && method === "GET") {
    if (!user.isAdmin) return errRes("仅管理员可操作", 403);
    const userRows = appDb
      .query("SELECT id, name, is_admin, show_408_track, created_at FROM users ORDER BY id ASC")
      .all() as Array<{
      id: number;
      name: string;
      is_admin: number;
      show_408_track: number;
      created_at: number;
    }>;
    const qsRows = appDb
      .query(
        `SELECT user_id, track,
                COUNT(*) AS practiced,
                SUM(CASE WHEN mastery = 'mastered' THEN 1 ELSE 0 END) AS mastered,
                SUM(CASE WHEN mastery = 'forgot' THEN 1 ELSE 0 END) AS forgot,
                MAX(updated_at) AS last_at
         FROM question_state
         WHERE mastery != 'not_started'
         GROUP BY user_id, track`
      )
      .all() as Array<{
      user_id: number;
      track: TrackId;
      practiced: number;
      mastered: number | null;
      forgot: number | null;
      last_at: number | null;
    }>;
    const evRows = appDb
      .query("SELECT user_id, MAX(created_at) AS last_ev FROM attempt_events GROUP BY user_id")
      .all() as Array<{ user_id: number; last_ev: number | null }>;
    const psRows = appDb
      .query("SELECT user_id, COUNT(*) AS cnt, MAX(finished_at) AS last_ps FROM paper_sessions GROUP BY user_id")
      .all() as Array<{ user_id: number; cnt: number; last_ps: number | null }>;

    const evMap = new Map(evRows.map((r) => [r.user_id, r.last_ev || 0]));
    const psMap = new Map(psRows.map((r) => [r.user_id, { cnt: r.cnt || 0, last: r.last_ps || 0 }]));
    const byUser = new Map<
      number,
      {
        stats: Record<TrackId, { practiced: number; mastered: number; forgot: number }>;
        lastAt: number;
      }
    >();
    for (const r of qsRows) {
      let entry = byUser.get(r.user_id);
      if (!entry) {
        entry = {
          stats: {
            "953": { practiced: 0, mastered: 0, forgot: 0 },
            math: { practiced: 0, mastered: 0, forgot: 0 },
            en: { practiced: 0, mastered: 0, forgot: 0 },
            pol: { practiced: 0, mastered: 0, forgot: 0 },
            cs: { practiced: 0, mastered: 0, forgot: 0 },
          },
          lastAt: 0,
        };
        byUser.set(r.user_id, entry);
      }
      if (isTrackId(r.track)) {
        entry.stats[r.track] = {
          practiced: r.practiced || 0,
          mastered: r.mastered || 0,
          forgot: r.forgot || 0,
        };
      }
      if ((r.last_at || 0) > entry.lastAt) entry.lastAt = r.last_at || 0;
    }

    const users = userRows.map((u) => {
      const agg = byUser.get(u.id);
      const stats = agg?.stats || {
        "953": { practiced: 0, mastered: 0, forgot: 0 },
        math: { practiced: 0, mastered: 0, forgot: 0 },
        en: { practiced: 0, mastered: 0, forgot: 0 },
        pol: { practiced: 0, mastered: 0, forgot: 0 },
        cs: { practiced: 0, mastered: 0, forgot: 0 },
      };
      const ps = psMap.get(u.id);
      const lastActiveAt = Math.max(agg?.lastAt || 0, evMap.get(u.id) || 0, ps?.last || 0) || null;
      const totalPracticed = VALID_TRACKS.reduce((s, t) => s + stats[t].practiced, 0);
      const totalMastered = VALID_TRACKS.reduce((s, t) => s + stats[t].mastered, 0);
      return {
        id: u.id,
        name: u.name,
        isAdmin: u.is_admin === 1,
        show408Track: u.show_408_track === 1,
        createdAt: u.created_at,
        lastActiveAt,
        stats,
        totalPracticed,
        totalMastered,
        paperSessions: ps?.cnt || 0,
      };
    });
    return jsonRes({ users });
  }

  if (path === "/api/admin/users" && method === "POST") {
    if (!user.isAdmin) return errRes("仅管理员可操作", 403);
    const body = await readJson<{
      name?: string;
      password?: string;
      isAdmin?: boolean;
      show408Track?: boolean;
    }>(req);
    const name = String(body.name || "").trim();
    const pass = String(body.password || "");
    if (name.length < 1 || name.length > 24) return errRes("用户名长度需在 1–24 字之间", 400);
    if (pass.length < 6) return errRes("口令至少 6 位", 400);
    const exists = appDb.query("SELECT 1 FROM users WHERE name = ?").get(name);
    if (exists) return errRes("该用户名已存在", 409);
    const hash = await Bun.password.hash(pass);
    const created = Date.now();
    const saved = appDb
      .query("INSERT INTO users (name, pass_hash, is_admin, show_408_track, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(name, hash, body.isAdmin ? 1 : 0, body.show408Track ? 1 : 0, created);
    return jsonRes({
      user: {
        id: Number(saved.lastInsertRowid),
        name,
        isAdmin: Boolean(body.isAdmin),
        show408Track: Boolean(body.show408Track),
        createdAt: created,
      },
    });
  }

  const adminUserPwdMatch = path.match(/^\/api\/admin\/users\/(\d+)\/password$/);
  if (adminUserPwdMatch && method === "PUT") {
    if (!user.isAdmin) return errRes("仅管理员可操作", 403);
    const targetId = Number(adminUserPwdMatch[1]);
    const body = await readJson<{ password?: string }>(req);
    const pass = String(body.password || "");
    if (pass.length < 6) return errRes("新口令至少 6 位", 400);
    const target = appDb.query("SELECT id, name FROM users WHERE id = ?").get(targetId) as {
      id: number;
      name: string;
    } | null;
    if (!target) return errRes("账号不存在", 404);
    const hash = await Bun.password.hash(pass);
    appDb.query("UPDATE users SET pass_hash = ? WHERE id = ?").run(hash, targetId);
    appDb.query("DELETE FROM sessions WHERE user_id = ?").run(targetId);
    return jsonRes({ ok: true, id: targetId, name: target.name });
  }

  const adminUserMatch = path.match(/^\/api\/admin\/users\/(\d+)$/);
  if (adminUserMatch && method === "PATCH") {
    if (!user.isAdmin) return errRes("仅管理员可操作", 403);
    const targetId = Number(adminUserMatch[1]);
    const body = await readJson<{ isAdmin?: boolean; show408Track?: boolean }>(req);
    const target = appDb
      .query("SELECT id, name, is_admin, show_408_track FROM users WHERE id = ?")
      .get(targetId) as { id: number; name: string; is_admin: number; show_408_track: number } | null;
    if (!target) return errRes("账号不存在", 404);
    let nextAdmin = target.is_admin;
    let next408 = target.show_408_track;
    if (typeof body.isAdmin === "boolean") {
      if (!body.isAdmin && (target.id === 1 || target.id === user.id)) {
        return errRes("不能取消主管理员或当前登录账号的管理员权限", 403);
      }
      nextAdmin = body.isAdmin ? 1 : 0;
    }
    if (typeof body.show408Track === "boolean") {
      next408 = body.show408Track ? 1 : 0;
    }
    appDb
      .query("UPDATE users SET is_admin = ?, show_408_track = ? WHERE id = ?")
      .run(nextAdmin, next408, targetId);
    return jsonRes({
      ok: true,
      user: { id: target.id, name: target.name, isAdmin: nextAdmin === 1, show408Track: next408 === 1 },
    });
  }

  if (adminUserMatch && method === "DELETE") {
    if (!user.isAdmin) return errRes("仅管理员可操作", 403);
    const targetId = Number(adminUserMatch[1]);
    const target = appDb.query("SELECT id, name FROM users WHERE id = ?").get(targetId) as {
      id: number;
      name: string;
    } | null;
    if (!target) return errRes("账号不存在", 404);
    if (target.id === 1 || target.id === user.id) {
      return errRes("不能删除主管理员或当前登录账号", 403);
    }
    appDb.transaction(() => {
      appDb.query("DELETE FROM sessions WHERE user_id = ?").run(targetId);
      appDb.query("DELETE FROM question_state WHERE user_id = ?").run(targetId);
      appDb.query("DELETE FROM attempt_events WHERE user_id = ?").run(targetId);
      appDb.query("DELETE FROM knowledge_mastery WHERE user_id = ?").run(targetId);
      appDb.query("DELETE FROM paper_sessions WHERE user_id = ?").run(targetId);
      appDb.query("DELETE FROM paper_drafts WHERE user_id = ?").run(targetId);
      appDb
        .query("DELETE FROM collection_items WHERE collection_id IN (SELECT id FROM collections WHERE user_id = ?)")
        .run(targetId);
      appDb.query("DELETE FROM collections WHERE user_id = ?").run(targetId);
      appDb.query("DELETE FROM question_ink WHERE user_id = ?").run(targetId);
      appDb.query("DELETE FROM ink_snapshots WHERE user_id = ?").run(targetId);
      appDb.query("DELETE FROM handbook_links WHERE user_id = ?").run(targetId);
      appDb.query("DELETE FROM english_vocab WHERE user_id = ?").run(targetId);
      appDb.query("DELETE FROM user_ai_config WHERE user_id = ?").run(targetId);
      appDb.query("DELETE FROM question_issues WHERE user_id = ?").run(targetId);
      appDb.query("DELETE FROM users WHERE id = ?").run(targetId);
    })();
    return jsonRes({ ok: true, deleted: target });
  }

  // Per-user UI / track preferences
  if (path === "/api/user/preferences" && method === "PUT") {
    const body = await readJson<{ show408Track?: boolean; examDate?: string }>(req);
    if (typeof body.show408Track === "boolean") {
      appDb
        .query("UPDATE users SET show_408_track = ? WHERE id = ?")
        .run(body.show408Track ? 1 : 0, user.id);
    }
    if (typeof body.examDate === "string") {
      const cleanDate = body.examDate.trim();
      if (cleanDate !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        return errRes("初试日期格式须为 YYYY-MM-DD", 400);
      }
      appDb.query("UPDATE users SET exam_date = ? WHERE id = ?").run(cleanDate, user.id);
    }
    const updated = appDb
      .query("SELECT show_408_track, exam_date FROM users WHERE id = ?")
      .get(user.id) as { show_408_track: number; exam_date: string } | null;
    return jsonRes({
      ok: true,
      show408Track: updated?.show_408_track === 1,
      examDate: String(updated?.exam_date || ""),
    });
  }

  return null;
}
