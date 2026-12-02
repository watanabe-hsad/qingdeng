import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Modal, Segmented, Spin, Switch, message } from "antd";
import { Printer } from "lucide-react";
import { api } from "../api/client";
import type { HandbookBook, PrintJobConfig, QuestionDetail, TrackId } from "../types";
import { renderBankHtml, renderInlineMath, renderMarkdownMath } from "../utils/renderRich";

interface PrintStudioProps {
  job: PrintJobConfig | null;
  onClose: () => void;
}

interface PrintSection {
  title: string;
  subtitle: string;
  pointsPerItem: number | null;
  items: Array<{ q: QuestionDetail; num: number }>;
}

const SUBJECT_CODES: Record<TrackId, { code: string; examLine: string; defaultDuration: number; defaultScore: number }> = {
  "953": {
    code: "953",
    examLine: "西安电子科技大学硕士研究生招生考试模拟与真题卷",
    defaultDuration: 180,
    defaultScore: 150,
  },
  math: {
    code: "301",
    examLine: "全国硕士研究生招生考试 · 数学（一）",
    defaultDuration: 180,
    defaultScore: 150,
  },
  en: {
    code: "201",
    examLine: "全国硕士研究生招生考试 · 英语（一）",
    defaultDuration: 180,
    defaultScore: 100,
  },
  pol: {
    code: "101",
    examLine: "全国硕士研究生招生考试 · 思想政治理论",
    defaultDuration: 180,
    defaultScore: 100,
  },
  cs: {
    code: "408",
    examLine: "全国硕士研究生招生考试 · 计算机学科专业基础",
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

function buildExamSections(
  questions: QuestionDetail[]
): PrintSection[] {
  const singleChoiceItems: QuestionDetail[] = [];
  const multiChoiceItems: QuestionDetail[] = [];
  const fillJudgeItems: QuestionDetail[] = [];
  const subjItems: QuestionDetail[] = [];

  for (const q of questions) {
    if (q.kind === "multi") multiChoiceItems.push(q);
    else if (q.kind === "choice") singleChoiceItems.push(q);
    else if (q.kind === "fill" || q.kind === "judge") fillJudgeItems.push(q);
    else subjItems.push(q);
  }

  // If all questions belong to one category (or English reading/cloze sequence), keep original order
  const nonEmptyBuckets = [singleChoiceItems, multiChoiceItems, fillJudgeItems, subjItems].filter((b) => b.length > 0).length;
  if (nonEmptyBuckets <= 1 || questions[0]?.track === "en") {
    return [
      {
        title: "一、试题正文",
        subtitle: `（本卷共 ${questions.length} 小题）`,
        pointsPerItem: null,
        items: questions.map((q, i) => ({ q, num: i + 1 })),
      },
    ];
  }

  const sections: PrintSection[] = [];
  let num = 1;
  let secIdx = 0;

  if (singleChoiceItems.length > 0) {
    sections.push({
      title: `${CN_NUMS[secIdx++]}、${multiChoiceItems.length > 0 ? "单项选择题" : "选择题"}`,
      subtitle: `（本大题共 ${singleChoiceItems.length} 小题，每小题只有一个最符合题意的选项）`,
      pointsPerItem: null,
      items: singleChoiceItems.map((q) => ({ q, num: num++ })),
    });
  }
  if (multiChoiceItems.length > 0) {
    sections.push({
      title: `${CN_NUMS[secIdx++]}、多项选择题`,
      subtitle: `（本大题共 ${multiChoiceItems.length} 小题，每小题至少有两个选项符合题意，多选或少选均不得分）`,
      pointsPerItem: null,
      items: multiChoiceItems.map((q) => ({ q, num: num++ })),
    });
  }
  if (fillJudgeItems.length > 0) {
    sections.push({
      title: `${CN_NUMS[secIdx++]}、填空与判断题`,
      subtitle: `（本大题共 ${fillJudgeItems.length} 小题，请将答案直接写在指定横线或括号处）`,
      pointsPerItem: null,
      items: fillJudgeItems.map((q) => ({ q, num: num++ })),
    });
  }
  if (subjItems.length > 0) {
    sections.push({
      title: `${CN_NUMS[secIdx++]}、解答与综合应用题`,
      subtitle: `（本大题共 ${subjItems.length} 小题，请写出必要的文字说明、推导过程或算法步骤）`,
      pointsPerItem: null,
      items: subjItems.map((q) => ({ q, num: num++ })),
    });
  }

  return sections;
}

export const PrintStudio: React.FC<PrintStudioProps> = ({ job, onClose }) => {
  const [loading, setLoading] = useState(false);
  const [questions, setQuestions] = useState<QuestionDetail[]>([]);

  // Print options
  const [layoutStyle, setLayoutStyle] = useState<"exam" | "compact">("exam");
  const [showSealLine, setShowSealLine] = useState(false);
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
    () => buildExamSections(questions),
    [questions]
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

  const boxStyleClass =
    answerBoxStyle === "dot" ? "dot-grid" : answerBoxStyle === "lined" ? "lined-grid" : "";

  const printDocument = (
    <div
      id="qd-print-root"
      className={`${isExamMode ? "exam-hall" : !isHandbook ? "print-compact" : ""} ${
        isExamMode && showSealLine ? "has-seal-line" : ""
      }`}
    >
      {/* Left Sealing Gutter in Exam-Hall Mode */}
      {isExamMode && showSealLine && (
        <div className="exam-seal-gutter">
          <span>密</span>
          <span>封</span>
          <span>线</span>
          <span>内</span>
          <span>不</span>
          <span>要</span>
          <span>答</span>
          <span>题</span>
        </div>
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

      {/* EXAM-HALL PAPER / WORKSHEET MODE */}
      {!isHandbook && isExamMode && (
        <>
          <div className="exam-masthead">
            <div className="exam-masthead-kicker">{trackMeta.examLine}</div>
            <div className="exam-masthead-title">{job.title}</div>
            <div className="exam-masthead-sub">
              科目代码 {subjectCode} · 考试时间 {durationMin} 分钟 · 满分 {totalScore} 分 · 共 {orderedFlat.length} 题
            </div>
          </div>

          <div className="exam-candidate-row">
            <span>姓名：______________</span>
            <span>准考证号：____________________</span>
            <span>日期：{dateStr}</span>
          </div>

          {/* Sections & Questions */}
          {sections.map((sec, sIdx) => (
            <div key={sIdx}>
              <div className="exam-section-header">
                <span className="exam-section-title">{sec.title}</span>
                <span className="exam-section-sub">{sec.subtitle}</span>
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
                  <React.Fragment key={q.id}>
                    {showPassage && q.passage && (
                      <div className="exam-passage">
                        <div className="exam-passage-label">Reading Material / Passage</div>
                        <div
                          className="rich-content"
                          dangerouslySetInnerHTML={{ __html: renderHtml(q.passage, false) }}
                        />
                      </div>
                    )}

                    <div className="exam-question">
                      <div className="exam-q-stem-row">
                        <span className="exam-q-num">
                          {num}.
                          {sec.pointsPerItem && (
                            <span className="exam-q-points">（{sec.pointsPerItem}分）</span>
                          )}
                        </span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <span
                            className="rich-content"
                            dangerouslySetInnerHTML={{ __html: renderHtml(q.stem, q.stemIsHtml) }}
                          />
                          {(q.kind === "choice" || q.kind === "multi" || q.kind === "judge") &&
                            stemNeedsAnswerBracket(q.stem, q.stemIsHtml) && (
                              <span style={{ fontWeight: 600, marginLeft: "4pt" }}>（ &nbsp;&nbsp;&nbsp;&nbsp; ）</span>
                            )}
                        </div>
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

                      {needAnswerBox && (
                        <div className={`exam-answer-box ${boxStyleClass}`} style={{ height: `${boxHeight}px` }}>
                          <span className="exam-answer-cue">{isSubj ? "解：" : "演草："}</span>
                        </div>
                      )}
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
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
                            还原真题卷左侧「密封线内不要答题」竖排栏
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
