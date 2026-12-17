/**
 * Zero-dependency OpenAI-compatible AI engine (Bun native fetch + SSE streaming).
 *
 * Strictly BYOK / optional: never mutates the curated question bank automatically.
 * Supports:
 *   1. Question Tutor (SSE streaming, hint-only / explain / follow-up chat)
 *   2. Handwritten Scratchpad Vision Grading (step-by-step red-pen review -> ink_snapshots)
 *   3. Question Quality Audit (checks stem/options/answer/analysis & drafts curated JSON patch)
 */
import { ENV_AI_API_KEY, ENV_AI_BASE_URL, ENV_AI_MODEL, ENV_AI_VISION_MODEL } from "./config";
import { appDb } from "./db";
import type { QuestionDetail } from "./catalog";

export interface ResolvedAiConfig {
  configured: boolean;
  enabled: boolean;
  source: "user" | "env" | "none";
  baseUrl: string;
  apiKey: string;
  model: string;
  visionModel: string;
}

export interface PublicAiConfig {
  configured: boolean;
  enabled: boolean;
  source: "user" | "env" | "none";
  baseUrl: string;
  model: string;
  visionModel: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  hasEnvFallback: boolean;
}

function maskKey(key: string): string {
  const k = key.trim();
  if (!k) return "";
  if (k.length <= 8) return "••••";
  return `${k.slice(0, 4)}••••${k.slice(-4)}`;
}

export function normalizeCompletionsUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (!clean) return "";
  if (/\/chat\/completions$/i.test(clean)) return clean;
  if (/\/(v\d+(?:beta)?|openai|compatible-mode\/v1)$/i.test(clean)) {
    return `${clean}/chat/completions`;
  }
  return `${clean}/v1/chat/completions`;
}

export function resolveAiConfig(userId: number): ResolvedAiConfig {
  const row = appDb
    .query(
      "SELECT enabled, base_url, api_key, model, vision_model FROM user_ai_config WHERE user_id = ?"
    )
    .get(userId) as {
    enabled: number;
    base_url: string;
    api_key: string;
    model: string;
    vision_model: string;
  } | null;

  const hasEnv = Boolean(ENV_AI_BASE_URL && ENV_AI_API_KEY && ENV_AI_MODEL);

  if (row) {
    const enabled = row.enabled === 1;
    const baseUrl = row.base_url.trim() || ENV_AI_BASE_URL;
    const apiKey = row.api_key.trim() || ENV_AI_API_KEY;
    const model = row.model.trim() || ENV_AI_MODEL;
    const visionModel = row.vision_model.trim() || ENV_AI_VISION_MODEL || model;
    const hasCustom = Boolean(row.base_url.trim() || row.api_key.trim() || row.model.trim());
    const configured = Boolean(enabled && baseUrl && apiKey && model);
    return {
      configured,
      enabled,
      source: hasCustom ? "user" : hasEnv ? "env" : "none",
      baseUrl,
      apiKey,
      model,
      visionModel,
    };
  }

  if (hasEnv) {
    return {
      configured: true,
      enabled: true,
      source: "env",
      baseUrl: ENV_AI_BASE_URL,
      apiKey: ENV_AI_API_KEY,
      model: ENV_AI_MODEL,
      visionModel: ENV_AI_VISION_MODEL || ENV_AI_MODEL,
    };
  }

  return {
    configured: false,
    enabled: false,
    source: "none",
    baseUrl: "",
    apiKey: "",
    model: "",
    visionModel: "",
  };
}

