import React, { useEffect, useMemo, useState } from "react";
import { Input, Modal, Spin, Switch, message } from "antd";
import {
  BookOpen,
  Eye,
  EyeOff,
  PencilLine,
  Play,
  Plus,
  Printer,
  Search,
  Trash2,
} from "lucide-react";
import { api } from "../api/client";
import { CopyButton } from "../components/CopyButton";
import { EnglishLookupProvider } from "../components/EnglishLookupProvider";
import { InlineMath, RichContent } from "../components/RichContent";
import {
  formatHandbookChapterForCopy,
  formatHandbookItemForCopy,
  formatQuestionForCopy,
} from "../utils/copyExport";
import type {
  HandbookBook,
  HandbookChapter,
  HandbookItem,
  PracticeLaunchConfig,
  PrintJobConfig,
  TrackId,
} from "../types";

interface HandbookPageProps {
  initialBookId?: string | null;
  onLaunchPractice: (cfg: PracticeLaunchConfig) => void;
  onOpenPrint: (job: PrintJobConfig) => void;
}

export const HandbookPage: React.FC<HandbookPageProps> = ({
  initialBookId,
  onLaunchPractice,
  onOpenPrint,
}) => {
  const [books, setBooks] = useState<HandbookBook[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeBookId, setActiveBookId] = useState<string>("");
  const [activeChapterId, setActiveChapterId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [clozeMode, setClozeMode] = useState(false);
  const [math1Only, setMath1Only] = useState(true);
  const [revealedCards, setRevealedCards] = useState<Record<string, boolean>>({});

  // Manual edit / custom card modal
  const [editModal, setEditModal] = useState<{
    isNew: boolean;
    id?: string;
    bookId: string;
    chapterId: string;
    chapterTitle: string;
    itemIndex: number;
    title: string;
    body: string;
    summary: string;
  } | null>(null);
  const [savingItem, setSavingItem] = useState(false);

  const loadBooks = async (preserveSelection = true) => {
    setLoading(true);
    try {
      const res = await api.getHandbook();
      const list = res.books || [];
      setBooks(list);
      if (list.length > 0) {
        if (!preserveSelection || !activeBookId || !list.some((b) => b.id === activeBookId)) {
          const target = (initialBookId && list.find((b) => b.id === initialBookId)) || list[0];
          setActiveBookId(target.id);
          setActiveChapterId(target.chapters[0]?.id || "");
        }
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载背记手册失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBooks(false);
  }, []);

  useEffect(() => {
    if (initialBookId && books.length > 0) {
      const found = books.find((b) => b.id === initialBookId);
      if (found) {
        setActiveBookId(found.id);
        setActiveChapterId(found.chapters[0]?.id || "");
      }
    }
  }, [initialBookId, books.length]);

  const currentBook = useMemo(() => books.find((b) => b.id === activeBookId) || books[0] || null, [books, activeBookId]);
  const isFormulaBook = currentBook?.id === "mathf";

  const visibleChapters = useMemo(() => {
    if (!currentBook) return [];
    if (isFormulaBook && math1Only) {
      return currentBook.chapters.filter((c) => !c.id.includes("数三"));
    }
    return currentBook.chapters;
  }, [currentBook, isFormulaBook, math1Only]);

  const printableBook = useMemo(() => {
    if (!currentBook) return null;
    if (isFormulaBook && math1Only) {
      return { ...currentBook, chapters: visibleChapters };
    }
    return currentBook;
  }, [currentBook, isFormulaBook, math1Only, visibleChapters]);

  const currentChapter: HandbookChapter | null = useMemo(() => {
    if (!visibleChapters.length) return null;
    return visibleChapters.find((c) => c.id === activeChapterId) || visibleChapters[0] || null;
  }, [visibleChapters, activeChapterId]);

  const displayedItems = useMemo(() => {
    if (!currentBook) return [];
    const kw = search.trim().toLowerCase();
    if (kw) {
      const matched: Array<{ chapter: HandbookChapter; item: HandbookItem; itemIndex: number }> = [];
      for (const ch of visibleChapters) {
        ch.items.forEach((it, idx) => {
          if (
            it.t.toLowerCase().includes(kw) ||
            it.f.toLowerCase().includes(kw) ||
            (it.n || "").toLowerCase().includes(kw)
          ) {
            matched.push({ chapter: ch, item: it, itemIndex: idx });
          }
        });
      }
      return matched;
    }
    if (!currentChapter) return [];
    return currentChapter.items.map((item, itemIndex) => ({ chapter: currentChapter, item, itemIndex }));
  }, [currentBook, visibleChapters, currentChapter, search]);

  const handleSaveEdit = async () => {
    if (!editModal) return;
    if (!editModal.title.trim() || !editModal.body.trim()) {
      message.warning("请填写标题与正文");
      return;
    }
    setSavingItem(true);
    try {
      await api.saveHandbookItem({
        id: editModal.id,
        bookId: editModal.bookId,
        chapterId: editModal.chapterId,
        chapterTitle: editModal.chapterTitle,
        itemIndex: editModal.isNew ? -1 : editModal.itemIndex,
        title: editModal.title.trim(),
        body: editModal.body.trim(),
        summary: editModal.summary.trim(),
        isCustom: editModal.isNew,
      });
      message.success(editModal.isNew ? "已添加自定义卡片" : "已保存修订");
      setEditModal(null);
      await loadBooks(true);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSavingItem(false);
    }
  };

  const handleUnpin = async (ch: HandbookChapter, itemTitle: string, track: TrackId, questionId: string) => {
    if (!currentBook) return;
    try {
      await api.unpinFromHandbook({
        bookId: currentBook.id,
        chapterId: ch.id,
        itemTitle,
        track,
        questionId,
      });
      message.success("已取消关联");
      await loadBooks(true);
    } catch {
      message.error("取消关联失败");
    }
  };

  // Allow clicking individual blurred formulas/terms in Cloze mode to toggle reveal
  const handleCardBodyClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!clozeMode) return;
    const target = e.target as HTMLElement | null;
    const selector = isFormulaBook
      ? ".katex-display, blockquote, tbody td:not(:first-child)"
      : ".katex, strong, mark";
    const clozeEl = target?.closest(selector);
    if (clozeEl) {
      clozeEl.classList.toggle("cloze-revealed");
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-7 py-6 space-y-5">
      {/* Header & Book Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
        <div>
          <h1 className="text-xl font-semibold tracking-wide text-[var(--text-primary)] font-editorial m-0">背记手册</h1>
          <p className="text-xs text-[var(--text-muted)] mt-0.5 m-0">
            覆盖 953（密码学/数据结构/计网）、数学一与公式默写、英语作文、考研政治 · 支持挖空默写、自定义卡片与 A4 打印
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs">
            {clozeMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
            <span className="text-[var(--text-secondary)]">{isFormulaBook ? "公式默写" : "挖空默写"}</span>
            <Switch
              size="small"
              checked={clozeMode}
              onChange={(checked) => {
                setClozeMode(checked);
                setRevealedCards({});
              }}
            />
          </div>

          {currentBook && currentChapter && printableBook && (
            <>
              <button
                type="button"
                onClick={() =>
                  setEditModal({
                    isNew: true,
                    bookId: currentBook.id,
                    chapterId: currentChapter.id,
                    chapterTitle: currentChapter.t,
                    itemIndex: -1,
                    title: "",
                    body: "",
                    summary: "",
                  })
                }
                className="qd-btn-ghost h-8 px-3 text-xs"
              >
                <Plus className="w-3.5 h-3.5" /> 新建卡片
              </button>
              <CopyButton
                getText={() =>
                  formatHandbookChapterForCopy(
                    currentBook.name,
                    search.trim() ? `搜索「${search.trim()}」` : currentChapter.t,
                    displayedItems.map((entry) => ({
                      chapterTitle: entry.chapter.t,
                      item: entry.item,
                    }))
                  )
                }
                disabled={displayedItems.length === 0}
                label={search.trim() ? "复制结果" : "复制本章"}
                size="sm"
                tooltip="将当前展示的全部手册条目复制为 Markdown + LaTeX"
                successMessage={`已复制 ${displayedItems.length} 条手册内容`}
              />
              <button
                type="button"
                onClick={() =>
                  onOpenPrint({
                    kind: "handbook",
                    title: `${currentBook.name} · ${currentChapter.t}`,
                    subtitle: isFormulaBook
                      ? "考研数学公式默写 · A4 精排（可在下方切换空白默写版或完整答案本）"
                      : "青灯背记手册 · A4 精排（可在下方切换双栏口袋本或挖空默写版）",
                    handbookBook: printableBook,
                    handbookChapterId: currentChapter.id,
                  })
                }
                className="qd-btn-ghost h-8 px-3 text-xs"
              >
                <Printer className="w-3.5 h-3.5" /> 打印本章
              </button>
              <button
                type="button"
                onClick={() =>
                  onOpenPrint({
                    kind: "handbook",
                    title: `${currentBook.name} · ${isFormulaBook && math1Only ? "数一大纲全本" : "完整背记手册"}`,
                    subtitle: `共 ${printableBook.chapters.length} 章 · A4 精排本`,
                    handbookBook: printableBook,
                  })
                }
                className="qd-btn-primary h-8 px-3 text-xs"
              >
                <Printer className="w-3.5 h-3.5" /> 整本 PDF
              </button>
            </>
          )}
        </div>
      </div>

      {/* Books Tab Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {books.map((b) => {
            const active = b.id === currentBook?.id;
            const count = b.chapters.reduce((s, c) => s + c.items.length, 0);
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => {
                  setActiveBookId(b.id);
                  setActiveChapterId(b.chapters[0]?.id || "");
                  setSearch("");
                  setRevealedCards({});
                }}
                className={`h-8 px-3 rounded-lg text-xs font-medium border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  active
                    ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                    : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                }`}
              >
                <span>{b.name}</span>
                <span className={`font-mono-num text-[10px] ${active ? "opacity-80" : "text-[var(--text-muted)]"}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isFormulaBook && (
            <div className="inline-flex rounded-lg border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-subtle)] text-xs">
              <button
                type="button"
                onClick={() => setMath1Only(true)}
                className={`h-7 px-2.5 rounded-md border-0 cursor-pointer transition-colors ${
                  math1Only
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium shadow-xs"
                    : "bg-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                仅数一大纲
              </button>
              <button
                type="button"
                onClick={() => setMath1Only(false)}
                className={`h-7 px-2.5 rounded-md border-0 cursor-pointer transition-colors ${
                  !math1Only
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium shadow-xs"
                    : "bg-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                全部(含数三)
              </button>
            </div>
          )}
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            prefix={<Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
            placeholder="搜索本册公式、定理、术语..."
            allowClear
            className="!w-64"
          />
        </div>
      </div>

      {loading ? (
        <div className="py-16 flex justify-center">
          <Spin />
        </div>
      ) : !currentBook ? (
        <div className="qd-card py-14 text-center text-xs text-[var(--text-muted)]">未检测到背记手册数据</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Chapter List */}
          <aside className="lg:col-span-3 qd-card p-3 max-h-[72vh] overflow-y-auto space-y-1">
            <div className="px-2 pb-2 mb-1 border-b border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5" /> {currentBook.name}章节
            </div>
            {visibleChapters.map((ch) => {
              const active = !search.trim() && ch.id === currentChapter?.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
                    setActiveChapterId(ch.id);
                    setSearch("");
                    setRevealedCards({});
                  }}
                  className={`w-full text-left px-2.5 py-2 rounded-md text-xs flex items-center justify-between gap-2 border-0 cursor-pointer transition-colors ${
                    active
                      ? "bg-[var(--accent)] text-[var(--accent-fg)] font-medium"
                      : "bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span className="truncate">{ch.t}</span>
                  <span className={`font-mono-num text-[10px] shrink-0 ${active ? "opacity-80" : "text-[var(--text-muted)]"}`}>
                    {ch.items.length}
                  </span>
                </button>
              );
            })}
          </aside>

          {/* Cards Column */}
          <EnglishLookupProvider
            enabled={currentBook.id === "enw" && !clozeMode}
            sourceLabel={`背记手册 · ${currentBook.name}`}
          >
          <div className="lg:col-span-9 space-y-3.5">
            {currentBook.id === "enw" && !clozeMode && (
              <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--text-muted)] px-0.5 leading-none">
                <span className="inline-block w-1 h-1 rounded-full bg-[var(--text-muted)]" />
                英语手册支持点词查义与固定搭配，可一键收入生词本
              </div>
            )}
            {clozeMode && (
              <div className="px-3.5 py-2 rounded-lg bg-[var(--bg-chrome)] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                {isFormulaBook
                  ? "公式默写模式已开启：仅隐藏答案公式与推导块，题目条件完整保留。悬停或轻点单个答案块可逐条核对，点卡片右上角「整节核对」可一键对照全节，也可打印为 A4 空白默写本。"
                  : "主动回忆挖空模式已开启：公式与加粗关键词已隐藏，鼠标悬停或点击单个遮罩块即可逐项核对。"}
              </div>
            )}

            {displayedItems.length === 0 ? (
              <div className="qd-card py-14 text-center text-xs text-[var(--text-muted)]">暂无匹配条目</div>
            ) : (
              displayedItems.map(({ chapter, item, itemIndex }) => {
                const key = `${chapter.id}-${itemIndex}`;
                const cardRevealed = Boolean(revealedCards[key]);
                const bodyClozeClass =
                  clozeMode && !cardRevealed ? (isFormulaBook ? "cloze-formula-active" : "cloze-active") : "";
                return (
                  <div key={key} className="qd-card p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-[var(--border-subtle)]">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">{item.t}</h3>
                          {item.isCustom && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                              个人笔记
                            </span>
                          )}
                        </div>
                        {search.trim() && <div className="text-[11px] text-[var(--text-muted)]">{chapter.t}</div>}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {clozeMode && isFormulaBook && (
                          <button
                            type="button"
                            onClick={() =>
                              setRevealedCards((prev) => ({ ...prev, [key]: !prev[key] }))
                            }
                            className="qd-btn-ghost h-7 px-2 text-[11px]"
                          >
                            {cardRevealed ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                            {cardRevealed ? "再次隐藏" : "整节核对"}
                          </button>
                        )}
                        <CopyButton
                          getText={() => formatHandbookItemForCopy(currentBook.name, chapter.t, item)}
                          label="复制"
                          tooltip="复制本条手册（Markdown / LaTeX）"
                          successMessage={`已复制「${item.t}」`}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setEditModal({
                              isNew: false,
                              id: item.overrideId,
                              bookId: currentBook.id,
                              chapterId: chapter.id,
                              chapterTitle: chapter.t,
                              itemIndex: item.isCustom ? -1 : itemIndex,
                              title: item.t,
                              body: item.f,
                              summary: item.n || "",
                            })
                          }
                          className="qd-btn-ghost h-7 px-2 text-[11px]"
                        >
                          <PencilLine className="w-3 h-3" /> 补充
                        </button>
                      </div>
                    </div>

                    <div className={bodyClozeClass} onClick={handleCardBodyClick}>
                      <RichContent content={item.f} />
                    </div>

                    {item.n && (
                      <div className="px-3 py-2 rounded-lg bg-[var(--bg-chrome)] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                        <span className="font-medium text-[var(--text-primary)]">考场要点：</span>
                        <InlineMath content={item.n} />
                      </div>
                    )}

                    {/* Pinned Wrong Questions Wall */}
                    {item.pinnedQuestions && item.pinnedQuestions.length > 0 && (
                      <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
                        <div className="text-[11px] font-medium text-[var(--text-muted)]">
                          关联错题 ({item.pinnedQuestions.length})
                        </div>
                        {item.pinnedQuestions.map((pq) => (
                          <div
                            key={`${pq.track}-${pq.questionId}`}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-[var(--bg-subtle)] text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-[var(--text-primary)] truncate">{pq.stemPreview}</div>
                              {pq.note && <div className="text-[11px] text-[var(--text-muted)] truncate">{pq.note}</div>}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <CopyButton
                                getText={async () => {
                                  const env = await api.getQuestionDetail(pq.track, pq.questionId);
                                  return formatQuestionForCopy({
                                    q: env.question,
                                    includePassage: true,
                                    includeAnswer: true,
                                    includeAnalysis: true,
                                    note: pq.note || env.state?.note || null,
                                    handbookMatches: env.handbookMatches,
                                    includeHandbook: true,
                                  });
                                }}
                                variant="icon"
                                tooltip="复制这道关联错题（含答案、解析与关联手册）"
                                successMessage="已复制关联错题"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  onLaunchPractice({
                                    mode: "series",
                                    track: pq.track,
                                    title: `手册错题 · ${item.t}`,
                                    questionIds: [pq.questionId],
                                  })
                                }
                                className="qd-btn-ghost h-6 px-2 text-[11px]"
                              >
                                <Play className="w-2.5 h-2.5" /> 复练
                              </button>
                              <button
                                type="button"
                                onClick={() => handleUnpin(chapter, item.t, pq.track, pq.questionId)}
                                className="p-1 text-[var(--text-muted)] hover:text-[var(--semantic-err)] bg-transparent border-0 cursor-pointer"
                                title="移除关联"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
          </EnglishLookupProvider>
        </div>
      )}

      {/* Edit / Create Handbook Card Modal */}
      <Modal
        title={editModal?.isNew ? "新建背记卡片" : "编辑背记卡片"}
        open={Boolean(editModal)}
        onCancel={() => setEditModal(null)}
        onOk={handleSaveEdit}
        confirmLoading={savingItem}
        okText="保存"
        cancelText="取消"
        width="min(92vw, 720px)"
        centered
      >
        {editModal && (
          <div className="space-y-3 pt-2">
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">卡片标题</label>
              <Input
                value={editModal.title}
                onChange={(e) => setEditModal({ ...editModal, title: e.target.value })}
                placeholder="例如：RSA 算法加密解密与欧拉定理条件"
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">
                正文内容（支持 Markdown、LaTeX 公式、**加粗关键词** 会在挖空模式中自动隐藏）
              </label>
              <Input.TextArea
                value={editModal.body}
                onChange={(e) => setEditModal({ ...editModal, body: e.target.value })}
                autoSize={{ minRows: 7, maxRows: 16 }}
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">考场速记 / 易错点摘要（可选）</label>
              <Input
                value={editModal.summary}
                onChange={(e) => setEditModal({ ...editModal, summary: e.target.value })}
                placeholder="一句话提醒常见命题陷阱"
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
