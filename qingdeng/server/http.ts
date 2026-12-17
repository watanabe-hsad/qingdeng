import { existsSync, statSync } from "fs";
import { resolve, sep } from "path";
import { REQUIRE_AUTH } from "./config";
import { appDb } from "./db";

export interface User {
  id: number;
  name: string;
  isAdmin: boolean;
  show408Track: boolean;
  examDate: string;
}

export interface RouteContext {
  req: Request;
  url: URL;
  path: string;
  method: string;
  user: User;
}

export function getCookie(req: Request, name: string): string | null {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export function isSecureRequest(req: Request, url: URL): boolean {
  const fwd = (req.headers.get("x-forwarded-proto") || "").split(",")[0].trim().toLowerCase();
  return fwd === "https" || url.protocol === "https:";
}

export function getClientIp(req: Request): string {
  const cf = req.headers.get("cf-connecting-ip");
  if (cf) return cf.trim();
  const realIp = req.headers.get("x-real-ip");
  if (realIp) return realIp.trim();
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return "local";
}

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 10;
const loginFails = new Map<string, number[]>();

export function tooManyLoginFails(key: string): boolean {
  const now = Date.now();
  const recent = (loginFails.get(key) || []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  if (recent.length === 0) loginFails.delete(key);
  else loginFails.set(key, recent);
  return recent.length >= LOGIN_MAX_FAILS;
}

export function noteLoginFail(key: string) {
  const now = Date.now();
  const recent = (loginFails.get(key) || []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  recent.push(now);
  loginFails.set(key, recent);
  if (loginFails.size > 2000) {
    for (const [k, arr] of loginFails.entries()) {
      if (arr.every((ts) => now - ts >= LOGIN_WINDOW_MS)) loginFails.delete(k);
    }
  }
}

export function clearLoginFail(key: string) {
  loginFails.delete(key);
}

export function getDefaultLocalUser(): User {
  const r = appDb
    .query("SELECT id, name, is_admin, show_408_track, exam_date FROM users ORDER BY id LIMIT 1")
    .get() as {
    id: number;
    name: string;
    is_admin: number;
    show_408_track: number;
    exam_date: string;
  };
  return {
    id: r.id,
    name: r.name,
    isAdmin: r.is_admin === 1,
    show408Track: r.show_408_track === 1,
    examDate: String(r.exam_date || ""),
  };
}

export function getRequestUser(req: Request): User | null {
  const token = getCookie(req, "qd2_session");
  if (token) {
    const row = appDb
      .query(
        `SELECT u.id, u.name, u.is_admin, u.show_408_track, u.exam_date, s.expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token = ?`
      )
      .get(token) as {
      id: number;
      name: string;
      is_admin: number;
      show_408_track: number;
      exam_date: string;
      expires_at: number;
    } | null;
    if (row && row.expires_at > Date.now()) {
      return {
        id: row.id,
        name: row.name,
        isAdmin: row.is_admin === 1,
        show408Track: row.show_408_track === 1,
        examDate: String(row.exam_date || ""),
      };
    }
  }
  if (!REQUIRE_AUTH) return getDefaultLocalUser();
  return null;
}

export function jsonRes(data: unknown, status = 200, extraHeaders?: Record<string, string>) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

export function errRes(message: string, status = 400) {
  return jsonRes({ error: message }, status);
}

export async function readJson<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    return {} as T;
  }
}

export function serveSafeFile(
  baseDir: string,
  relPath: string,
  cacheControl = "public, max-age=86400"
): Response | null {
  const cleanRel = decodeURIComponent(relPath).replace(/^\/+/, "");
  if (!cleanRel || cleanRel.includes("\0") || cleanRel.split("/").includes("..")) return null;
  const full = resolve(baseDir, cleanRel);
  if (full !== baseDir && !full.startsWith(baseDir + sep)) return null;
  if (!existsSync(full)) return null;
  try {
    if (!statSync(full).isFile()) return null;
  } catch {
    return null;
  }
  return new Response(Bun.file(full), {
    headers: { "cache-control": cacheControl },
  });
}