export function getPublicAiConfig(userId: number): PublicAiConfig {
  const row = appDb
    .query(
      "SELECT enabled, base_url, api_key, model, vision_model FROM user_ai_config WHERE user_id = ?"
    )
    .get(userId) as {
    enabled: number;
    base_url: string;
    api_key: string;
    model: string;
    vision_model: string;
  } | null;
  const resolved = resolveAiConfig(userId);
  const hasEnvFallback = Boolean(ENV_AI_BASE_URL && ENV_AI_API_KEY && ENV_AI_MODEL);
  return {
    configured: resolved.configured,
    enabled: resolved.enabled,
    source: resolved.source,
    baseUrl: row?.base_url || (resolved.source === "env" ? ENV_AI_BASE_URL : ""),
    model: row?.model || (resolved.source === "env" ? ENV_AI_MODEL : ""),
    visionModel: row?.vision_model || (resolved.source === "env" ? ENV_AI_VISION_MODEL : ""),
    hasApiKey: Boolean(resolved.apiKey),
    apiKeyMasked: row?.api_key ? maskKey(row.api_key) : resolved.source === "env" ? "环境变量已配置" : "",
    hasEnvFallback,
  };
}

export function saveUserAiConfig(
  userId: number,
  payload: {
    enabled?: boolean;
    baseUrl?: string;
    apiKey?: string;
    clearApiKey?: boolean;
    model?: string;
    visionModel?: string;
  }
): PublicAiConfig {
  const prev = appDb
    .query(
      "SELECT enabled, base_url, api_key, model, vision_model FROM user_ai_config WHERE user_id = ?"
    )
    .get(userId) as {
    enabled: number;
    base_url: string;
    api_key: string;
    model: string;
    vision_model: string;
  } | null;

  const enabled = typeof payload.enabled === "boolean" ? (payload.enabled ? 1 : 0) : prev?.enabled ?? 0;
  const baseUrl = typeof payload.baseUrl === "string" ? payload.baseUrl.trim().slice(0, 300) : prev?.base_url ?? "";
  let apiKey = prev?.api_key ?? "";
  if (payload.clearApiKey) {
    apiKey = "";
  } else if (typeof payload.apiKey === "string" && payload.apiKey.trim() && !payload.apiKey.includes("••••")) {
    apiKey = payload.apiKey.trim().slice(0, 300);
  }
  const model = typeof payload.model === "string" ? payload.model.trim().slice(0, 120) : prev?.model ?? "";
  const visionModel =
    typeof payload.visionModel === "string" ? payload.visionModel.trim().slice(0, 120) : prev?.vision_model ?? "";

  appDb
    .query(
      `INSERT INTO user_ai_config (user_id, enabled, base_url, api_key, model, vision_model, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         enabled = excluded.enabled,
         base_url = excluded.base_url,
         api_key = excluded.api_key,
         model = excluded.model,
         vision_model = excluded.vision_model,
         updated_at = excluded.updated_at`
    )
    .run(userId, enabled, baseUrl, apiKey, model, visionModel, Date.now());

  return getPublicAiConfig(userId);
}

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ChatContentPart[];
}

export async function callChatCompletion(
  cfg: ResolvedAiConfig,
  messages: ChatMessage[],
  opts?: { model?: string; temperature?: number; maxTokens?: number; signal?: AbortSignal }
): Promise<{ text: string; model: string }> {
  const endpoint = normalizeCompletionsUrl(cfg.baseUrl);
  if (!endpoint || !cfg.apiKey) throw new Error("AI 接口未配置完整");
  const model = opts?.model || cfg.model;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: opts?.temperature ?? 0.3,
      max_tokens: opts?.maxTokens ?? 1800,
      stream: false,
    }),
    signal: opts?.signal,
  });

  const rawText = await res.text();
  if (!res.ok) {
    let errMsg = `模型接口返回 ${res.status}`;
    try {
      const parsed = JSON.parse(rawText);
      errMsg = parsed?.error?.message || parsed?.message || errMsg;
    } catch {}
    throw new Error(errMsg);
  }

  let data: any;
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error("模型返回了非 JSON 响应");
  }
  const content = data?.choices?.[0]?.message?.content;
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("")
        : "";
  return { text: text.trim(), model: String(data?.model || model) };
}

