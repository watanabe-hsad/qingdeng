import React from "react";
import { Popconfirm, Tooltip } from "antd";
import {
  ArrowLeft,
  BookOpen,
  Clock,
  EyeOff,
  Flag,
  LayoutGrid,
  Pause,
  PenTool,
  Play,
  Printer,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import type {
  PracticeLaunchConfig,
  PrintJobConfig,
  RecommendedItem,
  TrackId,
  TrackMeta,
} from "../../types";
import { STAGE_LABEL, formatTimer } from "./types";

export interface PracticeTopBarProps {
  launch: PracticeLaunchConfig;
  track: TrackId;
  trackMeta: TrackMeta | null;
  recMeta?: RecommendedItem;
  queue: string[];
  index: number;
  isPaper: boolean;
  isTimeBoxed: boolean;
  isAdaptiveFlow: boolean;
  sprintFinished: boolean;
  countdownTargetSec: number;
  remainingSec: number;
  isOvertime: boolean;
  elapsedSec: number;
  currentQid: string | null;
  flaggedIds: Set<string>;
  answeredCount: number;
  submittingPaper: boolean;
  hasPaperResult: boolean;
  rightPane: "none" | "stylus" | "ai";
  blindMode: boolean;
  handbookOpen: boolean;
  aiConfigured?: boolean;
  timerPaused: boolean;
  timerHeld: boolean;
  onExit: () => void;
  onFinishSprint: () => void;
  onToggleFlag: () => void;
  onSubmitPaper: () => void;
  onDiscardDraft: () => void;
  onToggleTimer: () => void;
  onOpenSheet: () => void;
  onOpenPrint: (job: PrintJobConfig) => void;
  onToggleBlindMode: () => void;
  onToggleHandbook: () => void;
  onToggleRightPane: (pane: "stylus" | "ai") => void;
}

export const PracticeTopBar: React.FC<PracticeTopBarProps> = ({
  launch,
  track,
  trackMeta,
  recMeta,
  queue,
  index,
  isPaper,
  isTimeBoxed,
  isAdaptiveFlow,
  sprintFinished,
  countdownTargetSec,
  remainingSec,
  isOvertime,
  elapsedSec,
  currentQid,
  flaggedIds,
  answeredCount,
  submittingPaper,
  hasPaperResult,
  rightPane,
  blindMode,
  handbookOpen,
  aiConfigured,
  onExit,
  onFinishSprint,
  onToggleFlag,
  onSubmitPaper,
  onDiscardDraft,
  timerPaused,
  timerHeld,
  onToggleTimer,
  onOpenSheet,
  onOpenPrint,
  onToggleBlindMode,
  onToggleHandbook,
  onToggleRightPane,
}) => {
  const activePaper = launch.paper || null;

  return (
    <header className="h-13 px-3 sm:px-5 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0 z-20">
      <div className="flex items-center gap-2 min-w-0">
        <button type="button" onClick={onExit} className="qd-btn-ghost h-8 px-2.5 text-xs shrink-0">
          <ArrowLeft className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">返回</span>
        </button>
        <div className="h-4 w-px bg-[var(--border-subtle)] hidden sm:block" />
        {trackMeta && (
          <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-primary)] shrink-0">
            {trackMeta.shortName}
          </span>
        )}
        <span className="text-sm font-medium text-[var(--text-primary)] truncate">{launch.title}</span>
        {recMeta?.deliveryStage && !sprintFinished && !blindMode && (
          <span className="hidden md:inline-block text-[11px] px-1.5 py-0.5 rounded border border-[var(--border-subtle)] text-[var(--text-muted)] shrink-0">
            {STAGE_LABEL[recMeta.deliveryStage]}
          </span>
        )}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <span className="font-mono-num text-xs text-[var(--text-secondary)] px-2 py-1 rounded bg-[var(--bg-subtle)]">
          {queue.length > 0
            ? `${Math.min(index + 1, queue.length)} / ${isAdaptiveFlow && !isTimeBoxed ? `${queue.length}+` : queue.length}`
            : "—"}
        </span>

        {countdownTargetSec > 0 ? (
          <span
            className="inline-flex items-center gap-1 font-mono-num text-xs px-2 py-1 rounded"
            style={{
              backgroundColor:
                isOvertime || remainingSec <= 120 ? "var(--semantic-warn-bg)" : "var(--bg-subtle)",
              color: isOvertime || remainingSec <= 120 ? "var(--semantic-warn)" : "var(--text-primary)",
            }}
          >
            <Clock className="w-3.5 h-3.5" />
            {isOvertime ? `已超时 +${formatTimer(-remainingSec)}` : `剩余 ${formatTimer(remainingSec)}`}
            {timerHeld && <span className="font-sans text-[10px] opacity-80">· 已暂停</span>}
          </span>
        ) : (
          <span className="hidden md:inline-flex items-center gap-1 font-mono-num text-xs text-[var(--text-muted)] px-2 py-1">
            <Clock className="w-3.5 h-3.5" />
            {formatTimer(elapsedSec)}
            {timerHeld && <span className="font-sans text-[10px]">· 已暂停</span>}
          </span>
        )}

        <Tooltip
          title={
            timerPaused
              ? "继续计时"
              : "暂停计时：休息时不计入倒计时（快捷键：空格；看解析、切出页面时也会自动暂停）"
          }
        >
          <button
            type="button"
            onClick={onToggleTimer}
            aria-label={timerPaused ? "继续计时" : "暂停计时"}
            className={`qd-btn-ghost h-8 w-8 p-0 ${timerPaused ? "text-[var(--semantic-warn)]" : ""}`}
          >
            {timerPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
          </button>
        </Tooltip>

        {isTimeBoxed && !sprintFinished && (
          <button type="button" onClick={onFinishSprint} className="qd-btn-ghost h-8 px-2.5 text-xs">
            结束本轮
          </button>
        )}

        {isPaper && !hasPaperResult && currentQid && (
          <Tooltip title={flaggedIds.has(currentQid) ? "取消标记复查" : "标记复查此题"}>
            <button
              type="button"
              onClick={onToggleFlag}
              className={`qd-btn-ghost h-8 w-8 p-0 ${flaggedIds.has(currentQid) ? "text-[var(--accent)]" : ""}`}
            >
              <Flag className={`w-4 h-4 ${flaggedIds.has(currentQid) ? "fill-current" : ""}`} />
            </button>
          </Tooltip>
        )}

        {isPaper && !hasPaperResult && (
          <Popconfirm
            title="确认交卷并自动判分？"
            description={`已作答 ${answeredCount} / ${queue.length} 题`}
            okText="交卷"
            cancelText="继续检查"
            onConfirm={onSubmitPaper}
          >
            <button type="button" disabled={submittingPaper} className="qd-btn-primary h-8 px-3 text-xs">
              {submittingPaper ? "判分中..." : "交卷"}
            </button>
          </Popconfirm>
        )}

        {isPaper && !hasPaperResult && (
          <Popconfirm
            title="放弃本份未交卷草稿？"
            description="将清除答案、题号位置和复查标记"
            okText="放弃草稿"
            cancelText="保留"
            okButtonProps={{ danger: true }}
            onConfirm={onDiscardDraft}
          >
            <Tooltip title="放弃草稿">
              <button type="button" className="qd-btn-ghost h-8 w-8 p-0 text-[var(--semantic-err)]">
                <RotateCcw className="w-4 h-4" />
              </button>
            </Tooltip>
          </Popconfirm>
        )}

        <Tooltip title="答题卡 / 题目跳转">
          <button type="button" onClick={onOpenSheet} className="qd-btn-ghost h-8 w-8 p-0">
            <LayoutGrid className="w-4 h-4" />
          </button>
        </Tooltip>

        <Tooltip title="考场风 A4 打印 / PDF">
          <button
            type="button"
            onClick={() =>
              onOpenPrint({
                kind: isPaper ? "paper" : "worksheet",
                title: launch.title,
                track,
                paperId: activePaper?.id,
                questionIds: queue.slice(0, 80),
                sections: isPaper ? activePaper?.sections : undefined,
                examMeta: activePaper
                  ? {
                      durationMin: activePaper.durationMin,
                      year: activePaper.year,
                    }
                  : undefined,
              })
            }
            className="qd-btn-ghost h-8 w-8 p-0 hidden sm:inline-flex"
          >
            <Printer className="w-4 h-4" />
          </button>
        </Tooltip>

        <div className="h-4 w-px bg-[var(--border-subtle)] mx-0.5" />

        <Tooltip title="防剧透盲刷：隐藏年份、来源与章节标签（快捷键 B）" placement="bottom" mouseEnterDelay={0.4} mouseLeaveDelay={0}>
          <button
            type="button"
            onClick={onToggleBlindMode}
            className={`h-8 px-2 rounded-lg text-xs font-medium inline-flex items-center gap-1 border cursor-pointer transition-colors ${
              blindMode
                ? "qd-badge-accent"
                : "bg-transparent text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
            }`}
          >
            <EyeOff className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">盲刷</span>
          </button>
        </Tooltip>

        <Tooltip title="公式与知识手册速查抽屉（快捷键 F）" placement="bottom" mouseEnterDelay={0.4} mouseLeaveDelay={0}>
          <button
            type="button"
            onClick={onToggleHandbook}
            className={`h-8 px-2 rounded-lg text-xs font-medium inline-flex items-center gap-1 border cursor-pointer transition-colors ${
              handbookOpen
                ? "qd-badge-accent"
                : "bg-transparent text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">手册</span>
          </button>
        </Tooltip>

        <Tooltip title="手写演草纸（快捷键 P）" placement="bottom" mouseEnterDelay={0.4} mouseLeaveDelay={0}>
          <button
            type="button"
            onClick={() => onToggleRightPane("stylus")}
            className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border cursor-pointer transition-colors ${
              rightPane === "stylus"
                ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                : "bg-transparent text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">草稿</span>
          </button>
        </Tooltip>

        <Tooltip
          title={aiConfigured ? "AI 助教侧栏（快捷键 I）" : "AI 助教（点击可前往设置配置）"}
          placement="bottom"
          mouseEnterDelay={0.4}
          mouseLeaveDelay={0}
        >
          <button
            type="button"
            onClick={() => onToggleRightPane("ai")}
            className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border cursor-pointer transition-colors ${
              rightPane === "ai"
                ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                : "bg-transparent text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">AI</span>
          </button>
        </Tooltip>

      </div>
    </header>
  );
};
