import React, { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { Input, Segmented, Spin, message } from "antd";
import { ClipboardCheck, Clock, Play, Printer, Search } from "lucide-react";
import { api } from "../api/client";

const PaperBackfillModal = lazy(() =>
  import("../components/PaperBackfillModal").then((m) => ({ default: m.PaperBackfillModal }))
);
import type {
  PaperSummary,
  PracticeLaunchConfig,
  PrintJobConfig,
  TrackId,
  TrackMeta,
} from "../types";

interface PapersPageProps {
  tracks: TrackMeta[];
  selectedTrack: TrackId;
  show408Track: boolean;
  onSelectTrack: (t: TrackId) => void;
  onLaunchPractice: (cfg: PracticeLaunchConfig) => void;
  onOpenPrint: (job: PrintJobConfig) => void;
}

type PaperCategory = "all" | "real" | "mock" | "final";

const CATEGORY_LABELS: Array<{ value: PaperCategory; label: string }> = [
  { value: "all", label: "全部" },
  { value: "real", label: "真题" },
  { value: "mock", label: "模拟与押题" },
  { value: "final", label: "期末与习题" },
];

function classifyPaper(p: PaperSummary): Exclude<PaperCategory, "all"> {
  if (/模拟|押题/.test(`${p.category}${p.title}`)) return "mock";
  if (/期末|习题|试题/.test(`${p.category}${p.title}`)) return "final";
  return "real";
}

export const PapersPage: React.FC<PapersPageProps> = ({
  tracks,
  selectedTrack,
  show408Track,
  onSelectTrack,
  onLaunchPractice,
  onOpenPrint,
}) => {
  const visibleTracks = useMemo(
    () => tracks.filter((t) => (show408Track ? true : t.primary || t.id === selectedTrack)),
    [tracks, show408Track, selectedTrack]
  );

  const [loading, setLoading] = useState(true);
  const [papers, setPapers] = useState<PaperSummary[]>([]);
  const [history, setHistory] = useState<
    Array<{
      id: number;
      track: TrackId;
      paper_id: string;
      paper_title: string;
      correct_count: number;
      graded_count: number;
      total: number;
      duration_sec: number;
      finished_at: number;
    }>
  >([]);
  const [search, setSearch] = useState("");
  const [backfillTarget, setBackfillTarget] = useState<{
    track: TrackId;
    title: string;
    paperId?: string;
    questionIds: string[];
  } | null>(null);

  // Category filter: real past papers / mock & predicted papers / final exams & exercise sets
  const [category, setCategory] = useState<PaperCategory>("all");
  const categoryOptions = useMemo(
    () =>
      CATEGORY_LABELS.map((c) => ({
        ...c,
        count: c.value === "all" ? papers.length : papers.filter((p) => classifyPaper(p) === c.value).length,
      })).filter((c) => c.count > 0),
    [papers]
  );
  const activeCategory: PaperCategory = categoryOptions.some((c) => c.value === category) ? category : "all";

  const loadPapers = () => {
    setLoading(true);
    Promise.all([api.getPapers(selectedTrack), api.getPaperHistory(selectedTrack)])
      .then(([pRes, hRes]) => {
        setPapers(pRes.papers || []);
        setHistory(hRes.sessions || []);
      })
      .catch((err) => message.error(err instanceof Error ? err.message : "加载试卷失败"))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadPapers();
  }, [selectedTrack]);

  const filtered = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return papers.filter((p) => {
      if (selectedTrack === "en" && !kw.includes("二") && p.title.includes("英语二")) return false;
      if (activeCategory !== "all" && classifyPaper(p) !== activeCategory) return false;
      if (!kw) return true;
      return (
        p.title.toLowerCase().includes(kw) ||
        String(p.year || "").includes(kw) ||
        p.category.toLowerCase().includes(kw)
      );
    });
  }, [papers, search, selectedTrack, activeCategory]);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-7 py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
        <div>
          <h1 className="text-xl font-semibold tracking-wide text-[var(--text-primary)] font-editorial m-0">套卷题库</h1>
          <p className="text-xs text-[var(--text-muted)] mt-0.5 m-0">
            历年真题、期末试题与模拟押题整卷；支持在线计时模考、考场风 A4 PDF 导出与纸笔录分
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

      {/* Official Past Papers Section */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-[var(--text-primary)] m-0">套卷列表</h2>
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              size="small"
              value={activeCategory}
              onChange={(v) => setCategory(v as PaperCategory)}
              options={categoryOptions.map((c) => ({ label: `${c.label} (${c.count})`, value: c.value }))}
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              prefix={<Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
              placeholder={selectedTrack === "en" ? "搜索年份或卷名（搜「英语二」可查看英语二）" : "搜索年份、套卷名..."}
              allowClear
              className="!w-64"
            />
            <span className="font-mono-num text-xs text-[var(--text-muted)]">共 {filtered.length} 套</span>
          </div>
        </div>

        {loading ? (
          <div className="py-16 flex justify-center">
            <Spin />
          </div>
        ) : filtered.length === 0 ? (
          <div className="qd-card py-14 text-center text-xs text-[var(--text-muted)]">当前分类下没有匹配的套卷</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {filtered.map((p) => (
              <div key={p.id} className="qd-card p-4 flex flex-col justify-between gap-3.5">
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)] m-0 leading-snug">{p.title}</h3>
                    {p.year && (
                      <span className="font-mono-num text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)] shrink-0">
                        {p.year}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]">
                    <span>{p.category}</span>
                    <span className="font-mono-num">{p.questionCount} 题</span>
                    <span className="inline-flex items-center gap-1 font-mono-num">
                      <Clock className="w-3 h-3" /> {p.durationMin} min
                    </span>
                    {p.history && (
                      <span className="font-mono-num text-[var(--text-secondary)]">
                        已做 {p.history.runs} 次 · 最佳 {p.history.bestCorrect}/{p.history.graded}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() =>
                      onLaunchPractice({
                        mode: "paper",
                        track: p.track,
                        title: p.title,
                        paper: p,
                        questionIds: p.questionIds,
                      })
                    }
                    className="qd-btn-primary h-8 px-3 text-xs"
                  >
                    <Play className="w-3.5 h-3.5" /> 在线模考
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenPrint({
                        kind: "paper",
                        title: p.title,
                        subtitle: `${p.category} · 建议用时 ${p.durationMin} 分钟`,
                        track: p.track,
                        paperId: p.id,
                        questionIds: p.questionIds,
                        sections: p.sections,
                        examMeta: {
                          durationMin: p.durationMin,
                          year: p.year,
                        },
                      })
                    }
                    className="qd-btn-ghost h-8 px-3 text-xs"
                  >
                    <Printer className="w-3.5 h-3.5" /> 考场风 PDF
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setBackfillTarget({
                        track: p.track,
                        title: p.title,
                        paperId: p.id,
                        questionIds: p.questionIds,
                      })
                    }
                    className="qd-btn-ghost h-8 px-3 text-xs"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" /> 纸笔录分
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recent History */}
      {history.length > 0 && (
        <div className="qd-card p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[var(--text-primary)] m-0">历史模考与录分记录</h2>
          <div className="divide-y divide-[var(--border-subtle)]">
            {history.slice(0, 10).map((s) => (
              <div key={s.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text-primary)] truncate">{s.paper_title}</div>
                  <div className="text-[11px] text-[var(--text-muted)] font-mono-num">
                    {new Date(s.finished_at).toLocaleString("zh-CN")} · 用时 {Math.max(1, Math.round(s.duration_sec / 60))} 分钟
                  </div>
                </div>
                <div className="font-mono-num text-xs font-semibold text-[var(--text-primary)] shrink-0">
                  {s.correct_count} / {s.graded_count || s.total}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Paper-to-Digital Fast Backfill */}
      {backfillTarget && (
        <Suspense fallback={null}>
          <PaperBackfillModal
            open
            track={backfillTarget.track || selectedTrack}
            title={backfillTarget.title || ""}
            paperId={backfillTarget.paperId}
            questionIds={backfillTarget.questionIds || []}
            onClose={() => setBackfillTarget(null)}
            onSuccess={loadPapers}
            onReviewWrong={(wrongIds) => {
              onLaunchPractice({
                mode: "series",
                track: backfillTarget.track,
                title: `${backfillTarget.title} · 错题复盘`,
                questionIds: wrongIds,
              });
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
