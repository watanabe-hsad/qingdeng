import type React from "react";
import type {
  HandbookItem,
  HandbookMatch,
  QuestionDetail,
  TrackId,
  VocabItem,
} from "../types";

const TRACK_LABEL_MAP: Record<TrackId, string> = {
  math: "数学一",
  en: "英语一",
  pol: "政治",
  "953": "西电 953",
  cs: "408",
};

export function getTrackDisplayName(track: TrackId, fallback?: string): string {
  return fallback || TRACK_LABEL_MAP[track] || track;
}

/**
 * Copy plain text to the clipboard with textarea fallback for non-HTTPS / legacy WebViews.
 */
export async function copyText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy execCommand copy below.
  }

  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  textarea.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(textarea);
  return ok;
}

/**
 * Copy asynchronously computed text while preserving the Safari/iPad user gesture via ClipboardItem.
 */
export async function copyAsyncText(getText: () => Promise<string>): Promise<boolean> {
  if (
    typeof navigator !== "undefined" &&
    typeof ClipboardItem !== "undefined" &&
    navigator.clipboard?.write
  ) {
    try {
      const textPromise = getText();
      const item = new ClipboardItem({
        "text/plain": textPromise.then((t) => new Blob([t], { type: "text/plain" })),
      });
      await navigator.clipboard.write([item]);
      return true;
    } catch {
      // Fall back to resolving then copyText below.
    }
  }

  const text = await getText();
  return copyText(text);
}

/**
 * Extract clean LaTeX from a KaTeX DOM subtree.
 * Uses `<annotation encoding="application/x-tex">` when present; falls back to
 * collapsed text of `.katex-html` for legacy pre-rendered HTML banks.
 */
function extractKatexFromElement(el: Element): string {
  const isDisplay =
    el.classList.contains("katex-display") || Boolean(el.closest(".katex-display"));
  const annotation = el.querySelector('annotation[encoding="application/x-tex"]');
  const tex = annotation?.textContent?.trim();
  if (tex) {
    return isDisplay ? `$$\n${tex}\n$$` : `$${tex}$`;
  }
  const htmlPart = el.querySelector(".katex-html") || el;
  const fallback = (htmlPart.textContent || "").replace(/\s+/g, " ").trim();
  if (!fallback) return "";
  return isDisplay ? `\n${fallback}\n` : fallback;
}

function serializeSelectionNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.nodeValue || "";
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";

  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (tag === "script" || tag === "style") return "";
  if (tag === "br") return "\n";

  if (el.classList.contains("katex-display") || el.classList.contains("katex")) {
    return extractKatexFromElement(el);
  }
  if (el.classList.contains("katex-mathml")) {
    const ann = el.querySelector('annotation[encoding="application/x-tex"]');
    const tex = ann?.textContent?.trim();
    return tex ? `$${tex}$` : "";
  }
  if (el.classList.contains("katex-html") && el.parentElement?.querySelector(".katex-mathml")) {
    return "";
  }

  if (tag === "pre") {
    return `\n${el.textContent || ""}\n`;
  }

  let out = "";
  el.childNodes.forEach((child) => {
    out += serializeSelectionNode(child);
  });

  if (tag === "li") return `\n- ${out.trim()}`;
  if (tag === "tr") return `\n${out.trim()}`;
  if (tag === "td" || tag === "th") return `${out.trim()}\t`;
  if (/^(p|div|h[1-6]|blockquote|section|article|table|ul|ol)$/.test(tag)) {
    return `\n${out}\n`;
  }
  return out;
}

/**
 * Intercept native browser copy (Cmd/Ctrl+C) inside RichContent / InlineMath
 * so KaTeX formulas copy as clean `$...$` / `$$...$$` LaTeX instead of
 * duplicated HTML + MathML text.
 */