export async function streamChatCompletionSse(
  cfg: ResolvedAiConfig,
  messages: ChatMessage[],
  opts?: { model?: string; temperature?: number; maxTokens?: number; signal?: AbortSignal }
): Promise<Response> {
  const endpoint = normalizeCompletionsUrl(cfg.baseUrl);
  if (!endpoint || !cfg.apiKey) {
    throw new Error("AI 接口未配置完整");
  }
  const model = opts?.model || cfg.model;

  const upstream = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${cfg.apiKey}`,
      accept: "text/event-stream",
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: opts?.temperature ?? 0.35,
      max_tokens: opts?.maxTokens ?? 2200,
      stream: true,
    }),
    signal: opts?.signal,
  });

  if (!upstream.ok || !upstream.body) {
    const raw = await upstream.text().catch(() => "");
    let errMsg = `模型接口返回 ${upstream.status}`;
    try {
      const parsed = JSON.parse(raw);
      errMsg = parsed?.error?.message || parsed?.message || errMsg;
    } catch {}
    throw new Error(errMsg);
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const reader = upstream.body.getReader();

  const stream = new ReadableStream({
    async start(controller) {
      let buffer = "";
      const sendEvent = (obj: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      };
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || "";
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || !line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (payload === "[DONE]") {
              sendEvent({ done: true });
              controller.close();
              return;
            }
            try {
              const json = JSON.parse(payload);
              const delta = json?.choices?.[0]?.delta;
              if (typeof delta?.reasoning_content === "string" && delta.reasoning_content) {
                sendEvent({ reasoning: delta.reasoning_content });
              }
              if (typeof delta?.content === "string" && delta.content) {
                sendEvent({ delta: delta.content });
              }
            } catch {
              // Ignore partial / non-JSON comment frames
            }
          }
        }
        sendEvent({ done: true });
        controller.close();
      } catch (err) {
        const msg = err instanceof Error ? err.message : "流式输出中断";
        sendEvent({ error: msg });
        controller.close();
      } finally {
        try {
          reader.releaseLock();
        } catch {}
      }
    },
    cancel() {
      reader.cancel().catch(() => {});
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    },
  });
}

export function extractJsonObject<T = Record<string, unknown>>(raw: string): T | null {
  const stripped = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  try {
    return JSON.parse(stripped) as T;
  } catch {}

  const first = stripped.indexOf("{");
  const last = stripped.lastIndexOf("}");
  if (first >= 0 && last > first) {
    try {
      return JSON.parse(stripped.slice(first, last + 1)) as T;
    } catch {}
  }
  return null;
}

export function stripHtmlForPrompt(text: string | null | undefined, maxLen = 2800): string {
  if (!text) return "";
  return text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim()
    .slice(0, maxLen);
}

export function buildQuestionContextText(
  q: QuestionDetail,
  opts?: { includeAnswer?: boolean; blindMode?: boolean; handbookTexts?: string[] }
): string {
  const lines: string[] = [];
  if (!opts?.blindMode) {
    const meta = [q.subjectName, q.chapterName, q.kpName, q.year ? `${q.year}年` : "", q.typeLabel]
      .filter(Boolean)
      .join(" · ");
    if (meta) lines.push(`【题目元信息】${meta}`);
  } else {
    lines.push(`【题型】${q.typeLabel || q.kind}`);
  }
  if (q.passage) {
    lines.push(`【阅读原文】\n${stripHtmlForPrompt(q.passage, 2200)}`);
  }
  lines.push(`【题干】\n${stripHtmlForPrompt(q.stem, 2400)}`);
  if (q.options && Object.keys(q.options).length > 0) {
    lines.push(
      "【选项】\n" +
        Object.entries(q.options)
          .map(([k, v]) => `${k}. ${stripHtmlForPrompt(v, 400)}`)
          .join("\n")
    );
  }
  if (opts?.includeAnswer !== false) {
    if (q.answer) lines.push(`【参考答案】\n${stripHtmlForPrompt(q.answer, 1200)}`);
    if (q.analysis) lines.push(`【参考解析】\n${stripHtmlForPrompt(q.analysis, 2600)}`);
  }
  if (opts?.handbookTexts?.length) {
    lines.push(`【关联知识手册】\n${opts.handbookTexts.join("\n\n").slice(0, 1600)}`);
  }
  return lines.join("\n\n");
}
