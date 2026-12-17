import { Database } from "bun:sqlite";
import { existsSync, readdirSync, readFileSync } from "fs";
import { join, resolve, sep } from "path";
import {
  APP_ROOT,
  QINGDENG_DATA,
  QINGDENG_MATH_DATA,
  QINGDENG_ROOT,
  QINGDENG_STATIC,
  type TrackId,
} from "./config";
import { appDb } from "./db";
import {
  getAllCuratedHandbookBooks,
  getCuratedHandbookBook,
  getCuratedHandbookItem,
  getCuratedHandbookMeta,
  getCuratedQuestionIdSet,
  getCuratedQuestionOverlay,
  getMathKpOverride,
} from "./curated";
import { detectQuestionKind, isAutoGradeableFill, type QuestionKind } from "./grade";

export interface TreeNode {
  id: string;
  name: string;
  count: number;
  children: TreeNode[];
}

export interface QuestionSummary {
  id: string;
  track: TrackId;
  questionIndex: number | null;
  sourceType: string;
  sourceName: string;
  subjectCode: string;
  subjectName: string;
  chapterName: string;
  kpId: string;
  kpName: string;
  kpIds: string[];
  stemPreview: string;
  kind: QuestionKind;
  typeLabel: string;
  year: number | null;
  paper: string | null;
  isCore?: boolean;
  passageId?: string | null;
  hasAnswer: boolean;
  gradeable: boolean;
  missingImage?: boolean;
  missingPage?: boolean;
  outOfMath1Syllabus?: boolean;
  verificationStatus?: string | null;
}

export function isInExamScope(
  track: TrackId,
  q: Pick<QuestionSummary, "subjectName" | "outOfMath1Syllabus">,
  examScope: "primary" | "all" = "primary"
): boolean {
  if (examScope === "all") return true;
  if (track === "en" && q.subjectName === "英语二") return false;
  if (track === "math" && q.outOfMath1Syllabus) return false;
  return true;
}

export function isPracticeEligible(
  q: Pick<QuestionSummary, "hasAnswer" | "missingImage" | "missingPage" | "verificationStatus">
): boolean {
  return Boolean(q.hasAnswer) && !q.missingImage && !q.missingPage && q.verificationStatus !== "needs_review";
}

export function expandTreeKpIds(nodes: TreeNode[], targetKpId: string): Set<string> {
  const out = new Set<string>([targetKpId]);
  const addAll = (n: TreeNode) => {
    out.add(n.id);
    for (const c of n.children) addAll(c);
  };
  const walk = (list: TreeNode[]): boolean => {
    for (const n of list) {
      if (n.id === targetKpId) {
        addAll(n);
        return true;
      }
      if (n.children.length > 0 && walk(n.children)) return true;
    }
    return false;
  };
  walk(nodes);
  return out;
}

export interface QuestionDetail extends QuestionSummary {
  stem: string;
  stemIsHtml: boolean;
  options: Record<string, string> | null;
  optionsAreHtml: boolean;
  answer: string | null;
  answerIsHtml: boolean;
  analysis: string | null;
  analysisIsHtml: boolean;
  images: string[];
  passage?: string | null;
  passageZh?: string | null;
  sents?: Array<{ en: string; zh: string; lines?: Array<{ en: string; zh: string }> }> | null;
  stemZh?: string | null;
  optZh?: Record<string, string> | null;
  missingImage?: boolean;
  missingPage?: boolean;
  verificationStatus?: string | null;
  hint?: string | null;
  isRefined?: boolean;
  refineStatus?: string | null;
  refineNotes?: string | null;
}

export interface PaperSection {
  title: string;
  questionIds: string[];
}

export interface PaperSummary {
  id: string;
  track: TrackId;
  title: string;
  year: number | null;
  category: string;
  durationMin: number;
  questionCount: number;
  questionIds: string[];
  sections?: PaperSection[];
  note?: string;
  isReview?: boolean;
}

export interface HandbookItem {
  t: string;
  f: string;
  n?: string;
}

export interface HandbookChapter {
  id: string;
  t: string;
  items: HandbookItem[];
}

export interface HandbookBook {
  id: string;
  name: string;
  blurb?: string;
  chapters: HandbookChapter[];
}

// ---------------------------------------------------------------------------
// Text / HTML helpers
// ---------------------------------------------------------------------------

function asText(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) {
    const parts = v.map(asText).filter(Boolean) as string[];
    return parts.length ? parts.join("；") : null;
  }
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return asText(o.content_md ?? o.content ?? o.text ?? o.answer ?? o.md ?? o.html ?? o.value);
  }
  return String(v);
}

function stripToPlain(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/<annotation[^>]*encoding="application\/x-tex"[^>]*>([\s\S]*?)<\/annotation>/gi, " $$ $1 $$ ")
    .replace(/<span[^>]*class="katex-html"[^>]*>[\s\S]*?<\/span>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function texToPreviewSnippet(tex: string): string {
  const s = tex
    .replace(/\\underline\s*\{\\hspace\s*\{[^}]*\}\}/g, "___")
    .replace(/\\hspace\s*\{[^}]*\}/g, " ")
    .replace(/\\(?:displaystyle|limits|left|right|big|Big|bigg|Bigg|,|;|!|:|quad|qquad)/g, " ")
    .replace(/\\(?:mathrm|text|mathbf|boldsymbol|operatorname|mathbb|mathcal)\s*\{([^{}]*)\}/g, "$1")
    .replace(/\\(?:d|t)?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, "($1)/($2)")
    .replace(/\\sqrt\s*\{([^{}]+)\}/g, "√($1)")
    .replace(/\\(sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|ln|log|exp|lim|max|min|det|rank|tr)\b/g, "$1")
    .replace(/\\(?:to|rightarrow)/g, "→")
    .replace(/\\infty\b/g, "∞")
    .replace(/\\le(?:q)?\b/g, "≤")
    .replace(/\\ge(?:q)?\b/g, "≥")
    .replace(/\\ne(?:q)?\b/g, "≠")
    .replace(/\\in\b/g, "∈")
    .replace(/\\subset(?:eq)?\b/g, "⊂")
    .replace(/\\(?:cdots|ldots|dots)\b/g, "…")
    .replace(/\\pm\b/g, "±")
    .replace(/\\times\b/g, "×")
    .replace(/\\cdot\b/g, "·")
    .replace(/\\iiint\b/g, "∭")
    .replace(/\\iint\b/g, "∬")
    .replace(/\\oint\b/g, "∮")
    .replace(/\\int\b/g, "∫")
    .replace(/\\sum\b/g, "∑")
    .replace(/\\prod\b/g, "∏")
    .replace(/\\partial\b/g, "∂")
    .replace(/\\pi\b/g, "π")
    .replace(/\\alpha\b/g, "α")
    .replace(/\\beta\b/g, "β")
    .replace(/\\gamma\b/g, "γ")
    .replace(/\\delta\b/g, "δ")
    .replace(/\\theta\b/g, "θ")
    .replace(/\\lambda\b/g, "λ")
    .replace(/\\mu\b/g, "μ")
    .replace(/\\sigma\b/g, "σ")
    .replace(/\\xi\b/g, "ξ")
    .replace(/\\begin\{[^}]+\}|\\end\{[^}]+\}/g, " ")
    .replace(/\\\\/g, ", ")
    .replace(/\\[a-zA-Z]+/g, " ")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "⟨式⟩";
  return s.length <= 28 ? s : `${s.slice(0, 26)}…`;
}

function makePreview(s: string | null): string {
  if (!s) return "";
  return stripToPlain(s)
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, tex) => ` ${texToPreviewSnippet(tex)} `)
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, tex) => ` ${texToPreviewSnippet(tex)} `)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, tex) => ` ${texToPreviewSnippet(tex)} `)
    .replace(/(?<!\\)\$([^$]+?)(?<!\\)\$/g, (_, tex) => ` ${texToPreviewSnippet(tex)} `)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " [图] ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 96);
}

function optionDict(opts: unknown): Record<string, string> | null {
  if (opts == null) return null;
  const out: Record<string, string> = {};
  const put = (k: string, v: unknown, i: number) => {
    const key = /^[√×]$/.test(String(k))
      ? String(k)
      : String(k || "")
          .replace(/[^A-Ha-h]/g, "")
          .toUpperCase() || String.fromCharCode(65 + i);
    const md = asText(v);
    if (md) out[key] = md;
  };
  if (Array.isArray(opts)) {
    if (!opts.length) return null;
    opts.forEach((o, i) => {
      if (o && typeof o === "object") {
        const rec = o as Record<string, unknown>;
        put(
          String(rec.label ?? rec.k ?? rec.key ?? ""),
          rec.content_md ?? rec.content ?? rec.text ?? rec.md ?? rec.html ?? rec,
          i
        );
      } else {
        put("", o, i);
      }
    });
    return Object.keys(out).length ? out : null;
  }
  if (typeof opts === "object") {
    Object.entries(opts as Record<string, unknown>).forEach(([k, v], i) => put(k, v, i));
    return Object.keys(out).length ? out : null;
  }
  return null;
}

function rewriteMathMedia(s: string): string {
  return s
    .replace(/\]\(assets\/([a-f0-9]{64})\)/gi, "](/math-data/assets/$1)")
    .replace(/asset:\/\/sha256\/([a-f0-9]{64})/gi, "/math-data/assets/$1");
}

function readStaticHtmlBody(ref: string | null): string {
  if (!ref) return "";
  const raw = ref.trim();
  if (!raw.startsWith("/static/") && !raw.startsWith("static/")) return "";
  const rel = raw.replace(/^\/?static\//, "");
  if (!rel || rel.includes("\0") || rel.split("/").includes("..")) return "";
  const file = resolve(QINGDENG_STATIC, rel);
  if (file !== QINGDENG_STATIC && !file.startsWith(QINGDENG_STATIC + sep)) return "";
  try {
    const full = readFileSync(file, "utf8");
    const contentMatch = full.match(/<div\s+class="content"[^>]*>([\s\S]*?)<\/div>\s*<\/body>/i);
    if (contentMatch) return contentMatch[1].trim();
    const bodyMatch = full.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    return (bodyMatch ? bodyMatch[1] : full).trim();
  } catch {
    return "";
  }
}

/**
 * Splits `<div class="option"><span class="opt-label">A.</span><span class="opt-content">...</span></div>`
 * out of 408 static HTML so options render uniformly as interactive cards.
 */
function extractHtmlOptions(html: string): { stemHtml: string; options: Record<string, string> | null } {
  if (!html.includes('class="option"')) {
    return { stemHtml: html, options: null };
  }
  const options: Record<string, string> = {};
  const optRegex =
    /<div\s+class="option"[^>]*>\s*<span\s+class="opt-label"[^>]*>([\s\S]*?)<\/span>\s*<span\s+class="opt-content"[^>]*>([\s\S]*?)<\/span>\s*<\/div>/gi;

  // Handle nested spans inside opt-content safely via iterative scanning
  const markers: Array<{ start: number; end: number; key: string; content: string }> = [];
  let idx = 0;
  while (idx < html.length) {
    const start = html.indexOf('<div class="option"', idx);
    if (start === -1) break;
    // Find matching closing </div>
    let depth = 0;
    let pos = start;
    let end = -1;
    while (pos < html.length) {
      const nextOpen = html.indexOf("<div", pos);
      const nextClose = html.indexOf("</div>", pos);
      if (nextClose === -1) break;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        depth++;
        pos = nextOpen + 4;
      } else {
        depth--;
        pos = nextClose + 6;
        if (depth === 0) {
          end = pos;
          break;
        }
      }
    }
    if (end === -1) break;
    const block = html.slice(start, end);
    const labelMatch = block.match(/<span\s+class="opt-label"[^>]*>([\s\S]*?)<\/span>/i);
    const contentStart = block.indexOf('class="opt-content"');
    if (labelMatch && contentStart !== -1) {
      const tagClose = block.indexOf(">", contentStart);
      const lastSpanClose = block.lastIndexOf("</span>");
      const key = stripToPlain(labelMatch[1]).replace(/[^A-Ha-h]/g, "").toUpperCase();
      if (key && tagClose !== -1 && lastSpanClose > tagClose) {
        const content = block.slice(tagClose + 1, lastSpanClose).trim();
        markers.push({ start, end, key, content });
      }
    }
    idx = end;
  }

  if (markers.length === 0) {
    // Fallback simple regex
    let m: RegExpExecArray | null;
    while ((m = optRegex.exec(html)) !== null) {
      const k = stripToPlain(m[1]).replace(/[^A-Ha-h]/g, "").toUpperCase();
      if (k) options[k] = m[2].trim();
    }
    return Object.keys(options).length
      ? { stemHtml: html.replace(optRegex, "").trim(), options }
      : { stemHtml: html, options: null };
  }

  let stemHtml = "";
  let cursor = 0;
  for (const m of markers) {
    stemHtml += html.slice(cursor, m.start);
    options[m.key] = m.content;
    cursor = m.end;
  }
  stemHtml += html.slice(cursor);
  return {
    stemHtml: stemHtml.trim(),
    options: Object.keys(options).length ? options : null,
  };
}

// ---------------------------------------------------------------------------
// Track 1: 408 (cs) from quiz.db (read-only)
// ---------------------------------------------------------------------------

const CS_SUBJECTS: Record<string, string> = {
  ds: "数据结构",
  co: "计算机组成原理",
  os: "操作系统",
  cn: "计算机网络",
};

const CS_PAPER_BANDS = [
  { code: "ds", start: 1, end: 11, essays: [41, 42] },
  { code: "co", start: 12, end: 22, essays: [43, 44] },
  { code: "os", start: 23, end: 32, essays: [45, 46] },
  { code: "cn", start: 33, end: 40, essays: [47] },
];

function csSubjectByIndex(idx: number | null): string {
  if (idx == null) return "ds";
  for (const b of CS_PAPER_BANDS) {
    if ((idx >= b.start && idx <= b.end) || b.essays.includes(idx)) return b.code;
  }
  return "ds";
}

interface CsRawRow {
  id: number;
  question_index: number | null;
  source_type: string | null;
  source_name: string | null;
  question_type: number | null;
  year: number | null;
  answer: string | null;
  md_content: string | null;
  answer_text: string | null;
  analysis_text: string | null;
  content_json: string | null;
  stem: string | null;
  options_json: string | null;
  knowledge_point_ids: string | null;
  knowledge_point_id: number | null;
  subject_code: string | null;
  subject_name: string | null;
  chapter_name: string | null;
  section_name: string | null;
  image_url: string | null;
}

interface TrackData {
  summaries: QuestionSummary[];
  byId: Map<string, QuestionSummary>;
  getDetail: (id: string) => QuestionDetail | null;
  tree: TreeNode[];
  papers: PaperSummary[];
  kpNameMap: Map<string, { name: string; parentName: string }>;
  searchIndex: Map<string, string>;
}

