import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Modal, Segmented, Spin, Switch, message } from "antd";
import { Printer } from "lucide-react";
import { api } from "../api/client";
import type { HandbookBook, PaperSection, PrintJobConfig, QuestionDetail, TrackId } from "../types";
import { renderBankHtml, renderInlineMath, renderMarkdownMath } from "../utils/renderRich";

interface PrintStudioProps {
  job: PrintJobConfig | null;
  onClose: () => void;
}

interface PrintSection {
  title: string;
  notice: string;
  items: Array<{ q: QuestionDetail; num: number }>;
}

const SUBJECT_CODES: Record<TrackId, { code: string; school: string; subject: string; defaultDuration: number; defaultScore: number }> = {
  "953": {
    code: "953",
    school: "西安电子科技大学",
    subject: "网络空间安全基础综合",
    defaultDuration: 180,
    defaultScore: 150,
  },
  math: {
    code: "301",
    school: "全国硕士研究生招生考试",
    subject: "数学（一）",
    defaultDuration: 180,
    defaultScore: 150,
  },
  en: {
    code: "201",
    school: "全国硕士研究生招生考试",
    subject: "英语（一）",
    defaultDuration: 180,
    defaultScore: 100,
  },
  pol: {
    code: "101",
    school: "全国硕士研究生招生考试",
    subject: "思想政治理论",
    defaultDuration: 180,
    defaultScore: 100,
  },
  cs: {
    code: "408",
    school: "全国硕士研究生招生考试",
    subject: "计算机学科专业基础",
    defaultDuration: 180,
    defaultScore: 150,
  },
};

const CN_NUMS = ["一", "二", "三", "四", "五", "六"];

function renderHtml(content: string | null | undefined, isHtml = false): string {
  if (!content) return "";
  return isHtml ? renderBankHtml(content) : renderMarkdownMath(content);
}

function hasLongOption(options: Record<string, string> | null): boolean {
  if (!options) return false;
  return Object.values(options).some((v) => v.replace(/<[^>]+>/g, "").length > 28);
}

function hasOnlyShortOptions(options: Record<string, string> | null): boolean {
  if (!options || Object.keys(options).length !== 4) return false;
  return Object.values(options).every((v) => v.replace(/<[^>]+>/g, "").length <= 18);
}

function stemNeedsAnswerBracket(stem: string | null | undefined, isHtml: boolean | null | undefined): boolean {
  if (!stem) return true;
  const text = (isHtml ? stem.replace(/<[^>]+>/g, "") : stem).replace(/\s+/g, " ").trim();
  // An embedded answer blank already tells the student where to write.
  if (/[（(]\s{0,8}[)）]/.test(text)) return false;
  if (/_{2,}/.test(text)) return false;
  return true;
}

function optionsClassName(options: Record<string, string> | null): string {
  if (!options) return "print-options";
  const long = hasLongOption(options) ? "single-col" : "";
  const short = hasOnlyShortOptions(options) ? "short-opts" : "";
  return `print-options ${long} ${short}`.trim();
}

const KIND_SECTION: Record<string, { title: string; notice: string }> = {
  choice: { title: "单项选择题", notice: "每小题只有一个最符合题意的选项，请将所选项的字母填写在题后括号内。" },
  multi: { title: "多项选择题", notice: "每小题至少有两个选项符合题意，多选、少选或错选均不得分。" },
  fill: { title: "填空题", notice: "请将答案写在题中横线或答题纸的对应位置上。" },
  judge: { title: "判断题", notice: "判断下列命题的正误，正确的打“√”，错误的打“×”。" },
  subjective: { title: "解答题", notice: "解答应写出文字说明、证明过程或演算步骤。" },
};

function sectionNotice(kind: string | undefined, count: number): string {
  const base = (kind && KIND_SECTION[kind]?.notice) || "请按题号顺序作答，答案一律写在答题纸上。";
  return `（共 ${count} 小题。${base}）`;
}

