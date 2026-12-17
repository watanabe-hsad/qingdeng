import { resolve, join } from "path";
import { existsSync } from "fs";

export const APP_ROOT = resolve(import.meta.dir, "..");
export const DATA_DIR = resolve(APP_ROOT, process.env.DATA_DIR || "data");
export const WEB_DIST = resolve(APP_ROOT, "web", "dist");

function resolveQingdengRoot(): string {
  const candidates = [
    process.env.QINGDENG_ROOT ? resolve(APP_ROOT, process.env.QINGDENG_ROOT) : "",
    join(APP_ROOT, "bank"),
    resolve(APP_ROOT, "..", "qingdeng"),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (existsSync(join(dir, "data"))) return dir;
  }
  return candidates[0] || resolve(APP_ROOT, "..", "qingdeng");
}

export const QINGDENG_ROOT = resolveQingdengRoot();
export const QINGDENG_DATA = join(QINGDENG_ROOT, "data");
export const QINGDENG_STATIC = join(QINGDENG_ROOT, "static");
export const QINGDENG_MATH_DATA = (() => {
  if (process.env.MATH_DATA) return resolve(APP_ROOT, process.env.MATH_DATA);
  const local = join(QINGDENG_ROOT, "math-data");
  if (existsSync(local)) return local;
  const sibling = resolve(APP_ROOT, "..", "daguan-math", "data");
  if (existsSync(sibling)) return sibling;
  return local;
})();

export const HOST = process.env.HOST || "127.0.0.1";
export const PORT = Number(process.env.PORT || 4090);
export const REQUIRE_AUTH = String(process.env.REQUIRE_AUTH || "false").toLowerCase() === "true";
export const ADMIN_USER = (process.env.ADMIN_USER || "admin").trim().slice(0, 32) || "admin";
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";

// Optional global OpenAI-compatible AI defaults (can be overridden per user in Settings)
export const ENV_AI_BASE_URL = (process.env.AI_BASE_URL || "").trim();
export const ENV_AI_API_KEY = (process.env.AI_API_KEY || "").trim();
export const ENV_AI_MODEL = (process.env.AI_MODEL || "").trim();
export const ENV_AI_VISION_MODEL = (process.env.AI_VISION_MODEL || "").trim();
export type TrackId = "953" | "math" | "en" | "pol" | "cs";

export interface TrackConfig {
  id: TrackId;
  name: string;
  shortName: string;
  subtitle: string;
  accent: string;
  primary: boolean;
}

export const TRACKS: Record<TrackId, TrackConfig> = {
  "953": {
    id: "953",
    name: "西电 953",
    shortName: "953",
    subtitle: "数据结构 · 计算机网络 · 密码学",
    accent: "#18181b",
    primary: true,
  },
  math: {
    id: "math",
    name: "数学一",
    shortName: "数学一",
    subtitle: "高数 · 线代 · 概率论与真题卷",
    accent: "#18181b",
    primary: true,
  },
  en: {
    id: "en",
    name: "英语一",
    shortName: "英语一",
    subtitle: "真题精读 · 完形 · 翻译 · 写作",
    accent: "#18181b",
    primary: true,
  },
  pol: {
    id: "pol",
    name: "考研政治",
    shortName: "政治",
    subtitle: "马原 · 史纲 · 毛中特 · 新思想 · 思法",
    accent: "#18181b",
    primary: true,
  },
  cs: {
    id: "cs",
    name: "计算机 408",
    shortName: "408",
    subtitle: "数据结构 · 计组 · 操作系统 · 计网",
    accent: "#52525b",
    primary: false,
  },
};

export const VALID_TRACKS = Object.keys(TRACKS) as TrackId[];
export const PRIMARY_TRACKS = VALID_TRACKS.filter((id) => TRACKS[id].primary);

export function isTrackId(v: string): v is TrackId {
  return VALID_TRACKS.includes(v as TrackId);
}
