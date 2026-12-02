import React, { useEffect, useMemo, useState } from "react";
import { message } from "antd";
import {
  ArrowRight,
  BookOpen,
  Clock,
  Languages,
  Layers,
  PenTool,
  Printer,
  RefreshCw,
} from "lucide-react";
import { api } from "../api/client";
import { ActivityHeatmap } from "../components/ActivityHeatmap";
import type {
  AppRoute,
  BootstrapData,
  ErrorBreakdown,
  PaperSummary,
  PracticeLaunchConfig,
  PrintJobConfig,
  TrackId,
} from "../types";

interface DashboardPageProps {
  bootstrap: BootstrapData;
  selectedTrack: TrackId;
  onSelectTrack: (t: TrackId) => void;
  onLaunchPractice: (cfg: PracticeLaunchConfig) => void;
  onNavigate: (route: AppRoute, track?: TrackId, handbookBookId?: string) => void;
  onOpenPrint: (job: PrintJobConfig) => void;
  onOpenVocab: (tab?: "review" | "list") => void;
  onRefresh: () => void;
}

const SPRINT_DURATIONS = [10, 20, 30, 45] as const;

const SPRINT_MODES: Array<{ key: "daily" | "weak" | "interleave"; label: string; desc: string }> = [
  { key: "daily", label: "均衡复习", desc: "FSRS 到期 + 薄弱点混合" },
  { key: "weak", label: "薄弱攻坚", desc: "集中强化低掌握度考点" },
  { key: "interleave", label: "跨章交错", desc: "打乱章节检验真实迁移" },
];

const ERROR_LABELS: Array<{ key: keyof ErrorBreakdown; label: string }> = [
  { key: "concept", label: "概念不清" },
  { key: "approach", label: "思路卡壳" },
  { key: "calculation", label: "计算失误" },
  { key: "careless", label: "审题粗心" },
  { key: "guessed", label: "蒙对复验" },
];