function buildExamSections(questions: QuestionDetail[], jobSections?: PaperSection[]): PrintSection[] {
  if (jobSections?.length) {
    const byId = new Map(questions.map((q) => [q.id, q]));
    const out: PrintSection[] = [];
    for (const sec of jobSections) {
      const items = sec.questionIds.map((id) => byId.get(id)).filter((q): q is QuestionDetail => Boolean(q));
      if (!items.length) continue;
      const kinds = new Set(items.map((q) => q.kind));
      const kind = kinds.size === 1 ? items[0].kind : undefined;
      out.push({
        title: `${CN_NUMS[out.length] || String(out.length + 1)}、${sec.title}`,
        notice: sectionNotice(kind, items.length),
        items: items.map((q, i) => ({ q, num: i + 1 })),
      });
    }
    if (out.length) return out;
  }

  const buckets: Array<{ kind: string; items: QuestionDetail[] }> = [
    { kind: "choice", items: [] },
    { kind: "multi", items: [] },
    { kind: "fill", items: [] },
    { kind: "judge", items: [] },
    { kind: "subjective", items: [] },
  ];
  for (const q of questions) {
    (buckets.find((b) => b.kind === q.kind) || buckets[4]).items.push(q);
  }
  const filled = buckets.filter((b) => b.items.length > 0);
  if (filled.length <= 1) {
    const only = filled[0];
    return [
      {
        title: `一、${only ? KIND_SECTION[only.kind].title : "试题"}`,
        notice: sectionNotice(only?.kind, questions.length),
        items: questions.map((q, i) => ({ q, num: i + 1 })),
      },
    ];
  }
  let num = 1;
  return filled.map((b, i) => ({
    title: `${CN_NUMS[i] || String(i + 1)}、${KIND_SECTION[b.kind].title}`,
    notice: sectionNotice(b.kind, b.items.length),
    items: b.items.map((q) => ({ q, num: num++ })),
  }));
}