function loadCsTrack(): TrackData {
  const dbPath = join(QINGDENG_DATA, "quiz.db");
  const summaries: QuestionSummary[] = [];
  const byId = new Map<string, QuestionSummary>();
  const kpNameMap = new Map<string, { name: string; parentName: string }>();
  const searchIndex = new Map<string, string>();
  const rawById = new Map<string, CsRawRow>();
  const detailCache = new Map<string, QuestionDetail>();

  if (!existsSync(dbPath)) {
    return { summaries, byId, getDetail: () => null, tree: [], papers: [], kpNameMap, searchIndex };
  }

  const db = new Database(dbPath, { readonly: true });

  // Load knowledge_nodes
  const nodes = db
    .query("SELECT id, parent_id, level, name, subject_code FROM knowledge_nodes ORDER BY id")
    .all() as Array<{ id: number; parent_id: number | null; level: number | null; name: string; subject_code: string | null }>;
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    const parent = n.parent_id ? nodeById.get(n.parent_id) : null;
    kpNameMap.set(String(n.id), { name: n.name, parentName: parent?.name || "" });
  }

  // Also map chapter-level synthetic KPs for RELAX1000 rows that may lack knowledge_point_id
  const rows = db
    .query(
      `SELECT id, question_index, source_type, source_name, question_type, year, answer,
              md_content, answer_text, analysis_text, content_json, stem, options_json,
              knowledge_point_ids, knowledge_point_id, subject_code, subject_name,
              chapter_name, section_name, image_url
       FROM questions ORDER BY year DESC, question_index ASC, id ASC`
    )
    .all() as CsRawRow[];

  const kpCounts = new Map<string, number>();
  const byYear = new Map<number, string[]>();
  const chapBuckets = new Map<string, Map<string, number>>();

  for (const r of rows) {
    const id = String(r.id);
    rawById.set(id, r);
    const sc = r.subject_code || (r.source_type === "PAST_EXAM" ? csSubjectByIndex(r.question_index) : "ds");
    const subName = r.subject_name || CS_SUBJECTS[sc] || "408";
    const chapName = r.chapter_name || (r.source_type === "PAST_EXAM" ? `${r.year}年真题` : subName);

    let kpIdsNum: number[] = [];
    try {
      const parsed = JSON.parse(r.knowledge_point_ids || "[]");
      if (Array.isArray(parsed)) kpIdsNum = parsed.map(Number).filter(Boolean);
    } catch {}
    if (r.knowledge_point_id && !kpIdsNum.includes(r.knowledge_point_id)) {
      kpIdsNum.unshift(r.knowledge_point_id);
    }

    const kpIds: string[] = [];
    for (const numId of kpIdsNum) {
      let curId: number | null = numId;
      let guard = 0;
      while (curId && guard++ < 8) {
        const sId = String(curId);
        if (!kpIds.includes(sId)) kpIds.push(sId);
        curId = nodeById.get(curId)?.parent_id ?? null;
      }
    }
    const chapKey = `chap:${sc}:${chapName}`;
    if (!kpNameMap.has(chapKey)) {
      kpNameMap.set(chapKey, { name: chapName, parentName: subName });
    }
    if (!kpIds.includes(chapKey)) kpIds.push(chapKey);
    if (!kpIds.includes(`sub:${sc}`)) {
      kpNameMap.set(`sub:${sc}`, { name: subName, parentName: "408" });
      kpIds.push(`sub:${sc}`);
    }

    // Pick most specific valid KP name (skip knowledge_nodes rows whose name is null/empty)
    let primaryKpId = chapKey;
    let primaryKpName = chapName;
    for (const numId of kpIdsNum) {
      const node = nodeById.get(numId);
      if (node && node.name && node.name.trim()) {
        primaryKpId = String(numId);
        primaryKpName = node.name.trim();
      }
    }

    for (const k of kpIds) {
      kpCounts.set(k, (kpCounts.get(k) || 0) + 1);
    }

    if (!chapBuckets.has(sc)) chapBuckets.set(sc, new Map());
    const cm = chapBuckets.get(sc)!;
    cm.set(chapName, (cm.get(chapName) || 0) + 1);

    if (r.source_type === "PAST_EXAM" && r.year) {
      if (!byYear.has(r.year)) byYear.set(r.year, []);
      byYear.get(r.year)!.push(id);
    }

    let opts: Record<string, string> | null = null;
    if (r.options_json) {
      try {
        opts = JSON.parse(r.options_json);
      } catch {}
    }

    const isStaticPast = Boolean(r.md_content && r.md_content.startsWith("/static/"));
    // Some 408 rows store the answer as rendered HTML ("正确答案：A").
    // Strip markup and the label before kind detection and display.
    const rawAnswer =
      (r.answer && !/^\/|^https?:/i.test(r.answer) ? r.answer : null) ||
      (r.answer_text && !/^\/|^https?:/i.test(r.answer_text) ? r.answer_text : null);
    const answerForKind = rawAnswer
      ? stripToPlain(rawAnswer).replace(/^\s*正确答案\s*[:：]\s*/, "").trim()
      : null;
    // A few rows were tagged as subjective in the source yet carry options and
    // a single-letter answer; treat them as choice so the UI can render and grade them.
    const isChoiceType =
      r.question_type === 1 ||
      Boolean(opts && answerForKind && /^[A-H√×TF对错]{1,4}$/i.test(answerForKind));
    const typeLabel = isChoiceType ? "选择" : "综合";
    // Some 408 multiple-choice rows carry two or three blanks and therefore a
    // multi-letter answer; classify them as multi so the UI allows multi-select.
    const kind: QuestionKind = detectQuestionKind({
      questionType: isChoiceType ? 1 : r.question_type,
      typeLabel,
      options: opts,
      answer: answerForKind,
    });

    let stemPreview = makePreview(r.stem || "");
    if (!stemPreview && isStaticPast) {
      const html = readStaticHtmlBody(r.md_content);
      stemPreview = makePreview(html);
      searchIndex.set(id, `${subName} ${chapName} ${primaryKpName} ${r.year || ""} ${stripToPlain(html)}`.toLowerCase());
    } else {
      const optStr = opts ? Object.values(opts).join(" ") : "";
      searchIndex.set(
        id,
        `${subName} ${chapName} ${primaryKpName} ${r.year || ""} ${stripToPlain(r.stem || "")} ${stripToPlain(optStr)}`.toLowerCase()
      );
    }

    const summary: QuestionSummary = {
      id,
      track: "cs",
      questionIndex: r.question_index,
      sourceType: r.source_type || "CS",
      sourceName: r.source_type === "PAST_EXAM" ? `${r.year} 真题` : r.source_name || "RELAX1000",
      subjectCode: sc,
      subjectName: subName,
      chapterName: chapName,
      kpId: primaryKpId,
      kpName: primaryKpName,
      kpIds,
      stemPreview: stemPreview || `${subName} · 第 ${r.question_index ?? id} 题`,
      kind,
      typeLabel,
      year: r.year,
      paper: r.source_type === "PAST_EXAM" && r.year ? `408:${r.year}` : null,
      hasAnswer: Boolean(answerForKind || (r.answer_text && r.answer_text.startsWith("/static/"))),
      gradeable: Boolean(answerForKind) && (kind === "choice" || kind === "multi"),
    };
    summaries.push(summary);
    byId.set(id, summary);
  }

  // Build hierarchical tree: 4 subjects -> chapters + official knowledge nodes
  const tree: TreeNode[] = (["ds", "co", "os", "cn"] as const).map((sc) => {
    const subName = CS_SUBJECTS[sc];
    const subCount = kpCounts.get(`sub:${sc}`) || 0;

    // Match root knowledge node by subject name
    const rootNode = nodes.find((n) => !n.parent_id && n.name === subName);
    const buildNode = (nid: number): TreeNode => {
      const n = nodeById.get(nid)!;
      const kids = nodes
        .filter((x) => x.parent_id === nid)
        .map((x) => buildNode(x.id))
        .filter((k) => k.count > 0);
      const count = kpCounts.get(String(nid)) || kids.reduce((s, k) => s + k.count, 0);
      return { id: String(nid), name: n.name, count, children: kids };
    };

    const children: TreeNode[] = [];
    // Add RELAX1000 chapter nodes
    const cm = chapBuckets.get(sc);
    if (cm) {
      const chapNodes: TreeNode[] = [];
      for (const [chapName, cnt] of cm.entries()) {
        if (/^\d{4}年真题$/.test(chapName)) continue;
        chapNodes.push({ id: `chap:${sc}:${chapName}`, name: chapName, count: cnt, children: [] });
      }
      if (chapNodes.length) {
        children.push(...chapNodes);
      }
    }
    // Add official 408 knowledge graph children if present
    if (rootNode) {
      const kgKids = nodes
        .filter((x) => x.parent_id === rootNode.id)
        .map((x) => buildNode(x.id))
        .filter((k) => k.count > 0);
      if (kgKids.length) {
        children.push({
          id: String(rootNode.id),
          name: `${subName} · 考纲真题树`,
          count: kpCounts.get(String(rootNode.id)) || kgKids.reduce((s, k) => s + k.count, 0),
          children: kgKids,
        });
      }
    }

    return {
      id: `sub:${sc}`,
      name: subName,
      count: subCount,
      children,
    };
  });

  // Build 408 papers by year. Official paper: 选择题 1–40, then 综合应用题 by subject.
  const CS_SECTION_ORDER = ["ds", "co", "os", "cn"];
  const papers: PaperSummary[] = [...byYear.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([year, qids]) => {
      const sorted = [...qids].sort((a, b) => (byId.get(a)?.questionIndex || 0) - (byId.get(b)?.questionIndex || 0));
      const choice = sorted.filter((id) => (byId.get(id)?.questionIndex || 0) <= 40);
      const essayBySub = new Map<string, string[]>();
      for (const id of sorted) {
        if ((byId.get(id)?.questionIndex || 0) <= 40) continue;
        const sc = byId.get(id)?.subjectCode || "ds";
        if (!essayBySub.has(sc)) essayBySub.set(sc, []);
        essayBySub.get(sc)!.push(id);
      }
      const sections: PaperSection[] = [];
      if (choice.length) sections.push({ title: "单项选择题", questionIds: choice });
      for (const sc of CS_SECTION_ORDER) {
        const ids = essayBySub.get(sc);
        if (ids?.length) sections.push({ title: `${CS_SUBJECTS[sc] || sc}综合应用题`, questionIds: ids });
      }
      return {
        id: `408:${year}`,
        track: "cs" as TrackId,
        title: `408 计算机学科专业基础 ${year} 年真题`,
        year,
        category: "408 历年真题",
        durationMin: 180,
        questionCount: sorted.length,
        questionIds: sorted,
        sections,
      };
    });

  const getDetail = (id: string): QuestionDetail | null => {
    const cached = detailCache.get(id);
    if (cached) return cached;
    const summary = byId.get(id);
    const r = rawById.get(id);
    if (!summary || !r) return null;

    let stem = "";
    let stemIsHtml = false;
    let options: Record<string, string> | null = null;
    let optionsAreHtml = false;
    let answer: string | null = r.answer || null;
    let answerIsHtml = false;
    let analysis: string | null = null;
    let analysisIsHtml = false;

    if (r.md_content && r.md_content.startsWith("/static/")) {
      const rawHtml = readStaticHtmlBody(r.md_content);
      const parsed = extractHtmlOptions(rawHtml);
      stem = parsed.stemHtml;
      stemIsHtml = true;
      options = parsed.options;
      optionsAreHtml = !!parsed.options;
    } else {
      let cjson: Record<string, unknown> | null = null;
      try {
        cjson = r.content_json ? JSON.parse(r.content_json) : null;
      } catch {}
      stem = r.stem || asText(cjson?.stem_markdown) || "";
      stemIsHtml = /<[a-z][\s\S]*>/i.test(stem) && !stem.includes("```");
      options = optionDict(r.options_json ? JSON.parse(r.options_json) : cjson?.options);
      optionsAreHtml = false;
    }

    if (r.answer_text && r.answer_text.startsWith("/static/")) {
      const ansHtml = readStaticHtmlBody(r.answer_text);
      if (ansHtml && (!answer || summary.kind === "subjective")) {
        answer = ansHtml;
        answerIsHtml = true;
      }
    } else if (!answer && r.answer_text) {
      answer = r.answer_text;
      answerIsHtml = /<[a-z][\s\S]*>/i.test(answer);
    }

    // Choice answers sometimes arrive as HTML ("<p>正确答案：A</p>").
    // Keep the field clean so grading and the answer panel show just "A".
    if (answer && (summary.kind === "choice" || summary.kind === "multi")) {
      const plainAnswer = stripToPlain(answer).replace(/^\s*正确答案\s*[:：]\s*/, "").trim();
      if (plainAnswer) {
        answer = plainAnswer;
        answerIsHtml = false;
      }
    }

    if (r.analysis_text && r.analysis_text.startsWith("/static/")) {
      analysis = readStaticHtmlBody(r.analysis_text);
      analysisIsHtml = true;
    } else if (r.analysis_text) {
      analysis = r.analysis_text;
      analysisIsHtml = /<[a-z][\s\S]*>/i.test(analysis);
    }

    const images = r.image_url ? [r.image_url] : [];
    const plainOptions = options
      ? Object.entries(options)
          .map(([k, v]) => `${k}. ${stripToPlain(v)}`)
          .join("\n")
      : "";

    const detail: QuestionDetail = {
      ...summary,
      stem,
      stemIsHtml,
      options,
      optionsAreHtml,
      answer,
      answerIsHtml,
      analysis,
      analysisIsHtml,
      images,
    };
    detailCache.set(id, detail);
    return detail;
  };

  return { summaries, byId, getDetail, tree, papers, kpNameMap, searchIndex };
}

// ---------------------------------------------------------------------------
// Track 2: 953 + Crypto (953)
// ---------------------------------------------------------------------------

const EXAM_953_SUBJECT: Record<string, string> = {
  data_structure: "数据结构",
  computer_network: "计算机网络",
  crypto: "密码学",
};

interface WeightedRule953 {
  chapter: string;
  strong: RegExp;
  weak?: RegExp;
}