export function handleRichCopy(event: React.ClipboardEvent): void {
  if (typeof window === "undefined") return;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;

  const range = selection.getRangeAt(0);
  const ancestorEl =
    range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement;

  // Case 1: Selection sits completely inside a single rendered KaTeX formula.
  const enclosingKatex = ancestorEl?.closest(".katex-display, .katex");
  if (enclosingKatex) {
    const tex = extractKatexFromElement(enclosingKatex);
    if (tex) {
      event.clipboardData.setData("text/plain", tex);
      event.preventDefault();
    }
    return;
  }

  const fragment = range.cloneContents();
  const holder = document.createElement("div");
  holder.appendChild(fragment);

  const hasKatex = Boolean(
    holder.querySelector('.katex, .katex-display, .katex-mathml, annotation[encoding="application/x-tex"]')
  );
  if (!hasKatex) return;

  const text = serializeSelectionNode(holder)
    .replace(/ /g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (text) {
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
  }
}

function serializeTableToMarkdown(tableEl: Element): string {
  const rows = Array.from(tableEl.querySelectorAll("tr"));
  if (!rows.length) return "";
  const matrix = rows.map((tr) =>
    Array.from(tr.querySelectorAll("th, td")).map((cell) =>
      serializeHtmlNode(cell)
        .replace(/\n+/g, " ")
        .replace(/\|/g, "\\|")
        .trim()
    )
  );
  const colCount = Math.max(...matrix.map((r) => r.length), 0);
  if (colCount === 0) return "";
  const pad = (row: string[]) => {
    const copy = row.slice();
    while (copy.length < colCount) copy.push("");
    return `| ${copy.join(" | ")} |`;
  };
  const header = pad(matrix[0]);
  const sep = `| ${Array(colCount).fill("---").join(" | ")} |`;
  const body = matrix.slice(1).map(pad);
  return `\n\n${[header, sep, ...body].join("\n")}\n\n`;
}

function serializeHtmlNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.nodeValue || "").replace(/408真题系统/g, "");
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";

  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (tag === "script" || tag === "style" || tag === "svg") return "";

  if (el.classList.contains("katex-display") || el.classList.contains("katex")) {
    const tex = extractKatexFromElement(el);
    return el.classList.contains("katex-display") ? `\n\n${tex}\n\n` : tex;
  }
  if (el.classList.contains("katex-mathml")) {
    const ann = el.querySelector('annotation[encoding="application/x-tex"]');
    const tex = ann?.textContent?.trim();
    return tex ? `$${tex}$` : "";
  }

  if (tag === "br") return "\n";
  if (tag === "hr") return "\n\n---\n\n";
  if (tag === "img") {
    const alt = (el.getAttribute("alt") || "").trim();
    const src = (el.getAttribute("src") || "").trim();
    return alt ? `[图片: ${alt}]` : src ? `[图片: ${src}]` : "[图片]";
  }
  if (tag === "table") return serializeTableToMarkdown(el);
  if (tag === "pre") {
    const code = (el.textContent || "").replace(/\n+$/, "");
    return `\n\n\`\`\`\n${code}\n\`\`\`\n\n`;
  }

  let childrenText = "";
  if (tag === "ol") {
    let idx = 1;
    el.childNodes.forEach((child) => {
      if (child.nodeType === Node.ELEMENT_NODE && (child as Element).tagName.toLowerCase() === "li") {
        childrenText += `\n${idx++}. ${serializeHtmlNode(child).trim()}`;
      } else {
        childrenText += serializeHtmlNode(child);
      }
    });
    return `\n\n${childrenText.trim()}\n\n`;
  }
  if (tag === "ul") {
    el.childNodes.forEach((child) => {
      if (child.nodeType === Node.ELEMENT_NODE && (child as Element).tagName.toLowerCase() === "li") {
        childrenText += `\n- ${serializeHtmlNode(child).trim()}`;
      } else {
        childrenText += serializeHtmlNode(child);
      }
    });
    return `\n\n${childrenText.trim()}\n\n`;
  }

  el.childNodes.forEach((child) => {
    childrenText += serializeHtmlNode(child);
  });

  if (tag === "code") {
    const inner = childrenText.trim();
    return inner ? `\`${inner}\`` : "";
  }
  if (tag === "strong" || tag === "b") {
    const inner = childrenText.trim();
    return inner ? `**${inner}**` : "";
  }
  if (tag === "em" || tag === "i") {
    const inner = childrenText.trim();
    return inner ? `*${inner}*` : "";
  }
  if (tag === "sup") {
    const inner = childrenText.trim();
    if (!inner) return "";
    return inner.length === 1 ? `^${inner}` : `^{${inner}}`;
  }
  if (tag === "sub") {
    const inner = childrenText.trim();
    if (!inner) return "";
    return inner.length === 1 ? `_${inner}` : `_{${inner}}`;
  }
  if (tag === "blockquote") {
    const lines = childrenText
      .trim()
      .split("\n")
      .map((l) => `> ${l}`)
      .join("\n");
    return `\n\n${lines}\n\n`;
  }
  if (/^h[1-6]$/.test(tag)) {
    const level = Math.min(6, Number(tag[1]) + 1);
    return `\n\n${"#".repeat(level)} ${childrenText.trim()}\n\n`;
  }
  if (tag === "p" || tag === "div" || tag === "section" || tag === "article") {
    const inner = childrenText.trim();
    return inner ? `\n\n${inner}\n\n` : "";
  }
  return childrenText;
}