export const PrintStudio: React.FC<PrintStudioProps> = ({ job, onClose }) => {
  const [loading, setLoading] = useState(false);
  const [questions, setQuestions] = useState<QuestionDetail[]>([]);

  // Print options
  const [layoutStyle, setLayoutStyle] = useState<"exam" | "compact">("exam");
  const [showSealLine, setShowSealLine] = useState(true);
  const [answerBoxStyle, setAnswerBoxStyle] = useState<"blank" | "dot" | "lined" | "none">("none");
  const [includeAnswers, setIncludeAnswers] = useState(true);
  const [includeAnalysis, setIncludeAnalysis] = useState(true);
  const [handbookTwoCol, setHandbookTwoCol] = useState(true);
  const [handbookCloze, setHandbookCloze] = useState(false);

  useEffect(() => {
    if (!job || job.kind === "handbook") {
      setQuestions([]);
      return;
    }
    if (!job.track || !job.questionIds?.length) {
      setQuestions([]);
      return;
    }

    let cancelled = false;
    setLoading(true);

    const ids = job.questionIds.slice(0, 120);
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 60) chunks.push(ids.slice(i, i + 60));

    Promise.all(chunks.map((chunk) => api.getQuestionsBatch(job.track!, chunk)))
      .then((resList) => {
        if (cancelled) return;
        const merged = resList.flatMap((r) => r.items.map((env) => env.question));
        setQuestions(merged);
      })
      .catch((err) => {
        if (!cancelled) message.error(err instanceof Error ? err.message : "加载打印内容失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [job]);

  const handbookChapters = useMemo(() => {
    if (!job?.handbookBook) return [];
    const book: HandbookBook = job.handbookBook;
    if (job.handbookChapterId) {
      return book.chapters.filter((c) => c.id === job.handbookChapterId);
    }
    return book.chapters;
  }, [job]);

  const sections = useMemo(
    () => buildExamSections(questions, job?.kind === "paper" ? job.sections : undefined),
    [questions, job]
  );

  const orderedFlat = useMemo(() => sections.flatMap((s) => s.items), [sections]);

  useEffect(() => {
    if (!job) {
      document.body.classList.remove("qd-printing");
      return;
    }
    const prevTitle = document.title;
    document.body.classList.add("qd-printing");
    document.title = job.title;
    return () => {
      document.body.classList.remove("qd-printing");
      document.title = prevTitle;
    };
  }, [job]);

  const triggerPrint = () => {
    window.setTimeout(() => {
      window.print();
    }, 60);
  };

  if (!job) return null;

  const isHandbook = job.kind === "handbook";
  const isFormulaHandbook = Boolean(isHandbook && job.handbookBook?.id === "mathf");
  const isExamMode = !isHandbook && layoutStyle === "exam";
  const trackMeta = job.track ? SUBJECT_CODES[job.track] : SUBJECT_CODES["953"];
  const durationMin = job.examMeta?.durationMin || trackMeta.defaultDuration;
  const totalScore = job.examMeta?.totalScore || trackMeta.defaultScore;
  const subjectCode = job.examMeta?.subjectCode || trackMeta.code;
  const dateStr = new Date().toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });
  const isOfficialPaper = job.kind === "paper";
  const paperTitle = job.examMeta?.year ? `${job.examMeta.year} 年 ${trackMeta.subject}` : job.title;

  const boxStyleClass =
    answerBoxStyle === "dot" ? "dot-grid" : answerBoxStyle === "lined" ? "lined-grid" : "";

  const printDocument = (
    <div
      id="qd-print-root"
      className={`${isExamMode ? "exam-hall" : !isHandbook ? "print-compact" : ""} ${
        isExamMode && showSealLine ? "has-seal-line" : ""
      }`}
    >
      {isExamMode && showSealLine && (
        <aside className="exam-seal" aria-hidden="true">
          <span>密封线内不要答题</span>
          <span>准考证号</span>
          <span>姓名</span>
        </aside>
      )}

      {/* HANDBOOK MODE */}
      {isHandbook && (
        <>
          <div className="print-header">
            <div className="print-title">{job.title}</div>
            <div className="print-meta">
              <span>{job.subtitle || "考研核心背记手册 · A4 排版"}</span>
              <span>
                共 {handbookChapters.reduce((s, c) => s + c.items.length, 0)} 条目 ·{" "}
                {handbookCloze ? (isFormulaHandbook ? "公式默写空白版" : "挖空默写版") : isFormulaHandbook ? "完整答案版" : "完整背诵版"}
              </span>
              <span>{dateStr}</span>
            </div>
          </div>

          <div
            className={`${handbookTwoCol ? "print-two-col" : ""} ${
              handbookCloze ? (isFormulaHandbook ? "print-cloze-formula" : "print-cloze") : ""
            }`}
          >
            {handbookChapters.map((ch) => (
              <div key={ch.id}>
                <h2
                  style={{
                    fontSize: "12pt",
                    fontWeight: 700,
                    margin: "10pt 0 6pt 0",
                    paddingBottom: "3pt",
                    borderBottom: "1pt solid #111",
                    breakAfter: "avoid",
                  }}
                >
                  {ch.t}
                </h2>
                {ch.items.map((item, idx) => {
                  const hasNumberPrefix = /^(?:\d+\s*[.、·]|附\d*\s*[.、·])/.test(item.t.trim());
                  return (
                  <div key={`${ch.id}-${idx}`} className="print-handbook-card">
                    <div style={{ fontWeight: 700, fontSize: "10.5pt", marginBottom: "4pt" }}>
                      {hasNumberPrefix ? item.t : `${idx + 1}. ${item.t}`}
                    </div>
                    <div
                      className="rich-content"
                      dangerouslySetInnerHTML={{ __html: renderHtml(item.f, false) }}
                    />
                    {item.n && !(isFormulaHandbook && handbookCloze) && (
                      <div
                        style={{
                          marginTop: "5pt",
                          paddingTop: "4pt",
                          borderTop: "0.5pt dashed #d4d4d8",
                          fontSize: "9pt",
                          color: "#333",
                        }}
                      >
                        要点：
                        <span dangerouslySetInnerHTML={{ __html: renderInlineMath(item.n) }} />
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>
            ))}
          </div>
        </>
      )}

      {!isHandbook && isExamMode && (
        <>
          <header className="exam-masthead">
            <div className="exam-confidential">（自用复习卷 · 非正式考试用卷）</div>
            <div className="exam-school">{trackMeta.school}</div>
            <div className="exam-year">
              {job.examMeta?.year
                ? `${job.examMeta.year} 年招收硕士研究生入学考试试题`
                : "硕士研究生入学考试自测试题"}
            </div>
            <h1 className="exam-masthead-title">
              {subjectCode}　{paperTitle.replace(/^\d{4} 年 /, "")}
            </h1>
            <div className="exam-rule" />
            <table className="exam-info">
              <tbody>
                <tr>
                  <td>考试时间：{durationMin} 分钟</td>
                  <td>满分：{totalScore} 分</td>
                  <td>共 {orderedFlat.length} 题</td>
                </tr>
                <tr>
                  <td>姓名　______________</td>
                  <td>准考证号　____________________</td>
                  <td>得分　________</td>
                </tr>
              </tbody>
            </table>
          </header>

          <ol className="exam-notices">
            <li>答卷前，考生务必将自己的姓名、准考证号填写在本页和答题纸规定的位置。</li>
            <li>答案必须写在答题纸上，写在试题纸上的答案无效。答题纸必须注明题号。</li>
            <li>选择题、填空题的答案写在答题纸相应的表格或横线上；解答题应写出必要的文字说明、证明过程或演算步骤。</li>
          </ol>

          {sections.map((sec, sIdx) => (
            <section key={sIdx} className="exam-part">
              <div className="exam-section-header">
                <div className="exam-section-title">{sec.title}</div>
                <div className="exam-section-sub">{sec.notice}</div>
              </div>

              {sec.items.map(({ q, num }, idxInSec) => {
                const prevPassage = idxInSec > 0 ? sec.items[idxInSec - 1].q.passage : null;
                const showPassage = Boolean(q.passage && q.passage !== prevPassage);
                const isSubj = q.kind === "subjective";
                const isFill = q.kind === "fill";
                const needAnswerBox =
                  answerBoxStyle !== "none" &&
                  (isSubj || (isFill && (q.track === "math" || q.track === "953")));
                const boxHeight = isSubj ? (q.track === "math" || q.track === "953" ? 210 : 170) : 85;

                return (
                  <article key={q.id} className="exam-question">
                    {showPassage && q.passage && (
                      <div className="exam-passage">
                        <div className="exam-passage-label">阅读材料</div>
                        <div
                          className="rich-content"
                          dangerouslySetInnerHTML={{ __html: renderHtml(q.passage, false) }}
                        />
                      </div>
                    )}
                    <div className="exam-q-stem-row">
                      <span className="exam-q-num">{num}.</span>
                      <div className="exam-q-body">
                        <span
                          className="rich-content"
                          dangerouslySetInnerHTML={{ __html: renderHtml(q.stem, q.stemIsHtml) }}
                        />
                        {(q.kind === "choice" || q.kind === "multi" || q.kind === "judge") &&
                          stemNeedsAnswerBracket(q.stem, q.stemIsHtml) && (
                            <span className="exam-answer-slot">（　　）</span>
                          )}
                        {q.options && Object.keys(q.options).length > 0 && (
                          <div className={optionsClassName(q.options)}>
                            {Object.entries(q.options).map(([k, v]) => (
                              <div key={k} className="exam-opt">
                                <strong>{k}.</strong>
                                <span
                                  className="rich-content"
                                  dangerouslySetInnerHTML={{ __html: renderHtml(v, q.optionsAreHtml) }}
                                />
                              </div>
                            ))}
                          </div>
                        )}
                        {needAnswerBox && (
                          <div className={`exam-answer-box ${boxStyleClass}`} style={{ height: `${boxHeight}px` }}>
                            <span className="exam-answer-cue">{isSubj ? "解：" : "演草："}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </section>
          ))}
        </>
      )}

      {/* COMPACT WORKSHEET MODE */}
      {!isHandbook && !isExamMode && (
        <>
          <div className="print-header">
            <div className="print-title">{job.title}</div>
            <div className="print-meta">
              <span>共 {orderedFlat.length} 题</span>
              <span>{dateStr}</span>
            </div>
          </div>

          <div>
            {orderedFlat.map(({ q, num }, idx) => {
              const prevPassage = idx > 0 ? orderedFlat[idx - 1].q.passage : null;
              const showPassage = Boolean(q.passage && q.passage !== prevPassage);
              const needScratch =
                answerBoxStyle !== "none" &&
                (q.kind === "subjective" || q.kind === "fill" || q.track === "math" || q.track === "953");
              const boxHeight = q.kind === "subjective" ? 165 : 88;

              return (
                <React.Fragment key={q.id}>
                    {showPassage && q.passage && (
                      <div className="print-passage">
                        <div className="print-passage-label">Reading Material / Passage</div>
                        <div
                          className="rich-content"
                          dangerouslySetInnerHTML={{ __html: renderHtml(q.passage, false) }}
                        />
                      </div>
                    )}

                    <div className="print-question">
                      <div className="print-compact-stem">
                        <span className="print-q-num">{num}.</span>
                        <div className="rich-content" dangerouslySetInnerHTML={{ __html: renderHtml(q.stem, q.stemIsHtml) }} />
                      </div>

                    {q.options && Object.keys(q.options).length > 0 && (
                      <div className={optionsClassName(q.options)}>
                        {Object.entries(q.options).map(([k, v]) => (
                          <div key={k} style={{ display: "flex", gap: "4pt", alignItems: "baseline" }}>
                            <strong style={{ flexShrink: 0 }}>{k}.</strong>
                            <span
                              className="rich-content"
                              dangerouslySetInnerHTML={{ __html: renderHtml(v, q.optionsAreHtml) }}
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {needScratch && (
                      <div className={`exam-answer-box ${boxStyleClass}`} style={{ height: `${boxHeight}px` }} />
                    )}
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        </>
      )}

      {/* REFERENCE ANSWERS & ANALYSIS APPENDIX */}
      {!isHandbook && includeAnswers && orderedFlat.length > 0 && (
        <div className="print-page-break">
          <div className="print-header">
            <div className="print-title">
              {job.title} · 参考答案{includeAnalysis ? "与解析" : ""}
            </div>
            <div className="print-meta">
              <span>共 {orderedFlat.length} 题</span>
              <span>纸笔作答后可在「纸笔录分」快速录入并同步 FSRS 遗忘曲线</span>
            </div>
          </div>

          <div className="print-answer-key">
            {orderedFlat.map(({ q, num }) => {
              const shortAns = q.answer && !q.answer.includes("\n") && q.answer.length <= 42;
              return (
                <div key={`key-${q.id}`}>
                  <strong>{num}.</strong>{" "}
                  {shortAns ? (
                    <span dangerouslySetInnerHTML={{ __html: renderInlineMath(q.answer) }} />
                  ) : q.kind === "subjective" ? (
                    "见详解"
                  ) : (
                    "—"
                  )}
                </div>
              );
            })}
          </div>

          {includeAnalysis &&
            orderedFlat.map(({ q, num }) => {
              const shortAns = Boolean(q.answer && !q.answer.includes("\n") && q.answer.length <= 64);
              return (
                <div key={`ans-${q.id}`} className="print-question print-answer-item">
                  <div className="print-q-head">
                    <span className="print-q-num">
                      第 {num} 题 · 参考答案：
                      {shortAns ? (
                        <span dangerouslySetInnerHTML={{ __html: renderInlineMath(q.answer) }} />
                      ) : (
                        "见下方详解"
                      )}
                    </span>
                    <span>{q.kpName}</span>
                  </div>
                  {q.answer && !shortAns && (
                    <div
                      className="rich-content"
                      style={{ marginBottom: "6pt" }}
                      dangerouslySetInnerHTML={{ __html: renderHtml(q.answer, q.answerIsHtml) }}
                    />
                  )}
                  {q.analysis && (
                    <div
                      className="rich-content"
                      dangerouslySetInnerHTML={{ __html: renderHtml(q.analysis, q.analysisIsHtml) }}
                    />
                  )}
                </div>
              );
            })}
        </div>
      )}
    </div>
  );

  return (
    <>
      <Modal
        open={Boolean(job)}
        onCancel={onClose}
        footer={null}
        width="min(94vw, 680px)"
        centered
        title={
          <div className="flex items-center gap-2">
            <Printer className="w-4 h-4 text-[var(--text-primary)]" />
            <span className="text-sm font-semibold text-[var(--text-primary)]">
              {isHandbook ? "背记手册 A4 打印 / PDF" : "考场试卷排版与导出"}
            </span>
          </div>
        }
      >
        <div className="space-y-4 pt-2">
          <div className="p-3.5 rounded-lg bg-[var(--bg-chrome)] border border-[var(--border-subtle)] space-y-1">
            <div className="text-sm font-semibold text-[var(--text-primary)]">{job.title}</div>
            <div className="text-xs text-[var(--text-muted)]">
              {isHandbook
                ? `背记手册 · ${handbookChapters.length} 个章节 · ${handbookChapters.reduce((s, c) => s + c.items.length, 0)} 个条目`
                : loading
                ? "正在排版题面、矢量公式与解析..."
                : `共 ${questions.length} 道题 · 科目代码 ${subjectCode} · 建议时间 ${durationMin} 分钟`}
            </div>
          </div>

          {loading ? (
            <div className="py-10 flex justify-center">
              <Spin />
            </div>
          ) : (
            <div className="space-y-3">
              {isHandbook ? (
                <>
                  <div className="flex items-center justify-between py-2 border-b border-[var(--border-subtle)]">
                    <div>
                      <div className="text-xs font-medium text-[var(--text-primary)]">双栏紧凑排版</div>
                      <div className="text-[11px] text-[var(--text-muted)]">类似考研口袋速查手册，节省纸张</div>
                    </div>
                    <Switch checked={handbookTwoCol} onChange={setHandbookTwoCol} />
                  </div>
                  <div className="flex items-center justify-between py-2 border-b border-[var(--border-subtle)]">
                    <div>
                      <div className="text-xs font-medium text-[var(--text-primary)]">
                        {isFormulaHandbook ? "公式默写空白版（留空待默写）" : "挖空默写版（Cloze）"}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {isFormulaHandbook
                          ? "保留全部题目条件，仅隐藏答案公式与推导块并按公式高度留出默写空位；关闭则导出完整答案本"
                          : "自动隐藏公式与加粗关键词并保留下划线，打印后用纸笔默写检验"}
                      </div>
                    </div>
                    <Switch checked={handbookCloze} onChange={setHandbookCloze} />
                  </div>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-[var(--border-subtle)]">
                    <div>
                      <div className="text-xs font-medium text-[var(--text-primary)]">试卷风格</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        考场版保留标题与考生信息；紧凑版压缩行距与间距，最大化题目密度
                      </div>
                    </div>
                    <Segmented
                      size="small"
                      value={layoutStyle}
                      onChange={(v) => setLayoutStyle(v as "exam" | "compact")}
                      options={[
                        { label: "考场标准卷", value: "exam" },
                        { label: "紧凑刷题卷", value: "compact" },
                      ]}
                    />
                  </div>

                  {layoutStyle === "exam" && (
                    <>
                      <div className="flex items-center justify-between py-2 border-b border-[var(--border-subtle)]">
                        <div>
                          <div className="text-xs font-medium text-[var(--text-primary)]">左侧装订密封线</div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            {isOfficialPaper ? "真题卷默认印出「密封线内不要答题」" : "练习卷默认印出，可关闭"}
                          </div>
                        </div>
                        <Switch checked={showSealLine} onChange={setShowSealLine} />
                      </div>
                    </>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-[var(--border-subtle)]">
                    <div>
                      <div className="text-xs font-medium text-[var(--text-primary)]">作答/草稿留白</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        默认不留白，配合自备答题卡与草稿纸；点阵/横线适合 GoodNotes 直接书写
                      </div>
                    </div>
                    <Segmented
                      size="small"
                      value={answerBoxStyle}
                      onChange={(v) => setAnswerBoxStyle(v as "blank" | "dot" | "lined" | "none")}
                      options={[
                        { label: "不留白", value: "none" },
                        { label: "空白", value: "blank" },
                        { label: "点阵", value: "dot" },
                        { label: "横线", value: "lined" },
                      ]}
                    />
                  </div>

                  <div className="flex items-center justify-between py-2 border-b border-[var(--border-subtle)]">
                    <div>
                      <div className="text-xs font-medium text-[var(--text-primary)]">文末独立换页附参考答案</div>
                      <div className="text-[11px] text-[var(--text-muted)]">方便纸笔做完单独翻页对答案</div>
                    </div>
                    <Switch checked={includeAnswers} onChange={setIncludeAnswers} />
                  </div>

                  {includeAnswers && (
                    <div className="flex items-center justify-between py-2 border-b border-[var(--border-subtle)]">
                      <div>
                        <div className="text-xs font-medium text-[var(--text-primary)]">附带完整参考解析</div>
                        <div className="text-[11px] text-[var(--text-muted)]">随答案表一并分页输出</div>
                      </div>
                      <Switch checked={includeAnalysis} onChange={setIncludeAnalysis} />
                    </div>
                  )}
                </>
              )}

              <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[11px] text-[var(--text-secondary)] leading-relaxed">
                打印或「存储为 PDF」时页眉页脚会自动关闭，输出为无网址水印的干净 A4。默认不留答题区，请自备答题卡与草稿纸；若选点阵/横线，请在打印设置中勾选「背景图形」。
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button type="button" onClick={onClose} className="qd-btn-ghost px-3.5 py-2 text-xs">
                  关闭
                </button>
                <button
                  type="button"
                  disabled={!isHandbook && questions.length === 0}
                  onClick={triggerPrint}
                  className="qd-btn-primary px-4 py-2 text-xs"
                >
                  <Printer className="w-3.5 h-3.5" /> 打开打印 / 导出考场 PDF
                </button>
              </div>
            </div>
          )}
        </div>
      </Modal>
      {typeof document !== "undefined" ? createPortal(printDocument, document.body) : null}
    </>
  );
};
