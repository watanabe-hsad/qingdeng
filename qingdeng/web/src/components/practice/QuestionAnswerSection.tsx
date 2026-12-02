import React, { useEffect, useState } from "react";
import { Input } from "antd";
import { Check, CheckCircle2, ChevronDown, ChevronUp, Lightbulb, XCircle } from "lucide-react";
import type {
  ErrorType,
  HandbookMatch,
  MasteryLabel,
  QuestionDetail,
} from "../../types";
import {
  formatHandbookMatchForCopy,
  formatHandbookMatchesForCopy,
  htmlToCleanMarkdown,
} from "../../utils/copyExport";
import { CopyButton } from "../CopyButton";
import { InlineMath, RichContent } from "../RichContent";
import { ERROR_CAUSES, type SubmissionRecord, formatInterval } from "./types";

export interface QuestionAnswerSectionProps {
  q: QuestionDetail;
  currentQid: string;
  isPaper: boolean;
  isRevealed: boolean;
  isPeeking: boolean;
  showZh: boolean;
  hintText?: string;
  hasOptions: boolean;
  displayOptions: Record<string, string> | null;
  displayOptionsAreHtml: boolean;
  displayAnswer: string | null;
  displayAnswerIsHtml: boolean;
  displayAnalysis: string | null;
  displayAnalysisIsHtml: boolean;
  isShortInlineAnswer: boolean;
  expectedClean: string;
  currentAnswer: string;
  currentSub?: SubmissionRecord;
  submittingSingle: boolean;
  calibrating: boolean;
  handbookMatches?: HandbookMatch[];
  noteOpen: boolean;
  noteDraft: string;
  savingNote: boolean;
  getCopyFullText?: () => string;
  onRequestHint: () => void;
  onSelectOption: (key: string) => void;
  onChangeAnswer: (val: string) => void;
  onSubmitSingle: (selfRating?: MasteryLabel, explicitErrorType?: ErrorType) => void;
  onStartPeeking: () => void;
  onCalibrate: (errorType: ErrorType, masteryOverride?: MasteryLabel) => void;
  onToggleNoteOpen: () => void;
  onChangeNoteDraft: (val: string) => void;
  onSaveNote: () => void;
}