const LIKELY_HTML_RE = /<(?:p|div|br|table|ul|ol|li|span|img|sup|sub|strong|em|pre|code|h[1-6])\b/i;

/**
 * Convert raw bank HTML or Markdown+LaTeX into clean Markdown+LaTeX suitable for notes.
 */
export function htmlToCleanMarkdown(raw: string | null | undefined, isHtml = false): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";

  if (!isHtml && !LIKELY_HTML_RE.test(trimmed)) {
    return trimmed
      .replace(/\\\$\\\$/g, "$$")
      .replace(/\r\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  if (typeof DOMParser === "undefined") {
    return trimmed
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  try {
    const doc = new DOMParser().parseFromString(`<body><div id="qd-md">${trimmed}</div></body>`, "text/html");
    const root = doc.getElementById("qd-md");
    if (!root) return trimmed;
    const md = serializeHtmlNode(root)
      .replace(/ /g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return md || trimmed;
  } catch {
    return trimmed;
  }
}

export interface FormatQuestionCopyOptions {
  q: QuestionDetail;
  trackName?: string;
  stem?: string;
  stemIsHtml?: boolean;
  options?: Record<string, string> | null;
  optionsAreHtml?: boolean;
  answer?: string | null;
  answerIsHtml?: boolean;
  analysis?: string | null;
  analysisIsHtml?: boolean;
  includePassage?: boolean;
  includePassageZh?: boolean;
  includeAnswer?: boolean;
  includeAnalysis?: boolean;
  includeUserAnswer?: boolean;
  userAnswer?: string | null;
  hint?: string | null;
  note?: string | null;
  handbookMatches?: HandbookMatch[];
  includeHandbook?: boolean;
}

export function formatPassageForCopy(opts: {
  passage: string;
  sents?: QuestionDetail["sents"];
  passageZh?: string | null;
  showZh?: boolean;
  sourceLabel?: string;
  headingPrefix?: string;
}): string {
  const prefix = opts.headingPrefix || "###";
  const parts: string[] = [];
  if (opts.sourceLabel) {
    parts.push(`${prefix} 阅读原文（${opts.sourceLabel}）`);
  } else {
    parts.push(`${prefix} 阅读原文`);
  }

  if (opts.showZh && opts.sents && opts.sents.length > 0) {
    const pairs = opts.sents
      .map((s) => (s.zh ? `${s.en.trim()}\n> ${s.zh.trim()}` : s.en.trim()))
      .join("\n\n");
    parts.push(pairs);
  } else {
    parts.push(opts.passage.trim());
    if (opts.showZh && opts.passageZh?.trim()) {
      parts.push(`#### 参考译文\n\n${opts.passageZh.trim()}`);
    }
  }
  return parts.join("\n\n").trim();
}

export function formatHandbookMatchForCopy(hm: HandbookMatch): string {
  const heading = hm.chapter
    ? `### 关联手册 · ${hm.book} · ${hm.chapter} — ${hm.title}`
    : `### 关联手册 · ${hm.book} — ${hm.title}`;
  const lines = [heading, htmlToCleanMarkdown(hm.body, false)];
  if (hm.summary?.trim()) {
    lines.push(`> 考场要点：${hm.summary.trim()}`);
  }
  return lines.filter(Boolean).join("\n\n").trim();
}

export function formatHandbookMatchesForCopy(matches: HandbookMatch[]): string {
  return matches.map((hm) => formatHandbookMatchForCopy(hm)).join("\n\n---\n\n").trim();
}

export function formatQuestionForCopy(opts: FormatQuestionCopyOptions): string {
  const { q } = opts;
  const trackLabel = getTrackDisplayName(q.track, opts.trackName);
  const stemText = htmlToCleanMarkdown(opts.stem ?? q.stem, opts.stemIsHtml ?? q.stemIsHtml);
  const optionsObj = opts.options !== undefined ? opts.options : q.options;
  const optionsAreHtml = opts.optionsAreHtml ?? q.optionsAreHtml;
  const answerRaw = opts.answer !== undefined ? opts.answer : q.answer;
  const answerIsHtml = opts.answerIsHtml ?? q.answerIsHtml;
  const analysisRaw = opts.analysis !== undefined ? opts.analysis : q.analysis;
  const analysisIsHtml = opts.analysisIsHtml ?? q.analysisIsHtml;

  const sections: string[] = [];

  // Header metadata
  const titleBits = [trackLabel, q.typeLabel || ""].filter(Boolean).join(" · ");
  const yearTag = q.year ? `（${q.year}）` : "";
  sections.push(`### 【${titleBits}】${q.kpName || q.chapterName || q.id}${yearTag}`);

  const metaBits = [
    q.subjectName && q.subjectName !== q.kpName ? `科目：${q.subjectName}` : "",
    q.chapterName && q.chapterName !== q.kpName ? `章节：${q.chapterName}` : "",
    q.kpName ? `考点：${q.kpName}` : "",
    q.paper ? `出处：${q.paper}` : q.sourceName ? `来源：${q.sourceName}` : "",
  ].filter(Boolean);
  if (metaBits.length) {
    sections.push(`> ${metaBits.join(" · ")}`);
  }

  // Reading passage (English)
  if ((opts.includePassage ?? true) && q.passage?.trim()) {
    const passageBlock = formatPassageForCopy({
      passage: q.passage,
      sents: q.sents,
      passageZh: q.passageZh,
      showZh: Boolean(opts.includePassageZh),
      headingPrefix: "####",
    });
    sections.push(passageBlock);
  }

  // Stem + Options
  const stemParts: string[] = [`#### 题目\n\n${stemText}`];
  if (opts.includePassageZh && q.stemZh?.trim()) {
    stemParts.push(`> 题干译文：${q.stemZh.trim()}`);
  }
  if (optionsObj && Object.keys(optionsObj).length > 0) {
    const optLines = Object.entries(optionsObj).map(([k, v]) => {
      const cleanVal = htmlToCleanMarkdown(v, optionsAreHtml).replace(/\n+/g, " ");
      const zh = opts.includePassageZh && q.optZh?.[k] ? `（${q.optZh[k]}）` : "";
      return `${k}. ${cleanVal}${zh}`;
    });
    stemParts.push(optLines.join("\n"));
  }
  if (q.images?.length > 0 && !stemText.includes("[图片")) {
    stemParts.push(`> 注：本题含 ${q.images.length} 张题图，请在应用内查看原题。`);
  }
  sections.push(stemParts.join("\n\n"));

  // Progressive hint (if expanded)
  if (opts.hint?.trim()) {
    sections.push(`#### 思路提示\n\n${htmlToCleanMarkdown(opts.hint, false)}`);
  }

  // User answer
  if (opts.includeUserAnswer && opts.userAnswer?.trim()) {
    sections.push(`#### 我的作答\n\n${opts.userAnswer.trim()}`);
  }

  // Reference Answer
  if (opts.includeAnswer && answerRaw?.trim()) {
    sections.push(`#### 参考答案\n\n${htmlToCleanMarkdown(answerRaw, answerIsHtml)}`);
  }

  // Analysis
  if (opts.includeAnalysis && analysisRaw?.trim()) {
    sections.push(`#### 解析\n\n${htmlToCleanMarkdown(analysisRaw, analysisIsHtml)}`);
  }

  // Related handbook entries
  if (opts.includeHandbook && opts.handbookMatches && opts.handbookMatches.length > 0) {
    const hmBlocks = opts.handbookMatches
      .map((hm) => {
        const sub = [
          `**${hm.book}${hm.chapter ? ` · ${hm.chapter}` : ""} · ${hm.title}**`,
          htmlToCleanMarkdown(hm.body, false),
          hm.summary?.trim() ? `> 考场要点：${hm.summary.trim()}` : "",
        ]
          .filter(Boolean)
          .join("\n\n");
        return sub;
      })
      .join("\n\n---\n\n");
    sections.push(`#### 关联背记手册\n\n${hmBlocks}`);
  }

  // Personal note
  if (opts.note?.trim()) {
    sections.push(`#### 个人笔记\n\n${opts.note.trim()}`);
  }

  return sections.filter(Boolean).join("\n\n").trim();
}

export function formatHandbookItemForCopy(
  bookName: string,
  chapterTitle: string,
  item: HandbookItem
): string {
  const sections: string[] = [
    `### 【${bookName} · ${chapterTitle}】${item.t}`,
    htmlToCleanMarkdown(item.f, false),
  ];
  if (item.n?.trim()) {
    sections.push(`> 考场要点：${item.n.trim()}`);
  }
  if (item.pinnedQuestions && item.pinnedQuestions.length > 0) {
    const pinnedLines = item.pinnedQuestions.map(
      (pq) => `- ${pq.stemPreview}${pq.note ? `（备注：${pq.note}）` : ""}`
    );
    sections.push(`#### 关联错题\n\n${pinnedLines.join("\n")}`);
  }
  return sections.filter(Boolean).join("\n\n").trim();
}

export function formatHandbookChapterForCopy(
  bookName: string,
  sectionTitle: string,
  entries: Array<{ chapterTitle?: string; item: HandbookItem }>
): string {
  const header = `# ${bookName} · ${sectionTitle}（共 ${entries.length} 条）`;
  const body = entries
    .map(({ chapterTitle, item }) =>
      formatHandbookItemForCopy(bookName, chapterTitle || sectionTitle, item)
    )
    .join("\n\n---\n\n");
  return `${header}\n\n${body}`.trim();
}

export function formatVocabItemForCopy(item: VocabItem): string {
  const lines = [`**${item.word}**${item.surface && item.surface.toLowerCase() !== item.word.toLowerCase() ? ` (${item.surface})` : ""}`];
  if (item.definition) lines.push(`释义：${item.definition}`);
  if (item.contextSentence) lines.push(`原句：${item.contextSentence}`);
  if (item.sourceLabel) lines.push(`出处：${item.sourceLabel}`);
  return lines.join("\n");
}

export function formatVocabListForCopy(items: VocabItem[], title = "英语生词本"): string {
  const lines = items.map((it, idx) => {
    const head = `${idx + 1}. **${it.word}** — ${it.definition || "（无释义）"}`;
    const ctx = it.contextSentence ? `\n   - 例句：${it.contextSentence}` : "";
    return `${head}${ctx}`;
  });
  return `### ${title}（共 ${items.length} 词）\n\n${lines.join("\n")}`.trim();
}

