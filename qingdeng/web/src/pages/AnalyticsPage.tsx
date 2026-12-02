import React, { useEffect, useMemo, useState } from "react";
import { Input, Modal, Popconfirm, Segmented, Spin, message } from "antd";
import {
  Check,
  Maximize2,
  PenTool,
  Play,
  Trash2,
} from "lucide-react";
import { api } from "../api/client";
import { CopyButton } from "../components/CopyButton";
import { formatQuestionForCopy } from "../utils/copyExport";
import type {
  ErrorBreakdown,
  InkSnapshotRecord,
  KnowledgeMasteryItem,
  PracticeLaunchConfig,
  TrackId,
  TrackMeta,
} from "../types";

interface AnalyticsPageProps {
  tracks: TrackMeta[];
  selectedTrack: TrackId;
  show408Track: boolean;
  onSelectTrack: (t: TrackId) => void;
  onLaunchPractice: (cfg: PracticeLaunchConfig) => void;
}

const ERROR_ITEMS: Array<{ key: keyof ErrorBreakdown; label: string; tip: string }> = [
  { key: "concept", label: "概念不清", tip: "建议回到背记手册重读定义与定理条件" },
  { key: "approach", label: "思路卡壳", tip: "建议用跨章交错练建立题型识别反射" },
  { key: "calculation", label: "计算失误", tip: "建议配合 A4 纸笔或演草纸规范书写中间步骤" },
  { key: "careless", label: "审题粗心", tip: "建议开启题干划画圈出否定词与边界条件" },
  { key: "guessed", label: "蒙对复验", tip: "已自动缩短 FSRS 间隔，稍后会再次检验" },
];