export const QuestionAnswerSection: React.FC<QuestionAnswerSectionProps> = ({
  q,
  currentQid,
  isPaper,
  isRevealed,
  isPeeking,
  showZh,
  hintText,
  hasOptions,
  displayOptions,
  displayOptionsAreHtml,
  displayAnswer,
  displayAnswerIsHtml,
  displayAnalysis,
  displayAnalysisIsHtml,
  isShortInlineAnswer,
  expectedClean,
  currentAnswer,
  currentSub,
  submittingSingle,
  calibrating,
  handbookMatches,
  noteOpen,
  noteDraft,
  savingNote,
  getCopyFullText,
  onRequestHint,
  onSelectOption,
  onChangeAnswer,
  onSubmitSingle,
  onStartPeeking,
  onCalibrate,
  onToggleNoteOpen,
  onChangeNoteDraft,
  onSaveNote,
}) => {
  const [expandedHandbook, setExpandedHandbook] = useState<Record<number, boolean>>({});

  useEffect(() => {
    setExpandedHandbook({});
  }, [currentQid]);

  return (
    <>
      {/* Progressive Non-Spoiler Hint (Before Reveal) */}
      {!isRevealed && !isPaper && (hintText || q.hint) && (
        <div>
          {hintText ? (
            <div className="p-3.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-chrome)] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-medium text-[var(--text-muted)] flex items-center gap-1.5">
                  <Lightbulb className="w-3.5 h-3.5" /> 渐进思路提示
                </div>
                <CopyButton
                  text={htmlToCleanMarkdown(hintText, false)}
                  variant="subtle"
                  tooltip="复制思路提示"
                  successMessage="已复制思路提示"
                />
              </div>
              <RichContent content={hintText} compact />
            </div>
          ) : (
            <button
              type="button"
              onClick={onRequestHint}
              className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 bg-transparent border-0 cursor-pointer p-0"
            >
              <Lightbulb className="w-3.5 h-3.5" />
              卡壳了？查看提示
            </button>
          )}
        </div>
      )}

      {/* Options (Choice / Multi) — use selectable container so users can drag-copy option text */}
      {hasOptions && displayOptions && (
        <div className="space-y-2">
          {Object.entries(displayOptions).map(([key, val]) => {
            const isSelected = q.kind === "multi" ? currentAnswer.includes(key) : currentAnswer === key;
            const isCorrectOpt = isRevealed && expectedClean.includes(key.toUpperCase());
            const isWrongPicked = isRevealed && isSelected && !isCorrectOpt;
            const optionDisabled = isRevealed && !isPaper;

            let borderColor = "var(--border-subtle)";
            let bgColor = "var(--bg-surface)";
            if (isRevealed) {
              if (isCorrectOpt) {
                borderColor = "var(--semantic-ok)";
                bgColor = "var(--semantic-ok-bg)";
              } else if (isWrongPicked) {
                borderColor = "var(--semantic-err)";
                bgColor = "var(--semantic-err-bg)";
              }
            } else if (isSelected) {
              borderColor = "var(--accent)";
              bgColor = "var(--accent-soft)";
            }

            return (
              <div
                key={key}
                role="button"
                tabIndex={optionDisabled ? -1 : 0}
                aria-disabled={optionDisabled}
                aria-pressed={isSelected}
                onClick={() => {
                  if (optionDisabled) return;
                  if (window.getSelection()?.toString().trim()) return;
                  onSelectOption(key);
                }}
                onKeyDown={(e) => {
                  if (optionDisabled) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectOption(key);
                  }
                }}
                className={`group w-full text-left px-4 py-3 rounded-lg border flex items-start gap-3 transition-colors select-text ${
                  optionDisabled ? "cursor-default" : "cursor-pointer hover:border-[var(--border-strong)]"
                }`}
                style={{ borderColor, backgroundColor: bgColor }}
              >
                <span
                  className={`w-6 h-6 rounded-md font-mono-num text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5 border select-none transition-colors ${
                    isSelected && !isRevealed
                      ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                      : "border-[var(--border-strong)] text-[var(--text-primary)] group-hover:border-[var(--accent)]"
                  }`}
                >
                  {key}
                </span>
                <div className="flex-1 min-w-0">
                  <RichContent content={val} isHtml={displayOptionsAreHtml} compact />
                  {showZh && q.optZh?.[key] && (
                    <div className="text-xs text-[var(--text-muted)] mt-1">{q.optZh[key]}</div>
                  )}
                </div>
                {isRevealed && isCorrectOpt && (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-1" style={{ color: "var(--semantic-ok)" }} />
                )}
                {isRevealed && isWrongPicked && (
                  <XCircle className="w-4 h-4 shrink-0 mt-1" style={{ color: "var(--semantic-err)" }} />
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Judge */}
      {!hasOptions && q.kind === "judge" && (
        <div className="flex items-center gap-3">
          {[
            { k: "T", label: "正确 (T)" },
            { k: "F", label: "错误 (F)" },
          ].map((item) => {
            const selected = currentAnswer === item.k;
            return (
              <button
                key={item.k}
                type="button"
                disabled={isRevealed && !isPaper}
                onClick={() => onChangeAnswer(item.k)}
                className={`px-5 py-2.5 rounded-lg border text-sm font-medium cursor-pointer ${
                  selected
                    ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                    : "bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Fill-in-the-blank input */}
      {!hasOptions && q.kind === "fill" && (
        <div className="space-y-1.5">
          <label className="text-xs text-[var(--text-muted)]">
            {q.gradeable
              ? "填写最终答案（支持常规分数/符号自动判分，可在右侧草稿纸手写推导）"
              : "可在下方记录你的结果以便对照（本题为多空或复杂表达式，查看答案后自评）"}
          </label>
          <Input
            size="large"
            value={currentAnswer}
            disabled={isRevealed && !isPaper}
            onChange={(e) => onChangeAnswer(e.target.value)}
            onPressEnter={() => {
              if (isPaper || isRevealed || submittingSingle) return;
              if (q.gradeable) {
                if (currentAnswer.trim()) onSubmitSingle();
              } else {
                onStartPeeking();
              }
            }}
            placeholder={
              q.gradeable ? "输入你的答案，按 Enter 提交核对" : "可选：输入结果，按 Enter 查看解析并自评"
            }
          />
        </div>
      )}

      {/* Submit / 2-step Reveal Bar (Non-paper mode) */}
      {!isPaper && !isRevealed && (
        <div className="pt-2 flex flex-wrap items-center gap-2.5">
          {q.gradeable ? (
            <>
              <button
                type="button"
                disabled={submittingSingle || !currentAnswer.trim()}
                onClick={() => onSubmitSingle()}
                className="qd-btn-primary px-5 h-9 text-xs"
              >
                {submittingSingle ? "判分中..." : "提交核对"}
              </button>
              <button
                type="button"
                disabled={submittingSingle}
                onClick={() => onSubmitSingle("forgot", "approach")}
                className="qd-btn-ghost px-3.5 h-9 text-xs"
              >
                不会，直接看解析
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={submittingSingle}
                onClick={onStartPeeking}
                className="qd-btn-primary px-5 h-9 text-xs"
              >
                查看参考答案与解析
              </button>
              <button
                type="button"
                disabled={submittingSingle}
                onClick={() => onSubmitSingle("forgot", "approach")}
                className="qd-btn-ghost px-3.5 h-9 text-xs"
              >
                完全不会，直接记错
              </button>
            </>
          )}
        </div>
      )}

      {/* POST-REVEAL RESULT + 2-STEP SELF-RATING + METACOGNITION + ANALYSIS */}
      {isRevealed && (
        <div className="space-y-4 pt-3 border-t border-[var(--border-subtle)]">
          {/* Step 2: Post-reveal self-rating bar for subjective / non-auto-gradeable items */}
          {isPeeking && (
            <div className="p-3.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--text-primary)]">
                  对照下方答案与解析，诚实自评本次掌握度（写入 FSRS 遗忘曲线）
                </span>
                <span className="text-[11px] font-mono-num text-[var(--text-muted)]">快捷键 1 / 2 / 3</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={submittingSingle}
                  onClick={() => onSubmitSingle("mastered")}
                  className="qd-btn-primary px-4 h-8 text-xs"
                >
                  {submittingSingle ? "记录中..." : "1 · 完全掌握"}
                </button>
                <button
                  type="button"
                  disabled={submittingSingle}
                  onClick={() => onSubmitSingle("learning")}
                  className="qd-btn-ghost px-3.5 h-8 text-xs"
                >
                  2 · 思路模糊 / 部分有误
                </button>
                <button
                  type="button"
                  disabled={submittingSingle}
                  onClick={() => onSubmitSingle("forgot")}
                  className="qd-btn-ghost px-3.5 h-8 text-xs"
                >
                  3 · 没做出来 / 关键步骤错
                </button>
              </div>
            </div>
          )}

          {/* Verdict & FSRS Schedule Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              {currentSub?.isCorrect === true && (
                <span
                  className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-md"
                  style={{ backgroundColor: "var(--semantic-ok-bg)", color: "var(--semantic-ok)" }}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> 回答正确
                </span>
              )}
              {currentSub?.isCorrect === false && (
                <span
                  className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-md"
                  style={{ backgroundColor: "var(--semantic-err-bg)", color: "var(--semantic-err)" }}
                >
                  <XCircle className="w-3.5 h-3.5" /> 回答有误
                </span>
              )}
              {currentSub?.isCorrect === null && currentSub.selfRating === "mastered" && (
                <span
                  className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-md"
                  style={{ backgroundColor: "var(--semantic-ok-bg)", color: "var(--semantic-ok)" }}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> 自评：已掌握
                </span>
              )}
              {currentSub?.isCorrect === null && currentSub.selfRating === "learning" && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-md bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-subtle)]">
                  自评：需强化
                </span>
              )}
              {currentSub?.isCorrect === null && currentSub.selfRating === "forgot" && (
                <span
                  className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-md"
                  style={{ backgroundColor: "var(--semantic-err-bg)", color: "var(--semantic-err)" }}
                >
                  <XCircle className="w-3.5 h-3.5" /> 自评：未掌握
                </span>
              )}
              <span className="text-xs text-[var(--text-secondary)] inline-flex items-baseline flex-wrap gap-1">
                <span>参考答案：</span>
                {isShortInlineAnswer ? (
                  <InlineMath
                    content={displayAnswer}
                    className="font-mono-num font-semibold text-[var(--text-primary)]"
                  />
                ) : (
                  <strong className="font-mono-num text-[var(--text-primary)]">见下方详解</strong>
                )}
              </span>
            </div>

            {currentSub?.intervalDays !== undefined && (
              <span className="text-[11px] font-mono-num text-[var(--text-muted)]">
                下次复习：{formatInterval(currentSub.intervalDays)}
              </span>
            )}
          </div>

          {/* Low-Friction Metacognition Calibration */}
          {!isPaper && currentSub && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-[var(--bg-chrome)] border border-[var(--border-subtle)] text-xs">
              {currentSub.isCorrect === true ||
              (currentSub.isCorrect === null && currentSub.selfRating === "mastered") ? (
                <>
                  <span className="text-[var(--text-secondary)]">
                    {currentSub.errorType === "guessed"
                      ? "已校准为「蒙对」，稍后将安排复验"
                      : "做对但不太确定？诚实标记可防止 FSRS 过早拉长复习间隔"}
                  </span>
                  {currentSub.errorType !== "guessed" && (
                    <button
                      type="button"
                      disabled={calibrating}
                      onClick={() => onCalibrate("guessed", "learning")}
                      className="qd-btn-ghost px-2.5 py-1 text-[11px]"
                    >
                      其实是蒙对的
                    </button>
                  )}
                </>
              ) : (
                <>
                  <span className="text-[var(--text-muted)] shrink-0">错因归类：</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ERROR_CAUSES.map((c) => {
                      const active = currentSub.errorType === c.key;
                      return (
                        <button
                          key={c.key}
                          type="button"
                          disabled={calibrating}
                          onClick={() => onCalibrate(c.key)}
                          className={`px-2.5 py-1 rounded-md text-[11px] border cursor-pointer transition-colors ${
                            active
                              ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                              : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                          }`}
                        >
                          {c.label}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {currentSub?.followupTitle && (
            <div className="text-xs text-[var(--text-secondary)] px-3 py-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              已自动在下一题插入同考点巩固题（{currentSub.followupTitle}）
            </div>
          )}

          {/* Subjective full answer */}
          {displayAnswer && !isShortInlineAnswer && (
            <div className="qd-card p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[var(--text-muted)] uppercase tracking-wider">
                  参考解答
                </span>
                <CopyButton
                  text={htmlToCleanMarkdown(displayAnswer, displayAnswerIsHtml)}
                  label="复制解答"
                  variant="subtle"
                  successMessage="已复制参考解答"
                />
              </div>
              <RichContent content={displayAnswer} isHtml={displayAnswerIsHtml} />
            </div>
          )}

          {/* Analysis card */}
          <div className="qd-card p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-primary)]">解析</span>
              <div className="flex items-center gap-1.5">
                {displayAnalysis && (
                  <CopyButton
                    text={htmlToCleanMarkdown(displayAnalysis, displayAnalysisIsHtml)}
                    label="复制解析"
                    variant="subtle"
                    successMessage="已复制解析"
                  />
                )}
                {getCopyFullText && (
                  <CopyButton
                    getText={getCopyFullText}
                    label="复制全套（题+解+手册）"
                    variant="ghost"
                    tooltip="一键复制题目、作答、答案解析与关联手册（Markdown/LaTeX）"
                    successMessage="已复制完整题目、解析与关联手册"
                  />
                )}
              </div>
            </div>

            {displayAnalysis ? (
              <RichContent content={displayAnalysis} isHtml={displayAnalysisIsHtml} />
            ) : (
              <div className="text-xs text-[var(--text-muted)]">
                本题暂无文字解析。
              </div>
            )}
          </div>

          {/* Matched Handbook entries */}
          {handbookMatches && handbookMatches.length > 0 && (
            <div className="qd-card p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--text-muted)]">
                  关联背记手册（{handbookMatches.length}）
                </span>
                <CopyButton
                  getText={() => formatHandbookMatchesForCopy(handbookMatches)}
                  label="复制全部手册"
                  variant="subtle"
                  successMessage="已复制全部关联手册"
                />
              </div>
              {handbookMatches.map((hm, i) => {
                const isLong = hm.body.length > 560;
                const expanded = Boolean(expandedHandbook[i]);
                return (
                  <div
                    key={i}
                    className="pt-2.5 first:pt-0 border-t first:border-0 border-[var(--border-subtle)] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-[var(--text-primary)] min-w-0">
                        {hm.book}
                        {hm.chapter ? (
                          <span className="font-normal text-[var(--text-muted)]"> · {hm.chapter}</span>
                        ) : null}
                        <span> · {hm.title}</span>
                      </div>
                      <CopyButton
                        getText={() => formatHandbookMatchForCopy(hm)}
                        label="复制"
                        variant="subtle"
                        tooltip="复制完整手册条目（含公式与考场要点）"
                        successMessage={`已复制「${hm.title}」`}
                      />
                    </div>
                    <div className={isLong && !expanded ? "max-h-52 overflow-hidden" : ""}>
                      <RichContent content={hm.body} compact />
                    </div>
                    {hm.summary && (
                      <div className="text-[11px] text-[var(--text-secondary)] px-2.5 py-1.5 rounded bg-[var(--bg-chrome)] border border-[var(--border-subtle)]">
                        <span className="font-medium text-[var(--text-primary)]">考场要点：</span>
                        <InlineMath content={hm.summary} />
                      </div>
                    )}
                    {isLong && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedHandbook((prev) => ({ ...prev, [i]: !prev[i] }))
                        }
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] bg-transparent border-0 cursor-pointer p-0"
                      >
                        {expanded ? (
                          <>
                            <ChevronUp className="w-3 h-3" /> 收起
                          </>
                        ) : (
                          <>
                            <ChevronDown className="w-3 h-3" /> 展开完整条目（复制时自动包含全文）
                          </>
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Personal Note */}
          <div>
            <button
              type="button"
              onClick={onToggleNoteOpen}
              className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] bg-transparent border-0 cursor-pointer p-0"
            >
              {noteOpen ? "收起个人笔记" : noteDraft ? "查看/编辑个人笔记" : "+ 添加个人笔记"}
            </button>
            {noteOpen && (
              <div className="mt-2 space-y-2">
                <Input.TextArea
                  value={noteDraft}
                  onChange={(e) => onChangeNoteDraft(e.target.value)}
                  autoSize={{ minRows: 2, maxRows: 5 }}
                  placeholder="写下关键易错点、口诀或自己总结的结论..."
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={savingNote}
                    onClick={onSaveNote}
                    className="qd-btn-primary px-3 py-1 text-xs"
                  >
                    <Check className="w-3 h-3" /> {savingNote ? "保存中..." : "保存笔记"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