const POINT_RULES_953: Record<string, WeightedRule953[]> = {
  data_structure: [
    {
      chapter: "排序",
      strong: /堆排序|快速排序|快排|归并排序|希尔排序|冒泡排序|直接插入排序|折半插入排序|简单选择排序|选择排序|基数排序|外部排序|败者树|归并段|稳定排序|不稳定排序|内部排序|排序算法|趟排序/g,
      weak: /排序|大根堆|小根堆|初始堆|枢轴|基准元素/g,
    },
    {
      chapter: "查找",
      strong: /散列|哈希|Hash|装填因子|冲突处理|线性探测|拉链法|链地址法|B\+树|B-树|B树|AVL|平衡二叉树|平衡因子|二叉排序树|二叉搜索树|BST|红黑树|二分查找|折半查找|分块查找|索引顺序|静态查找|动态查找|平均查找长度|ASL/gi,
      weak: /查找表|索引表/g,
    },
    {
      chapter: "图",
      strong: /拓扑排序|逆拓扑|邻接矩阵|邻接表|十字链表|邻接多重表|Kruskal|Prim|Dijkstra|Floyd|最小生成树|最短路径|关键路径|AOE|AOV|强连通|连通分量|无向图|有向图|连通图|完全图|生成树|深度优先|广度优先|DFS|BFS/gi,
      weak: /顶点|边数|入度|出度|带权图|有向边|无向边|图的/g,
    },
    {
      chapter: "树",
      strong: /哈夫曼|Huffman|最优二叉树|线索二叉树|二叉树|三叉树|完全二叉树|满二叉树|先序|前序|中序|后序|层序|双亲表示|孩子兄弟|森林与二叉树|树与森林|带权路径长度|WPL/gi,
      weak: /叶子结点|叶结点|非终端结点|分支结点|树高|树的高度|树的深度|森林/g,
    },
    {
      chapter: "栈和队列",
      strong: /循环队列|链队列|双端队列|优先队列|共享栈|顺序栈|链栈|入栈|出栈|进栈|退栈|入队|出队|栈顶|栈底|队头|队尾|后缀表达式|中缀表达式|前缀表达式|逆波兰|括号匹配|卡特兰|Catalan/gi,
      weak: /堆栈|栈|队列|先进先出|后进先出|FIFO|LIFO|递归/gi,
    },
    {
      chapter: "串",
      strong: /KMP|next\s*数组|nextval|模式匹配|模式串|主串|串的模式|BF\s*算法|朴素模式/gi,
      weak: /子串|字符串|串长|空串/g,
    },
    {
      chapter: "数组",
      strong: /稀疏矩阵|三元组|行逻辑链接|十字链表表示|三角矩阵|对称矩阵|带状矩阵|特殊矩阵|压缩存储|行优先|列优先|二维数组|多维数组|广义表/g,
      weak: /数组元素|存储地址|矩阵转置/g,
    },
    {
      chapter: "线性表",
      strong: /顺序表|单链表|双链表|双向链表|循环链表|循环单链表|静态链表|头结点|头指针|尾指针|线性表|前驱结点|后继结点/g,
      weak: /链表|线性结构|顺序存储|链式存储/g,
    },
    {
      chapter: "算法",
      strong: /时间复杂度|空间复杂度|渐近复杂度|大O|O\(|贪心算法|动态规划|分治法|回溯法|分支限界|最优子结构|重叠子问题|主定理|递归方程/gi,
      weak: /算法分析|渐近|程序结束时|循环执行次数|语句频度/g,
    },
    {
      chapter: "绪论",
      strong: /数据元素|数据项|数据对象|逻辑结构|存储结构|物理结构|抽象数据类型|ADT|算法的特性|有穷性|确定性|可行性/gi,
      weak: /数据结构|数据类型/g,
    },
  ],
  computer_network: [
    {
      chapter: "应用层",
      strong: /DNS|域名系统|域名解析|HTTP|HTTPS|SMTP|POP3|IMAP|FTP|TFTP|DHCP|Telnet|SNMP|URL|URI|万维网|Web|电子邮件|客户\/服务器|P2P|MIME|Cookie|Session|代理服务器|应用层/gi,
      weak: /浏览器|报文头|邮件服务器|主动模式|被动模式|控制连接|数据连接/g,
    },
    {
      chapter: "传输层",
      strong: /TCP\s*首部|TCP\s*连接|TCP\s*报文|TCP\s*段|UDP\s*首部|UDP\s*数据报|拥塞控制|流量控制|三次握手|四次挥手|慢开始|慢启动|拥塞避免|快重传|快恢复|SYN|FIN|ACK|伪首部|端口号|复用与分用|传输层|运输层|MSS|RTT|超时重传/gi,
      weak: /TCP|UDP|面向连接|无连接|窗口大小|确认号|序号|连接建立|连接释放/gi,
    },
    {
      chapter: "网络层",
      strong: /IPv6|IPv4|OSPF|RIP|BGP|ICMP|CIDR|NAT|ARP|RARP|IGMP|子网划分|子网掩码|路由表|路由聚合|超网|最长前缀匹配|IP\s*数据报|IP\s*分片|IP\s*地址|分片偏移|TTL|距离向量|链路状态|自治系统|多播|组播|单播|广播地址|默认网关|VPN|网络层|虚电路|数据报服务/gi,
      weak: /路由器|路由选择|转发|分组转发|网关|跳数/g,
    },
    {
      chapter: "数据链路层",
      strong: /CSMA\/CD|CSMA\/CA|CSMA|ALOHA|CRC|循环冗余|HDLC|PPP|MAC\s*地址|MAC\s*帧|以太网|802\.3|802\.11|Wi-?Fi|比特填充|零比特|字节填充|字符填充|后退\s*N|GBN|选择重传|SR\s*协议|停-?等|停止等待|滑动窗口|透明传输|组帧|成帧|网桥|交换机|自学习|VLAN|生成树协议|局域网|曼彻斯特|差分曼彻斯特|海明码|汉明码|检错|纠错|海明距离|码距|争用期|退避算法|信道利用率|数据链路/gi,
      weak: /帧|差错控制|差错检测|广播信道|碰撞|冲突域|广播域|链路/g,
    },
    {
      chapter: "物理层",
      strong: /物理层|奈奎斯特|奈氏准则|香农|波特率|码元|QAM|ASK|FSK|PSK|调制解调|信道容量|带宽|信噪比|发送时延|传播时延|排队时延|处理时延|时延带宽积|数字信号|模拟信号|数字-数字|模拟-数字|PCM|抽样定理|曼彻斯特编码|NRZ|归零码|多路复用|FDM|TDM|WDM|CDM|CDMA|码分多址|传输媒体|双绞线|光纤|同轴电缆|数据通信系统|传输减损|衰减|失真|噪声|基带|频带|单工|半双工|全双工|数据流|串行传输|并行传输|异步传输|同步传输|电路交换/gi,
      weak: /比特率|数据传输速率|传输介质|中继器|集线器|数据通信/g,
    },
    {
      chapter: "体系结构",
      strong: /OSI|TCP\/IP\s*模型|协议栈|体系结构|协议三要素|语法.*语义.*时序|分层结构|分组交换|报文交换|存储转发|网络拓扑|拓扑结构|星形|环形|总线形|网状|网络性能|网络准则|对等层|服务访问点|SAP|PDU|SDU|封装与解封装/gi,
      weak: /实体|协议|服务|接口|计算机网络的定义|局域网.*城域网.*广域网/g,
    },
  ],
  crypto: [
    {
      chapter: "数字签名",
      strong: /数字签名|DSA|ECDSA|ElGamal\s*签名|RSA\s*签名|盲签名|群签名|环签名|代理签名|不可否认性|抗抵赖|签名方案|签名算法|验证签名|生成.*签名/gi,
      weak: /签名|签发|验签/g,
    },
    {
      chapter: "哈希与消息认证",
      strong: /HMAC|CMAC|CBC-MAC|SHA-?1|SHA-?256|SHA-?3|MD5|SM3|哈希函数|Hash\s*函数|杂凑函数|散列函数|消息认证码|消息鉴别码|单向散列|抗碰撞|强无碰撞|弱无碰撞|生日攻击|Merkle-?Damgard|海绵结构|(?<![A-Za-z])MAC(?![A-Za-z])/gi,
      weak: /哈希|Hash|杂凑|摘要|消息完整性|消息认证/gi,
    },
    {
      chapter: "密钥管理与认证",
      strong: /PKI|CA|数字证书|X\.509|CRL|Kerberos|KDC|Needham-?Schroeder|密钥分发|密钥分配|密钥管理|密钥协商|密钥托管|秘密共享|Shamir|身份认证|双向认证|质询-?响应|口令认证/gi,
      weak: /证书|认证中心|会话密钥|主密钥|长期密钥|时间戳|nonce/gi,
    },
    {
      chapter: "安全协议",
      strong: /IPsec|AH|ESP|IKE|TLS|SSL|HTTPS|SSH|SET|PGP|S\/MIME|零知识证明|VPN|隧道模式|传输模式|握手协议|记录协议/gi,
      weak: /安全协议|安全通道|隧道/g,
    },
    {
      chapter: "流密码",
      strong: /LFSR|线性反馈移位寄存器|m\s*序列|流密码|序列密码|RC4|A5\/1|ZUC|祖冲之|反馈多项式|本原多项式|线性复杂度|BM\s*算法|一次一密|Vernam/gi,
      weak: /密钥流|移位寄存器|伪随机序列|周期/g,
    },
    {
      chapter: "分组密码",
      strong: /DES|3DES|AES|Rijndael|SM4|IDEA|Feistel|S\s*盒|轮函数|轮密钥|字节代换|行移位|列混合|轮密钥加|雪崩效应|ECB|CBC|CFB|OFB|CTR|GCM|工作模式|分组密码|差分分析|线性分析|中间相遇/gi,
      weak: /分组长度|迭代密码|混淆与扩散|子密钥|初始向量|IV/gi,
    },
    {
      chapter: "公钥密码",
      strong: /RSA|ElGamal|ECC|椭圆曲线|Diffie-?Hellman|DH\s*密钥|Rabin|背包密码|SM2|大整数分解|离散对数|公钥密码|非对称密码|公私钥|陷门单向/gi,
      weak: /公钥|私钥|加密指数|解密指数/g,
    },
    {
      chapter: "古典密码",
      strong: /凯撒|Caesar|维吉尼亚|Vigenere|Playfair|Hill|希尔密码|仿射密码|移位密码|单表代换|多表代换|栅栏密码|置换密码|重合指数|Kasiski|频率分析|古典密码/gi,
      weak: /代换|置换|字母表/g,
    },
    {
      chapter: "数论基础",
      strong: /欧拉函数|欧拉定理|费马小定理|扩展欧几里得|模逆|乘法逆元|中国剩余定理|CRT|素性检验|Miller-?Rabin|原根|本原元|二次剩余|勒让德|雅可比|有限域|GF\(|不可约多项式|同余方程/gi,
      weak: /gcd|素数|互素|模运算|模\s*\d+|逆元/gi,
    },
    {
      chapter: "密码学基础",
      strong: /Kerckhoffs|柯克霍夫|完善保密|无条件安全|计算安全|唯密文攻击|已知明文攻击|选择明文攻击|选择密文攻击|CPA|CCA|CIA\s*三元组|主动攻击|被动攻击|信息熵|条件熵|唯一解距离|密码体制/gi,
      weak: /明文|密文|机密性|完整性|可用性|破译|密码分析/g,
    },
  ],
};

function countMatches(re: RegExp, text: string): number {
  re.lastIndex = 0;
  let count = 0;
  while (re.exec(text) !== null && count < 8) count++;
  return count;
}

function classify953Chapter(subject: string, stem: string, why: string): string {
  const rules = POINT_RULES_953[subject] || [];
  let bestChapter = "综合其他";
  let bestScore = 0;
  for (const rule of rules) {
    let score = 0;
    const stemStrong = countMatches(rule.strong, stem);
    if (stemStrong > 0) score += 3.5 + (stemStrong - 1) * 1.4;
    const whyStrong = countMatches(rule.strong, why);
    if (whyStrong > 0) score += 1.4 + (whyStrong - 1) * 0.5;
    if (rule.weak) {
      const stemWeak = countMatches(rule.weak, stem);
      if (stemWeak > 0) score += 1.1 + (stemWeak - 1) * 0.4;
      const whyWeak = countMatches(rule.weak, why);
      if (whyWeak > 0) score += 0.45 + (whyWeak - 1) * 0.15;
    }
    if (score > bestScore) {
      bestScore = score;
      bestChapter = rule.chapter;
    }
  }
  return bestScore >= 0.8 ? bestChapter : "综合其他";
}

function extractCryptoAns(q: Record<string, unknown>): string | null {
  const ans = asText(q.ans);
  if (ans && ans !== "无") return ans;
  const why = asText(q.why) || "";
  const type = String(q.type || "");
  if (type === "选择" || type === "判断") {
    const m =
      why.match(/^#{0,3}\s*\d+[.、.\s]*([A-D对错√×TF])\b/m) ||
      why.match(/(?:答案|正确答案)\s*[:：]?\s*([A-D对错√×TF])/);
    if (!m) return ans;
    const raw = m[1];
    if (raw === "T" || raw === "对") return "√";
    if (raw === "F" || raw === "错") return "×";
    return raw;
  }
  return why || null;
}

function load953Track(): TrackData {
  const summaries: QuestionSummary[] = [];
  const byId = new Map<string, QuestionSummary>();
  const detailMap = new Map<string, QuestionDetail>();
  const kpNameMap = new Map<string, { name: string; parentName: string }>();
  const searchIndex = new Map<string, string>();
  const treeGroups = new Map<string, Map<string, number>>();
  const treeLeafGroups = new Map<string, Map<string, number>>();

  const addTreeCount = (subKey: string, subName: string, chapKey: string, chapName: string, leafKey?: string, leafName?: string) => {
    kpNameMap.set(subKey, { name: subName, parentName: "953" });
    kpNameMap.set(chapKey, { name: chapName, parentName: subName });
    if (!treeGroups.has(subKey)) treeGroups.set(subKey, new Map());
    const m = treeGroups.get(subKey)!;
    m.set(chapKey, (m.get(chapKey) || 0) + 1);
    if (leafKey && leafName) {
      kpNameMap.set(leafKey, { name: leafName, parentName: chapName });
      if (!treeLeafGroups.has(chapKey)) treeLeafGroups.set(chapKey, new Map());
      const lm = treeLeafGroups.get(chapKey)!;
      lm.set(leafKey, (lm.get(leafKey) || 0) + 1);
    }
  };

  // Preload 953 papers.json so every 953 question gets its true paper title as sourceName
  const papersFile = join(QINGDENG_DATA, "papers.json");
  const rawPapersData = existsSync(papersFile)
    ? (JSON.parse(readFileSync(papersFile, "utf8")) as {
        papers?: Array<{
          paperId: string;
          title: string;
          year?: number;
          duration?: number;
          note?: string;
          sections?: Array<{ name?: string; questions?: Array<{ questionKey: string }> }>;
        }>;
      })
    : { papers: [] };
  const paperTitleById = new Map<string, string>();
  for (const p of rawPapersData.papers || []) {
    if (p.paperId && p.title) paperTitleById.set(p.paperId, p.title);
  }

  // 1) Load 953-questions.json
  const q953File = join(QINGDENG_DATA, "953-questions.json");
  if (existsSync(q953File)) {
    const data = JSON.parse(readFileSync(q953File, "utf8")) as { questions?: Array<Record<string, unknown>> };
    const kindZh: Record<string, string> = {
      choice: "选择",
      judge: "判断",
      fill: "填空",
      short: "简答",
      app: "应用",
      algo: "算法",
    };
    for (const q of data.questions || []) {
      const id = String(q.id);
      if (byId.has(id)) continue;
      const subj = String(q.subject || "crypto");
      const subName = EXAM_953_SUBJECT[subj] || subj;
      const kindStr = String(q.kind || "");
      const typeLabel = kindZh[kindStr] || kindStr || "综合";
      const stem = String(q.stem || "");
      const ans = asText(q.ans);
      const why = asText(q.why);

      let options: Record<string, string> | null = null;
      if (q.opts && kindStr !== "fill") {
        options = optionDict(q.opts);
        if (options) {
          for (const k of Object.keys(options)) {
            options[k] = options[k].replace(/^[A-Ha-h][.、．]\s*/, "").trim();
          }
        }
      }
      if (!options && kindStr === "judge") {
        options = { "√": "正确", "×": "错误" };
      }

      const chapter = classify953Chapter(subj, stem, why || "");
      const subKey = `953:${subj}`;
      const chapKey = `953:${subj}:${chapter}`;
      addTreeCount(subKey, subName, chapKey, chapter);

      const kind = detectQuestionKind({ questionType: Number(q.type) || (options ? 1 : 2), typeLabel, options, answer: ans });
      const year = Number(q.year) > 2000 ? Number(q.year) : null;
      const status = String(q.verificationStatus || "");
      const missingImage = !!q.missingImage;
      const missingPage = q.missingPage === true || /缺页/.test(stem);
      const canAutoGrade =
        kind === "choice" || kind === "multi" || (kind === "fill" && isAutoGradeableFill(ans));
      const gradeable = q.gradeable !== false && !missingImage && !missingPage && status !== "needs_review" && Boolean(ans) && canAutoGrade;

      const summary: QuestionSummary = {
        id,
        track: "953",
        questionIndex: Number(q.n) || null,
        sourceType: "953",
        sourceName: String(
          q.sourceName ||
            paperTitleById.get(String(q.paperId || "")) ||
            (year ? `953 ${year} 真题` : "953 题库")
        ),
        subjectCode: subj,
        subjectName: subName,
        chapterName: chapter,
        kpId: chapKey,
        kpName: `${subName} · ${chapter}`,
        kpIds: [chapKey, subKey],
        stemPreview: makePreview(stem),
        kind,
        typeLabel,
        year,
        paper: String(q.paperId || (year ? `953:${year}` : "")),
        hasAnswer: Boolean(ans),
        gradeable,
        missingImage,
        missingPage,
        verificationStatus: status || null,
      };
      summaries.push(summary);
      byId.set(id, summary);

      const plainOpts = options ? Object.entries(options).map(([k, v]) => `${k}. ${v}`).join("\n") : "";
      const detail: QuestionDetail = {
        ...summary,
        stem,
        stemIsHtml: false,
        options,
        optionsAreHtml: false,
        answer: ans,
        answerIsHtml: false,
        analysis: why,
        analysisIsHtml: false,
        images: [],
        missingImage: !!q.missingImage,
        missingPage: q.missingPage === true || /缺页/.test(stem),
        verificationStatus: status || null,
      };
      detailMap.set(id, detail);
      searchIndex.set(id, `${subName} ${chapter} ${year || ""} ${stem} ${plainOpts}`.toLowerCase());
    }
  }

  // 2) Load crypto.json (密码学专项题库)
  const cryptoFile = join(QINGDENG_DATA, "crypto.json");
  if (existsSync(cryptoFile)) {
    const data = JSON.parse(readFileSync(cryptoFile, "utf8")) as { questions?: Array<Record<string, unknown>> };
    for (const q of data.questions || []) {
      const id = String(q.id);
      if (byId.has(id)) continue;
      const kp1 = String(q.kp1 || q.kp || "密码学基础");
      const kp2 = String(q.kp2 || "").trim();
      const rawType = String(q.type || "");
      const ans = extractCryptoAns(q);
      const why = asText(q.why) || asText(q.ans);
      const stem = String(q.stem || "");

      let options: Record<string, string> | null = null;
      if (rawType !== "填空" && Array.isArray(q.opts) && q.opts.length) {
        options = {};
        q.opts.forEach((o, i) => {
          const s = String(o);
          const m = s.match(/^([A-E])[.、．]\s*/);
          const k = m ? m[1] : String.fromCharCode(65 + i);
          options![k] = m ? s.slice(m[0].length).trim() : s;
        });
      } else if (rawType === "判断") {
        options = { "√": "正确", "×": "错误" };
      }

      const subKey = "953:crypto";
      const chapKey = `953:crypto:${kp1}`;
      const leafKey = kp2 ? `953:crypto:${kp1}/${kp2}` : undefined;
      addTreeCount(subKey, "密码学", chapKey, kp1, leafKey, kp2 || undefined);

      const kind = detectQuestionKind({ questionType: options ? 1 : 2, typeLabel: rawType, options, answer: ans });
      const year = Number(q.year) > 2000 ? Number(q.year) : null;
      const status = String(q.verificationStatus || "");
      const missingImage = Boolean(q.missingImage) || /原图缺失|图缺失/.test(stem);
      const canAutoGrade =
        kind === "choice" || kind === "multi" || (kind === "fill" && isAutoGradeableFill(ans));
      const gradeable =
        q.gradeable !== false && !missingImage && status !== "needs_review" && Boolean(ans) && canAutoGrade;
      const srcPaper = String(q.paper || "").trim();
      const srcLabel = srcPaper ? `密码学 · ${srcPaper}` : String(q.src || "密码学专项");

      const summary: QuestionSummary = {
        id,
        track: "953",
        questionIndex: Number(q.n) || null,
        sourceType: "CRYPTO",
        sourceName: srcLabel,
        subjectCode: "crypto",
        subjectName: "密码学",
        chapterName: kp1,
        kpId: leafKey || chapKey,
        kpName: kp2 ? `${kp1} / ${kp2}` : kp1,
        kpIds: leafKey ? [leafKey, chapKey, subKey] : [chapKey, subKey],
        stemPreview: makePreview(stem),
        kind,
        typeLabel: rawType || (kind === "choice" ? "选择" : "综合"),
        year,
        paper: String(q.paper || q.src || ""),
        hasAnswer: Boolean(ans),
        gradeable,
        missingImage,
        verificationStatus: status || null,
      };
      summaries.push(summary);
      byId.set(id, summary);

      const plainOpts = options ? Object.entries(options).map(([k, v]) => `${k}. ${v}`).join("\n") : "";
      detailMap.set(id, {
        ...summary,
        stem,
        stemIsHtml: false,
        options,
        optionsAreHtml: false,
        answer: ans,
        answerIsHtml: false,
        analysis: why,
        analysisIsHtml: false,
        images: [],
        missingImage,
        verificationStatus: status || null,
      });
      searchIndex.set(id, `密码学 ${srcLabel} ${kp1} ${kp2} ${stem} ${plainOpts}`.toLowerCase());
    }
  }

  // Build 953 tree
  const subOrder = ["953:data_structure", "953:computer_network", "953:crypto"];
  const tree: TreeNode[] = subOrder
    .filter((sk) => treeGroups.has(sk))
    .map((sk) => {
      const m = treeGroups.get(sk)!;
      const children: TreeNode[] = [...m.entries()]
        .map(([ck, cnt]) => {
          const lm = treeLeafGroups.get(ck);
          const leafKids: TreeNode[] = lm
            ? [...lm.entries()]
                .map(([lk, lcnt]) => ({
                  id: lk,
                  name: kpNameMap.get(lk)?.name || lk,
                  count: lcnt,
                  children: [],
                }))
                .sort((a, b) => b.count - a.count)
            : [];
          return {
            id: ck,
            name: kpNameMap.get(ck)?.name || ck,
            count: cnt,
            children: leafKids,
          };
        })
        .sort((a, b) => b.count - a.count);
      return {
        id: sk,
        name: kpNameMap.get(sk)?.name || sk,
        count: children.reduce((s, c) => s + c.count, 0),
        children,
      };
    });

  // Build 953 papers from preloaded papers.json with clean categories
  const papers: PaperSummary[] = [];
  for (const p of rawPapersData.papers || []) {
    const sections: PaperSection[] = [];
    const qids: string[] = [];
    for (const sec of p.sections || []) {
      const secIds: string[] = [];
      for (const q of sec.questions || []) {
        if (q.questionKey && byId.has(q.questionKey)) secIds.push(q.questionKey);
      }
      if (!secIds.length) continue;
      sections.push({ title: sec.name || "试题", questionIds: secIds });
      qids.push(...secIds);
    }
    if (!qids.length) continue;
    const isMock = /mock|押题|模拟/i.test(p.paperId) || /模拟|押题/.test(p.title);
    const isFinalOrSet =
      /^期末:|classic|crypto-set/i.test(p.paperId) || /期末|习题集|试题集|经典题目/.test(p.title);
    const category = isMock
      ? "953 模拟与押题卷"
      : isFinalOrSet
        ? "西电期末真题与习题集"
        : "953 历年真题";
    papers.push({
      id: p.paperId,
      track: "953",
      title: p.title,
      year: p.year || null,
      category,
      durationMin: p.duration || 180,
      questionCount: qids.length,
      questionIds: qids,
      sections,
      note: p.note,
    });
  }

  return {
    summaries,
    byId,
    getDetail: (id) => detailMap.get(id) || null,
    tree,
    papers,
    kpNameMap,
    searchIndex,
  };
}

// ---------------------------------------------------------------------------
// Track 3: Math (math)
// ---------------------------------------------------------------------------

interface MathCategoryRaw {
  id: number;
  name: string;
  question_count?: number;
  children?: MathCategoryRaw[];
}

function loadMathTrack(): TrackData {
  const summaries: QuestionSummary[] = [];
  const byId = new Map<string, QuestionSummary>();
  const detailMap = new Map<string, QuestionDetail>();
  const kpNameMap = new Map<string, { name: string; parentName: string }>();
  const searchIndex = new Map<string, string>();
  let tree: TreeNode[] = [];

  if (!existsSync(QINGDENG_MATH_DATA)) {
    return { summaries, byId, getDetail: () => null, tree, papers: [], kpNameMap, searchIndex };
  }

  // Load categories tree + full ancestor index (excluding orphan; canonicalizing duplicate chapter 2723 -> 5)
  interface MathNodeMeta {
    id: string;
    name: string;
    depth: number;
    rootId: string;
    rootName: string;
    chapterId: string;
    chapterName: string;
    ancestors: string[];
  }
  const mathNodeMeta = new Map<string, MathNodeMeta>();
  const CHAPTER_CANON: Record<string, { id: string; name: string }> = {
    "2723": { id: "5", name: "线性方程组" },
  };

  const catFile = join(QINGDENG_MATH_DATA, "categories.json");
  if (existsSync(catFile)) {
    const rawCats = JSON.parse(readFileSync(catFile, "utf8")) as MathCategoryRaw[];
    const convert = (
      node: MathCategoryRaw,
      parentName: string,
      depth: number,
      root?: { id: string; name: string },
      chapter?: { id: string; name: string },
      ancestors: string[] = []
    ): TreeNode => {
      const idStr = String(node.id);
      const isOrphan = idStr === "orphan";
      const curRoot = depth === 0 ? { id: idStr, name: node.name } : root!;
      const rawChap = depth === 1 ? { id: idStr, name: node.name } : chapter;
      const curChap = rawChap ? (CHAPTER_CANON[rawChap.id] || rawChap) : curRoot;
      const nextAnc = isOrphan ? [] : [...new Set([...ancestors, curRoot.id, ...(depth >= 1 ? [curChap.id] : [])])];

      kpNameMap.set(idStr, { name: node.name, parentName });
      if (!isOrphan) {
        mathNodeMeta.set(idStr, {
          id: idStr,
          name: node.name,
          depth,
          rootId: curRoot.id,
          rootName: curRoot.name,
          chapterId: curChap.id,
          chapterName: curChap.name,
          ancestors: nextAnc,
        });
      }

      const childAnc = isOrphan ? [] : [...new Set([...nextAnc, idStr])];
      const children = (node.children || []).map((c) => convert(c, node.name, depth + 1, curRoot, curChap, childAnc));
      return {
        id: idStr,
        name: node.name,
        count: Number(node.question_count || 0),
        children,
      };
    };
    const rawTree = (Array.isArray(rawCats) ? rawCats : []).map((c) => convert(c, "数学", 0));
    // Merge duplicate chapter 2723 ("方程组") children into 5 ("线性方程组")
    for (const root of rawTree) {
      const ch5 = root.children.find((c) => c.id === "5");
      const ch2723Idx = root.children.findIndex((c) => c.id === "2723");
      if (ch5 && ch2723Idx >= 0) {
        const ch2723 = root.children[ch2723Idx];
        const existingIds = new Set(ch5.children.map((x) => x.id));
        for (const kid of ch2723.children) {
          if (!existingIds.has(kid.id)) ch5.children.push(kid);
        }
        root.children.splice(ch2723Idx, 1);
      }
    }
    tree = rawTree;
  }

  // Load math-papers.json
  const papersFile = join(QINGDENG_DATA, "math-papers.json");
  type MathPaperRaw = { paper: string; year: number; categoryId: number; review?: boolean; questions: Array<[number, number, string]> };
  const rawPapers: MathPaperRaw[] = existsSync(papersFile)
    ? JSON.parse(readFileSync(papersFile, "utf8"))
    : [];

  const slotsById = new Map<string, { paper: string; year: number; n: number }>();
  for (const p of rawPapers) {
    if (p.review) continue;
    for (const [qid, n] of p.questions || []) {
      const idStr = String(qid);
      if (!slotsById.has(idStr)) {
        slotsById.set(idStr, { paper: p.paper, year: Number(p.year), n: Number(n) });
      }
    }
  }

  const formatMathKpName = (rawName: string, chapterName: string): string => {
    const clean = (rawName || "").trim();
    if (!clean || clean === chapterName) return chapterName;
    if (
      clean === "其他" ||
      clean === "常规" ||
      clean === "普通" ||
      clean.length <= 3 ||
      /^\$[^$]+\$$/.test(clean)
    ) {
      return `${chapterName} · ${clean}`;
    }
    return clean;
  };

  const ingest = (q: Record<string, unknown>) => {
    const id = String(q.id);
    if (byId.has(id)) return;
    const rawPath = q.category_path;
    const path = Array.isArray(rawPath)
      ? rawPath.map(String).filter(Boolean)
      : typeof rawPath === "string"
        ? rawPath.split(/\s*\/\s*/).filter(Boolean)
        : [];
    const rawCatIds = Array.isArray(q.category_ids) ? (q.category_ids as number[]).map(String) : [];
    const rawPrimaryId = q.category_id ? String(q.category_id) : "";

    const override = getMathKpOverride(id);
    let subjectName = path[0] || "数学";
    let chapterName = path[1] || path[0] || subjectName;
    let primaryCatId = rawPrimaryId || rawCatIds[rawCatIds.length - 1] || chapterName;
    let kpName = path[path.length - 1] || chapterName;
    const catIdSet = new Set<string>();

    if (override) {
      subjectName = override.subjectName;
      chapterName = override.chapterName;
      primaryCatId = String(override.kpId);
      const ovMeta = mathNodeMeta.get(primaryCatId);
      kpName = formatMathKpName(override.kpName || ovMeta?.name || chapterName, chapterName);
      for (const cid of override.kpIds) catIdSet.add(String(cid));
      if (ovMeta) {
        for (const anc of ovMeta.ancestors) catIdSet.add(anc);
      }
      catIdSet.add(primaryCatId);
    } else {
      // Pick the deepest real tree node from category_ids / category_id so past-exam
      // questions (e.g. category_id=2513 "2000") map to their true knowledge point!
      const candidateIds = [...rawCatIds, ...(rawPrimaryId ? [rawPrimaryId] : [])];
      const validNodes: MathNodeMeta[] = [];
      for (const cid of candidateIds) {
        const meta = mathNodeMeta.get(cid);
        if (meta) validNodes.push(meta);
      }
      if (validNodes.length > 0) {
        validNodes.sort((a, b) => b.depth - a.depth);
        const best = validNodes[0];
        subjectName = best.rootName;
        chapterName = best.chapterName;
        primaryCatId = CHAPTER_CANON[best.id]?.id || best.id;
        kpName = formatMathKpName(best.name, chapterName);
        for (const vn of validNodes) {
          for (const anc of vn.ancestors) catIdSet.add(anc);
          catIdSet.add(CHAPTER_CANON[vn.id]?.id || vn.id);
        }
        catIdSet.add(best.rootId);
        catIdSet.add(best.chapterId);
        catIdSet.add(primaryCatId);
      } else {
        for (const cid of candidateIds) catIdSet.add(cid);
        if (primaryCatId) catIdSet.add(primaryCatId);
        const kpInfo = kpNameMap.get(primaryCatId);
        kpName = formatMathKpName(kpInfo ? kpInfo.name : kpName, chapterName);
      }
    }
    const catIds = [...catIdSet];
    kpNameMap.set(primaryCatId, { name: kpName, parentName: chapterName });

    const type = String(q.type || "subjective");
    const typeLabel =
      type === "single_choice"
        ? "选择"
        : type === "multiple_choice"
          ? "多选"
          : type === "fill_blank" || type === "fill"
            ? "填空"
            : "解答";
    const opts = optionDict(q.options);
    if (opts) {
      for (const k of Object.keys(opts)) opts[k] = rewriteMathMedia(opts[k]);
    }
    const stem = rewriteMathMedia(String(q.stem || ""));
    // Skip unrecoverable empty/header OCR stubs so they never appear in practice
    const trimmedStem = stem.trim();
    if (
      !trimmedStem ||
      trimmedStem === "题目内容" ||
      (/^题目内容为图片形式/.test(trimmedStem) && !/<img|!\[/.test(trimmedStem))
    ) {
      return;
    }
    const ans = rewriteMathMedia(asText(q.answer) || "") || null;
    const analysis = rewriteMathMedia(asText(q.explanation) || "") || null;
    const slot = slotsById.get(id);
    const kind = detectQuestionKind({ questionType: opts ? 1 : 2, typeLabel, options: opts, answer: ans });
    const sourceName = String(q.source || (slot ? `${slot.year} ${slot.paper}` : "数学题库"));
    const isMath3OnlySource =
      /数三|数学三|数3/.test(`${sourceName} ${slot?.paper || ""}`) &&
      !/数一|数学一|数1/.test(`${sourceName} ${slot?.paper || ""}`);
    const outOfMath1Syllabus =
      /(?:需求函数|供给函数|边际成本|边际收益|需求弹性|价格弹性|收益弹性|利润最大|差分方程|固定成本|平均成本|消费函数|总成本|总收益)/.test(
        stem
      ) || (isMath3OnlySource && /(?:商品|厂商|利润|成本|弹性|差分)/.test(stem));
    const missingImage =
      /(?:如图|下图|见图|\[图片\])/.test(stem) && !/<img|!\[|图形可文字描述为/.test(stem);
    const canAutoGrade =
      kind === "choice" || kind === "multi" || (kind === "fill" && isAutoGradeableFill(ans));

    const summary: QuestionSummary = {
      id,
      track: "math",
      questionIndex: slot ? slot.n : Number(q.serial) || null,
      sourceType: "MATH",
      sourceName,
      subjectCode: subjectName,
      subjectName,
      chapterName,
      kpId: primaryCatId,
      kpName,
      kpIds: catIds,
      stemPreview: makePreview(stem),
      kind,
      typeLabel,
      year: slot ? slot.year : null,
      paper: slot ? `${slot.paper}:${slot.year}` : null,
      isCore: !!q.is_core,
      hasAnswer: Boolean(ans),
      gradeable: canAutoGrade && Boolean(ans),
      missingImage,
      outOfMath1Syllabus,
    };
    summaries.push(summary);
    byId.set(id, summary);

    const plainOpts = opts ? Object.entries(opts).map(([k, v]) => `${k}. ${v}`).join("\n") : "";
    detailMap.set(id, {
      ...summary,
      stem,
      stemIsHtml: false,
      options: opts,
      optionsAreHtml: false,
      answer: ans,
      answerIsHtml: false,
      analysis,
      analysisIsHtml: false,
      images: [],
      missingImage,
    });
    searchIndex.set(id, `${subjectName} ${chapterName} ${kpName} ${q.source || ""} ${stem}`.toLowerCase());
  };

  const shardDir = join(QINGDENG_MATH_DATA, "shards");
  if (existsSync(shardDir)) {
    const shards = readdirSync(shardDir).sort();
    for (const f of shards) {
      if (!f.endsWith(".json") || f.startsWith("._")) continue;
      try {
        const rows = JSON.parse(readFileSync(join(shardDir, f), "utf8")) as Array<Record<string, unknown>>;
        for (const r of rows) ingest(r);
      } catch {}
    }
  }
  const extraFile = join(QINGDENG_DATA, "math-exam-extra.json");
  if (existsSync(extraFile)) {
    try {
      const rows = JSON.parse(readFileSync(extraFile, "utf8")) as Array<Record<string, unknown>>;
      for (const r of rows) ingest(r);
    } catch {}
  }

  const papers: PaperSummary[] = rawPapers
    .map((p, idx) => {
      const slots = (p.questions || [])
        .map(([qid, n]) => ({ id: String(qid), n: Number(n) || 0 }))
        .filter((s) => byId.has(s.id));
      const qids = slots.map((s) => s.id);
      const sections: PaperSection[] = [];
      if (!p.review && /数[一二三]/.test(p.paper || "")) {
        const choice = slots.filter((s) => s.n >= 1 && s.n <= 10).map((s) => s.id);
        const fill = slots.filter((s) => s.n >= 11 && s.n <= 16).map((s) => s.id);
        const essay = slots.filter((s) => s.n >= 17).map((s) => s.id);
        const covered = new Set([...choice, ...fill, ...essay]);
        const rest = slots.filter((s) => !covered.has(s.id)).map((s) => s.id);
        if (choice.length) sections.push({ title: "选择题", questionIds: choice });
        if (fill.length) sections.push({ title: "填空题", questionIds: fill });
        if (essay.length) sections.push({ title: "解答题", questionIds: essay });
        if (rest.length) sections.push({ title: "试题", questionIds: rest });
      }
      return {
        id: p.review ? `math:review:${idx}` : `math:${p.paper}:${p.year}`,
        track: "math" as TrackId,
        title: p.review ? p.paper : `${p.year} 年考研数学 · ${p.paper}`,
        year: Number(p.year) || null,
        category: p.review ? "错题强化复习卷" : `${p.paper}真题`,
        durationMin: p.review ? Math.min(180, Math.max(30, qids.length * 4)) : 180,
        questionCount: qids.length,
        questionIds: qids,
        sections: sections.length ? sections : undefined,
        isReview: !!p.review,
      };
    })
    .filter((p) => p.questionCount > 0);

  return {
    summaries,
    byId,
    getDetail: (id) => detailMap.get(id) || null,
    tree,
    papers,
    kpNameMap,
    searchIndex,
  };
}

// ---------------------------------------------------------------------------
// Track 4: English (en)
// ---------------------------------------------------------------------------

function loadEnglishTrack(): TrackData {
  const summaries: QuestionSummary[] = [];
  const byId = new Map<string, QuestionSummary>();
  const detailMap = new Map<string, QuestionDetail>();
  const kpNameMap = new Map<string, { name: string; parentName: string }>();
  const searchIndex = new Map<string, string>();

  const enFile = join(QINGDENG_DATA, "english.json");
  if (!existsSync(enFile)) {
    return { summaries, byId, getDetail: () => null, tree: [], papers: [], kpNameMap, searchIndex };
  }

  const data = JSON.parse(readFileSync(enFile, "utf8")) as {
    questions?: Array<Record<string, unknown>>;
    passages?: Array<Record<string, unknown>>;
  };

  type Pair = { en: string; zh: string; lines?: Array<{ en: string; zh: string }> };
  const zhPath = join(QINGDENG_DATA, "en-zh.json");
  const zhRaw: Record<string, unknown> = existsSync(zhPath) ? JSON.parse(readFileSync(zhPath, "utf8")) : {};
  const zhAll: Record<string, { zh?: string; sents?: Pair[]; paras?: Pair[] }> = {};
  for (const [k, v] of Object.entries(zhRaw)) {
    zhAll[k] = typeof v === "string" ? { zh: v } : (v as { zh?: string; sents?: Pair[]; paras?: Pair[] });
  }

  const keyPath = join(QINGDENG_DATA, "en-keys.json");
  const keysAll: Record<string, Record<string, unknown>> = existsSync(keyPath)
    ? JSON.parse(readFileSync(keyPath, "utf8"))
    : {};

  const psgMap = new Map<string, Record<string, unknown>>();
  for (const p of data.passages || []) psgMap.set(String(p.id), p);

  const paperMap = new Map<string, { paper: string; year: number; groups: Map<string, string[]> }>();
  const treeMap = new Map<string, Map<string, number>>();
  const textKey = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, "");

  for (const q of data.questions || []) {
    const typ = String(q.type || "");
    if (!typ) continue;
    const id = String(q.id);
    const paper = String(q.paper || "英语一");
    const year = Number(q.year) || null;
    const pid = q.passageId ? String(q.passageId) : "";
    const p = pid ? psgMap.get(pid) : undefined;
    const z = pid ? zhAll[pid] : undefined;
    const paras =
      z?.paras && textKey(z.paras.map((s) => s.en).join(" ")) === textKey(String(p?.text || ""))
        ? z.paras
        : null;
    const safePairs =
      !paras &&
      z?.sents &&
      (!p?.sourceUrl || textKey(z.sents.map((s) => s.en).join(" ")) === textKey(String(p.text || "")));

    const key = keysAll[id] || {};
    const opts = optionDict(q.opts);
    if (opts) {
      for (const k of Object.keys(opts)) {
        opts[k] = opts[k].replace(/^[A-Ha-h][.、．]\s*/, "");
      }
    }
    const ans = asText(key.ans) || asText(q.ans);
    const why = asText(key.why) || asText(q.why);
    const stem = String(q.stem || "");

    const kpPaper = `en:${paper}`;
    const kpType = `en:${paper}:${typ}`;
    kpNameMap.set(kpPaper, { name: paper, parentName: "英语" });
    kpNameMap.set(kpType, { name: `${paper} · ${typ}`, parentName: paper });
    if (year) {
      kpNameMap.set(`en:${paper}:${year}`, { name: `${year}年`, parentName: paper });
    }

    if (!treeMap.has(paper)) treeMap.set(paper, new Map());
    const tm = treeMap.get(paper)!;
    tm.set(typ, (tm.get(typ) || 0) + 1);

    if (year) {
      const pKey = `en:${paper}:${year}`;
      if (!paperMap.has(pKey)) paperMap.set(pKey, { paper, year, groups: new Map() });
      const g = paperMap.get(pKey)!.groups;
      if (!g.has(typ)) g.set(typ, []);
      g.get(typ)!.push(id);
    }

    const kind = detectQuestionKind({ questionType: opts ? 1 : 2, typeLabel: typ, options: opts, answer: ans });
    const summary: QuestionSummary = {
      id,
      track: "en",
      questionIndex: Number(q.n) || null,
      sourceType: "EN",
      sourceName: `${paper} ${year || ""} 真题`.trim(),
      subjectCode: paper,
      subjectName: paper,
      chapterName: typ,
      kpId: kpType,
      kpName: `${paper} · ${typ}`,
      kpIds: year ? [kpType, `en:${paper}:${year}`, kpPaper] : [kpType, kpPaper],
      stemPreview: makePreview(stem) || `${paper} ${year} ${typ} #${q.n || ""}`,
      kind,
      typeLabel: typ,
      year,
      paper: year ? `en:${paper}:${year}` : paper,
      passageId: pid || null,
      hasAnswer: Boolean(ans),
      gradeable: kind === "choice" && Boolean(ans),
    };
    summaries.push(summary);
    byId.set(id, summary);

    const passageText = p ? String(p.text || "") : null;
    const plainOpts = opts ? Object.entries(opts).map(([k, v]) => `${k}. ${v}`).join("\n") : "";
    detailMap.set(id, {
      ...summary,
      stem,
      stemIsHtml: false,
      options: opts,
      optionsAreHtml: false,
      answer: ans,
      answerIsHtml: false,
      analysis: why,
      analysisIsHtml: false,
      images: Array.isArray(q.images) ? q.images.map(String) : [],
      passage: passageText,
      passageZh: z?.zh || (p ? asText(p.zh) : null),
      sents: paras || (safePairs ? z?.sents || null : null),
      stemZh: asText(key.stemZh) || asText(q.stemZh),
      optZh: (key.optZh as Record<string, string>) || null,
      missingImage: !!q.missingImage,
    });
    searchIndex.set(id, `${paper} ${year || ""} ${typ} ${stem} ${plainOpts}`.toLowerCase());
  }

  const tree: TreeNode[] = ["英语二", "英语一"]
    .filter((p) => treeMap.has(p))
    .map((p) => {
      const m = treeMap.get(p)!;
      const children: TreeNode[] = [...m.entries()].map(([typ, cnt]) => ({
        id: `en:${p}:${typ}`,
        name: typ,
        count: cnt,
        children: [],
      }));
      return {
        id: `en:${p}`,
        name: p,
        count: children.reduce((s, c) => s + c.count, 0),
        children,
      };
    });

  const EN_TYPE_ORDER = ["完形填空", "阅读理解", "新题型", "翻译", "写作", "小作文", "大作文"];
  const papers: PaperSummary[] = [...paperMap.entries()]
    .sort((a, b) => (a[1].paper === b[1].paper ? b[1].year - a[1].year : a[1].paper === "英语二" ? -1 : 1))
    .map(([id, p]) => {
      const types = [...p.groups.keys()].sort((a, b) => {
        const ia = EN_TYPE_ORDER.indexOf(a);
        const ib = EN_TYPE_ORDER.indexOf(b);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      });
      const sections = types.map((t) => ({ title: t, questionIds: p.groups.get(t)! }));
      return {
        id,
        track: "en" as TrackId,
        title: `${p.year} 年考研${p.paper}真题`,
        year: p.year,
        category: `${p.paper}真题`,
        durationMin: 180,
        questionCount: sections.reduce((n, s) => n + s.questionIds.length, 0),
        questionIds: sections.flatMap((s) => s.questionIds),
        sections,
      };
    });

  return {
    summaries,
    byId,
    getDetail: (id) => detailMap.get(id) || null,
    tree,
    papers,
    kpNameMap,
    searchIndex,
  };
}

// ---------------------------------------------------------------------------
// Handbook loader
// ---------------------------------------------------------------------------

async function loadHandbook(): Promise<HandbookBook[]> {
  const candidates = [
    join(APP_ROOT, "data", "handbook-data.js"),
    join(QINGDENG_ROOT, "web", "handbook-data.js"),
  ];
  const file = candidates.find((p) => existsSync(p));
  if (!file) return [];
  try {
    const mod = await import(file);
    return Array.isArray(mod.handbookBooks) ? (mod.handbookBooks as HandbookBook[]) : [];
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Offline curated Politics Bank
// ---------------------------------------------------------------------------

function loadPoliticsTrack(): TrackData {
  const summaries: QuestionSummary[] = [];
  const byId = new Map<string, QuestionSummary>();
  const detailMap = new Map<string, QuestionDetail>();
  const kpNameMap = new Map<string, { name: string; parentName: string }>();
  const searchIndex = new Map<string, string>();

  const polCoreFile = join(APP_ROOT, "data", "curated", "questions_pol.json");
  const polXb8File = join(APP_ROOT, "data", "curated", "pol_xb8.json");
  type PolRow = {
    id: string;
    stem: string;
    type: string;
    subject: string;
    chapter: string;
    kpId: string;
    kpName: string;
    kpIds?: string[];
    options: Record<string, string> | null;
    answer: string | null;
    analysis: string | null;
    source: string;
    isCore?: boolean;
    set?: number;
    setName?: string;
    number?: number;
    paper?: string | null;
    year?: number | null;
  };
  const coreRows: PolRow[] = existsSync(polCoreFile) ? JSON.parse(readFileSync(polCoreFile, "utf8")) : [];
  const xb8Rows: PolRow[] = existsSync(polXb8File) ? JSON.parse(readFileSync(polXb8File, "utf8")) : [];
  const rows: PolRow[] = [...coreRows, ...xb8Rows];

  const subjectMap = new Map<string, Map<string, QuestionSummary[]>>();
  const xb8BySet = new Map<number, { setName: string; items: Array<{ number: number; id: string; kind: QuestionSummary["kind"] }> }>();
  for (const q of rows) {
    if (!q.id || byId.has(q.id)) continue;
    const subjectName = q.subject || "考研政治综合";
    const chapterName = q.chapter || subjectName;
    const subjectNodeId = `pol:${subjectName}`;
    const chapterNodeId = `pol:${subjectName}:${chapterName}`;
    const kpId = q.kpId || `pol:${subjectName}:${chapterName}:${q.kpName}`;
    const kpName = q.kpName || chapterName;
    const kpIds = [
      ...new Set([
        subjectNodeId,
        chapterNodeId,
        kpId,
        ...(Array.isArray(q.kpIds) ? q.kpIds.map(String) : []),
      ]),
    ];
    const options = q.options && typeof q.options === "object" ? q.options : null;
    const kind = q.type === "subjective"
      ? "subjective"
      : q.type === "multiple_choice"
        ? "multi"
        : q.type === "fill_blank" || q.type === "fill"
          ? "fill"
          : options ? "choice" : "subjective";
    const typeLabel = kind === "choice" || kind === "multi"
      ? (kind === "multi" ? "多选" : "选择")
      : kind === "fill"
        ? "填空"
        : "主观题";

    kpNameMap.set(subjectNodeId, { name: subjectName, parentName: "考研政治" });
    kpNameMap.set(chapterNodeId, { name: chapterName, parentName: subjectName });
    kpNameMap.set(kpId, { name: kpName, parentName: chapterName });
    const setNum = typeof q.set === "number" && q.set >= 1 ? q.set : null;
    const setLabel = q.setName || (setNum ? String(setNum) : "");
    const paperName =
      q.paper ||
      (setNum ? `2027肖八 · 第${setNum}套` : null);
    const summary: QuestionSummary = {
      id: q.id,
      track: "pol",
      questionIndex:
        typeof q.number === "number" && q.number > 0
          ? q.number
          : Number(q.id.match(/(\d+)$/)?.[1] || 0) || null,
      sourceType: setNum ? "肖八8套卷" : "核心精修",
      sourceName: q.source || (setNum ? "2027考研政治冲刺8套卷（肖八）" : "27考研政治一页纸"),
      subjectCode: subjectName,
      subjectName,
      chapterName,
      kpId,
      kpName,
      kpIds,
      stemPreview: makePreview(q.stem),
      kind,
      typeLabel,
      year: typeof q.year === "number" ? q.year : (setNum ? 2027 : null),
      paper: paperName,
      isCore: q.isCore !== false,
      hasAnswer: Boolean(q.answer),
      gradeable:
        Boolean(q.answer) &&
        (kind === "choice" || kind === "multi" || (kind === "fill" && isAutoGradeableFill(q.answer))),
      verificationStatus: "verified",
    };
    summaries.push(summary);
    byId.set(q.id, summary);
    if (setNum) {
      if (!xb8BySet.has(setNum)) xb8BySet.set(setNum, { setName: setLabel || String(setNum), items: [] });
      xb8BySet.get(setNum)!.items.push({
        number: summary.questionIndex || 0,
        id: q.id,
        kind,
      });
    }

    detailMap.set(q.id, {
      ...summary,
      stem: q.stem,
      stemIsHtml: false,
      options,
      optionsAreHtml: false,
      answer: q.answer || null,
      answerIsHtml: false,
      analysis: q.analysis || null,
      analysisIsHtml: false,
      images: [],
      missingImage: false,
      verificationStatus: "verified",
    });
    searchIndex.set(q.id, `${subjectName} ${chapterName} ${kpName} ${paperName || ""} ${q.stem}`.toLowerCase());

    if (!subjectMap.has(subjectName)) subjectMap.set(subjectName, new Map());
    const chapterMap = subjectMap.get(subjectName)!;
    if (!chapterMap.has(chapterName)) chapterMap.set(chapterName, []);
    chapterMap.get(chapterName)!.push(summary);
  }

  const tree: TreeNode[] = [...subjectMap.entries()].map(([subjectName, chapterMap]) => ({
    id: `pol:${subjectName}`,
    name: subjectName,
    count: [...chapterMap.values()].reduce((n, xs) => n + xs.length, 0),
    children: [...chapterMap.entries()].map(([chapterName, xs]) => ({
      id: `pol:${subjectName}:${chapterName}`,
      name: chapterName,
      count: xs.length,
      children: [...new Map(xs.map((x) => [x.kpId, x])).values()].map((x) => ({
        id: x.kpId,
        name: x.kpName,
        count: xs.filter((y) => y.kpId === x.kpId).length,
        children: [],
      })),
    })),
  }));

  const subjects = [
    "马克思主义基本原理",
    "毛泽东思想和中国特色社会主义理论体系概论",
    "习近平新时代中国特色社会主义思想概论",
    "中国近现代史纲要",
    "思想道德与法治",
    "形势与政策以及当代世界经济与政治",
  ];
  const papers: PaperSummary[] = [];

  // 1. 肖八 8 套卷：先列 8 套完整卷，再列 8 套选择题速刷卷
  const sortedXb8Sets = [...xb8BySet.entries()].sort((a, b) => a[0] - b[0]);
  for (const [setNum, info] of sortedXb8Sets) {
    const ordered = info.items.slice().sort((a, b) => a.number - b.number);
    const allIds = ordered.map((x) => x.id);
    papers.push({
      id: `pol:xb8:set${setNum}`,
      track: "pol",
      title: `2027 肖八 · 第${info.setName}套（完整 ${allIds.length} 题）`,
      year: 2027,
      category: "2027 肖八冲刺8套卷",
      durationMin: 180,
      questionCount: allIds.length,
      questionIds: allIds,
    });
  }
  for (const [setNum, info] of sortedXb8Sets) {
    const choiceIds = info.items
      .filter((x) => x.kind !== "subjective")
      .sort((a, b) => a.number - b.number)
      .map((x) => x.id);
    if (choiceIds.length > 0) {
      papers.push({
        id: `pol:xb8:choice:set${setNum}`,
        track: "pol",
        title: `2027 肖八 · 第${info.setName}套选择题（${choiceIds.length} 题速刷）`,
        year: 2027,
        category: "2027 肖八 · 选择题专项",
        durationMin: 45,
        questionCount: choiceIds.length,
        questionIds: choiceIds,
      });
    }
  }

  // 2. 政治核心精修综合卷
  const coreOnlyIds = summaries.filter((q) => !q.id.startsWith("xb8-")).map((q) => q.id);
  if (coreOnlyIds.length) {
    papers.push({
      id: "pol:curated:full",
      track: "pol",
      title: `政治核心精修 ${coreOnlyIds.length} 题 · 综合卷`,
      year: null,
      category: "离线精编综合卷",
      durationMin: 180,
      questionCount: coreOnlyIds.length,
      questionIds: coreOnlyIds,
    });
  }

  // 3. 六科专项卷
  for (let idx = 0; idx < subjects.length; idx++) {
    const subject = subjects[idx];
    const qids = summaries.filter((q) => q.subjectName === subject).map((q) => q.id);
    if (!qids.length) continue;
    papers.push({
      id: `pol:subject:${idx + 1}:${subject}`,
      track: "pol",
      title: `政治专项 · ${subject
        .replace("和中国特色社会主义理论体系概论", "和中特")
        .replace("以及当代世界经济与政治", "及当代")}`,
      year: null,
      category: `${subject}专项卷`,
      durationMin: subject === "思想道德与法治" || subject.includes("形势与政策") ? 60 : 90,
      questionCount: qids.length,
      questionIds: qids,
    });
  }

  return { summaries, byId, getDetail: (id) => detailMap.get(id) || null, tree, papers, kpNameMap, searchIndex };
}

// ---------------------------------------------------------------------------
// Singleton Registry
// ---------------------------------------------------------------------------

const t0 = Date.now();
const csTrack = loadCsTrack();
const xdu953Track = load953Track();
const mathTrack = loadMathTrack();
const enTrack = loadEnglishTrack();
const polTrack = loadPoliticsTrack();

export const CATALOG: Record<TrackId, TrackData> = {
  cs: csTrack,
  "953": xdu953Track,
  math: mathTrack,
  en: enTrack,
  pol: polTrack,
};

let handbookBooksCache: HandbookBook[] = await loadHandbook();

export function getHandbookBooks(): HandbookBook[] {
  return handbookBooksCache;
}

// ---------------------------------------------------------------------------
// Legacy content hygiene
// Baked in at catalog load: strips source citations, OCR/editorial notes and
// answer echoes that came from the raw scanned banks. Never surfaced as a UI
// action and never re-run while the user practises.
// ---------------------------------------------------------------------------

const SOURCE_LINE_RE =
  /^[ \t]*(?:\*\*)?(?:参考(?:解析|范文|译文)?来源|题目来源|资料来源|素材来源|原文来源|来源)(?:\*\*)?[：:][^\n]*(?:\n|$)/gm;
const BOOK_NOTE_RE =
  /册子|旧稿|本稿|回忆版|原稿|原册|原答案|题库编号|已逐题审读|独立复算|异议见解析|校订说明|原题缺空上下文|保留供追溯|供追溯|题目缺陷|原题按单选/;

// Legacy HTML fields sometimes contain a bare comparison such as "0<E<255".
// A literal "<" followed by a letter makes the browser treat the rest as a tag
// and swallow the explanation. Escape those, but leave real HTML tags alone.
const HTML_TAG_AT_START_RE =
  /^<\/?(?:a|abbr|b|blockquote|br|button|center|code|dd|del|details|div|dl|dt|em|figcaption|figure|font|h[1-6]|hr|i|img|ins|kbd|li|mark|ol|p|pre|q|s|section|small|span|strong|sub|summary|sup|table|tbody|td|tfoot|th|thead|tr|u|ul|var|svg|g|path|rect|line|circle|ellipse|polygon|polyline|text|tspan|defs|marker|math|semantics|mrow|mi|mo|mn|mfrac|msqrt|mtext|msup|msub|msubsup|mspace|mtable|mtr|mtd|mover|munder|annotation)(?=[\s/>])/i;

function escapeBareHtmlLt(html: string): string {
  return html.replace(/<(?=[A-Za-z])/g, (match, offset: number) =>
    HTML_TAG_AT_START_RE.test(html.slice(offset)) ? match : "&lt;"
  );
}

function cleanLegacyText(text: string, track: TrackId, isHtml: boolean): string {
  if (!text) return text;
  let s = text.replace(/\r\n/g, "\n");
  if (track === "cs") {
    s = s
      .replace(/<pattern\b[^>]*id="watermark-pattern"[^>]*>[\s\S]*?<\/pattern>/gi, "")
      .replace(/<rect\b[^>]*fill="url\(#watermark-pattern\)"[^>]*>\s*<\/rect>/gi, "")
      .replace(/<rect\b[^>]*fill="url\(#watermark-pattern\)"[^>]*\/>/gi, "")
      .replace(/408真题系统/g, "")
      // draw.io exports embed the whole mxfile XML in an SVG content attribute;
      // the visible shapes are already child nodes, so drop the metadata.
      .replace(/(<svg\b[^>]*?)\scontent=(?:"[^"]*"|'[^']*')/gi, "$1")
      .replace(/<!DOCTYPE html>/gi, "");
  }
  // Legacy content points at /953-img and /953-figs without the /static mount.
  s = s.replace(/(["'(])\/(953-img|953-figs)\//g, "$1/static/$2/");
  if (isHtml) return escapeBareHtmlLt(s);
  s = s.replace(/【待统一删除[^】]*】/g, "");
  s = s.replace(/【待补充图形[^】]*】/g, "");
  s = s.replace(SOURCE_LINE_RE, "");
  // A few legacy records parsed "\alpha" as C-style "\a" (BEL) + "lpha";
  // put the backslash and the eaten "a" back before dropping other controls.
  s = s.replace(/\u0007/g, "\\a").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
  s = s.replace(/\\newline\b/g, "\n");
  s = s.replace(/\\n(?=[\u4e00-\u9fff$（(])/g, "\n");
  // Legacy records also stored a literal "\n" after Chinese punctuation
  // before a Latin-script formula fragment ("因此，\nx = 3").
  s = s.replace(/(?<=[。；，、！？：])\\n(?=[A-Za-z])/g, "\n");
  if (track === "953") {
    s = s.replace(/\*?（[^（）\n]*(?:OCR|册子|旧稿|本稿|回忆版|原稿|原册)[^（）\n]*）\*?/g, "");
    const parts = s.split(/(?<=[。；！？!?]|\n)/);
    s = parts.filter((p) => !BOOK_NOTE_RE.test(p)).join("");
    s = s.replace(/OCR[^。；\n]{0,90}?(?:校为|改为|应为|作|写作|写成)[^。；\n]*[。；]?/g, "");
    s = s.replace(/【校】|【改】/g, "");
    // Editorial remarks about the transcription process are not part of the
    // question or its explanation.
    s = s.replace(/原句“代表”是病句，已删除。?/g, "")
      .replace(/图已补入，无须“缺图”标记。?/g, "")
      .replace(/【缺图：图4 IP 分组头结构】/g, "IPv4 分组头采用标准 20 字节首部。")
      .replace(/该原始字节中的分片字段为/g, "帧中的分片字段为")
      .replace(/旧解析说“需要时修改片偏移来分片”，遗漏了本帧明确的DF限制。/g, "由于本帧 DF=1，不能分片。")
      .replace(/题中给出的字段足以完成解析，原IPv4头布局示意未转录不影响这些小问。?/g, "");
  }
  if (track === "math") {
    // Standalone LaTeX environments in legacy answers/analyses were stored
    // without math delimiters; wrap them so KaTeX can typeset the table.
    s = s.replace(
      /(^|\n)(\\begin\{([a-zA-Z*]+)\}[\s\S]*?\\end\{\3\})(?=\n|$)/g,
      (match, pre, body, _env, offset) => {
        // Never double-wrap a block that already sits inside $$ ... $$.
        const before = s.slice(0, offset as number);
        const displayMarkers = (before.match(/(?<!\\)\$\$/g) || []).length;
        if (displayMarkers % 2 === 1) return match;
        return `${pre}$$\n${body}\n$$`;
      }
    );
    // A short answer that is pure TeX (e.g. "-\frac32") also needs delimiters.
    if (
      s.length <= 500 &&
      /\\(?!begin\{)/.test(s) &&
      !s.includes("$") &&
      !/[一-鿿]/.test(s)
    ) {
      s = `$${s}$`;
    }
    s = s.replace(/\*\*题面勘误说明\*\*[\s\S]*?(?=\*\*解法|$)/, "");
    const parts = s.split(/(?<=[。；！？!?]|\n)/);
    s = parts
      .filter(
        (p) =>
          !/源题选项校正说明|校订说明|原题严谨性说明|题目缺陷|题面勘误说明|修正依据|修正建议|第二问题意勘正|旧稿|保留供追溯|原答案给|原有文字解析保留/.test(
            p
          )
      )
      .join("");
    s = s.replace(/原始参考答案图片保留源资料写法[^\n]*\n?/g, "");
    // Remove references to the scanned source book and fold its errata into
    // direct solution statements. Nothing about "原卷/原图/原答案" belongs in
    // the student-facing explanation.
    s = s
      .replace(/如原卷所示/g, "如图所示")
      .replace(/第7题原卷选项图/g, "第7题选项图")
      .replace(/交通流量网络示意图（原卷）/g, "交通流量网络示意图")
      .replace(/原卷分母写作/g, "题中分母为")
      .replace(/原卷未写明方程的适用区间，以上在题目所求的/g, "本题在题目所求的")
      .replace(/原卷默认总体方差非零；/g, "题设默认总体方差非零；")
      .replace(/原卷写的是/g, "题中为")
      .replace(/原卷没有写出 \$p\$ 的范围；/g, "题中默认 $0<p<1$；")
      .replace(/原卷未明说截点均匀，以上答案依赖此通常约定；/g, "以上答案依赖“截点均匀”这一通常约定；")
      .replace(/原卷样本量为/g, "本题样本量为")
      .replace(/原卷记号/g, "题中记号")
      .replace(/便得到原答案中的矩阵/g, "便得到矩阵")
      .replace(/本题原解析中的待求量/g, "本题待求量")
      .replace(/即原答案也可写成/g, "即也可写成")
      .replace(/原始参考答案中保留绝对值的写法也等价。/g, "保留绝对值的写法也等价。")
      .replace(/原图勘误：[^。]*。/g, "")
      .replace(/原始参考答案勘误：[^。]*。/g, "")
      .replace(/原始参考答案第 1 张图[^。]*。该图[^。]*。/g, "")
      .replace(/原参考解答中将[^。]*。/g, "")
      .replace(/原参考图末尾的[^。]*。/g, "")
      .replace(/\n*相对于线性无关的[^\n]*原正确答案[^\n]*/g, "")
      .replace(/\n*\*\*与原参考图的写法核对。\*\*[\s\S]*$/, "")
      .replace(/\n*\*\*原参考图（备查）\*\*[\s\S]*$/, "")
      .replace(/\n*\*\*原参考图勘误\*\*[\s\S]*$/, "");
  }
  s = s.replace(/\n*\[[^\]\n]{0,200}\]\(https?:\/\/[^\s)]+\)\s*$/g, "");
  // Legacy math analyses append scraped archive material (original answer
  // scans, errata about the printed page) after the edited solution. It is
  // source-book apparatus, not part of the question, so keep it out of the UI.
  s = s.replace(/\n*#{1,6}\s*原始参考答案[^\n]*[\s\S]*$/, "");
  s = s.replace(/\n*\*\*原参考解答\*\*[\s\S]*$/, "");
  s = s.replace(/\n*以下原始参考答案[^\n]*\n?[\s\S]*$/, "");
  s = s.replace(/\n*!\[(?:原始参考答案|原参考解答|原题扫描图)[^\]]*\]\([^)]*\)\s*$/g, "");
  s = s.replace(/\n*\*\*(?:原图勘误|原参考图勘误|原参考解答勘误|原始参考答案勘误|题面校对|勘误说明|速查勘误|版本说明)[^*]*\*\*[\s\S]*$/, "");
  s = s.replace(/\n*说明：题源图片[\s\S]*$/, "");
  s = s.replace(/\n*即使暂时无法显示下方图片[^\n]*/g, "");
  return s
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * Curated math analyses were built from the legacy detail, so some of them still
 * carry the source book's trailing apparatus (original answer scans, errata
 * about the printed page, links to the reference PDF). Curated overlays are
 * applied after cleanLegacyText, so strip it again on the merged result.
 */
function stripMathSourceApparatus(text: string | null): string | null {
  if (!text) return text;
  let s = text;
  s = s.replace(/\n*#{1,6}\s*原始参考答案[^\n]*[\s\S]*$/, "");
  s = s.replace(/\n*以下原始参考答案[^\n]*\n?[\s\S]*$/, "");
  s = s.replace(/\n*以下图片按源文件顺序保留。[^\n]*/g, "");
  s = s.replace(/\n*!\[[^\]]{0,60}(?:参考答案|原参考解答|原题扫描|源题图片)[^\]]*\]\([^)]*\)\s*$/g, "");
  return s.trim();
}

/** Drop the answer letter / short answer echoed at the very top of analysis. */
function stripAnswerEcho(answer: string | null, analysis: string | null, analysisIsHtml: boolean): string | null {
  if (!answer || !analysis || analysisIsHtml) return analysis;
  const ans = stripToPlain(answer).trim();
  if (!ans) return analysis;
  const body = analysis.trimStart();
  if (ans.length <= 4 && /^[A-H]{1,4}$/i.test(ans)) {
    const echo = new RegExp(`^${ans}\\s*(?:\\n+|[。．.：:]\\s*)`, "i");
    if (echo.test(body)) return body.replace(echo, "").trimStart();
  } else if (body.startsWith(ans)) {
    const rest = body.slice(ans.length);
    if (/^\s*\n/.test(rest)) return rest.replace(/^\s*\n+/, "");
  }
  if (stripToPlain(body).trim() === ans) return null;
  return analysis;
}

function sanitizeCatalogLegacyText() {
  for (const track of ["cs", "953", "math", "en", "pol"] as TrackId[]) {
    const td = CATALOG[track];
    for (const summary of td.summaries) {
      const detail = td.getDetail(summary.id);
      if (!detail) continue;
      const nextStem = detail.stem ? cleanLegacyText(detail.stem, track, detail.stemIsHtml) : detail.stem;
      const nextAnswer = detail.answer ? cleanLegacyText(detail.answer, track, detail.answerIsHtml) : detail.answer;
      const cleanedAnalysis = detail.analysis
        ? cleanLegacyText(detail.analysis, track, detail.analysisIsHtml)
        : detail.analysis;
      let nextAnalysis = stripAnswerEcho(nextAnswer, cleanedAnalysis, detail.analysisIsHtml);
      if (nextAnalysis && !nextAnalysis.trim()) nextAnalysis = null;

      const changed =
        nextStem !== detail.stem || nextAnswer !== detail.answer || nextAnalysis !== detail.analysis;
      if (!changed) continue;
      detail.stem = nextStem;
      detail.answer = nextAnswer;
      detail.analysis = nextAnalysis;
      summary.stemPreview = makePreview(nextStem);
      if (nextAnswer) summary.hasAnswer = true;
    }
  }
}

sanitizeCatalogLegacyText();

export function applyCuratedToCatalogSummaries() {
  // The effective detail is the single source of truth for every derived summary field,
  // so listing, grading and eligibility can never disagree with what the detail API returns.
  for (const track of ["cs", "953", "math", "en", "pol"] as TrackId[]) {
    const td = CATALOG[track];
    const hidden: string[] = [];
    for (const s of td.summaries) {
      const curated = getCuratedQuestionOverlay(track, s.id);
      if (!curated) continue;
      if (curated.hide) {
        hidden.push(s.id);
        continue;
      }
      const eff = getEffectiveQuestionDetail(track, s.id);
      if (!eff) continue;
      s.stemPreview = makePreview(eff.stem);
      s.kind = eff.kind;
      if ((eff.kind === "choice" || eff.kind === "multi") && ["解答", "综合", "主观"].includes(s.typeLabel)) {
        s.typeLabel = eff.kind === "multi" ? "多选" : "选择";
      }
      s.hasAnswer = eff.hasAnswer;
      s.gradeable = eff.gradeable;
      s.missingImage = Boolean(eff.missingImage);
      s.missingPage = Boolean(eff.missingPage);
      s.verificationStatus = eff.verificationStatus;
    }
    if (hidden.length > 0) {
      const hiddenSet = new Set(hidden);
      td.summaries = td.summaries.filter((s) => !hiddenSet.has(s.id));
      for (const id of hidden) {
        td.byId.delete(id);
        td.searchIndex.delete(id);
      }
      // Papers are printed and timed as a whole, so they must not reference removed questions.
      for (const p of td.papers) {
        const nextIds = p.questionIds.filter((qid) => !hiddenSet.has(qid));
        if (nextIds.length !== p.questionIds.length) {
          p.questionIds = nextIds;
          p.questionCount = nextIds.length;
        }
      }
      td.papers = td.papers.filter((p) => p.questionCount > 0);
    }
  }
}

applyCuratedToCatalogSummaries();

export interface MergedHandbookItem extends HandbookItem {
  overrideId?: string;
  isRefined?: boolean;
  isCustom?: boolean;
  pinnedQuestions?: Array<{
    track: TrackId;
    questionId: string;
    note: string;
    stemPreview: string;
    createdAt: number;
  }>;
}

export interface MergedHandbookBook {
  id: string;
  name: string;
  blurb?: string;
  chapters: Array<{
    id: string;
    t: string;
    items: MergedHandbookItem[];
  }>;
}

const BOOK_PRIORITY = ["crypto", "ds", "cn", "math", "mathf", "enw", "pol"];

export function getMergedHandbookBooks(userId?: number): MergedHandbookBook[] {
  const overrides = appDb
    .query(
      "SELECT id, book_id, chapter_id, chapter_title, item_index, title, body, summary, is_custom FROM handbook_overrides ORDER BY updated_at ASC"
    )
    .all() as Array<{
    id: string;
    book_id: string;
    chapter_id: string;
    chapter_title: string;
    item_index: number;
    title: string;
    body: string;
    summary: string;
    is_custom: number;
  }>;

  const links = userId
    ? (appDb
        .query(
          "SELECT book_id, chapter_id, item_title, track, question_id, note, created_at FROM handbook_links WHERE user_id = ? ORDER BY created_at DESC"
        )
        .all(userId) as Array<{
        book_id: string;
        chapter_id: string;
        item_title: string;
        track: string;
        question_id: string;
        note: string;
        created_at: number;
      }>)
    : [];

  const linkMap = new Map<
    string,
    Array<{ track: TrackId; questionId: string; note: string; stemPreview: string; createdAt: number }>
  >();
  for (const l of links) {
    const key = `${l.book_id}::${l.chapter_id}::${l.item_title}`;
    if (!linkMap.has(key)) linkMap.set(key, []);
    const qSum = CATALOG[l.track as TrackId]?.byId.get(l.question_id);
    linkMap.get(key)!.push({
      track: l.track as TrackId,
      questionId: l.question_id,
      note: l.note,
      stemPreview: qSum?.stemPreview || l.question_id,
      createdAt: l.created_at,
    });
  }

  const ovByIdx = new Map<string, (typeof overrides)[number]>();
  const customByChapter = new Map<string, Array<(typeof overrides)[number]>>();
  for (const ov of overrides) {
    if (ov.is_custom === 1 || ov.item_index < 0) {
      const ck = `${ov.book_id}::${ov.chapter_id}`;
      if (!customByChapter.has(ck)) customByChapter.set(ck, []);
      customByChapter.get(ck)!.push(ov);
    } else {
      ovByIdx.set(`${ov.book_id}::${ov.chapter_id}::${ov.item_index}`, ov);
    }
  }

  // Merge base books with full curated book replacements (e.g., curated 27 Politics handbook)
  const baseBookIds = new Set(handbookBooksCache.map((b) => b.id));
  const combinedSourceBooks = handbookBooksCache.map((b) => {
    const curatedBook = getCuratedHandbookBook(b.id);
    if (!curatedBook) return b;
    return {
      id: curatedBook.id,
      name: curatedBook.name,
      blurb: curatedBook.blurb,
      chapters: curatedBook.chapters,
    };
  });
  for (const extraBook of getAllCuratedHandbookBooks()) {
    if (!baseBookIds.has(extraBook.id)) {
      combinedSourceBooks.push(extraBook);
    }
  }

  const books: MergedHandbookBook[] = combinedSourceBooks.map((b) => {
    const isCuratedWholeBook = Boolean(getCuratedHandbookBook(b.id));
    const metaOv = getCuratedHandbookMeta(b.id);
    const chapters = b.chapters.map((ch) => {
      const items: MergedHandbookItem[] = ch.items.map((it, idx) => {
        const curatedIt = getCuratedHandbookItem(b.id, ch.id, idx);
        const ov = ovByIdx.get(`${b.id}::${ch.id}::${idx}`);
        const title = ov ? ov.title : curatedIt ? curatedIt.t : it.t;
        const body = ov ? ov.body : curatedIt ? curatedIt.f : it.f;
        const summary = ov ? ov.summary : curatedIt ? curatedIt.n : it.n;
        return {
          t: title,
          f: body,
          n: summary,
          overrideId: ov?.id,
          isRefined: Boolean(ov || curatedIt || isCuratedWholeBook),
          isCustom: false,
          pinnedQuestions: linkMap.get(`${b.id}::${ch.id}::${title}`) || linkMap.get(`${b.id}::${ch.id}::${it.t}`) || [],
        };
      });
      const extras = customByChapter.get(`${b.id}::${ch.id}`) || [];
      for (const ex of extras) {
        items.push({
          t: ex.title,
          f: ex.body,
          n: ex.summary,
          overrideId: ex.id,
          isRefined: true,
          isCustom: true,
          pinnedQuestions: linkMap.get(`${b.id}::${ch.id}::${ex.title}`) || [],
        });
      }
      return { id: ch.id, t: ch.t, items };
    });
    return {
      id: b.id,
      name: metaOv?.name || b.name,
      blurb: metaOv?.blurb || b.blurb,
      chapters,
    };
  });

  books.sort((a, b) => {
    const ia = BOOK_PRIORITY.indexOf(a.id);
    const ib = BOOK_PRIORITY.indexOf(b.id);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  return books;
}

export function getEffectiveQuestionDetail(track: TrackId, id: string): QuestionDetail | null {
  const base = CATALOG[track]?.getDetail(id);
  if (!base) return null;
  const curated = getCuratedQuestionOverlay(track, id);
  // Hidden overlays remove the question from the catalog entirely.
  if (curated?.hide) return null;
  if (!curated) return base;

  const effStem = (curated.stem && curated.stem.trim()) || null;
  const nextStem = effStem || base.stem;
  const nextStemIsHtml = effStem ? false : base.stemIsHtml;

  let nextOptions = base.options;
  let nextOptionsAreHtml = base.optionsAreHtml;
  if (curated.options && Object.keys(curated.options).length > 0) {
    nextOptions = curated.options;
    nextOptionsAreHtml = false;
  }

  const effAnswer = (curated.answer && curated.answer.trim()) || null;
  const nextAnswer = effAnswer || base.answer;
  const nextAnswerIsHtml = effAnswer ? false : base.answerIsHtml;

  const effAnalysis = (curated.analysis && curated.analysis.trim()) || null;
  const rawAnalysis = effAnalysis || base.analysis;
  const nextAnalysisIsHtml = effAnalysis ? false : base.analysisIsHtml;
  const nextAnalysis = track === "math" && !nextAnalysisIsHtml
    ? stripMathSourceApparatus(rawAnalysis)
    : rawAnalysis;

  const nextHint = (curated.hint && curated.hint.trim()) || null;

  // Only a real content overlay upgrades a question to "verified"; hint-only or
  // image-flag overlays keep the base verification state.
  const hasSubstantiveOverride = Boolean(
    effStem ||
      (curated.options && Object.keys(curated.options).length > 0) ||
      effAnswer ||
      effAnalysis
  );
  const nextVerification = hasSubstantiveOverride ? "verified" : base.verificationStatus;
  const nextMissingImage =
    curated.missingImage !== undefined && curated.missingImage !== null
      ? curated.missingImage
      : effStem && base.missingImage
        ? /(?:如图|下图|见图|\[图片\])/.test(nextStem) && !/<img|!\[/.test(nextStem)
        : base.missingImage;

  const nextKind = detectQuestionKind({
    questionType: nextOptions ? 1 : 2,
    typeLabel: base.typeLabel,
    options: nextOptions,
    answer: nextAnswer,
  });

  if (nextOptions && Object.keys(nextOptions).every((k) => /^[A-H]$/.test(k))) {
    nextOptions = Object.fromEntries(
      Object.keys(nextOptions)
        .sort()
        .map((k) => [k, nextOptions![k]])
    );
  }
  const nextTypeLabel =
    (nextKind === "choice" || nextKind === "multi") && ["解答", "综合", "主观"].includes(base.typeLabel)
      ? nextKind === "multi" ? "多选" : "选择"
      : base.typeLabel;

  return {
    ...base,
    kind: nextKind,
    typeLabel: nextTypeLabel,
    stem: nextStem,
    stemIsHtml: nextStemIsHtml,
    options: nextOptions,
    optionsAreHtml: nextOptionsAreHtml,
    answer: nextAnswer,
    answerIsHtml: nextAnswerIsHtml,
    analysis: nextAnalysis,
    analysisIsHtml: nextAnalysisIsHtml,
    hasAnswer: Boolean(nextAnswer),
    gradeable:
      Boolean(nextAnswer) &&
      !nextMissingImage &&
      nextVerification !== "needs_review" &&
      (nextKind === "choice" || nextKind === "multi" || (nextKind === "fill" && isAutoGradeableFill(nextAnswer))),
    missingImage: nextMissingImage,
    missingPage: effStem ? false : base.missingPage,
    verificationStatus: nextVerification,
    hint: nextHint,
    isRefined: hasSubstantiveOverride,
    refineStatus: hasSubstantiveOverride ? "curated" : null,
    refineNotes: curated.notes || null,
  };
}

export function detectQuestionDefects(q: QuestionDetail): string[] {
  const issues: string[] = [];
  if (!q.answer || !q.answer.trim()) issues.push("缺答案");
  const plainWhy = stripToPlain(q.analysis || "");
  if (!plainWhy) issues.push("缺解析");
  else if (plainWhy.length < 55) issues.push("解析过短");
  if (q.verificationStatus === "needs_review") issues.push("待核对");
  if (q.missingImage) issues.push("缺图");
  const isChoiceLike =
    q.typeLabel === "选择" || q.typeLabel === "多选" || q.kind === "multi" || q.id.includes(":choice:");
  if (isChoiceLike && (!q.options || Object.keys(q.options).length < 2)) {
    issues.push("缺选项");
  }
  if (/[�]/.test(q.stem) || /[�]/.test(q.analysis || "")) {
    issues.push("疑似乱码");
  }
  return issues;
}

export interface HandbookQueryContext {
  subjectCode?: string | null;
  subjectName?: string | null;
  chapterName?: string | null;
  kpName?: string | null;
  typeLabel?: string | null;
  stem?: string | null;
  userMessage?: string | null;
}

const HANDBOOK_STOPWORDS = new Set([
  "公式", "题目", "下列", "关于", "说法", "正确", "错误", "叙述", "选项",
  "解答", "计算", "证明", "求解", "设有", "已知", "如图", "下图", "问题",
  "方法", "基本", "概念", "性质", "定义", "应用", "综合", "其他", "常规",
  "一般", "常见", "主要", "可以", "其中", "如果", "那么", "以及", "或者",
  "不是", "没有", "一个", "以下", "以上", "称为", "属于", "具有", "包括",
  "什么", "怎么", "为什么", "如何", "几个", "核心", "高频", "辨析", "总结",
  "特点", "作用", "关系", "区别", "联系", "形式", "过程", "条件", "结果",
  "内容", "部分", "方面", "情况", "时候", "进行", "通过", "根据", "利用",
]);

function cleanHandbookText(raw: string | null | undefined): string {
  if (!raw) return "";
  return stripToPlain(raw)
    .replace(/\[(?:公式|图|图片)\]/g, " ")
    .replace(/\\[a-zA-Z]+/g, " ")
    .replace(/\$+/g, " ")
    .replace(/[{}^_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractHandbookTokens(text: string, maxTokens = 24): string[] {
  const cleaned = cleanHandbookText(text);
  if (!cleaned) return [];
  const out = new Set<string>();
  // ASCII technical identifiers (RSA, AES, TCP, AVL, OSPF, etc.)
  for (const m of cleaned.matchAll(/[A-Za-z][A-Za-z0-9-]{1,15}/g)) {
    const t = m[0].toLowerCase();
    if (t.length >= 2 && !/^(?:sin|cos|tan|cot|sec|csc|ln|log|exp|lim|max|min|sup|inf|dx|dy|dz|dt)$/.test(t)) {
      out.add(t);
    }
  }
  // CJK segments: full short segments + 2/3-gram windows
  const cjkRuns = cleaned.match(/[一-鿿]{2,}/g) || [];
  for (const run of cjkRuns) {
    if (run.length <= 6 && !HANDBOOK_STOPWORDS.has(run)) {
      out.add(run);
    }
    const maxLen = Math.min(run.length, 18);
    for (let n = 4; n >= 2; n--) {
      if (maxLen < n) continue;
      for (let i = 0; i <= maxLen - n; i++) {
        const sub = run.slice(i, i + n);
        if (!HANDBOOK_STOPWORDS.has(sub)) out.add(sub);
        if (out.size >= maxTokens * 2) break;
      }
      if (out.size >= maxTokens * 2) break;
    }
  }
  return [...out].slice(0, maxTokens);
}

const SHORT_DOMAIN_TERMS = new Set(["树", "图", "串", "栈"]);

function splitHandbookPhrases(title: string): string[] {
  const stripped = title
    .replace(/^\d+\s*[·.、]\s*/, "")
    .replace(/^第[一二三四五六七八九十\d]+[章讲节]\s*/, "");
  const parts = stripped
    .split(/[·：:、，,；;（）()\[\]/\s\-—与和及]+/)
    .map((s) => s.trim())
    .filter((s) => (s.length >= 2 || SHORT_DOMAIN_TERMS.has(s)) && !HANDBOOK_STOPWORDS.has(s));
  return [...new Set(parts)];
}

function stripSubjectPrefix(text: string, subjectName: string | null | undefined): string {
  const clean = cleanHandbookText(text);
  const sub = cleanHandbookText(subjectName);
  if (!clean || !sub) return clean;
  // Remove redundant leading "数据结构 · " / "密码学 · " / "计算机网络 · "
  const esc = sub.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return clean.replace(new RegExp(`^${esc}\\s*[·:：/-]?\\s*`), "").trim() || clean;
}

export function findRelevantHandbookEntries(
  track: TrackId,
  query: string | HandbookQueryContext,
  limit = 3
): Array<{ book: string; chapter: string; title: string; body: string; summary?: string }> {
  const allBooks = getMergedHandbookBooks();
  if (!allBooks.length) return [];

  const ctx: HandbookQueryContext =
    typeof query === "string" ? { stem: query } : query || {};
  const subj = `${ctx.subjectCode || ""} ${ctx.subjectName || ""}`.trim();
  const chap = stripSubjectPrefix(ctx.chapterName || "", ctx.subjectName);
  const kp = stripSubjectPrefix(ctx.kpName || "", ctx.subjectName);
  const stem = cleanHandbookText(ctx.stem).slice(0, 600);
  const userMsg = cleanHandbookText(ctx.userMessage).slice(0, 240);
  const typeOrChap = `${ctx.typeLabel || ""} ${chap}`.trim();

  if (!subj && !chap && !kp && !stem && !userMsg) return [];

  let preferBooks: string[];
  if (track === "math") {
    preferBooks = ["math", "mathf"];
  } else if (track === "953") {
    if (ctx.subjectCode === "crypto" || /密码/.test(subj)) preferBooks = ["crypto"];
    else if (ctx.subjectCode === "data_structure" || /数据结构/.test(subj)) preferBooks = ["ds"];
    else if (ctx.subjectCode === "computer_network" || /网络/.test(subj)) preferBooks = ["cn"];
    else preferBooks = ["crypto", "ds", "cn"];
  } else if (track === "cs") {
    if (/数据结构/.test(subj)) preferBooks = ["ds"];
    else if (/网络/.test(subj)) preferBooks = ["cn"];
    else if (/组成|操作系统/.test(subj)) return [];
    else preferBooks = ["ds", "cn"];
  } else if (track === "pol") {
    preferBooks = ["pol"];
  } else {
    // English: handbook covers writing, translation & new-type; skip reading/cloze unless user asks
    if (/阅读|完形/.test(typeOrChap) && !/写作|作文|翻译|新题型/.test(userMsg)) return [];
    preferBooks = ["enw"];
  }

  const chapterAllowed = (bookId: string, chId: string): boolean => {
    if (bookId === "mathf" && chId.includes("数三")) {
      return /经济|弹性|边际|收益|成本|利润|差分/.test(`${chap} ${kp} ${stem} ${userMsg}`);
    }
    if ((bookId === "math" || bookId === "mathf") && subj) {
      if (/高等数学|高数/.test(subj)) return chId.startsWith("高等数学-");
      if (/线性代数|线代/.test(subj)) return chId.startsWith("线性代数-");
      if (/概率|统计/.test(subj)) return chId.startsWith("概率论-");
    }
    if (bookId === "enw" && typeOrChap) {
      if (/写作|作文/.test(typeOrChap)) return chId.startsWith("01-") || chId.startsWith("02-");
      if (/翻译|新题型/.test(typeOrChap)) return chId.startsWith("03-");
    }
    if (bookId === "pol" && subj) {
      if (/马克思主义基本原理|马原/.test(subj)) return /^(01|02|03|11)-/.test(chId);
      if (/近现代史|史纲/.test(subj)) return /^(04|05|06|07|08|09)-/.test(chId);
      if (/毛泽东|中特/.test(subj)) return /^(08|09|10)-/.test(chId);
      if (/习近平|新思想/.test(subj)) return /^(09|10|11)-/.test(chId);
      if (/思想道德|法治|思法|思修/.test(subj)) return /^(10|11)-/.test(chId);
    }
    return true;
  };

  const kpLower = kp.toLowerCase();
  const chapLower = chap.toLowerCase();
  const stemLower = stem.toLowerCase();
  const userLower = userMsg.toLowerCase();

  const kpTokens = extractHandbookTokens(kp, 16);
  const chapTokens = extractHandbookTokens(chap, 12);
  const userTokens = extractHandbookTokens(userMsg, 14);
  const stemTokens = extractHandbookTokens(stem, 20);

  const scored: Array<{ score: number; book: string; chapter: string; title: string; body: string; summary?: string }> = [];
  for (const b of allBooks) {
    if (!preferBooks.includes(b.id)) continue;
    for (const ch of b.chapters) {
      if (!chapterAllowed(b.id, ch.id)) continue;
      const chTitleLower = ch.t.toLowerCase();
      const chPhrases = splitHandbookPhrases(ch.t);

      // Chapter-level affinity boost
      let chBase = 0;
      for (const p of chPhrases) {
        const pl = p.toLowerCase();
        if (kpLower.includes(pl)) chBase += 3.5;
        else if (chapLower.includes(pl)) chBase += 3.0;
        else if (userLower.includes(pl)) chBase += 2.0;
      }
      chBase = Math.min(chBase, 7);

      for (const item of ch.items) {
        const itemTitleLower = item.t.toLowerCase();
        const itemSummaryLower = (item.n || "").toLowerCase();
        const itemBodyLower = item.f.toLowerCase();
        let score = chBase;

        // Direction A: handbook item title phrases appearing in question context
        const titlePhrases = splitHandbookPhrases(item.t);
        let titleHit = 0;
        for (const p of titlePhrases) {
          const pl = p.toLowerCase();
          if (kpLower.includes(pl)) titleHit += 8;
          else if (userLower.includes(pl)) titleHit += 6;
          else if (chapLower.includes(pl)) titleHit += 4.5;
          else if (stemLower.includes(pl)) titleHit += 4;
        }
        score += Math.min(titleHit, 18);

        // Direction B: weighted token hits from KP / chapter / userMessage / stem
        const scoreTokens = (tokens: string[], weight: number, cap: number) => {
          let acc = 0;
          for (const tok of tokens) {
            const lenBoost = tok.length >= 3 ? 1.25 : 1.0;
            if (itemTitleLower.includes(tok)) acc += 3.0 * weight * lenBoost;
            else if (chTitleLower.includes(tok)) acc += 1.4 * weight * lenBoost;
            else if (itemSummaryLower.includes(tok)) acc += 1.0 * weight * lenBoost;
            else if (itemBodyLower.includes(tok)) acc += 0.6 * weight * lenBoost;
          }
          return Math.min(acc, cap);
        };

        score += scoreTokens(kpTokens, 1.8, 12);
        score += scoreTokens(userTokens, 1.5, 10);
        score += scoreTokens(chapTokens, 1.0, 6);
        score += scoreTokens(stemTokens, 0.85, 8);

        if (score >= 5.5) {
          scored.push({
            score,
            book: b.name,
            chapter: ch.t,
            title: item.t,
            body: item.f,
            summary: item.n || "",
          });
        }
      }
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ book, chapter, title, body, summary }) => ({
      book,
      chapter,
      title,
      body,
      ...(summary ? { summary } : {}),
    }));
}

export function getCatalogCounts() {
  return {
    cs: csTrack.summaries.length,
    "953": xdu953Track.summaries.length,
    math: mathTrack.summaries.length,
    en: enTrack.summaries.length,
    pol: polTrack.summaries.length,
    total:
      csTrack.summaries.length +
      xdu953Track.summaries.length +
      mathTrack.summaries.length +
      enTrack.summaries.length +
      polTrack.summaries.length,
    papers: {
      cs: csTrack.papers.length,
      "953": xdu953Track.papers.length,
      math: mathTrack.papers.length,
      en: enTrack.papers.length,
      pol: polTrack.papers.length,
    },
  };
}

console.log(
  `[catalog] loaded in ${Date.now() - t0}ms — 408:${csTrack.summaries.length} 953:${xdu953Track.summaries.length} math:${mathTrack.summaries.length} en:${enTrack.summaries.length} pol:${polTrack.summaries.length}`
);