function formatRelTime(ts: number): string {
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin}m 前`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}h 前`;
  return `${Math.floor(diffH / 24)}d 前`;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  bootstrap,
  selectedTrack,
  onSelectTrack,
  onLaunchPractice,
  onNavigate,
  onOpenPrint,
  onOpenVocab,
  onRefresh,
}) => {
  const [sprintMin, setSprintMin] = useState<number>(20);
  const [sprintMode, setSprintMode] = useState<"daily" | "weak" | "interleave">("daily");
  const [papers, setPapers] = useState<PaperSummary[]>([]);

  useEffect(() => {
    let cancelled = false;
    api
      .getPapers(selectedTrack)
      .then((res) => {
        if (!cancelled) setPapers(res.papers || []);
      })
      .catch((err) => {
        if (!cancelled) message.error(err instanceof Error ? err.message : "加载套卷失败");
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTrack]);

  // Real past papers first (newest first), then mock / predicted papers.
  const homePapers = useMemo(() => {
    const rank = (p: PaperSummary) => (/真题/.test(p.category) ? 0 : /模拟|押题/.test(p.category) ? 2 : 1);
    return [...papers]
      .sort(
        (a, b) =>
          rank(a) - rank(b) || (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title, "zh-CN")
      )
      .slice(0, 6);
  }, [papers]);

  const visibleTracks = useMemo(
    () =>
      bootstrap.tracks.filter((t) =>
        bootstrap.preferences.show408Track ? true : t.primary || t.id === selectedTrack
      ),
    [bootstrap.tracks, bootstrap.preferences.show408Track, selectedTrack]
  );

  const { overview } = bootstrap;
  const activeTrackMeta = visibleTracks.find((t) => t.id === selectedTrack) || visibleTracks[0];
  const activeStat = overview.trackStats[selectedTrack];

  const trackWeakKps = useMemo(() => {
    const filtered = overview.topWeakKps.filter((k) => k.track === selectedTrack);
    return (filtered.length > 0 ? filtered : overview.topWeakKps).slice(0, 8);
  }, [overview.topWeakKps, selectedTrack]);

  const errorBreakdown = overview.errorBreakdown || {
    concept: 0,
    approach: 0,
    calculation: 0,
    careless: 0,
    guessed: 0,
  };
  const totalErrors = Object.values(errorBreakdown).reduce((a, b) => a + b, 0);

  const handleStartSprint = () => {
    const modeLabel = SPRINT_MODES.find((m) => m.key === sprintMode)?.label || "均衡复习";
    onLaunchPractice({
      mode: sprintMode,
      track: selectedTrack,
      timeBudgetMin: sprintMin,
      title: `${activeTrackMeta?.shortName || selectedTrack} · ${sprintMin} 分钟${modeLabel}`,
    });
  };

  const launchPaper = (paper: PaperSummary) => {
    onLaunchPractice({
      mode: "paper",
      track: paper.track,
      title: paper.title,
      paper,
      questionIds: paper.questionIds,
    });
  };

  const printPaper = (paper: PaperSummary) => {
    onOpenPrint({
      kind: "paper",
      title: paper.title,
      subtitle: `${paper.category} · ${paper.durationMin} 分钟 · 共 ${paper.questionCount} 题`,
      track: paper.track,
      paperId: paper.id,
      questionIds: paper.questionIds,
      examMeta: { durationMin: paper.durationMin, year: paper.year },
    });
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-7 py-6 space-y-6">
      {/* Header & Track Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-[var(--text-primary)] m-0">首页</h1>
          <p className="text-xs text-[var(--text-muted)] mt-0.5 m-0">
            西电 953 · 数学一 · 英语一 · 政治 · 精校题库、真题套卷与知识手册
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {visibleTracks.map((t) => {
            const active = t.id === selectedTrack;
            const due = overview.trackStats[t.id]?.dueCount || 0;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTrack(t.id)}
                className={`h-8 px-3 rounded-lg text-xs font-medium border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  active
                    ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                    : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                }`}
              >
                <span>{t.name}</span>
                {due > 0 && (
                  <span
                    className={`font-mono-num text-[10px] px-1.5 py-0.2 rounded ${
                      active ? "bg-white/20 text-[var(--accent-fg)]" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                    }`}
                  >
                    {due}
                  </span>
                )}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => onNavigate("handbook", selectedTrack, "pol")}
            className="h-8 px-3 rounded-lg text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" /> 政治背记
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="qd-btn-ghost h-8 w-8 p-0"
            title="刷新数据"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Monochrome Metric Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="qd-card p-4">
          <div className="text-[11px] text-[var(--text-muted)]">今日作答</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono-num text-2xl font-semibold text-[var(--text-primary)]">
              {overview.today.attempts}
            </span>
            <span className="font-mono-num text-xs text-[var(--text-secondary)]">
              {overview.today.attempts > 0 ? `正确率 ${overview.today.accuracy}%` : "尚未开始"}
            </span>
          </div>
        </div>

        <div className="qd-card p-4">
          <div className="text-[11px] text-[var(--text-muted)]">{activeTrackMeta?.shortName} 到期待复习</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span
              className="font-mono-num text-2xl font-semibold"
              style={{ color: (activeStat?.dueCount || 0) > 0 ? "var(--semantic-warn)" : "var(--text-primary)" }}
            >
              {activeStat?.dueCount ?? 0}
            </span>
            <span className="font-mono-num text-xs text-[var(--text-muted)]">全科共 {overview.totalDue}</span>
          </div>
        </div>

        <div className="qd-card p-4">
          <div className="text-[11px] text-[var(--text-muted)]">{activeTrackMeta?.shortName} 已刷 / 已掌握</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono-num text-2xl font-semibold text-[var(--text-primary)]">
              {activeStat?.mastered ?? 0}
            </span>
            <span className="font-mono-num text-xs text-[var(--text-muted)]">
              / {activeStat?.practiced ?? 0}（库共 {activeStat?.total ?? 0}）
            </span>
          </div>
        </div>

        <div className="qd-card p-4">
          <div className="text-[11px] text-[var(--text-muted)]">连续复习</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono-num text-2xl font-semibold text-[var(--text-primary)]">
              {overview.streakDays}
            </span>
            <span className="text-xs text-[var(--text-muted)]">天 · 综合掌握 {activeStat?.avgMastery ?? 0}%</span>
          </div>
        </div>
      </div>

      {/* Dual-Track Practice Mode Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Mode 1: Fragmented Time-Boxed Sprint */}
        <div className="qd-card p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[var(--text-primary)]" />
                  <h2 className="text-sm font-semibold text-[var(--text-primary)] m-0">零碎时间 · 限时冲刺</h2>
                </div>
                <p className="text-xs text-[var(--text-muted)] mt-1 m-0">
                  按目标时长精确配题，带倒计时与明确终点，刷完即结算不拖沓。
                </p>
              </div>
              <span className="font-mono-num text-[11px] px-2 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)] shrink-0">
                有头有尾
              </span>
            </div>

            {/* Duration selector */}
            <div className="space-y-1.5">
              <div className="text-[11px] text-[var(--text-muted)]">选择本轮可用时间</div>
              <div className="grid grid-cols-4 gap-2">
                {SPRINT_DURATIONS.map((min) => {
                  const active = sprintMin === min;
                  return (
                    <button
                      key={min}
                      type="button"
                      onClick={() => setSprintMin(min)}
                      className={`h-9 rounded-lg font-mono-num text-xs font-medium border cursor-pointer transition-colors ${
                        active
                          ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                          : "bg-[var(--bg-chrome)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      {min} min
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Focus mode selector */}
            <div className="grid grid-cols-3 gap-2">
              {SPRINT_MODES.map((m) => {
                const active = sprintMode === m.key;
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => setSprintMode(m.key)}
                    className={`p-2.5 rounded-lg text-left border cursor-pointer transition-colors ${
                      active
                        ? "border-[var(--text-primary)] bg-[var(--bg-subtle)]"
                        : "border-[var(--border-subtle)] bg-transparent hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="text-xs font-medium text-[var(--text-primary)]">{m.label}</div>
                    <div className="text-[10px] text-[var(--text-muted)] mt-0.5 leading-snug">{m.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--border-subtle)]">
            <span className="text-[11px] text-[var(--text-muted)]">
              当前科目：{activeTrackMeta?.name} · 按到期复习与薄弱考点配题，做多少算多少
            </span>
            <button type="button" onClick={handleStartSprint} className="qd-btn-primary h-9 px-4 text-xs">
              开始 {sprintMin} 分钟刷题 <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Mode 2: Real Past Papers — timed mock or A4 print */}
        <div className="qd-card p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[var(--text-primary)]" />
                  <h2 className="text-sm font-semibold text-[var(--text-primary)] m-0">真题套卷 · 计时模考</h2>
                </div>
                <p className="text-xs text-[var(--text-muted)] mt-1 m-0">
                  整卷计时、答题卡与交卷判分，或导出考场风 A4 纸笔作答后回录成绩。
                </p>
              </div>
              <span className="font-mono-num text-[11px] px-2 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)] shrink-0">
                考场节奏
              </span>
            </div>

            <div className="divide-y divide-[var(--border-subtle)]">
              {homePapers.length === 0 ? (
                <div className="py-6 text-center text-xs text-[var(--text-muted)]">当前科目暂无成套试卷</div>
              ) : (
                homePapers.map((paper) => (
                  <div key={paper.id} className="py-2 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-[var(--text-primary)] truncate">{paper.title}</div>
                      <div className="font-mono-num text-[11px] text-[var(--text-muted)] mt-0.5">
                        {paper.year || "—"} · {paper.questionCount} 题 · {paper.durationMin} min
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => launchPaper(paper)}
                      className="qd-btn-ghost h-7 px-2.5 text-[11px] shrink-0"
                    >
                      模考
                    </button>
                    <button
                      type="button"
                      onClick={() => printPaper(paper)}
                      className="qd-btn-ghost h-7 w-7 p-0 shrink-0"
                      title="打印 A4"
                    >
                      <Printer className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="flex items-center justify-end pt-3 border-t border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => onNavigate("papers", selectedTrack)}
              className="qd-btn-ghost h-9 px-3 text-xs"
            >
              全部套卷 ({activeStat?.papersCount || 0}) <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Quick Tools Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onNavigate("bank", selectedTrack)}
          className="qd-btn-ghost px-3 py-1.5 text-xs"
        >
          <Layers className="w-3.5 h-3.5" /> 按知识点浏览题库
        </button>
        <button
          type="button"
          onClick={() => onNavigate("handbook", selectedTrack)}
          className="qd-btn-ghost px-3 py-1.5 text-xs"
        >
          <BookOpen className="w-3.5 h-3.5" /> 知识手册与挖空默写
        </button>
        <button
          type="button"
          onClick={() => onNavigate("analytics", selectedTrack)}
          className="qd-btn-ghost px-3 py-1.5 text-xs"
        >
          <PenTool className="w-3.5 h-3.5" /> 学情与手稿档案
        </button>
        <button
          type="button"
          onClick={() => onOpenVocab((overview.vocab?.dueCount || 0) > 0 ? "review" : "list")}
          className="qd-btn-ghost px-3 py-1.5 text-xs"
        >
          <Languages className="w-3.5 h-3.5" /> 英语生词本
          {(overview.vocab?.dueCount || 0) > 0 ? (
            <span className="font-mono-num text-[11px]" style={{ color: "var(--semantic-warn)" }}>
              · {overview.vocab?.dueCount} 待背
            </span>
          ) : (overview.vocab?.total || 0) > 0 ? (
            <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
              · {overview.vocab?.total} 词
            </span>
          ) : null}
        </button>
      </div>

      {/* Two-Column Analytics & Recent History */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Weak Knowledge Points + Error Taxonomy */}
        <div className="lg:col-span-7 space-y-5">
          <div className="qd-card p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--text-primary)] m-0">优先强化考点</h2>
              <button
                type="button"
                onClick={() => onNavigate("analytics", selectedTrack)}
                className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] bg-transparent border-0 cursor-pointer"
              >
                全部学情
              </button>
            </div>

            {trackWeakKps.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                暂无薄弱点记录，完成几道题后将自动计算知识点掌握度。
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {trackWeakKps.map((kp) => (
                  <div
                    key={`${kp.track}-${kp.kpId}`}
                    className="py-2.5 flex items-center justify-between gap-3 group"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-[var(--text-primary)] truncate">{kp.kpName}</span>
                        {kp.parentName && (
                          <span className="text-[11px] text-[var(--text-muted)] truncate hidden sm:inline">
                            {kp.parentName}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="w-28 h-1 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.max(4, kp.masteryScore)}%`,
                              backgroundColor:
                                kp.masteryScore < 45
                                  ? "var(--semantic-err)"
                                  : kp.masteryScore < 72
                                  ? "var(--semantic-warn)"
                                  : "var(--accent)",
                            }}
                          />
                        </div>
                        <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                          掌握 {kp.masteryScore}% · 错 {kp.wrong}/{kp.attempts}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onLaunchPractice({
                          mode: "weak",
                          track: kp.track,
                          timeBudgetMin: 15,
                          title: `15 分钟定向 · ${kp.kpName}`,
                          focusKpId: kp.kpId,
                        })
                      }
                      className="qd-btn-ghost h-7 px-2.5 text-[11px] shrink-0"
                    >
                      15min 专项
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {totalErrors > 0 && (
            <div className="qd-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[var(--text-primary)] m-0">错因归类分布</h2>
                <span className="font-mono-num text-[11px] text-[var(--text-muted)]">累计 {totalErrors} 次标记</span>
              </div>
              <div className="space-y-2">
                {ERROR_LABELS.map((item) => {
                  const val = errorBreakdown[item.key] || 0;
                  const pct = totalErrors > 0 ? Math.round((val / totalErrors) * 100) : 0;
                  return (
                    <div key={item.key} className="flex items-center gap-3 text-xs">
                      <span className="w-16 text-[var(--text-secondary)] shrink-0">{item.label}</span>
                      <div className="flex-1 h-1.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[var(--accent)]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="font-mono-num text-[11px] text-[var(--text-muted)] w-14 text-right">
                        {val} ({pct}%)
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right: Today Vocab + Activity Heatmap + Recent Attempts */}
        <div className="lg:col-span-5 space-y-5">
          {/* Today's English Vocabulary Card (Commute FSRS-5 Flashcards) */}
          <div className="qd-card p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Languages className="w-3.5 h-3.5 text-[var(--text-primary)]" />
                <h2 className="text-sm font-semibold text-[var(--text-primary)] m-0">今日生词</h2>
              </div>
              <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                今日已背 {overview.vocab?.reviewedToday ?? 0} · 共 {overview.vocab?.total ?? 0} 词
              </span>
            </div>

            {!overview.vocab || overview.vocab.total === 0 ? (
              <div className="space-y-2.5">
                <p className="text-xs text-[var(--text-muted)] leading-relaxed m-0">
                  阅读真题时轻点生词即可自动记入，按 FSRS-5 遗忘曲线推送通勤闪卡抽背。
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenVocab("list")}
                    className="qd-btn-ghost h-8 px-3 text-xs"
                  >
                    手动加词 / 查看词表
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-baseline gap-2">
                    <span
                      className="font-mono-num text-2xl font-semibold"
                      style={{
                        color:
                          overview.vocab.dueCount > 0 ? "var(--semantic-warn)" : "var(--text-primary)",
                      }}
                    >
                      {overview.vocab.dueCount}
                    </span>
                    <span className="text-xs text-[var(--text-muted)]">
                      {overview.vocab.dueCount > 0
                        ? "词待抽背"
                        : `今日已清零 · 已掌握 ${overview.vocab.masteredCount}`}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenVocab("review")}
                      className={
                        overview.vocab.dueCount > 0
                          ? "qd-btn-primary h-8 px-3 text-xs"
                          : "qd-btn-ghost h-8 px-3 text-xs"
                      }
                    >
                      {overview.vocab.dueCount > 0 ? "开始抽背" : "加练一轮"}
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenVocab("list")}
                      className="qd-btn-ghost h-8 px-2.5 text-xs"
                    >
                      词表
                    </button>
                  </div>
                </div>

                {overview.vocab.recentWords.length > 0 && (
                  <div className="pt-2.5 border-t border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
                    {overview.vocab.recentWords.slice(0, 4).map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => onOpenVocab("review")}
                        className="w-full py-1.5 px-1 -mx-1 rounded flex items-center justify-between gap-2 text-left bg-transparent border-0 hover:bg-[var(--bg-chrome)] cursor-pointer"
                      >
                        <div className="min-w-0 flex items-baseline gap-2">
                          <span className="text-xs font-medium text-[var(--text-primary)] shrink-0">
                            {w.word}
                          </span>
                          <span className="text-[11px] text-[var(--text-muted)] truncate">
                            {w.definition}
                          </span>
                        </div>
                        <span
                          className="font-mono-num text-[10px] shrink-0"
                          style={{
                            color: w.isDue ? "var(--semantic-warn)" : "var(--text-muted)",
                          }}
                        >
                          {w.isDue ? "待背" : w.lookupCount >= 2 ? `×${w.lookupCount}` : "已排"}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="qd-card p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[var(--text-primary)] m-0">刷题节奏</h2>
            <ActivityHeatmap days={overview.heatmap} />
          </div>

          <div className="qd-card p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[var(--text-primary)] m-0">最近作答</h2>
            {overview.recentAttempts.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--text-muted)]">暂无作答记录</div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {overview.recentAttempts.slice(0, 8).map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() =>
                      onLaunchPractice({
                        mode: "series",
                        track: a.track,
                        title: `回顾 · ${a.kp_name || a.question_id}`,
                        questionIds: [a.question_id],
                      })
                    }
                    className="w-full py-2 text-left flex items-center justify-between gap-2 bg-transparent border-0 cursor-pointer hover:bg-[var(--bg-chrome)] px-1.5 -mx-1.5 rounded"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-[var(--text-primary)] truncate">
                        {a.stemPreview || a.kp_name || a.question_id}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5 mt-0.5">
                        <span className="uppercase font-mono-num">{a.track}</span>
                        <span>·</span>
                        <span className="truncate">{a.kp_name || "未分类"}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{
                          backgroundColor:
                            a.is_correct === 1
                              ? "var(--semantic-ok)"
                              : a.is_correct === 0
                              ? "var(--semantic-err)"
                              : "var(--text-muted)",
                        }}
                      />
                      <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                        {formatRelTime(a.created_at)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
