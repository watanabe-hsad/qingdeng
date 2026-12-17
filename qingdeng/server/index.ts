import { existsSync } from "fs";
import { join, resolve } from "path";
import { randomBytes } from "crypto";
import {
  HOST,
  isTrackId,
  PORT,
  QINGDENG_MATH_DATA,
  QINGDENG_STATIC,
  REQUIRE_AUTH,
  TRACKS,
  WEB_DIST,
} from "./config";
import { appDb } from "./db";
import { getCatalogCounts } from "./catalog";
import { DAY_MS } from "./srs";
import { rebuildTrackKnowledgeMastery } from "./adaptive";
import { inspectLegacyProgress } from "./legacy-import";
import {
  clearLoginFail,
  errRes,
  getClientIp,
  getCookie,
  getRequestUser,
  isSecureRequest,
  jsonRes,
  noteLoginFail,
  readJson,
  serveSafeFile,
  tooManyLoginFails,
  type RouteContext,
} from "./http";
import { computeUserOverview } from "./overview";
import { getPublicAiConfig } from "./ai";
import { handleEnglishRoutes } from "./vocab";
import { handleAdminRoutes } from "./routes/admin";
import { handleTrackRoutes } from "./routes/tracks";
import { handlePracticeRoutes } from "./routes/practice";
import { handlePaperRoutes } from "./routes/papers";
import { handleMiscRoutes } from "./routes/misc";
import { handleAiRoutes } from "./routes/ai";
import { handleQualityRoutes } from "./routes/quality";

// ---------------------------------------------------------------------------
// Main HTTP Router
// ---------------------------------------------------------------------------

