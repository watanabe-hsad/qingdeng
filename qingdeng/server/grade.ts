export type QuestionKind = "choice" | "multi" | "fill" | "subjective";

export function normChoice(s: unknown): string {
  const raw = String(s || "")
    .toUpperCase()
    .replace(/对|TRUE/g, "√")
    .replace(/错|FALSE/g, "×");
  const chars = [...raw.replace(/[^A-H√×TF]/g, "")].map((c) => (c === "T" ? "√" : c === "F" ? "×" : c));
  return [...new Set(chars)].sort().join("");
}

export function normFill(s: unknown): string {
  return String(s || "")
    .normalize("NFKC")
    .replace(/\$/g, "")
    .replace(/\\(?:d|t)?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, "$1/$2")
    .replace(/\\pi\b/g, "pi")
    .replace(/\\infty\b/g, "inf")
    .replace(/\\(?:left|right|mathrm|text|times|displaystyle|cdot|,|;|!|:|quad|qquad)/g, "")
    .replace(/[{}]/g, "")
    .replace(/[−–—]/g, "-")
    .replace(/[×＊*]/g, "x")
    .replace(/[（(]/g, "(")
    .replace(/[）)]/g, ")")
    .replace(/[。．]/g, ".")
    .replace(/\s+/g, "")
    .toLowerCase();
}

export function isAutoGradeableFill(answer: string | null | undefined): boolean {
  const raw = String(answer ?? "").trim();
  if (!raw) return false;
  // Multi-blank or prose answers should defer to self-assessment
  if (/[；;，,\n]/.test(raw) || /[一-鿿]/.test(raw)) return false;
  const expected = normFill(raw);
  if (!expected) return false;
  if (/^-?(?:\d+(?:\.\d+)?|\d+\/\d+)$/.test(expected)) return true;
  if (expected.length <= 16 && /^[a-z0-9_().\-+^/]+$/i.test(expected)) return true;
  return false;
}

export function detectQuestionKind(q: {
  questionType?: number | null;
  typeLabel?: string | null;
  chapterName?: string | null;
  options?: Record<string, string> | null;
  answer?: string | null;
}): QuestionKind {
  const label = String(q.typeLabel || "");
  const chapter = String(q.chapterName || "");
  const hasOpts = !!q.options && Object.keys(q.options).length > 0;
  const ansNorm = normChoice(q.answer);

  if (["多选", "multiple_choice"].includes(label) && hasOpts) return "multi";
  if (hasOpts && ansNorm.length >= 2 && /^[A-H]+$/.test(ansNorm) && !["完形", "翻译", "写作"].includes(label)) {
    return "multi";
  }
  if (["填空", "fill"].includes(label) || (!hasOpts && ["填空", "fill"].includes(chapter))) {
    return "fill";
  }
  if (["简答", "综合", "应用", "算法", "essay", "主观", "计算", "证明", "翻译", "写作"].includes(label)) {
    return "subjective";
  }
  if (hasOpts && (Number(q.questionType) === 1 || ["选择", "choice", "single_choice", "判断", "阅读", "完形", "新题型"].includes(label))) {
    return "choice";
  }
  if (hasOpts) {
    const rawAns = String(q.answer || "").replace(/\s/g, "");
    if (!rawAns || /^[A-H√×TF对错]+$/i.test(rawAns)) return "choice";
  }
  // Static 408 pages keep options in HTML rather than options_json, so the
  // summary has no option dict at load time. The type label and a letter
  // answer still identify the question as choice/multi.
  const rawAns = String(q.answer || "").replace(/\s/g, "");
  if (
    !hasOpts &&
    rawAns &&
    /^[A-H√×TF对错]+$/i.test(rawAns) &&
    ["选择", "choice", "single_choice", "判断", "阅读", "完形", "新题型"].includes(label)
  ) {
    return rawAns.length > 1 && !["完形", "阅读", "新题型"].includes(label) ? "multi" : "choice";
  }
  return "subjective";
}

export function gradeQuestionAnswer(params: {
  kind: QuestionKind;
  answer: string | null;
  picked: string | null;
  gradeable?: boolean;
}): boolean | null {
  if (params.gradeable === false) return null;
  const picked = String(params.picked ?? "").trim();
  const answer = String(params.answer ?? "").trim();
  if (!picked || !answer) return null;

  if (params.kind === "choice" || params.kind === "multi") {
    const cleanAns = answer.replace(/[\s,，、.;；]/g, "");
    if (!/^[A-H√×TF对错]+$/i.test(cleanAns)) return null;
    const expected = normChoice(cleanAns);
    const actual = normChoice(picked);
    if (!expected || !actual) return null;
    return expected === actual;
  }

  if (params.kind === "fill") {
    if (!isAutoGradeableFill(answer)) return null;
    const expected = normFill(answer);
    const actual = normFill(picked);
    if (!expected || !actual) return null;
    return actual === expected;
  }

  return null;
}
