import { isTrackId, type TrackId } from "../config";
import { appDb } from "../db";
import {
  CATALOG,
  detectQuestionDefects,
  findRelevantHandbookEntries,
  getEffectiveQuestionDetail,
} from "../catalog";
import {
  buildQuestionContextText,
  callChatCompletion,
  extractJsonObject,
  getPublicAiConfig,
  resolveAiConfig,
  saveUserAiConfig,
  streamChatCompletionSse,
  type ChatMessage,
} from "../ai";
import { errRes, jsonRes, readJson, type RouteContext } from "../http";

export async function handleAiRoutes(ctx: RouteContext): Promise<Response | null> {
  const { req, path, method, user } = ctx;

  // Read AI config (masked)
  if (path === "/api/ai/config" && method === "GET") {
    return jsonRes(getPublicAiConfig(user.id));
  }

  // Save per-user AI config
  if (path === "/api/ai/config" && method === "PUT") {
    const body = await readJson<{
      enabled?: boolean;
      baseUrl?: string;
      apiKey?: string;
      clearApiKey?: boolean;
      model?: string;
      visionModel?: string;
    }>(req);
    const updated = saveUserAiConfig(user.id, body);
    return jsonRes({ ok: true, config: updated });
  }

  // Connectivity test (can test unsaved draft values or saved config)
  if (path === "/api/ai/test" && method === "POST") {
    const body = await readJson<{
      baseUrl?: string;
      apiKey?: string;
      model?: string;
    }>(req);
    const saved = resolveAiConfig(user.id);
    const testCfg = {
      ...saved,
      baseUrl: (body.baseUrl || "").trim() || saved.baseUrl,
      apiKey:
        body.apiKey && !body.apiKey.includes("••••") ? body.apiKey.trim() : saved.apiKey,
      model: (body.model || "").trim() || saved.model,
      enabled: true,
      configured: true,
    };
    if (!testCfg.baseUrl || !testCfg.apiKey || !testCfg.model) {
      return errRes("请先填写 Base URL、API Key 与模型名称", 400);
    }
    const t0 = Date.now();
    try {
      const res = await callChatCompletion(
        testCfg,
        [{ role: "user", content: "请仅回复：OK" }],
        { maxTokens: 16, temperature: 0, signal: req.signal }
      );
      return jsonRes({
        ok: true,
        latencyMs: Date.now() - t0,
        model: res.model,
        reply: res.text.slice(0, 60),
      });
    } catch (err) {
      return errRes(err instanceof Error ? err.message : "连通性测试失败", 502);
    }
  }

  // Streaming AI Tutor for a specific question
  if (path === "/api/ai/tutor" && method === "POST") {
    const cfg = resolveAiConfig(user.id);
    if (!cfg.configured) {
      return errRes("尚未启用或配置 AI 模型，请先在「设置 → AI 助教」中完成配置", 400);
    }
    const body = await readJson<{
      track?: string;
      questionId?: string;
      mode?: "hint" | "explain" | "chat";
      messages?: Array<{ role: "user" | "assistant"; content: string }>;
      userAnswer?: string;
      blindMode?: boolean;
      includeHandbook?: boolean;
    }>(req);
    const track = body.track || "";
    const questionId = String(body.questionId || "");
    if (!isTrackId(track)) return errRes("无效学科", 400);
    const q = getEffectiveQuestionDetail(track, questionId);
    if (!q) return errRes("未找到该题目", 404);

    const mode = body.mode || "chat";
    let handbookTexts: string[] = [];
    if (body.includeHandbook !== false) {
      const matches = findRelevantHandbookEntries(
        track,
        {
          subjectCode: q.subjectCode,
          subjectName: q.subjectName,
          chapterName: q.chapterName,
          kpName: q.kpName,
          typeLabel: q.typeLabel,
          stem: q.stem,
        },
        2
      );
      handbookTexts = matches.map((m) => `《${m.book}·${m.chapter}》${m.title}\n${m.body}`);
    }

    const qContext = buildQuestionContextText(q, {
      includeAnswer: true,
      blindMode: Boolean(body.blindMode),
      handbookTexts,
    });

    const systemPrompt =
      mode === "hint"
        ? `你是严谨、克制的考研学科辅导老师（覆盖数学一、西电953密码学/数据结构/计网、英语一、考研政治、408）。
核心原则：
1. 当前处于「渐进式提示模式」：**严禁直接泄露最终选项或最终数值答案**。
2. 仅点出审题切入点、应联想的核心定理/公式/性质，以及第一步该如何变形或转化，帮助学生自己算出来。
3. 所有数学公式使用标准 LaTeX（行内用 $...$，独立公式用 $$...$$）。
4. 语言精炼、分条清晰、绝不编造与参考解答矛盾的结论。

以下是本题上下文（参考答案仅供你内部校对，切勿泄露）：
${qContext}`
        : `你是严谨、克制的考研学科辅导老师（覆盖数学一、西电953密码学/数据结构/计网、英语一、考研政治、408）。
核心原则：
1. 严格忠实于题目条件与严谨推导；如发现题库原有参考解析存在笔误或跳步，可以温和、明确地指出并给出严谨论证。
2. 针对学生的追问直击核心，重点讲清「为什么想到这一步」「易错边界条件」「同类考法对比」。
3. 所有数学公式使用标准 LaTeX（行内用 $...$，独立公式用 $$...$$）。
4. 回答简洁有层次，避免空话套话。

以下是本题上下文：
${qContext}`;

    const history = Array.isArray(body.messages)
      ? body.messages
          .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
          .slice(-12)
          .map((m) => ({ role: m.role, content: m.content.slice(0, 3000) }))
      : [];

    if (history.length === 0) {
      const userAnsNote = body.userAnswer?.trim() ? `\n我目前的作答/想法：${body.userAnswer.trim()}` : "";
      if (mode === "hint") {
        history.push({
          role: "user",
          content: `请给我一个渐进式的解题切入提示（不要直接告诉我答案）。${userAnsNote}`,
        });
      } else {
        history.push({
          role: "user",
          content: `请帮我拆解这道题的核心思路、关键推导步骤和容易踩坑的边界条件。${userAnsNote}`,
        });
      }
    }

    const messages: ChatMessage[] = [{ role: "system", content: systemPrompt }, ...history];

    try {
      return await streamChatCompletionSse(cfg, messages, {
        temperature: mode === "hint" ? 0.3 : 0.35,
        signal: req.signal,
      });
    } catch (err) {
      return errRes(err instanceof Error ? err.message : "AI 助教调用失败", 502);
    }
  }

  // Handwritten Scratchpad Vision Grading (Red-pen step review -> saves into ink_snapshots)
  if (path === "/api/ai/grade-ink" && method === "POST") {
    const cfg = resolveAiConfig(user.id);
    if (!cfg.configured) {
      return errRes("尚未启用或配置 AI 模型，请先在「设置 → AI 助教」中完成配置", 400);
    }
    const body = await readJson<{
      track?: string;
      questionId?: string;
      imageDataUrl?: string;
      strokes?: unknown[];
      stemStrokes?: unknown[];
      paperStyle?: string;
      canvasHeight?: number;
      stageLabel?: string;
    }>(req);
    const track = body.track || "";
    const questionId = String(body.questionId || "");
    const imageDataUrl = String(body.imageDataUrl || "");
    if (!isTrackId(track) || !questionId) return errRes("参数无效", 400);
    if (!imageDataUrl.startsWith("data:image/")) {
      return errRes("画布为空或图像格式无效，请先在演草纸上写下演算步骤", 400);
    }
    const q = getEffectiveQuestionDetail(track, questionId);
    if (!q) return errRes("未找到该题目", 404);

    const qContext = buildQuestionContextText(q, { includeAnswer: true });
    const systemPrompt = `你是资深考研阅卷老师。你将看到一道题目、参考答案解析，以及学生在演草纸上的手写演算图片。
请仔细辨认手写步骤（如果字迹局部模糊请明确说明，不要臆测），按考研阅卷标准进行「红笔查步」批改，并严格输出一个合法 JSON 对象（不要输出额外说明文字），结构如下：
{
  "verdict": "correct" | "partial" | "wrong",
  "score": 0到100的整数,
  "thinkingBottleneck": "一句话概括核心思维卡点或失分点（完全正确则写空字符串）",
  "stepAnnotations": [
    { "step": "步骤简述", "status": "ok" | "warn" | "error", "comment": "红笔批注（含扣分原因或改进建议）" }
  ],
  "feedbackMd": "Markdown + LaTeX 详细批改意见（先肯定正确步骤，再按点指出缺失/错漏步骤与修正公式，控制在 350 字以内）"
}`;

    const messages: ChatMessage[] = [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: [
          { type: "text", text: `${qContext}\n\n请批改下方手写演算图片：` },
          { type: "image_url", image_url: { url: imageDataUrl.slice(0, 2_500_000) } },
        ],
      },
    ];

    try {
      const modelUsed = cfg.visionModel || cfg.model;
      const res = await callChatCompletion(cfg, messages, {
        model: modelUsed,
        temperature: 0.2,
        maxTokens: 1600,
        signal: req.signal,
      });

      const parsed = extractJsonObject<{
        verdict?: string;
        score?: number;
        thinkingBottleneck?: string;
        stepAnnotations?: Array<{ step: string; status: string; comment: string }>;
        feedbackMd?: string;
      }>(res.text);

      const verdict =
        parsed?.verdict === "correct" || parsed?.verdict === "partial" || parsed?.verdict === "wrong"
          ? parsed.verdict
          : "partial";
      const score =
        typeof parsed?.score === "number" && Number.isFinite(parsed.score)
          ? Math.max(0, Math.min(100, Math.round(parsed.score)))
          : verdict === "correct"
            ? 95
            : verdict === "partial"
              ? 60
              : 20;
      const thinkingBottleneck = String(parsed?.thinkingBottleneck || "").trim().slice(0, 240);
      const stepAnnotations = Array.isArray(parsed?.stepAnnotations)
        ? parsed!.stepAnnotations
            .filter((s) => s && typeof s.step === "string")
            .slice(0, 10)
            .map((s) => ({
              step: String(s.step).slice(0, 120),
              status: s.status === "ok" || s.status === "warn" || s.status === "error" ? s.status : "warn",
              comment: String(s.comment || "").slice(0, 300),
            }))
        : [];
      let feedbackMd = String(parsed?.feedbackMd || "").trim();
      if (!feedbackMd) {
        feedbackMd = res.text.slice(0, 2000);
      }
      if (stepAnnotations.length > 0 && !feedbackMd.includes("逐步骤批注")) {
        const stepLines = stepAnnotations
          .map((s) => {
            const mark = s.status === "ok" ? "✓" : s.status === "error" ? "✗" : "!";
            return `- **[${mark}] ${s.step}**：${s.comment}`;
          })
          .join("\n");
        feedbackMd = `**逐步骤批注**\n${stepLines}\n\n${feedbackMd}`;
      }

      // Persist graded snapshot in ink_snapshots
      const strokesJson = JSON.stringify(Array.isArray(body.strokes) ? body.strokes : []);
      const stemJson = JSON.stringify(Array.isArray(body.stemStrokes) ? body.stemStrokes : []);
      const safeImg = imageDataUrl.slice(0, 2_000_000);
      const hashSeed = `${strokesJson.length}:${strokesJson.slice(-64)}:${safeImg.length}`;
      const now = Date.now();
      const qSum = CATALOG[track]?.byId.get(questionId);
      const isCorrectInt = verdict === "correct" ? 1 : verdict === "wrong" ? 0 : null;

      const ins = appDb
        .query(
          `INSERT INTO ink_snapshots
           (user_id, track, question_id, kp_id, kp_name, stage_label, strokes_json, stem_strokes_json, image_data_url,
            paper_style, canvas_height, stroke_hash, is_correct, error_type, ai_verdict, ai_score, thinking_bottleneck,
            ai_feedback_md, user_reflection, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, '', ?)`
        )
        .run(
          user.id,
          track,
          questionId,
          qSum?.kpId || q.kpId || "",
          qSum?.kpName || q.kpName || "",
          String(body.stageLabel || "AI 红笔批改"),
          strokesJson,
          stemJson,
          safeImg,
          String(body.paperStyle || "dot"),
          Math.max(360, Math.min(3200, Number(body.canvasHeight || 520))),
          hashSeed,
          isCorrectInt,
          verdict,
          score,
          thinkingBottleneck,
          feedbackMd,
          now
        );

      return jsonRes({
        ok: true,
        snapshotId: Number(ins.lastInsertRowid),
        model: res.model,
        verdict,
        score,
        thinkingBottleneck,
        stepAnnotations,
        feedbackMd,
        createdAt: now,
      });
    } catch (err) {
      return errRes(err instanceof Error ? err.message : "手写稿 AI 批改失败（请确认所选模型支持视觉输入）", 502);
    }
  }

  // Question Quality AI Audit (checks question/answer/analysis & proposes curated patch without mutating bank)
  if (path === "/api/ai/audit-question" && method === "POST") {
    const cfg = resolveAiConfig(user.id);
    if (!cfg.configured) {
      return errRes("尚未启用或配置 AI 模型，请先在「设置 → AI 助教」中完成配置", 400);
    }
    const body = await readJson<{
      track?: string;
      questionId?: string;
      userNote?: string;
    }>(req);
    const track = body.track || "";
    const questionId = String(body.questionId || "");
    if (!isTrackId(track) || !questionId) return errRes("参数无效", 400);
    const q = getEffectiveQuestionDetail(track, questionId);
    if (!q) return errRes("未找到该题目", 404);

    const autoDefects = detectQuestionDefects(q);
    const qContext = buildQuestionContextText(q, { includeAnswer: true });
    const userNote = String(body.userNote || "").trim();

    const systemPrompt = `你是考研题库质量审核专家。请仔细审核下面这道题目的题干、选项、参考答案、参考解析与 LaTeX/排版质量。
严禁草率改错——只有确凿存在错误（如计算错、选项字母与解析矛盾、题干缺条件、LaTeX 公式破损、错别字或解析过于简略）时才标记 hasIssue=true。
请严格输出一个合法 JSON 对象（不要输出额外说明文字），格式如下：
{
  "hasIssue": true | false,
  "severity": "none" | "minor" | "major",
  "issueType": "none" | "stem" | "answer" | "analysis" | "latex" | "option" | "duplicate",
  "summary": "一句话审核结论",
  "explanation": "详细核验过程与依据（Markdown + LaTeX）",
  "suggestedPatch": {
    "stem": "仅在题干需修改时给出完整修正版，否则省略该键",
    "answer": "仅在答案需修改时给出修正版，否则省略该键",
    "analysis": "仅在解析需修正或大幅补全时给出完整修正版，否则省略该键",
    "hint": "可选：若建议补充解题提示可填写，否则省略"
  }
}
若 hasIssue=false，suggestedPatch 应为 {}。`;

    const userPrompt = [
      qContext,
      autoDefects.length ? `【规则预检提示】${autoDefects.join("；")}` : "",
      userNote ? `【反馈人疑点说明】${userNote}` : "【审核任务】全面检查题干、选项、答案、解析与公式是否存在错误或遗漏。",
    ]
      .filter(Boolean)
      .join("\n\n");

    try {
      const res = await callChatCompletion(
        cfg,
        [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        { temperature: 0.15, maxTokens: 2000, signal: req.signal }
      );
      const parsed = extractJsonObject<{
        hasIssue?: boolean;
        severity?: string;
        issueType?: string;
        summary?: string;
        explanation?: string;
        suggestedPatch?: Record<string, unknown>;
      }>(res.text);

      const cleanPatch: Record<string, string | boolean> = {};
      if (parsed?.suggestedPatch && typeof parsed.suggestedPatch === "object") {
        for (const k of ["stem", "answer", "analysis", "hint"] as const) {
          const val = parsed.suggestedPatch[k];
          if (typeof val === "string" && val.trim()) {
            cleanPatch[k] = val.trim();
          }
        }
        if (parsed.suggestedPatch.hide === true) {
          cleanPatch.hide = true;
        }
      }

      return jsonRes({
        ok: true,
        model: res.model,
        audit: {
          hasIssue: Boolean(parsed?.hasIssue),
          severity:
            parsed?.severity === "major" || parsed?.severity === "minor" || parsed?.severity === "none"
              ? parsed.severity
              : parsed?.hasIssue
                ? "minor"
                : "none",
          issueType: String(parsed?.issueType || (parsed?.hasIssue ? "analysis" : "none")),
          summary: String(parsed?.summary || (parsed?.hasIssue ? "检测到疑似问题" : "未发现明显错误")),
          explanation: String(parsed?.explanation || res.text),
          suggestedPatch: cleanPatch,
        },
      });
    } catch (err) {
      return errRes(err instanceof Error ? err.message : "AI 题目质检失败", 502);
    }
  }

  return null;
}
