import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Input, Modal, Spin, message } from "antd";
import {
  Check,
  Eye,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import { api } from "../api/client";
import type { VocabItem, VocabSummary } from "../types";
import { formatVocabItemForCopy, formatVocabListForCopy } from "../utils/copyExport";
import { CopyButton } from "./CopyButton";

export interface VocabStudioProps {
  open: boolean;
  initialTab?: "review" | "list";
  onClose: () => void;
  onSummaryChange?: (summary: VocabSummary) => void;
}

type ListFilter = "due" | "all" | "learning" | "mastered";

const RATING_OPTIONS: Array<{
  rating: 1 | 2 | 3 | 4;
  keyHint: string;
  label: string;
  sub: string;
  tone?: string;
}> = [
  { rating: 1, keyHint: "1", label: "没记住", sub: "本轮再练", tone: "var(--semantic-err)" },
  { rating: 2, keyHint: "2", label: "模糊", sub: "近期复现", tone: "var(--semantic-warn)" },
  { rating: 3, keyHint: "3", label: "记住", sub: "FSRS 间隔" },
  { rating: 4, keyHint: "4", label: "很熟", sub: "拉长间隔", tone: "var(--semantic-ok)" },
];

function formatDueRelative(dueAt: number): string {
  const diffMs = dueAt - Date.now();
  if (diffMs <= 0) return "今日到期";
  const hours = Math.round(diffMs / 3600_000);
  if (hours < 24) return `${Math.max(1, hours)} 小时后`;
  const days = Math.round(diffMs / (24 * 3600_000));
  if (days < 30) return `${days} 天后`;
  return `${(days / 30).toFixed(1)} 个月后`;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function HighlightedContext({
  sentence,
  word,
  surface,
}: {
  sentence: string;
  word: string;
  surface: string;
}) {
  const parts = useMemo(() => {
    const terms = [surface, word]
      .map((t) => t.trim())
      .filter((t, i, arr) => t.length >= 2 && arr.indexOf(t) === i)
      .sort((a, b) => b.length - a.length);
    if (!terms.length) return [{ text: sentence, hit: false }];
    const re = new RegExp(`\\b(${terms.map(escapeRegExp).join("|")})\\b`, "gi");
    const out: Array<{ text: string; hit: boolean }> = [];
    let last = 0;
    for (const m of sentence.matchAll(re)) {
      const idx = m.index ?? 0;
      if (idx > last) out.push({ text: sentence.slice(last, idx), hit: false });
      out.push({ text: m[0], hit: true });
      last = idx + m[0].length;
    }
    if (last < sentence.length) out.push({ text: sentence.slice(last), hit: false });
    return out;
  }, [sentence, surface, word]);

  return (
    <span>
      {parts.map((p, i) =>
        p.hit ? (
          <span
            key={i}
            className="text-[var(--text-primary)] font-medium border-b-2 border-[var(--text-primary)] pb-0.2"
          >
            {p.text}
          </span>
        ) : (
          <React.Fragment key={i}>{p.text}</React.Fragment>
        )
      )}
    </span>
  );
}

export const VocabStudio: React.FC<VocabStudioProps> = ({
  open,
  initialTab = "review",
  onClose,
  onSummaryChange,
}) => {
  const [tab, setTab] = useState<"review" | "list">(initialTab);
  const [summary, setSummary] = useState<VocabSummary | null>(null);

  // Review deck state
  const [deckLoading, setDeckLoading] = useState(false);
  const [deck, setDeck] = useState<VocabItem[]>([]);
  const [deckInitialCount, setDeckInitialCount] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sessionStats, setSessionStats] = useState({ reviewed: 0, remembered: 0, retry: 0 });
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);
  const [isExtraPractice, setIsExtraPractice] = useState(false);

  // List state
  const [listFilter, setListFilter] = useState<ListFilter>("all");
  const [searchText, setSearchText] = useState("");
  const [listItems, setListItems] = useState<VocabItem[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [addingWord, setAddingWord] = useState(false);
  const [quickAddInput, setQuickAddInput] = useState("");

  const searchTimerRef = useRef<number | null>(null);

  const pushSummary = useCallback(
    (next: VocabSummary) => {
      setSummary(next);
      onSummaryChange?.(next);
    },
    [onSummaryChange]
  );

  const loadReviewDeck = useCallback(
    async (extra = false) => {
      setDeckLoading(true);
      setRevealed(false);
      setLastFeedback(null);
      setSessionStats({ reviewed: 0, remembered: 0, retry: 0 });
      setIsExtraPractice(extra);
      try {
        const res = await api.listVocab({
          filter: extra ? "all" : "due",
          limit: extra ? 15 : 60,
        });
        pushSummary(res.summary);
        const items = extra
          ? [...res.items].sort((a, b) => a.stability - b.stability || b.lookupCount - a.lookupCount)
          : res.items;
        setDeck(items);
        setDeckInitialCount(items.length);
      } catch (err) {
        message.error(err instanceof Error ? err.message : "加载生词队列失败");
      } finally {
        setDeckLoading(false);
      }
    },
    [pushSummary]
  );

  const loadList = useCallback(
    async (filter: ListFilter, q: string) => {
      setListLoading(true);
      try {
        const res = await api.listVocab({ filter, q: q.trim() || undefined, limit: 120 });
        pushSummary(res.summary);
        setListItems(res.items);
      } catch (err) {
        message.error(err instanceof Error ? err.message : "加载生词本失败");
      } finally {
        setListLoading(false);
      }
    },
    [pushSummary]
  );

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    if (initialTab === "review") {
      loadReviewDeck(false);
    } else {
      loadList(listFilter, searchText);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab]);

  const handleSwitchTab = (next: "review" | "list") => {
    setTab(next);
    if (next === "review") {
      loadReviewDeck(false);
    } else {
      loadList(listFilter, searchText);
    }
  };

  useEffect(() => {
    if (!open || tab !== "list") return;
    if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
    searchTimerRef.current = window.setTimeout(() => {
      loadList(listFilter, searchText);
    }, 180);
    return () => {
      if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
    };
  }, [open, tab, listFilter, searchText, loadList]);

  const currentCard = deck[0] || null;

  const handleRate = useCallback(
    async (rating: 1 | 2 | 3 | 4) => {
      if (!currentCard || submitting) return;
      setSubmitting(true);
      try {
        const res = await api.reviewVocab(currentCard.id, rating);
        pushSummary(res.summary);
        setSessionStats((prev) => ({
          reviewed: prev.reviewed + 1,
          remembered: prev.remembered + (rating >= 3 ? 1 : 0),
          retry: prev.retry + (rating === 1 ? 1 : 0),
        }));
        setLastFeedback(
          rating === 1
            ? `「${currentCard.word}」已放回本轮末尾再练一次`
            : `「${currentCard.word}」下次复习：${res.intervalDays} 天后`
        );
        setDeck((prev) => {
          const [, ...rest] = prev;
          if (rating === 1) {
            return [...rest, res.item];
          }
          return rest;
        });
        setRevealed(false);
      } catch (err) {
        message.error(err instanceof Error ? err.message : "提交评分失败");
      } finally {
        setSubmitting(false);
      }
    },
    [currentCard, pushSummary, submitting]
  );

  const handleDeleteCurrent = useCallback(async () => {
    if (!currentCard || submitting) return;
    setSubmitting(true);
    try {
      const res = await api.deleteVocab(currentCard.id);
      pushSummary(res.summary);
      setDeck((prev) => prev.slice(1));
      setRevealed(false);
      setLastFeedback(`已移出「${currentCard.word}」`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "移出失败");
    } finally {
      setSubmitting(false);
    }
  }, [currentCard, pushSummary, submitting]);

  const handleDeleteFromList = async (item: VocabItem) => {
    try {
      const res = await api.deleteVocab(item.id);
      pushSummary(res.summary);
      setListItems((prev) => prev.filter((x) => x.id !== item.id));
    } catch (err) {
      message.error(err instanceof Error ? err.message : "删除失败");
    }
  };

  const handleManualAdd = async (rawWord: string) => {
    const clean = rawWord.trim();
    if (!clean || addingWord) return;
    setAddingWord(true);
    try {
      const res = await api.recordVocab({ word: clean, auto: false });
      pushSummary(res.summary);
      if (res.saved && res.item) {
        message.success(`已收入「${res.item.word}」`);
        setQuickAddInput("");
        if (tab === "list") {
          setSearchText("");
          loadList(listFilter, "");
        } else {
          setDeck((prev) => [res.item!, ...prev.filter((x) => x.id !== res.item!.id)]);
          setDeckInitialCount((n) => Math.max(n, 1));
        }
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : "词典未收录该词");
    } finally {
      setAddingWord(false);
    }
  };

  // Keyboard shortcuts during flashcard review (Space/Enter reveal, 1-4 rate)
  useEffect(() => {
    if (!open || tab !== "review" || !currentCard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (!revealed && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        setRevealed(true);
        return;
      }
      if (revealed && ["1", "2", "3", "4"].includes(e.key)) {
        e.preventDefault();
        handleRate(Number(e.key) as 1 | 2 | 3 | 4);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, tab, currentCard, revealed, handleRate]);

  const completedInDeck = Math.max(0, deckInitialCount - deck.length);
  const progressPct = deckInitialCount > 0 ? Math.min(100, Math.round((completedInDeck / deckInitialCount) * 100)) : 0;
  const canQuickAddSearch =
    /^[a-zA-Z][a-zA-Z' .\-]{1,60}$/.test(searchText.trim()) &&
    !listItems.some((item) => item.word.toLowerCase() === searchText.trim().toLowerCase());

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      centered
      destroyOnClose
      width="min(94vw, 660px)"
      styles={{ body: { padding: "18px 20px 20px" } }}
      title={
        <div className="flex items-center justify-between gap-3 pr-7">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-[var(--text-primary)]">英语生词本</span>
            {summary && (
              <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                待复习 {summary.dueCount} · 共 {summary.total} 词
              </span>
            )}
          </div>
          <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-chrome)] p-0.5">
            <button
              type="button"
              onClick={() => handleSwitchTab("review")}
              className={`h-7 px-2.5 rounded-md text-xs font-medium border-0 cursor-pointer transition-colors ${
                tab === "review"
                  ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                  : "bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              今日复习
              {summary && summary.dueCount > 0 && (
                <span className="font-mono-num ml-1 opacity-80">{summary.dueCount}</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => handleSwitchTab("list")}
              className={`h-7 px-2.5 rounded-md text-xs font-medium border-0 cursor-pointer transition-colors ${
                tab === "list"
                  ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                  : "bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              词表
            </button>
          </div>
        </div>
      }
    >
      {tab === "review" ? (
        <div className="space-y-4">
          {deckLoading ? (
            <div className="py-16 flex items-center justify-center">
              <Spin />
            </div>
          ) : currentCard ? (
            <>
              {/* Hairline progress & status */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span className="font-mono-num">
                    {isExtraPractice ? "巩固加练 · " : ""}剩余 {deck.length} 词
                    {sessionStats.reviewed > 0 ? ` · 本轮已刷 ${sessionStats.reviewed} 次` : ""}
                  </span>
                  <span className="truncate max-w-[60%] text-right">
                    {lastFeedback || "空格翻面 · 数字键 1–4 评分"}
                  </span>
                </div>
                <div className="h-1 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-all duration-200"
                    style={{ width: `${Math.max(4, progressPct)}%` }}
                  />
                </div>
              </div>

              {/* Flashcard surface */}
              <div
                onClick={() => {
                  if (window.getSelection()?.toString().trim()) return;
                  if (!revealed) setRevealed(true);
                }}
                className={`qd-card p-5 sm:p-6 space-y-4 ${!revealed ? "cursor-pointer hover:border-[var(--border-strong)] transition-colors" : ""}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="text-2xl sm:text-[26px] font-semibold tracking-tight text-[var(--text-primary)] leading-tight">
                        {currentCard.word}
                      </div>
                      {currentCard.word.includes(" ") && (
                        <span className="text-[10.5px] px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-chrome)] text-[var(--text-muted)]">
                          固定搭配
                        </span>
                      )}
                    </div>
                    {currentCard.surface &&
                      currentCard.surface.toLowerCase() !== currentCard.word.toLowerCase() && (
                        <div className="text-xs text-[var(--text-muted)] mt-0.5">
                          原文形式：{currentCard.surface}
                        </div>
                      )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="font-mono-num text-[11px] px-2 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                      查过 {currentCard.lookupCount} 次
                    </span>
                    {currentCard.reps > 0 && (
                      <span className="font-mono-num text-[11px] px-2 py-0.5 rounded border border-[var(--border-subtle)] text-[var(--text-muted)]">
                        复 {currentCard.reps}
                      </span>
                    )}
                    <CopyButton
                      getText={() => formatVocabItemForCopy(currentCard)}
                      variant="icon"
                      tooltip="复制单词、释义与原句"
                      successMessage={`已复制「${currentCard.word}」`}
                    />
                  </div>
                </div>

                {/* Original passage sentence context */}
                {currentCard.contextSentence && (
                  <div className="px-3.5 py-3 rounded-lg bg-[var(--bg-chrome)] border border-[var(--border-subtle)] space-y-1.5">
                    <div className="text-[13.5px] leading-relaxed text-[var(--text-secondary)]">
                      <HighlightedContext
                        sentence={currentCard.contextSentence}
                        word={currentCard.word}
                        surface={currentCard.surface}
                      />
                    </div>
                    {currentCard.sourceLabel && (
                      <div className="text-[10.5px] text-[var(--text-muted)]">
                        {currentCard.sourceLabel}
                      </div>
                    )}
                  </div>
                )}

                {/* Definition reveal area */}
                {revealed ? (
                  <div className="pt-3 border-t border-[var(--border-subtle)] space-y-1.5">
                    <div className="text-[11px] text-[var(--text-muted)]">词典释义</div>
                    <div className="text-[15px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap">
                      {currentCard.definition}
                    </div>
                  </div>
                ) : (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setRevealed(true);
                      }}
                      className="qd-btn-primary w-full h-11 text-xs"
                    >
                      <Eye className="w-3.5 h-3.5" /> 显示释义
                    </button>
                  </div>
                )}
              </div>

              {/* Rating controls */}
              {revealed && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-4 gap-2">
                    {RATING_OPTIONS.map((opt) => (
                      <button
                        key={opt.rating}
                        type="button"
                        disabled={submitting}
                        onClick={() => handleRate(opt.rating)}
                        className="h-14 px-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--text-primary)] hover:bg-[var(--bg-chrome)] cursor-pointer transition-colors flex flex-col items-center justify-center gap-0.5 disabled:opacity-40"
                      >
                        <span
                          className="text-xs font-semibold"
                          style={{ color: opt.tone || "var(--text-primary)" }}
                        >
                          {opt.label}
                        </span>
                        <span className="text-[10px] text-[var(--text-muted)] font-mono-num">
                          [{opt.keyHint}] {opt.sub}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] px-0.5">
                    <span>FSRS-5 自动排期，不需要手动选难度</span>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleDeleteCurrent}
                      className="bg-transparent border-0 text-[11px] text-[var(--text-muted)] hover:text-[var(--semantic-err)] cursor-pointer inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" /> 移出生词本
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Empty / Completed state */
            <div className="py-10 px-4 text-center space-y-4">
              {sessionStats.reviewed > 0 ? (
                <>
                  <div className="w-10 h-10 rounded-full border border-[var(--border-strong)] inline-flex items-center justify-center mx-auto text-[var(--semantic-ok)]">
                    <Check className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-[var(--text-primary)]">
                      本轮生词复习完成
                    </div>
                    <div className="text-xs text-[var(--text-muted)] font-mono-num">
                      共刷 {sessionStats.reviewed} 次 · 记住 {sessionStats.remembered} · 重复巩固 {sessionStats.retry}
                    </div>
                  </div>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    {summary && summary.total > 0 && (
                      <button
                        type="button"
                        onClick={() => loadReviewDeck(true)}
                        className="qd-btn-ghost h-8 px-3 text-xs"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> 再抽 15 词巩固
                      </button>
                    )}
                    <button type="button" onClick={onClose} className="qd-btn-primary h-8 px-4 text-xs">
                      完成
                    </button>
                  </div>
                </>
              ) : summary && summary.total > 0 ? (
                <>
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-[var(--text-primary)]">
                      今日到期生词已清零
                    </div>
                    <div className="text-xs text-[var(--text-muted)]">
                      生词本共 {summary.total} 词（已掌握 {summary.masteredCount} 词，今日已复习 {summary.reviewedToday} 词）
                    </div>
                  </div>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => loadReviewDeck(true)}
                      className="qd-btn-primary h-8 px-4 text-xs"
                    >
                      提前抽 15 词巩固
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSwitchTab("list")}
                      className="qd-btn-ghost h-8 px-3 text-xs"
                    >
                      查看词表
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-[var(--text-primary)]">生词本还是空的</div>
                    <div className="text-xs text-[var(--text-muted)] max-w-sm mx-auto leading-relaxed">
                      做英语题时轻点任意不认识的单词，释义、固定搭配与所在原句可一键收入这里，并按 FSRS-5 安排通勤复习。
                    </div>
                  </div>
                  <form
                    className="flex items-center gap-2 max-w-xs mx-auto pt-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleManualAdd(quickAddInput);
                    }}
                  >
                    <Input
                      value={quickAddInput}
                      onChange={(e) => setQuickAddInput(e.target.value)}
                      placeholder="输入单词或固定搭配快速收入…"
                      size="small"
                    />
                    <button
                      type="submit"
                      disabled={addingWord || !quickAddInput.trim()}
                      className="qd-btn-primary h-7 px-3 text-xs shrink-0"
                    >
                      加入
                    </button>
                  </form>
                </>
              )}
            </div>
          )}
        </div>
      ) : (
        /* Vocabulary list tab */
        <div className="space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <Input
              prefix={<Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="搜索单词 / 搭配 / 释义，或输入英文快速加入…"
              allowClear
              className="flex-1"
            />
            <div className="flex items-center gap-1 shrink-0">
              {(
                [
                  { k: "all", label: "全部" },
                  { k: "due", label: "待复习" },
                  { k: "learning", label: "学习中" },
                  { k: "mastered", label: "已掌握" },
                ] as Array<{ k: ListFilter; label: string }>
              ).map((f) => (
                <button
                  key={f.k}
                  type="button"
                  onClick={() => setListFilter(f.k)}
                  className={`h-8 px-2.5 rounded-lg text-xs border cursor-pointer transition-colors ${
                    listFilter === f.k
                      ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                      : "bg-transparent text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  {f.label}
                </button>
              ))}
              {listItems.length > 0 && (
                <CopyButton
                  getText={() => formatVocabListForCopy(listItems)}
                  label="复制词表"
                  size="sm"
                  tooltip={`复制当前列表中的 ${listItems.length} 个生词及原句`}
                  successMessage={`已复制 ${listItems.length} 个生词`}
                />
              )}
            </div>
          </div>

          {canQuickAddSearch && (
            <button
              type="button"
              disabled={addingWord}
              onClick={() => handleManualAdd(searchText)}
              className="w-full px-3 py-2 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-chrome)] hover:border-[var(--text-primary)] text-xs text-[var(--text-primary)] flex items-center justify-between cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5" /> 查本地词典并加入生词本：
                <strong className="font-mono-num">{searchText.trim()}</strong>
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">回车或点击</span>
            </button>
          )}

          {listLoading ? (
            <div className="py-12 flex items-center justify-center">
              <Spin />
            </div>
          ) : listItems.length === 0 ? (
            <div className="py-12 text-center text-xs text-[var(--text-muted)]">
              当前筛选下暂无生词
            </div>
          ) : (
            <div className="max-h-[54vh] overflow-y-auto divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-lg">
              {listItems.map((item) => (
                <div
                  key={item.id}
                  className="px-3.5 py-2.5 flex items-start justify-between gap-3 hover:bg-[var(--bg-chrome)] transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                        {item.word}
                      </span>
                      {item.word.includes(" ") && (
                        <span className="text-[10px] px-1 py-0.2 rounded border border-[var(--border-subtle)] text-[var(--text-muted)]">
                          搭配
                        </span>
                      )}
                      {item.lookupCount >= 2 && (
                        <span className="font-mono-num text-[10px] px-1.5 py-0.2 rounded bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                          ×{item.lookupCount}
                        </span>
                      )}
                      <span
                        className="font-mono-num text-[10.5px]"
                        style={{
                          color: item.isDue
                            ? "var(--semantic-warn)"
                            : item.mastery === "mastered"
                            ? "var(--semantic-ok)"
                            : "var(--text-muted)",
                        }}
                      >
                        {item.isDue ? "今日到期" : formatDueRelative(item.dueAt)}
                      </span>
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] line-clamp-2 leading-relaxed">
                      {item.definition}
                    </div>
                    {item.contextSentence && (
                      <div className="text-[11px] text-[var(--text-muted)] truncate">
                        “{item.contextSentence}”
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <CopyButton
                      getText={() => formatVocabItemForCopy(item)}
                      variant="icon"
                      tooltip="复制该词及原句"
                      successMessage={`已复制「${item.word}」`}
                    />
                    <button
                      type="button"
                      onClick={() => handleDeleteFromList(item)}
                      aria-label={`移出 ${item.word}`}
                      className="shrink-0 h-7 w-7 inline-flex items-center justify-center rounded-md border-0 bg-transparent text-[var(--text-muted)] hover:text-[var(--semantic-err)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};

export default VocabStudio;
