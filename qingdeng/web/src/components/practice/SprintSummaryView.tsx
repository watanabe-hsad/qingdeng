import React from "react";
import { RotateCcw } from "lucide-react";
import type { PracticeLaunchConfig } from "../../types";
import { formatTimer } from "./types";

export interface SprintSummaryViewProps {
  launch: PracticeLaunchConfig;
  sprintBudgetMin: number;
  completedCount: number;
  queueLength: number;
  correctTotal: number;
  elapsedSec: number;
  archivedDraftCount: number;
  sprintWrongIds: string[];
  addingSprint: boolean;
  onReviewWrong: () => void;
  onExtendSprint: (extraMin: number) => void;
  onExit: () => void;
}

export const SprintSummaryView: React.FC<SprintSummaryViewProps> = ({
  launch,
  sprintBudgetMin,
  completedCount,
  queueLength,
  correctTotal,
  elapsedSec,
  archivedDraftCount,
  sprintWrongIds,
  addingSprint,
  onReviewWrong,
  onExtendSprint,
  onExit,
}) => {
  return (
    <div className="flex-1 overflow-y-auto flex items-center justify-center p-6">
      <div className="qd-card max-w-lg w-full p-6 sm:p-8 space-y-6">
        <div className="space-y-1">
          <div className="text-[11px] font-mono-num uppercase tracking-wider text-[var(--text-muted)]">
            TIME-BOXED SESSION COMPLETE
          </div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)] m-0">本轮限时刷题已结算</h2>
          <p className="text-xs text-[var(--text-secondary)] m-0">
            目标时长 {sprintBudgetMin} 分钟 · 所有作答已同步至 FSRS 间隔调度，有头有尾，放心收工。
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3 rounded-lg bg-[var(--bg-chrome)] border border-[var(--border-subtle)]">
            <div className="text-[11px] text-[var(--text-muted)]">完成题数</div>
            <div className="font-mono-num text-xl font-semibold text-[var(--text-primary)] mt-1">
              {completedCount}/{queueLength}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[var(--bg-chrome)] border border-[var(--border-subtle)]">
            <div className="text-[11px] text-[var(--text-muted)]">正确 / 掌握</div>
            <div className="font-mono-num text-xl font-semibold text-[var(--text-primary)] mt-1">
              {completedCount > 0 ? `${Math.round((correctTotal / completedCount) * 100)}%` : "—"}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[var(--bg-chrome)] border border-[var(--border-subtle)]">
            <div className="text-[11px] text-[var(--text-muted)]">计时用时（不含看解析）</div>
            <div className="font-mono-num text-xl font-semibold text-[var(--text-primary)] mt-1">
              {formatTimer(elapsedSec)}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[var(--bg-chrome)] border border-[var(--border-subtle)]">
            <div className="text-[11px] text-[var(--text-muted)]">已存手稿</div>
            <div className="font-mono-num text-xl font-semibold text-[var(--text-primary)] mt-1">
              {archivedDraftCount}
            </div>
          </div>
        </div>

        {sprintWrongIds.length > 0 && (
          <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs text-[var(--text-secondary)]">
            本轮暴露出 <strong className="text-[var(--text-primary)]">{sprintWrongIds.length} 道薄弱/错题</strong>，
            已自动缩短 FSRS 复习周期，下次会优先安排复习。
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
          {sprintWrongIds.length > 0 && (
            <button type="button" onClick={onReviewWrong} className="qd-btn-ghost h-9 px-3.5 text-xs">
              <RotateCcw className="w-3.5 h-3.5" /> 回看本轮错题
            </button>
          )}
          <button
            type="button"
            disabled={addingSprint}
            onClick={() => onExtendSprint(10)}
            className="qd-btn-ghost h-9 px-3.5 text-xs"
          >
            {addingSprint ? "编排中..." : "+ 再加 10 分钟"}
          </button>
          <button type="button" onClick={onExit} className="qd-btn-primary h-9 px-4 text-xs">
            完成并返回工作台
          </button>
        </div>
      </div>
    </div>
  );
};