const ERROR_TEXT: Record<string, string> = {
  concept: "概念不清",
  approach: "思路卡壳",
  calculation: "计算失误",
  careless: "审题粗心",
  guessed: "蒙对复验",
};

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({
  tracks,
  selectedTrack,
  show408Track,
  onSelectTrack,
  onLaunchPractice,
}) => {
  const visibleTracks = useMemo(
    () => tracks.filter((t) => (show408Track ? true : t.primary || t.id === selectedTrack)),
    [tracks, show408Track, selectedTrack]
  );

  const [tab, setTab] = useState<"mastery" | "drafts" | "reports" | "variants">("mastery");
  const [loading, setLoading] = useState(true);
  const [masteryItems, setMasteryItems] = useState<KnowledgeMasteryItem[]>([]);
  const [errorBreakdown, setErrorBreakdown] = useState<ErrorBreakdown>({
    concept: 0,
    approach: 0,
    calculation: 0,
    careless: 0,
    guessed: 0,
  });
  const [drafts, setDrafts] = useState<InkSnapshotRecord[]>([]);
  const [onlyStuckDrafts, setOnlyStuckDrafts] = useState(false);
  const [inspectDraft, setInspectDraft] = useState<InkSnapshotRecord | null>(null);
  const [editReflection, setEditReflection] = useState("");
  const [editBottleneck, setEditBottleneck] = useState("");
  const [savingDraftMeta, setSavingDraftMeta] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [mRes, dRes] = await Promise.all([
        api.getMastery(selectedTrack),
        api.listInkSnapshots({ track: selectedTrack, limit: 60 }),
      ]);
      setMasteryItems(mRes.items || []);
      setErrorBreakdown(
        mRes.errorBreakdown || { concept: 0, approach: 0, calculation: 0, careless: 0, guessed: 0 }
      );
      setDrafts(dRes.items || []);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载学情数据失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [selectedTrack]);

  const handleOpenInspect = (snap: InkSnapshotRecord) => {
    setInspectDraft(snap);
    setEditReflection(snap.userReflection || "");
    setEditBottleneck(snap.thinkingBottleneck || "");
  };

  const handleSaveDraftMeta = async () => {
    if (!inspectDraft) return;
    setSavingDraftMeta(true);
    try {
      await api.updateInkSnapshot(inspectDraft.id, {
        userReflection: editReflection,
        thinkingBottleneck: editBottleneck,
      });
      setDrafts((prev) =>
        prev.map((d) =>
          d.id === inspectDraft.id
            ? { ...d, userReflection: editReflection.trim(), thinkingBottleneck: editBottleneck.trim() }
            : d
        )
      );
      setInspectDraft((cur) =>
        cur
          ? { ...cur, userReflection: editReflection.trim(), thinkingBottleneck: editBottleneck.trim() }
          : null
      );
      message.success("已更新思维卡点与反思记录");
    } catch (err) {
      message.error(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSavingDraftMeta(false);
    }
  };

  const handleDeleteDraft = async (id: number) => {
    try {
      await api.deleteInkSnapshot(id);
      setDrafts((prev) => prev.filter((d) => d.id !== id));
      if (inspectDraft?.id === id) setInspectDraft(null);
      message.success("已删除该手稿");
    } catch {
      message.error("删除失败");
    }
  };

  const displayedDrafts = useMemo(() => {
    if (!onlyStuckDrafts) return drafts;
    return drafts.filter(
      (d) =>
        d.isCorrect === false ||
        Boolean(d.thinkingBottleneck) ||
        Boolean(d.errorType)
    );
  }, [drafts, onlyStuckDrafts]);

  const totalErrors = Object.values(errorBreakdown).reduce((a, b) => a + b, 0);
  const practicedKps = masteryItems.filter((x) => x.attempts > 0);
  const avgMastery =
    practicedKps.length > 0
      ? Math.round(practicedKps.reduce((s, x) => s + x.masteryScore, 0) / practicedKps.length)
      : 0;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-7 py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-[var(--text-primary)] m-0">学情与手稿</h1>
          <p className="text-xs text-[var(--text-muted)] mt-0.5 m-0">
            按知识点查看掌握度、正确率与错因分布，并回看自己归档的手写草稿
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {visibleTracks.map((t) => {
            const active = t.id === selectedTrack;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTrack(t.id)}
                className={`h-8 px-3 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                  active
                    ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                    : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                }`}
              >
                {t.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={tab}
          onChange={(v) => setTab(v as "mastery" | "drafts")}
          options={[
            { label: `知识点矩阵 (${practicedKps.length})`, value: "mastery" },
            { label: `手稿档案 (${drafts.length})`, value: "drafts" },
          ]}
        />
      </div>

      {loading ? (
        <div className="py-16 flex justify-center">
          <Spin />
        </div>
      ) : (
        <>
          {/* MASTERY TAB */}
          {tab === "mastery" && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-5 qd-card p-5 grid grid-cols-2 gap-4">
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">已覆盖考点</div>
                    <div className="font-mono-num text-2xl font-semibold text-[var(--text-primary)] mt-1">
                      {practicedKps.length}
                      <span className="text-xs font-normal text-[var(--text-muted)] ml-1">/ {masteryItems.length}</span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">平均掌握度</div>
                    <div className="font-mono-num text-2xl font-semibold text-[var(--text-primary)] mt-1">
                      {avgMastery}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">高危薄弱点 (&lt;60%)</div>
                    <div className="font-mono-num text-2xl font-semibold mt-1" style={{ color: "var(--semantic-err)" }}>
                      {practicedKps.filter((x) => x.masteryScore < 60).length}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">已稳固考点 (≥80%)</div>
                    <div className="font-mono-num text-2xl font-semibold mt-1" style={{ color: "var(--semantic-ok)" }}>
                      {practicedKps.filter((x) => x.masteryScore >= 80).length}
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-7 qd-card p-5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">错因分布</span>
                    <span className="font-mono-num text-[11px] text-[var(--text-muted)]">共 {totalErrors} 次标注</span>
                  </div>
                  {totalErrors === 0 ? (
                    <div className="py-6 text-xs text-[var(--text-muted)]">
                      做错后一键标记「概念不清 / 思路卡壳 / 计算失误 / 审题粗心」，这里会汇总你的核心丢分类型。
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {ERROR_ITEMS.map((item) => {
                        const val = errorBreakdown[item.key] || 0;
                        const pct = totalErrors > 0 ? Math.round((val / totalErrors) * 100) : 0;
                        return (
                          <div key={item.key} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-[var(--text-primary)]">{item.label}</span>
                              <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                                {val} 次 ({pct}%)
                              </span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                              <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="qd-card overflow-hidden">
                <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-chrome)] flex items-center justify-between text-xs font-semibold text-[var(--text-primary)]">
                  <span>考点掌握度排序（按薄弱程度优先）</span>
                  <span className="font-normal text-[var(--text-muted)]">点击「15min 定向」开启有终点的考点攻坚</span>
                </div>
                {practicedKps.length === 0 ? (
                  <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                    当前学科暂无做题统计数据，开始刷题后将自动构建知识点画像。
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border-subtle)]">
                    {practicedKps.map((kp) => (
                      <div
                        key={kp.kpId}
                        className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--bg-chrome)]"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-[var(--text-primary)]">{kp.kpName}</span>
                            {kp.parentName && (
                              <span className="text-[11px] text-[var(--text-muted)]">{kp.parentName}</span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-muted)] font-mono-num">
                            <span>作答 {kp.attempts}</span>
                            <span>正确率 {kp.accuracy}%</span>
                            <span>错 {kp.wrong}</span>
                            <span>库 {kp.totalQuestions} 题</span>
                            {kp.avgTimeMs > 0 && <span>均时 {Math.round(kp.avgTimeMs / 1000)}s</span>}
                          </div>
                        </div>

                        <div className="flex items-center gap-4 shrink-0">
                          <div className="flex items-center gap-2">
                            <div className="w-24 h-1.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.max(4, kp.masteryScore)}%`,
                                  backgroundColor:
                                    kp.masteryScore < 50
                                      ? "var(--semantic-err)"
                                      : kp.masteryScore < 75
                                      ? "var(--semantic-warn)"
                                      : "var(--semantic-ok)",
                                }}
                              />
                            </div>
                            <span className="font-mono-num text-xs font-semibold text-[var(--text-primary)] w-9 text-right">
                              {kp.masteryScore}%
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onLaunchPractice({
                                mode: "weak",
                                track: selectedTrack,
                                timeBudgetMin: 15,
                                focusKpId: kp.kpId,
                                title: `15 分钟定向 · ${kp.kpName}`,
                              })
                            }
                            className="qd-btn-ghost h-7 px-2.5 text-[11px]"
                          >
                            <Play className="w-3 h-3" /> 15min 定向
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* HANDWRITTEN DRAFTS ARCHIVE TAB */}
          {tab === "drafts" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Segmented
                    size="small"
                    value={onlyStuckDrafts ? "stuck" : "all"}
                    onChange={(v) => setOnlyStuckDrafts(v === "stuck")}
                    options={[
                      { label: `全部手稿 (${drafts.length})`, value: "all" },
                      { label: "仅错题与卡点", value: "stuck" },
                    ]}
                  />
                </div>
                <span className="text-[11px] text-[var(--text-muted)]">
                  刷题提交或点击「存稿」时会自动保存清晰演算图，可随时回看并记录卡点与反思
                </span>
              </div>

              {displayedDrafts.length === 0 ? (
                <div className="qd-card py-16 text-center space-y-2">
                  <PenTool className="w-5 h-5 text-[var(--text-muted)] mx-auto" />
                  <div className="text-xs text-[var(--text-secondary)]">暂无存档的手写草稿</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    在刷题页打开右侧「草稿」演草纸用 Apple Pencil / 鼠标推导，提交或点击「存稿」后将自动归档在此。
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {displayedDrafts.map((snap) => {
                    return (
                      <div key={snap.id} className="qd-card p-4 flex flex-col justify-between gap-3">
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2 min-w-0">
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-[var(--text-primary)] line-clamp-1">
                                  {snap.kpName || snap.questionId}
                                </div>
                                <div className="text-[11px] text-[var(--text-muted)] line-clamp-1 mt-0.5">
                                  {snap.stemPreview}
                                </div>
                              </div>
                            </div>
                            <span className="font-mono-num text-[10px] text-[var(--text-muted)] shrink-0">
                              {new Date(snap.createdAt).toLocaleDateString("zh-CN")}
                            </span>
                          </div>

                          {/* Status chips */}
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            {snap.stageLabel && (
                              <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                                {snap.stageLabel}
                              </span>
                            )}
                            {snap.errorType && (
                              <span className="px-1.5 py-0.5 rounded bg-[var(--semantic-err-bg)] text-[var(--semantic-err)]">
                                {ERROR_TEXT[snap.errorType] || snap.errorType}
                              </span>
                            )}
                          </div>

                          {/* Handwritten image preview */}
                          {snap.imageDataUrl && (
                            <div
                              onClick={() => handleOpenInspect(snap)}
                              className="relative group cursor-pointer rounded-md border border-[var(--border-subtle)] bg-white overflow-hidden"
                            >
                              <img
                                src={snap.imageDataUrl}
                                alt="手写演草"
                                className="w-full h-44 object-contain"
                              />
                              <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity bg-black/70 text-white px-2 py-1 rounded text-[10px] inline-flex items-center gap-1">
                                <Maximize2 className="w-3 h-3" /> 放大 / 记反思
                              </div>
                            </div>
                          )}

                          {/* Extracted Thinking Bottleneck */}
                          {snap.thinkingBottleneck && (
                            <div className="px-2.5 py-1.5 rounded bg-[var(--semantic-warn-bg)] text-xs text-[var(--text-primary)]">
                              <span className="font-semibold" style={{ color: "var(--semantic-warn)" }}>
                                卡点笔记：
                              </span>
                              {snap.thinkingBottleneck}
                            </div>
                          )}

                          {snap.userReflection && (
                            <div className="text-xs text-[var(--text-secondary)]">
                              <span className="text-[var(--text-muted)]">自记反思：</span>
                              {snap.userReflection}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenInspect(snap)}
                              className="qd-btn-ghost h-7 px-2.5 text-[11px]"
                            >
                              详情与批注
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onLaunchPractice({
                                  mode: "series",
                                  track: snap.track,
                                  title: `手稿复盘 · ${snap.kpName || snap.questionId}`,
                                  questionIds: [snap.questionId],
                                })
                              }
                              className="qd-btn-ghost h-7 px-2.5 text-[11px]"
                            >
                              <Play className="w-3 h-3" /> 重练此题
                            </button>
                          </div>
                          <Popconfirm
                            title="删除这份手稿快照？"
                            okText="删除"
                            cancelText="取消"
                            onConfirm={() => handleDeleteDraft(snap.id)}
                          >
                            <button
                              type="button"
                              className="p-1.5 text-[var(--text-muted)] hover:text-[var(--semantic-err)] bg-transparent border-0 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </Popconfirm>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

        </>
      )}

      {/* Inspect Draft Detail & Reflection Modal */}
      <Modal
        title={
          <div className="flex items-center justify-between gap-2 pr-7">
            <span className="truncate">
              {inspectDraft ? `手稿复盘 · ${inspectDraft.kpName || inspectDraft.questionId}` : "手稿复盘"}
            </span>
            {inspectDraft && (
              <CopyButton
                getText={async () => {
                  const parts: string[] = [];
                  try {
                    const env = await api.getQuestionDetail(inspectDraft.track, inspectDraft.questionId);
                    parts.push(
                      formatQuestionForCopy({
                        q: env.question,
                        includePassage: true,
                        includeAnswer: true,
                        includeAnalysis: true,
                        handbookMatches: env.handbookMatches,
                        includeHandbook: true,
                      })
                    );
                  } catch {
                    if (inspectDraft.stemPreview) {
                      parts.push(`### 题目摘要\n\n${inspectDraft.stemPreview}`);
                    }
                  }
                  if (editBottleneck.trim()) {
                    parts.push(`#### 卡点笔记\n\n${editBottleneck.trim()}`);
                  }
                  if (editReflection.trim()) {
                    parts.push(`#### 个人复盘反思\n\n${editReflection.trim()}`);
                  }
                  return parts.filter(Boolean).join("\n\n---\n\n");
                }}
                label="复制题目与复盘"
                tooltip="复制完整题目、解析、关联手册及手稿复盘记录"
                successMessage="已复制题目与手稿复盘记录"
              />
            )}
          </div>
        }
        open={Boolean(inspectDraft)}
        onCancel={() => setInspectDraft(null)}
        footer={null}
        width="min(94vw, 820px)"
        centered
      >
        {inspectDraft && (
          <div className="space-y-4 pt-2 max-h-[78vh] overflow-y-auto">
            <div className="text-xs text-[var(--text-secondary)] bg-[var(--bg-chrome)] p-3 rounded-lg border border-[var(--border-subtle)]">
              {inspectDraft.stemPreview}
            </div>

            {inspectDraft.imageDataUrl && (
              <div className="rounded-lg border border-[var(--border-subtle)] bg-white p-2">
                <img
                  src={inspectDraft.imageDataUrl}
                  alt="完整手写演草"
                  className="w-full max-h-[420px] object-contain"
                />
              </div>
            )}

            <div className="space-y-3 pt-1">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  卡点笔记
                </label>
                <Input
                  value={editBottleneck}
                  onChange={(e) => setEditBottleneck(e.target.value)}
                  placeholder="例如：忘记验证分母为零的边界情况 / 混淆了广义积分敛散判别法"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  个人复盘反思笔记
                </label>
                <Input.TextArea
                  value={editReflection}
                  onChange={(e) => setEditReflection(e.target.value)}
                  autoSize={{ minRows: 2, maxRows: 5 }}
                  placeholder="写下为什么卡住、下次看到什么信号该用什么思路..."
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setInspectDraft(null)}
                  className="qd-btn-ghost h-8 px-3 text-xs"
                >
                  关闭
                </button>
                <button
                  type="button"
                  disabled={savingDraftMeta}
                  onClick={handleSaveDraftMeta}
                  className="qd-btn-primary h-8 px-3.5 text-xs"
                >
                  <Check className="w-3.5 h-3.5" /> {savingDraftMeta ? "保存中..." : "保存卡点与反思"}
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
