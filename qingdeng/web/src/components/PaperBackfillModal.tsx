import React, { useEffect, useState } from "react";
import { Input, InputNumber, Modal, Spin, message } from "antd";
import { CheckCircle2, ClipboardCheck, Play, XCircle } from "lucide-react";
import { api } from "../api/client";
import type { ErrorType, MasteryLabel, QuestionDetail, TrackId } from "../types";

interface PaperBackfillModalProps {
  open: boolean;
  track: TrackId;
  title: string;
  paperId?: string;
  questionIds: string[];
  onClose: () => void;
  onSuccess?: () => void;
  onReviewWrong?: (wrongIds: string[]) => void;
}

const ERROR_TAGS: Array<{ key: ErrorType; label: string }> = [
  { key: "concept", label: "概念" },
  { key: "approach", label: "思路" },
  { key: "calculation", label: "计算" },
  { key: "careless", label: "粗心" },
  { key: "guessed", label: "蒙对" },
];

export const PaperBackfillModal: React.FC<PaperBackfillModalProps> = ({
  open,
  track,
  title,
  paperId,
  questionIds,
  onClose,
  onSuccess,
  onReviewWrong,
}) => {
  const [loading, setLoading] = useState(false);
  const [questions, setQuestions] = useState<QuestionDetail[]>([]);
  const [pickedMap, setPickedMap] = useState<Record<string, string>>({});
  const [ratingMap, setRatingMap] = useState<Record<string, MasteryLabel>>({});
  const [errorMap, setErrorMap] = useState<Record<string, ErrorType>>({});
  const [durationMin, setDurationMin] = useState<number>(60);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{
    recorded: number;
    correctCount: number;
    gradedCount: number;
    wrongIds: string[];
  } | null>(null);

  useEffect(() => {
    if (!open || !questionIds.length) return;
    let cancelled = false;
    setLoading(true);
    setResult(null);
    setPickedMap({});
    setRatingMap({});
    setErrorMap({});

    const ids = questionIds.slice(0, 120);
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 60) chunks.push(ids.slice(i, i + 60));

    Promise.all(chunks.map((c) => api.getQuestionsBatch(track, c)))
      .then((resList) => {
        if (cancelled) return;
        setQuestions(resList.flatMap((r) => r.items.map((x) => x.question)));
      })
      .catch((err) => {
        if (!cancelled) message.error(err instanceof Error ? err.message : "加载题目列表失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, track, questionIds.join(",")]);

  const toggleMultiOption = (qid: string, opt: string) => {
    const cur = (pickedMap[qid] || "").split("").filter(Boolean);
    const next = cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt].sort();
    setPickedMap({ ...pickedMap, [qid]: next.join("") });
  };

  const handleSubmit = async () => {
    const entries = questions
      .map((q) => ({
        questionId: q.id,
        picked: pickedMap[q.id]?.trim() || null,
        selfRating: ratingMap[q.id] || null,
        errorType: errorMap[q.id] || ("" as ErrorType),
      }))
      .filter((e) => e.picked || e.selfRating);

    if (!entries.length) {
      message.warning("请至少录入 1 道题的作答或自评结果");
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.backfillPaper({
        track,
        title,
        paperId,
        durationSec: Math.max(60, Math.round((durationMin || 30) * 60)),
        entries,
      });
      const wrongIds = res.results
        .filter((r) => r.isCorrect === false || ratingMap[r.questionId] === "forgot" || ratingMap[r.questionId] === "learning")
        .map((r) => r.questionId);
      setResult({
        recorded: res.recorded,
        correctCount: res.correctCount,
        gradedCount: res.gradedCount,
        wrongIds,
      });
      message.success(`已同步 ${res.recorded} 题成绩至 FSRS 复习引擎`);
      onSuccess?.();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "录分提交失败");
    } finally {
      setSubmitting(false);
    }
  };

  const filledCount = questions.filter((q) => pickedMap[q.id]?.trim() || ratingMap[q.id]).length;

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width="min(95vw, 760px)"
      centered
      destroyOnClose
      title={
        <div className="flex items-center gap-2">
          <ClipboardCheck className="w-4 h-4 text-[var(--text-primary)]" />
          <span className="text-sm font-semibold text-[var(--text-primary)]">纸笔作答 · 快速录分同步</span>
        </div>
      }
    >
      <div className="space-y-4 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-[var(--bg-chrome)] border border-[var(--border-subtle)]">
          <div>
            <div className="text-xs font-semibold text-[var(--text-primary)]">{title}</div>
            <div className="text-[11px] text-[var(--text-muted)]">
              纸笔或 GoodNotes 做完后，勾选答案/自评，系统自动判分并写入 FSRS 间隔调度与错因统计
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span>用时(分)</span>
            <InputNumber
              size="small"
              min={1}
              max={300}
              value={durationMin}
              onChange={(v) => setDurationMin(Number(v) || 30)}
              className="!w-16"
            />
          </div>
        </div>

        {loading ? (
          <div className="py-12 flex justify-center">
            <Spin />
          </div>
        ) : result ? (
          <div className="py-6 px-4 text-center space-y-4 qd-card">
            <div className="text-xs text-[var(--text-muted)] uppercase tracking-wider">同步完成</div>
            <div className="flex items-baseline justify-center gap-6">
              <div>
                <div className="font-mono-num text-3xl font-semibold text-[var(--text-primary)]">{result.recorded}</div>
                <div className="text-xs text-[var(--text-muted)]">已录入题数</div>
              </div>
              {result.gradedCount > 0 && (
                <div>
                  <div className="font-mono-num text-3xl font-semibold" style={{ color: "var(--semantic-ok)" }}>
                    {result.correctCount} / {result.gradedCount}
                  </div>
                  <div className="text-xs text-[var(--text-muted)]">客观题正确</div>
                </div>
              )}
              <div>
                <div className="font-mono-num text-3xl font-semibold" style={{ color: "var(--semantic-err)" }}>
                  {result.wrongIds.length}
                </div>
                <div className="text-xs text-[var(--text-muted)]">待复盘错题/薄弱题</div>
              </div>
            </div>
            <div className="flex items-center justify-center gap-2.5 pt-2">
              <button type="button" onClick={onClose} className="qd-btn-ghost px-4 py-2 text-xs">
                完成关闭
              </button>
              {result.wrongIds.length > 0 && onReviewWrong && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onReviewWrong(result.wrongIds);
                  }}
                  className="qd-btn-primary px-4 py-2 text-xs"
                >
                  <Play className="w-3.5 h-3.5" /> 立即精刷这 {result.wrongIds.length} 道错题
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="max-h-[56vh] overflow-y-auto divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-lg">
              {questions.map((q, idx) => {
                const isChoice = (q.kind === "choice" || q.kind === "multi") && q.options && Object.keys(q.options).length > 0;
                const isJudge = q.kind === "judge";
                const picked = pickedMap[q.id] || "";
                const rating = ratingMap[q.id];
                const errTag = errorMap[q.id] || "";
                const expected = (q.answer || "").trim().toUpperCase();
                const previewRight =
                  isChoice && picked && expected ? picked.trim().toUpperCase() === expected : null;

                return (
                  <div key={q.id} className="px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[var(--bg-surface)]">
                    <div className="flex items-baseline gap-2 min-w-0 flex-1">
                      <span className="font-mono-num text-xs font-semibold text-[var(--text-primary)] w-7 shrink-0">
                        {idx + 1}.
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs text-[var(--text-primary)] truncate">
                          {q.stemPreview || q.kpName}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {q.typeLabel} · {q.kpName}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {isChoice && q.options ? (
                        <div className="flex items-center gap-1">
                          {Object.keys(q.options).map((optKey) => {
                            const selected =
                              q.kind === "multi" ? picked.includes(optKey) : picked === optKey;
                            return (
                              <button
                                key={optKey}
                                type="button"
                                onClick={() =>
                                  q.kind === "multi"
                                    ? toggleMultiOption(q.id, optKey)
                                    : setPickedMap({ ...pickedMap, [q.id]: optKey })
                                }
                                className={`w-7 h-7 rounded-md font-mono-num text-xs font-medium border cursor-pointer transition-colors ${
                                  selected
                                    ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                                    : "bg-transparent text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                                }`}
                              >
                                {optKey}
                              </button>
                            );
                          })}
                          {previewRight !== null && (
                            <span className="ml-1 inline-flex items-center">
                              {previewRight ? (
                                <CheckCircle2 className="w-4 h-4" style={{ color: "var(--semantic-ok)" }} />
                              ) : (
                                <XCircle className="w-4 h-4" style={{ color: "var(--semantic-err)" }} />
                              )}
                            </span>
                          )}
                        </div>
                      ) : isJudge ? (
                        <div className="flex items-center gap-1">
                          {["T", "F"].map((v) => (
                            <button
                              key={v}
                              type="button"
                              onClick={() => setPickedMap({ ...pickedMap, [q.id]: v })}
                              className={`px-2.5 h-7 rounded-md text-xs border cursor-pointer ${
                                picked === v
                                  ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                                  : "bg-transparent text-[var(--text-secondary)] border-[var(--border-subtle)]"
                              }`}
                            >
                              {v === "T" ? "对" : "错"}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="flex items-center gap-1">
                          {q.kind === "fill" && (
                            <Input
                              size="small"
                              value={picked}
                              onChange={(e) => setPickedMap({ ...pickedMap, [q.id]: e.target.value })}
                              placeholder="所填答案"
                              className="!w-24 text-xs"
                            />
                          )}
                          {(
                            [
                              { k: "mastered", l: "做对" },
                              { k: "learning", l: "模糊" },
                              { k: "forgot", l: "不会" },
                            ] as Array<{ k: MasteryLabel; l: string }>
                          ).map((item) => (
                            <button
                              key={item.k}
                              type="button"
                              onClick={() => setRatingMap({ ...ratingMap, [q.id]: item.k })}
                              className={`px-2 h-7 rounded-md text-[11px] border cursor-pointer ${
                                rating === item.k
                                  ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                                  : "bg-transparent text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                              }`}
                            >
                              {item.l}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Optional quick error tag when wrong or learning/forgot */}
                      {(previewRight === false || rating === "forgot" || rating === "learning") && (
                        <div className="flex items-center gap-0.5 ml-1">
                          {ERROR_TAGS.slice(0, 4).map((t) => (
                            <button
                              key={t.key}
                              type="button"
                              onClick={() =>
                                setErrorMap({ ...errorMap, [q.id]: errTag === t.key ? "" : t.key })
                              }
                              className={`px-1.5 py-0.5 rounded text-[10px] border cursor-pointer ${
                                errTag === t.key
                                  ? "bg-[var(--bg-hover)] text-[var(--text-primary)] border-[var(--border-strong)] font-medium"
                                  : "bg-transparent text-[var(--text-muted)] border-transparent hover:bg-[var(--bg-subtle)]"
                              }`}
                            >
                              {t.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-[var(--text-muted)] font-mono-num">
                已录入 {filledCount} / {questions.length} 题
              </span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={onClose} className="qd-btn-ghost px-3.5 py-1.5 text-xs">
                  取消
                </button>
                <button
                  type="button"
                  disabled={submitting || filledCount === 0}
                  onClick={handleSubmit}
                  className="qd-btn-primary px-4 py-1.5 text-xs"
                >
                  {submitting ? "同步中..." : "提交录分并更新 FSRS"}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};