const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  idleTimeout: 120,
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;

    // 0) Lightweight readiness check for systemd / nginx / monitoring
    if (path === "/readyz" && method === "GET") {
      try {
        appDb.query("SELECT 1").get();
        return jsonRes({ ok: true, db: true, counts: getCatalogCounts() });
      } catch {
        return jsonRes({ ok: false, db: false }, 503);
      }
    }

    // 1) Serve static media mounted read-only from bank/static & bank/math-data
    if (path.startsWith("/static/")) {
      const res = serveSafeFile(QINGDENG_STATIC, path.slice("/static/".length));
      if (res) return res;
      return new Response("Not Found", { status: 404 });
    }
    // Legacy stems write image URLs without the /static prefix.
    if (path.startsWith("/953-img/") || path.startsWith("/953-figs/")) {
      const res = serveSafeFile(QINGDENG_STATIC, path.slice(1));
      if (res) return res;
      return new Response("Not Found", { status: 404 });
    }
    if (path.startsWith("/math-data/")) {
      const rel = path.slice("/math-data/".length);
      const res =
        serveSafeFile(QINGDENG_MATH_DATA, rel, "public, max-age=604800") ||
        (rel.startsWith("assets/")
          ? serveSafeFile(resolve(QINGDENG_MATH_DATA, ".."), rel, "public, max-age=604800")
          : null);
      if (res) return res;
      return new Response("Not Found", { status: 404 });
    }

    // 2) CSRF origin guard on mutating API calls
    if (path.startsWith("/api/") && method !== "GET" && method !== "HEAD") {
      const origin = req.headers.get("origin");
      if (origin) {
        let originHost = "";
        try {
          originHost = new URL(origin).host;
        } catch {
          return errRes("非法请求来源", 403);
        }
        const reqHost = req.headers.get("host") || "";
        if (reqHost && originHost !== reqHost) {
          return errRes("跨站请求被拒绝", 403);
        }
      }
    }

    // Auth endpoints
    if (path === "/api/auth/login" && method === "POST") {
      const ip = getClientIp(req);
      const body = await readJson<{ name?: string; password?: string }>(req);
      const name = String(body.name || "").trim().slice(0, 32);
      const pass = String(body.password || "");
      const ipKey = `ip:${ip}`;
      const pairKey = `pair:${ip}:${name}`;
      if (tooManyLoginFails(ipKey) || tooManyLoginFails(pairKey)) {
        return errRes("尝试过于频繁，请 15 分钟后再试", 429);
      }
      const u = appDb.query("SELECT id, name, pass_hash, is_admin FROM users WHERE name = ?").get(name) as {
        id: number;
        name: string;
        pass_hash: string;
        is_admin: number;
      } | null;
      if (!u || !(await Bun.password.verify(pass, u.pass_hash))) {
        noteLoginFail(ipKey);
        noteLoginFail(pairKey);
        return errRes("用户名或口令不正确", 401);
      }
      clearLoginFail(ipKey);
      clearLoginFail(pairKey);
      const token = randomBytes(24).toString("hex");
      const exp = Date.now() + 180 * DAY_MS;
      appDb.query("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)").run(token, u.id, exp);
      const sec = isSecureRequest(req, url) ? "; Secure" : "";
      return jsonRes(
        { user: { id: u.id, name: u.name, isAdmin: u.is_admin === 1 } },
        200,
        { "set-cookie": `qd2_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${180 * 86400}${sec}` }
      );
    }

    if (path === "/api/auth/logout" && method === "POST") {
      const token = getCookie(req, "qd2_session");
      if (token) appDb.query("DELETE FROM sessions WHERE token = ?").run(token);
      const sec = isSecureRequest(req, url) ? "; Secure" : "";
      return jsonRes({ ok: true }, 200, { "set-cookie": `qd2_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${sec}` });
    }

    // 3) API Routes
    if (path.startsWith("/api/")) {
      const user = getRequestUser(req);
      if (!user) return errRes("请先登录", 401);

      try {
        // Bootstrap
        if (path === "/api/bootstrap" && method === "GET") {
          const legacy = user.isAdmin ? inspectLegacyProgress() : { available: false, files: [], progressDbRows: 0 };
          const overview = computeUserOverview(user.id);
          const aiConfig = getPublicAiConfig(user.id);
          const openIssuesRow = appDb
            .query(
              user.isAdmin
                ? "SELECT COUNT(*) AS cnt FROM question_issues WHERE status = 'open'"
                : "SELECT COUNT(*) AS cnt FROM question_issues WHERE status = 'open' AND user_id = ?"
            )
            .get(...(user.isAdmin ? [] : [user.id])) as { cnt: number } | null;
          return jsonRes({
            user: { id: user.id, name: user.name, isAdmin: user.isAdmin },
            requireAuth: REQUIRE_AUTH,
            tracks: Object.values(TRACKS),
            counts: getCatalogCounts(),
            preferences: {
              show408Track: user.show408Track,
              examDate: user.examDate,
            },
            ai: {
              configured: aiConfig.configured,
              enabled: aiConfig.enabled,
              source: aiConfig.source,
              model: aiConfig.model,
              visionModel: aiConfig.visionModel,
            },
            openIssueCount: openIssuesRow?.cnt || 0,
            legacy,
            overview,
          });
        }

        const ctx: RouteContext = { req, url, path, method, user };

        // English dictionary & FSRS vocabulary book routes
        if (path.startsWith("/api/english/")) {
          const enRes = await handleEnglishRoutes(req, url, path, method, user.id, {
            jsonRes,
            errRes,
            readJson,
          });
          if (enRes) return enRes;
        }

        const handlers = [
          handleAdminRoutes,
          handleAiRoutes,
          handleQualityRoutes,
          handleTrackRoutes,
          handlePracticeRoutes,
          handlePaperRoutes,
          handleMiscRoutes,
        ];
        for (const handler of handlers) {
          const res = await handler(ctx);
          if (res) return res;
        }

        return errRes("接口不存在", 404);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[API ERROR] ${method} ${path}:`, msg);
        return errRes(msg, 500);
      }
    }

    // 4) Serve built SPA in production
    if (existsSync(WEB_DIST)) {
      if (path !== "/") {
        const asset = serveSafeFile(
          WEB_DIST,
          path.slice(1),
          path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache"
        );
        if (asset) return asset;
      }
      const indexHtml = join(WEB_DIST, "index.html");
      if (existsSync(indexHtml)) {
        return new Response(Bun.file(indexHtml), {
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" },
        });
      }
    }

    return new Response(
      "青灯题库 (Qingdeng Wiki) API is running. Start frontend via `bun run dev:web` or build with `bun run build`.",
      {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      }
    );
  },
});

// One-time idempotent KP taxonomy alignment migration (rebuilds knowledge_mastery after KP fixes)
(function runKpTaxonomyMigration() {
  const MIGRATION_KEY = "kp_taxonomy_migration_v2";
  const done = appDb.query("SELECT value FROM app_meta WHERE key = ?").get(MIGRATION_KEY) as { value: string } | null;
  if (done) return;
  try {
    const tStart = Date.now();
    const userTrackPairs = appDb
      .query(
        `SELECT DISTINCT user_id, track FROM question_state
         UNION
         SELECT DISTINCT user_id, track FROM attempt_events`
      )
      .all() as Array<{ user_id: number; track: string }>;
    let rebuilt = 0;
    for (const row of userTrackPairs) {
      if (!isTrackId(row.track)) continue;
      rebuildTrackKnowledgeMastery(row.user_id, row.track);
      rebuilt++;
    }
    appDb
      .query("INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)")
      .run(MIGRATION_KEY, JSON.stringify({ rebuilt, ms: Date.now() - tStart }), Date.now());
    console.log(`[migration] ${MIGRATION_KEY}: rebuilt ${rebuilt} user-track mastery profiles in ${Date.now() - tStart}ms`);
  } catch (err) {
    console.warn(`[migration] ${MIGRATION_KEY} failed:`, err);
  }
})();

console.log(
  `[qingdeng-v2] Server running at http://${HOST}:${server.port} (mounting data from ${QINGDENG_STATIC.replace(/\/static$/, "")})`
);
