import React from "react";
import { Tooltip } from "antd";

interface HeatmapDay {
  date: string;
  count: number;
  correct: number;
}

interface ActivityHeatmapProps {
  days: HeatmapDay[];
}

function levelClass(count: number): string {
  if (count <= 0) return "bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800";
  if (count <= 4) return "bg-zinc-300 dark:bg-zinc-700";
  if (count <= 12) return "bg-zinc-500 dark:bg-zinc-500";
  if (count <= 24) return "bg-zinc-700 dark:bg-zinc-300";
  return "bg-zinc-950 dark:bg-zinc-100";
}

export const ActivityHeatmap: React.FC<ActivityHeatmapProps> = ({ days }) => {
  const weeks: HeatmapDay[][] = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7));
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {weeks.map((week, wi) => (
          <div key={wi} className="flex flex-col gap-1.5 shrink-0">
            {week.map((day) => {
              const acc = day.count > 0 ? Math.round((day.correct / day.count) * 100) : 0;
              return (
                <Tooltip
                  key={day.date}
                  title={
                    day.count > 0
                      ? `${day.date} · ${day.count} 题（正确率 ${acc}%）`
                      : `${day.date} · 无作答记录`
                  }
                >
                  <div
                    className={`w-3.5 h-3.5 rounded-[3px] transition-opacity duration-150 hover:opacity-80 ${levelClass(day.count)}`}
                  />
                </Tooltip>
              );
            })}
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
        <span>近 12 周记录</span>
        <div className="flex items-center gap-1">
          <span className="mr-1">少</span>
          <span className="w-2.5 h-2.5 rounded-[2px] bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800" />
          <span className="w-2.5 h-2.5 rounded-[2px] bg-zinc-300 dark:bg-zinc-700" />
          <span className="w-2.5 h-2.5 rounded-[2px] bg-zinc-500 dark:bg-zinc-500" />
          <span className="w-2.5 h-2.5 rounded-[2px] bg-zinc-700 dark:bg-zinc-300" />
          <span className="w-2.5 h-2.5 rounded-[2px] bg-zinc-950 dark:bg-zinc-100" />
          <span className="ml-1">多</span>
        </div>
      </div>
    </div>
  );
};
