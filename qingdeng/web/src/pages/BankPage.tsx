import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { Input, Pagination, Segmented, Select, Spin, message } from "antd";
import {
  BarChart3,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Clock,
  FolderHeart,
  ListFilter,
  Play,
  Printer,
  Search,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { CollectionsDrawer } from "../components/CollectionsDrawer";
import { CopyButton } from "../components/CopyButton";
import { formatQuestionForCopy } from "../utils/copyExport";

const PaperBackfillModal = lazy(() =>
  import("../components/PaperBackfillModal").then((m) => ({ default: m.PaperBackfillModal }))
);
import type {
  PaperProgressItem,
  PracticeLaunchConfig,
  PrintJobConfig,
  ProgressBucket,
  QuestionSummary,
  TrackId,
  TrackMeta,
  TrackProgressOverview,
  TreeNode,
} from "../types";

interface BankPageProps {
  tracks: TrackMeta[];
  selectedTrack: TrackId;
  show408Track: boolean;
  onSelectTrack: (t: TrackId) => void;
  onLaunchPractice: (cfg: PracticeLaunchConfig) => void;
  onOpenPrint: (job: PrintJobConfig) => void;
}

const MASTERY_DOT: Record<string, { label: string; color: string }> = {
  mastered: { label: "已掌握", color: "var(--semantic-ok)" },
  learning: { label: "学习中", color: "var(--semantic-warn)" },
  forgot: { label: "薄弱", color: "var(--semantic-err)" },
  not_started: { label: "未刷", color: "var(--border-strong)" },
};

type CoverageFilter = "all" | "untouched" | "in_progress" | "has_weak" | "completed";
type ProgressTab = "chapters" | "papers" | "sources" | "types";

function StackedProgressBar({
  total,
  mastered,
  learning,
  forgot,
  height = 5,
  className = "",
}: {
  total: number;
  mastered: number;
  learning: number;
  forgot: number;
  height?: number;
  className?: string;
}) {
  const safeTotal = Math.max(1, total);
  const mPct = (mastered / safeTotal) * 100;
  const lPct = (learning / safeTotal) * 100;
  const fPct = (forgot / safeTotal) * 100;

  return (
    <div
      className={`w-full rounded-full overflow-hidden flex bg-[var(--bg-hover)] ${className}`}
      style={{ height }}
      title={`已掌握 ${mastered} · 学习中 ${learning} · 薄弱 ${forgot} · 未刷 ${Math.max(0, total - mastered - learning - forgot)}`}
    >
      {mPct > 0 && <div style={{ width: `${mPct}%`, backgroundColor: "var(--semantic-ok)" }} />}
      {lPct > 0 && <div style={{ width: `${lPct}%`, backgroundColor: "var(--semantic-warn)" }} />}
      {fPct > 0 && <div style={{ width: `${fPct}%`, backgroundColor: "var(--semantic-err)" }} />}
    </div>
  );
}

function matchCoverageFilter(
  stats: { total: number; practiced: number; forgot: number; unstarted: number },
  filter: CoverageFilter
): boolean {
  if (filter === "all") return true;
  if (filter === "untouched") return stats.practiced === 0 && stats.total > 0;
  if (filter === "in_progress") return stats.practiced > 0 && stats.unstarted > 0;
  if (filter === "has_weak") return stats.forgot > 0;
  if (filter === "completed") return stats.total > 0 && stats.unstarted === 0;
  return true;
}

function statusBadgeMeta(total: number, practiced: number, mastered: number): { label: string; tone: "muted" | "warn" | "ok" } {
  if (total === 0 || practiced === 0) return { label: "未开始", tone: "muted" };
  if (practiced >= total) {
    return mastered >= total ? { label: "全部掌握", tone: "ok" } : { label: "已刷完", tone: "ok" };
  }
  return { label: "进行中", tone: "warn" };
}

export const BankPage: React.FC<BankPageProps> = ({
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

  // View mode: browse list vs progress coverage overview
  const [viewMode, setViewMode] = useState<"browse" | "progress">("browse");
  const [progressTab, setProgressTab] = useState<ProgressTab>("chapters");
  const [coverageFilter, setCoverageFilter] = useState<CoverageFilter>("all");
  const [progressSearch, setProgressSearch] = useState("");
  const [progressExpanded, setProgressExpanded] = useState<Record<string, boolean>>({});
  const [sourceLimit, setSourceLimit] = useState(60);
  const [launchingKey, setLaunchingKey] = useState<string | null>(null);

  // Track progress + Tree
  const [progressData, setProgressData] = useState<TrackProgressOverview | null>(null);
  const [loadingProgress, setLoadingProgress] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  // Browse filters
  const [selectedKpId, setSelectedKpId] = useState<string>("");
  const [examScope, setExamScope] = useState<"primary" | "all">("primary");
  const [source, setSource] = useState("ALL");
  const [sourceNameFilter, setSourceNameFilter] = useState("");
  const [typeLabelFilter, setTypeLabelFilter] = useState("");
  const [mastery, setMastery] = useState("ALL");
  const [kind, setKind] = useState("ALL");
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);

  // Question list
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<QuestionSummary[]>([]);
  const [allIds, setAllIds] = useState<string[]>([]);
  const [sources, setSources] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [backfillOpen, setBackfillOpen] = useState(false);
  const [collectionsOpen, setCollectionsOpen] = useState(false);

  const tree = progressData?.tree || [];

  // Reset filters on track switch
  useEffect(() => {
    setSelectedKpId("");
    setSource("ALL");
    setSourceNameFilter("");
    setTypeLabelFilter("");
    setMastery("ALL");
    setKind("ALL");
    setBookmarkedOnly(false);
    setSearchInput("");
    setSearchQuery("");
    setProgressSearch("");
    setCoverageFilter("all");
    setPage(1);
  }, [selectedTrack]);

  // Fetch track progress (includes annotated tree, papers, sources, types)
  const fetchProgress = useCallback(async () => {
    setLoadingProgress(true);
    try {
      const res = await api.getTrackProgress(selectedTrack, examScope);
      setProgressData(res);
      const initExp: Record<string, boolean> = {};
      (res.tree || []).slice(0, 4).forEach((n) => (initExp[n.id] = true));
      setExpandedIds(initExp);
      setProgressExpanded(initExp);
    } catch {
      setProgressData(null);
    } finally {
      setLoadingProgress(false);
    }
  }, [selectedTrack, examScope]);

  useEffect(() => {
    fetchProgress();
  }, [fetchProgress]);

  // Debounce search
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setPage(1);
    }, 280);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const fetchQuestions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getQuestions(selectedTrack, {
        kpId: selectedKpId || undefined,
        source,
        sourceName: sourceNameFilter || undefined,
        typeLabel: typeLabelFilter || undefined,
        mastery,
        kind,
        examScope,
        q: searchQuery || undefined,
        bookmarked: bookmarkedOnly || undefined,
        page,
        pageSize: 25,
      });
      setItems(res.items || []);
      setAllIds(res.allIds || []);
      setSources(res.sources || []);
      setTotal(res.total || 0);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载题库失败");
    } finally {
      setLoading(false);
    }
  }, [
    selectedTrack,
    selectedKpId,
    source,
    sourceNameFilter,
    typeLabelFilter,
    mastery,
    kind,
    examScope,
    searchQuery,
    bookmarkedOnly,
    page,
  ]);

  useEffect(() => {
    fetchQuestions();
  }, [fetchQuestions]);

  const currentTrackName = visibleTracks.find((t) => t.id === selectedTrack)?.name || selectedTrack;

  const launchFilteredSeries = async (opts: {
    key: string;
    title: string;
    kpId?: string;
    sourceName?: string;
    typeLabel?: string;
    mastery?: string;
  }) => {
    setLaunchingKey(opts.key);
    try {
      const res = await api.getQuestions(selectedTrack, {
        kpId: opts.kpId,
        sourceName: opts.sourceName,
        typeLabel: opts.typeLabel,
        mastery: opts.mastery,
        examScope,
        page: 1,
        pageSize: 25,
      });
      if (!res.allIds || res.allIds.length === 0) {
        message.info("当前条件下没有可刷的题目");
        return;
      }
      onLaunchPractice({
        mode: "series",
        track: selectedTrack,
        title: `${currentTrackName} · ${opts.title} (${res.allIds.length}题)`,
        questionIds: res.allIds,
      });
    } catch (err) {
      message.error(err instanceof Error ? err.message : "启动练习失败");
    } finally {
      setLaunchingKey(null);
    }
  };

  const jumpToBrowse = (opts: {
    kpId?: string;
    sourceName?: string;
    typeLabel?: string;
    mastery?: string;
  }) => {
    setSelectedKpId(opts.kpId ?? "");
    setSourceNameFilter(opts.sourceName ?? "");
    setTypeLabelFilter(opts.typeLabel ?? "");
    setMastery(opts.mastery ?? "ALL");
    setKind("ALL");
    setSource("ALL");
    setBookmarkedOnly(false);
    setPage(1);
    setViewMode("browse");
  };

  const renderTreeNodes = (nodes: TreeNode[], depth = 0): React.ReactNode => {
    return nodes
      .filter((n) => !(selectedTrack === "en" && examScope === "primary" && n.name === "英语二"))
      .map((node) => {
        const hasChildren = node.children && node.children.length > 0;
        const expanded = Boolean(expandedIds[node.id]);
        const selected = selectedKpId === node.id;
        const learning = node.learning ?? Math.max(0, node.practiced - node.mastered - (node.forgot || 0));
        const forgot = node.forgot || 0;
        const doneAll = node.count > 0 && node.practiced >= node.count;

        return (
          <div key={node.id}>
            <div
              className={`py-1.5 px-2 rounded-md text-xs cursor-pointer transition-colors ${
                selected
                  ? "bg-[var(--accent)] text-[var(--accent-fg)] font-medium"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              }`}
              style={{ paddingLeft: `${8 + depth * 12}px` }}
              onClick={() => {
                setSelectedKpId(selected ? "" : node.id);
                setPage(1);
              }}
            >
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1 min-w-0 flex-1">
                  {hasChildren ? (
                    <span
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedIds((prev) => ({ ...prev, [node.id]: !prev[node.id] }));
                      }}
                      className="p-0.5 shrink-0 opacity-70"
                    >
                      {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                    </span>
                  ) : (
                    <span className="w-4 shrink-0 flex items-center justify-center">
                      {doneAll && (
                        <CheckCircle2
                          className="w-2.5 h-2.5"
                          style={{ color: selected ? "var(--accent-fg)" : "var(--semantic-ok)" }}
                        />
                      )}
                    </span>
                  )}
                  <span className="truncate">{node.name}</span>
                </div>
                <span
                  className={`font-mono-num text-[10px] shrink-0 ${
                    selected ? "opacity-90" : "text-[var(--text-muted)]"
                  }`}
                >
                  {node.practiced}/{node.count}
                </span>
              </div>
              {node.count > 0 && (
                <div className="mt-1 pl-5 pr-0.5">
                  <StackedProgressBar
                    total={node.count}
                    mastered={node.mastered}
                    learning={learning}
                    forgot={forgot}
                    height={2}
                    className={selected ? "opacity-80" : ""}
                  />
                </div>
              )}
            </div>
            {hasChildren && expanded && renderTreeNodes(node.children, depth + 1)}
          </div>
        );
      });
  };

  // Recursive filter for progress chapters tree
  const filterProgressTree = useCallback(
    (nodes: TreeNode[], kw: string): TreeNode[] => {
      const q = kw.trim().toLowerCase();
      const out: TreeNode[] = [];
      for (const n of nodes) {
        const filteredKids = filterProgressTree(n.children || [], kw);
        const selfMatchKw = !q || n.name.toLowerCase().includes(q);
        const unstarted = n.unstarted ?? Math.max(0, n.count - n.practiced);
        const forgot = n.forgot || 0;
        const selfMatchStatus = matchCoverageFilter(
          { total: n.count, practiced: n.practiced, forgot, unstarted },
          coverageFilter
        );
        if ((selfMatchKw && selfMatchStatus) || filteredKids.length > 0) {
          out.push({ ...n, children: filteredKids });
        }
      }
      return out;
    },
    [coverageFilter]
  );

  const filteredProgressTree = useMemo(
    () => filterProgressTree(tree, progressSearch),
    [tree, progressSearch, filterProgressTree]
  );

  const filteredPapers = useMemo(() => {
    const kw = progressSearch.trim().toLowerCase();
    return (progressData?.byPaper || []).filter((p) => {
      if (kw && !p.title.toLowerCase().includes(kw) && !p.category.toLowerCase().includes(kw) && !String(p.year || "").includes(kw)) {
        return false;
      }
      return matchCoverageFilter(p, coverageFilter);
    });
  }, [progressData?.byPaper, progressSearch, coverageFilter]);

  const groupedPapers = useMemo(() => {
    const map = new Map<string, PaperProgressItem[]>();
    for (const p of filteredPapers) {
      const key = p.category || "其他试卷";
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(p);
    }
    return [...map.entries()];
  }, [filteredPapers]);

  const filteredSources = useMemo(() => {
    const kw = progressSearch.trim().toLowerCase();
    return (progressData?.bySource || []).filter((s) => {
      if (kw && !s.name.toLowerCase().includes(kw)) return false;
      return matchCoverageFilter(s, coverageFilter);
    });
  }, [progressData?.bySource, progressSearch, coverageFilter]);

  const filteredTypes = useMemo(() => {
    const kw = progressSearch.trim().toLowerCase();
    return (progressData?.byType || []).filter((t) => {
      if (kw && !t.name.toLowerCase().includes(kw)) return false;
      return matchCoverageFilter(t, coverageFilter);
    });
  }, [progressData?.byType, progressSearch, coverageFilter]);

  const renderProgressTreeRows = (nodes: TreeNode[], depth = 0): React.ReactNode => {
    return nodes.map((node) => {
      const hasChildren = node.children && node.children.length > 0;
      const expanded = progressSearch.trim() ? true : Boolean(progressExpanded[node.id]);
      const learning = node.learning ?? Math.max(0, node.practiced - node.mastered - (node.forgot || 0));
      const forgot = node.forgot || 0;
      const unstarted = node.unstarted ?? Math.max(0, node.count - node.practiced);
      const pct = node.count > 0 ? Math.round((node.practiced / node.count) * 100) : 0;
      const badge = statusBadgeMeta(node.count, node.practiced, node.mastered);

      return (
        <React.Fragment key={node.id}>
          <div
            className={`px-4 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 border-b border-[var(--border-subtle)] hover:bg-[var(--bg-chrome)] transition-colors ${
              depth === 0 ? "bg-[var(--bg-subtle)]/40" : ""
            }`}
          >
            <div
              className="flex items-center gap-1.5 min-w-0 flex-1"
              style={{ paddingLeft: `${depth * 18}px` }}
            >
              {hasChildren ? (
                <button
                  type="button"
                  onClick={() => setProgressExpanded((prev) => ({ ...prev, [node.id]: !prev[node.id] }))}
                  className="p-0.5 rounded bg-transparent border-0 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                </button>
              ) : (
                <span className="w-4 shrink-0" />
              )}
              <span
                className={`truncate ${
                  depth === 0
                    ? "text-xs font-semibold text-[var(--text-primary)]"
                    : "text-xs text-[var(--text-primary)]"
                }`}
              >
                {node.name}
              </span>
              <span
                className="text-[10px] px-1.5 py-0.2 rounded shrink-0"
                style={{
                  backgroundColor:
                    badge.tone === "ok"
                      ? "color-mix(in srgb, var(--semantic-ok) 14%, transparent)"
                      : badge.tone === "warn"
                        ? "color-mix(in srgb, var(--semantic-warn) 16%, transparent)"
                        : "var(--bg-hover)",
                  color:
                    badge.tone === "ok"
                      ? "var(--semantic-ok)"
                      : badge.tone === "warn"
                        ? "var(--semantic-warn)"
                        : "var(--text-muted)",
                }}
              >
                {badge.label}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0 pl-5 md:pl-0">
              <div className="w-28 sm:w-36 space-y-1">
                <StackedProgressBar
                  total={node.count}
                  mastered={node.mastered}
                  learning={learning}
                  forgot={forgot}
                  height={5}
                />
                <div className="flex items-center justify-between font-mono-num text-[10px] text-[var(--text-muted)]">
                  <span>
                    {node.practiced}/{node.count}
                  </span>
                  <span>{pct}%</span>
                </div>
              </div>

              <div className="hidden xl:flex items-center gap-2 font-mono-num text-[11px] text-[var(--text-muted)] w-44 justify-end">
                <span style={{ color: "var(--semantic-ok)" }}>掌 {node.mastered}</span>
                <span style={{ color: "var(--semantic-warn)" }}>学 {learning}</span>
                <span style={{ color: forgot > 0 ? "var(--semantic-err)" : undefined }}>弱 {forgot}</span>
                <span>剩 {unstarted}</span>
              </div>

              <div className="flex items-center gap-1.5">
                {unstarted > 0 && (
                  <button
                    type="button"
                    disabled={launchingKey === `kp-un:${node.id}`}
                    onClick={() =>
                      launchFilteredSeries({
                        key: `kp-un:${node.id}`,
                        title: `${node.name} · 未刷题`,
                        kpId: node.id,
                        mastery: "not_started",
                      })
                    }
                    className="qd-btn-primary h-7 px-2.5 text-[11px]"
                  >
                    <Play className="w-3 h-3" /> 刷未做 ({unstarted})
                  </button>
                )}
                {forgot > 0 && (
                  <button
                    type="button"
                    disabled={launchingKey === `kp-wk:${node.id}`}
                    onClick={() =>
                      launchFilteredSeries({
                        key: `kp-wk:${node.id}`,
                        title: `${node.name} · 薄弱题`,
                        kpId: node.id,
                        mastery: "forgot",
                      })
                    }
                    className="qd-btn-ghost h-7 px-2 text-[11px]"
                  >
                    薄弱 ({forgot})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => jumpToBrowse({ kpId: node.id })}
                  className="qd-btn-ghost h-7 px-2 text-[11px]"
                >
                  列表
                </button>
              </div>
            </div>
          </div>
          {hasChildren && expanded && renderProgressTreeRows(node.children, depth + 1)}
        </React.Fragment>
      );
    });
  };

  const renderBucketRow = (
    b: ProgressBucket,
    mode: "sourceName" | "typeLabel"
  ) => {
    const pct = b.total > 0 ? Math.round((b.practiced / b.total) * 100) : 0;
    const badge = statusBadgeMeta(b.total, b.practiced, b.mastered);
    const keyPrefix = mode === "sourceName" ? "src" : "typ";

    return (
      <div
        key={b.name}
        className="px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-2.5 hover:bg-[var(--bg-chrome)] transition-colors"
      >
        <div className="min-w-0 flex-1 flex items-center gap-2">
          <span className="text-xs font-medium text-[var(--text-primary)] truncate">{b.name}</span>
          <span
            className="text-[10px] px-1.5 py-0.2 rounded shrink-0"
            style={{
              backgroundColor:
                badge.tone === "ok"
                  ? "color-mix(in srgb, var(--semantic-ok) 14%, transparent)"
                  : badge.tone === "warn"
                    ? "color-mix(in srgb, var(--semantic-warn) 16%, transparent)"
                    : "var(--bg-hover)",
              color:
                badge.tone === "ok"
                  ? "var(--semantic-ok)"
                  : badge.tone === "warn"
                    ? "var(--semantic-warn)"
                    : "var(--text-muted)",
            }}
          >
            {badge.label}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="w-32 sm:w-40 space-y-1">
            <StackedProgressBar
              total={b.total}
              mastered={b.mastered}
              learning={b.learning}
              forgot={b.forgot}
              height={5}
            />
            <div className="flex items-center justify-between font-mono-num text-[10px] text-[var(--text-muted)]">
              <span>
                {b.practiced}/{b.total}
              </span>
              <span>{pct}%</span>
            </div>
          </div>

          <div className="hidden lg:flex items-center gap-2 font-mono-num text-[11px] text-[var(--text-muted)] w-44 justify-end">
            <span style={{ color: "var(--semantic-ok)" }}>掌 {b.mastered}</span>
            <span style={{ color: "var(--semantic-warn)" }}>学 {b.learning}</span>
            <span style={{ color: b.forgot > 0 ? "var(--semantic-err)" : undefined }}>弱 {b.forgot}</span>
            <span>剩 {b.unstarted}</span>
          </div>

          <div className="flex items-center gap-1.5">
            {b.unstarted > 0 && (
              <button
                type="button"
                disabled={launchingKey === `${keyPrefix}-un:${b.name}`}
                onClick={() =>
                  launchFilteredSeries({
                    key: `${keyPrefix}-un:${b.name}`,
                    title: `${b.name} · 未刷题`,
                    ...(mode === "sourceName" ? { sourceName: b.name } : { typeLabel: b.name }),
                    mastery: "not_started",
                  })
                }
                className="qd-btn-primary h-7 px-2.5 text-[11px]"
              >
                <Play className="w-3 h-3" /> 刷未做 ({b.unstarted})
              </button>
            )}
            {b.forgot > 0 && (
              <button
                type="button"
                disabled={launchingKey === `${keyPrefix}-wk:${b.name}`}
                onClick={() =>
                  launchFilteredSeries({
                    key: `${keyPrefix}-wk:${b.name}`,
                    title: `${b.name} · 薄弱题`,
                    ...(mode === "sourceName" ? { sourceName: b.name } : { typeLabel: b.name }),
                    mastery: "forgot",
                  })
                }
                className="qd-btn-ghost h-7 px-2 text-[11px]"
              >
                薄弱 ({b.forgot})
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                jumpToBrowse(mode === "sourceName" ? { sourceName: b.name } : { typeLabel: b.name })
              }
              className="qd-btn-ghost h-7 px-2 text-[11px]"
            >
              列表
            </button>
          </div>
        </div>
      </div>
    );
  };

  const summary = progressData?.summary;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-7 py-6 space-y-4">
      {/* Top Track Tabs & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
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

          {(selectedTrack === "en" || selectedTrack === "math") && (
            <Segmented
              size="small"
              value={examScope}
              onChange={(v) => {
                setExamScope(v as "primary" | "all");
                setPage(1);
              }}
              options={
                selectedTrack === "en"
                  ? [
                      { label: "仅英语一", value: "primary" },
                      { label: "含英语二", value: "all" },
                    ]
                  : [
                      { label: "仅数一大纲", value: "primary" },
                      { label: "含数三经济类", value: "all" },
                    ]
              }
              className="ml-1"
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-subtle)]">
            <button
              type="button"
              onClick={() => setViewMode("browse")}
              className={`h-7 px-2.5 rounded-md text-xs font-medium border-0 inline-flex items-center gap-1 cursor-pointer transition-colors ${
                viewMode === "browse"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                  : "bg-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <ListFilter className="w-3.5 h-3.5" /> 题目浏览
            </button>
            <button
              type="button"
              onClick={() => setViewMode("progress")}
              className={`h-7 px-2.5 rounded-md text-xs font-medium border-0 inline-flex items-center gap-1 cursor-pointer transition-colors ${
                viewMode === "progress"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                  : "bg-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" /> 刷题进度总览
            </button>
          </div>

          <button
            type="button"
            onClick={() => setCollectionsOpen(true)}
            className="qd-btn-ghost h-8 px-2.5 text-xs"
            title="管理自定义题单、生成分享口令或导入独立副本"
          >
            <FolderHeart className="w-3.5 h-3.5 text-[var(--accent)]" /> 题单与分享
          </button>

          {viewMode === "browse" && (
            <>
              <button
                type="button"
                disabled={allIds.length === 0}
                onClick={() =>
                  onOpenPrint({
                    kind: "worksheet",
                    title: `${currentTrackName} · 专题练习卷`,
                    subtitle: `共 ${Math.min(60, allIds.length)} 题`,
                    track: selectedTrack,
                    questionIds: allIds.slice(0, 60),
                  })
                }
                className="qd-btn-ghost h-8 px-3 text-xs"
              >
                <Printer className="w-3.5 h-3.5" /> 考场风打印
              </button>
              <button
                type="button"
                disabled={allIds.length === 0}
                onClick={() => setBackfillOpen(true)}
                className="qd-btn-ghost h-8 px-3 text-xs"
              >
                <ClipboardCheck className="w-3.5 h-3.5" /> 纸笔录分
              </button>
              {selectedKpId && (
                <button
                  type="button"
                  onClick={() =>
                    onLaunchPractice({
                      mode: "weak",
                      track: selectedTrack,
                      timeBudgetMin: 20,
                      title: `${currentTrackName} · 20 分钟考点限时`,
                      focusKpId: selectedKpId,
                    })
                  }
                  className="qd-btn-ghost h-8 px-3 text-xs"
                >
                  <Clock className="w-3.5 h-3.5" /> 20min 专项
                </button>
              )}
              <button
                type="button"
                disabled={allIds.length === 0}
                onClick={() =>
                  onLaunchPractice({
                    mode: "series",
                    track: selectedTrack,
                    title: `${currentTrackName} · 专题浏览练习 (${allIds.length}题)`,
                    questionIds: allIds,
                  })
                }
                className="qd-btn-primary h-8 px-3.5 text-xs"
              >
                <Play className="w-3.5 h-3.5" /> 按序刷题 ({total})
              </button>
            </>
          )}
        </div>
      </div>

      {/* Track Progress Summary Strip (always visible) */}
      {summary && (
        <div className="qd-card px-4 py-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <span className="text-xs font-semibold text-[var(--text-primary)]">{currentTrackName} 题库覆盖</span>
              <span className="font-mono-num text-xs text-[var(--text-secondary)]">
                已刷 <b className="text-[var(--text-primary)]">{summary.practiced}</b> / {summary.total} 题
                （{summary.coveragePct}%）
              </span>
              <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                · 掌握率 {summary.masteryPct}%
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {(
                [
                  { key: "not_started", label: "未刷", count: summary.unstarted, color: "var(--border-strong)" },
                  { key: "forgot", label: "薄弱", count: summary.forgot, color: "var(--semantic-err)" },
                  { key: "learning", label: "学习中", count: summary.learning, color: "var(--semantic-warn)" },
                  { key: "mastered", label: "已掌握", count: summary.mastered, color: "var(--semantic-ok)" },
                  { key: "due", label: "待复习", count: summary.dueCount, color: "var(--text-primary)" },
                ] as const
              ).map((pill) => {
                const active = viewMode === "browse" && mastery === pill.key;
                return (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => {
                      setViewMode("browse");
                      setMastery(active ? "ALL" : pill.key);
                      setPage(1);
                    }}
                    className={`h-6 px-2 rounded-md border inline-flex items-center gap-1.5 font-mono-num cursor-pointer transition-colors ${
                      active
                        ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                        : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: active ? "var(--accent-fg)" : pill.color }}
                    />
                    <span>{pill.label}</span>
                    <span>{pill.count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <StackedProgressBar
            total={summary.total}
            mastered={summary.mastered}
            learning={summary.learning}
            forgot={summary.forgot}
            height={6}
          />
        </div>
      )}

      {/* VIEW 1: PROGRESS COVERAGE OVERVIEW */}
      {viewMode === "progress" ? (
        <div className="space-y-4">
          {/* Sub-tabs & Filter Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented
              value={progressTab}
              onChange={(v) => setProgressTab(v as ProgressTab)}
              options={[
                { label: `按章节与考点`, value: "chapters" },
                { label: `按真题与套卷 (${progressData?.byPaper.length || 0})`, value: "papers" },
                { label: `按题源与书册 (${progressData?.bySource.length || 0})`, value: "sources" },
                { label: `按题型分布 (${progressData?.byType.length || 0})`, value: "types" },
              ]}
            />

            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={progressSearch}
                onChange={(e) => setProgressSearch(e.target.value)}
                prefix={<Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
                placeholder="筛选章节、试卷或题源..."
                allowClear
                className="!w-48 sm:!w-56"
              />
              <Select
                value={coverageFilter}
                onChange={(v) => setCoverageFilter(v as CoverageFilter)}
                className="w-32"
                options={[
                  { label: "全部进度", value: "all" },
                  { label: "完全未做", value: "untouched" },
                  { label: "进行中", value: "in_progress" },
                  { label: "有薄弱项", value: "has_weak" },
                  { label: "已全部刷完", value: "completed" },
                ]}
              />
            </div>
          </div>

          {loadingProgress ? (
            <div className="qd-card py-20 flex justify-center">
              <Spin />
            </div>
          ) : progressTab === "chapters" ? (
            <div className="qd-card overflow-hidden">
              {filteredProgressTree.length === 0 ? (
                <div className="py-16 text-center text-xs text-[var(--text-muted)]">当前筛选条件下无匹配章节</div>
              ) : (
                <div>{renderProgressTreeRows(filteredProgressTree)}</div>
              )}
            </div>
          ) : progressTab === "papers" ? (
            <div className="space-y-4">
              {groupedPapers.length === 0 ? (
                <div className="qd-card py-16 text-center text-xs text-[var(--text-muted)]">当前筛选条件下无匹配试卷</div>
              ) : (
                groupedPapers.map(([catName, paperList]) => {
                  const donePapers = paperList.filter((p) => p.total > 0 && p.unstarted === 0).length;
                  return (
                    <div key={catName} className="qd-card overflow-hidden">
                      <div className="px-4 py-2.5 bg-[var(--bg-subtle)]/60 border-b border-[var(--border-subtle)] flex items-center justify-between">
                        <span className="text-xs font-semibold text-[var(--text-primary)]">{catName}</span>
                        <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                          已刷完 {donePapers} / {paperList.length} 卷
                        </span>
                      </div>
                      <div className="divide-y divide-[var(--border-subtle)]">
                        {paperList.map((p) => {
                          const pct = p.total > 0 ? Math.round((p.practiced / p.total) * 100) : 0;
                          const badge = statusBadgeMeta(p.total, p.practiced, p.mastered);
                          return (
                            <div
                              key={p.id}
                              className="px-4 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 hover:bg-[var(--bg-chrome)] transition-colors"
                            >
                              <div className="min-w-0 flex-1 flex flex-wrap items-center gap-2">
                                <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                                  {p.title}
                                </span>
                                <span
                                  className="text-[10px] px-1.5 py-0.2 rounded shrink-0"
                                  style={{
                                    backgroundColor:
                                      badge.tone === "ok"
                                        ? "color-mix(in srgb, var(--semantic-ok) 14%, transparent)"
                                        : badge.tone === "warn"
                                          ? "color-mix(in srgb, var(--semantic-warn) 16%, transparent)"
                                          : "var(--bg-hover)",
                                    color:
                                      badge.tone === "ok"
                                        ? "var(--semantic-ok)"
                                        : badge.tone === "warn"
                                          ? "var(--semantic-warn)"
                                          : "var(--text-muted)",
                                  }}
                                >
                                  {badge.label}
                                </span>
                                {p.completedRuns > 0 && (
                                  <span className="font-mono-num text-[10px] px-1.5 py-0.2 rounded bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                                    整卷模考 {p.completedRuns} 次
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-3 shrink-0">
                                <div className="w-32 sm:w-40 space-y-1">
                                  <StackedProgressBar
                                    total={p.total}
                                    mastered={p.mastered}
                                    learning={p.learning}
                                    forgot={p.forgot}
                                    height={5}
                                  />
                                  <div className="flex items-center justify-between font-mono-num text-[10px] text-[var(--text-muted)]">
                                    <span>
                                      {p.practiced}/{p.total}
                                    </span>
                                    <span>{pct}%</span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5">
                                  {p.unstartedIds.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onLaunchPractice({
                                          mode: "series",
                                          track: selectedTrack,
                                          title: `${p.title} · 剩余未做 (${p.unstartedIds.length}题)`,
                                          questionIds: p.unstartedIds,
                                        })
                                      }
                                      className="qd-btn-primary h-7 px-2.5 text-[11px]"
                                    >
                                      <Play className="w-3 h-3" /> 刷剩余 ({p.unstartedIds.length})
                                    </button>
                                  )}
                                  {p.weakIds.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onLaunchPractice({
                                          mode: "series",
                                          track: selectedTrack,
                                          title: `${p.title} · 薄弱错题 (${p.weakIds.length}题)`,
                                          questionIds: p.weakIds,
                                        })
                                      }
                                      className="qd-btn-ghost h-7 px-2 text-[11px]"
                                    >
                                      薄弱 ({p.weakIds.length})
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onLaunchPractice({
                                        mode: "series",
                                        track: selectedTrack,
                                        title: p.title,
                                        questionIds: p.questionIds,
                                      })
                                    }
                                    className="qd-btn-ghost h-7 px-2 text-[11px]"
                                  >
                                    整卷
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : progressTab === "sources" ? (
            <div className="qd-card overflow-hidden">
              {filteredSources.length === 0 ? (
                <div className="py-16 text-center text-xs text-[var(--text-muted)]">当前筛选条件下无匹配题源</div>
              ) : (
                <>
                  <div className="divide-y divide-[var(--border-subtle)]">
                    {filteredSources.slice(0, sourceLimit).map((b) => renderBucketRow(b, "sourceName"))}
                  </div>
                  {filteredSources.length > sourceLimit && (
                    <div className="py-3 text-center border-t border-[var(--border-subtle)]">
                      <button
                        type="button"
                        onClick={() => setSourceLimit((n) => n + 80)}
                        className="qd-btn-ghost h-7 px-3 text-xs"
                      >
                        显示更多（还有 {filteredSources.length - sourceLimit} 个题源）
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="qd-card overflow-hidden">
              {filteredTypes.length === 0 ? (
                <div className="py-16 text-center text-xs text-[var(--text-muted)]">当前筛选条件下无匹配题型</div>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {filteredTypes.map((b) => renderBucketRow(b, "typeLabel"))}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* VIEW 2: QUESTION BROWSE (Knowledge Tree + Filtered Question List) */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Tree */}
          <aside className="lg:col-span-3 qd-card p-3 space-y-2 lg:sticky lg:top-4 max-h-[74vh] overflow-y-auto">
            <div className="flex items-center justify-between px-1.5 pb-1 border-b border-[var(--border-subtle)]">
              <span className="text-xs font-semibold text-[var(--text-primary)]">知识目录</span>
              {selectedKpId && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedKpId("");
                    setPage(1);
                  }}
                  className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] bg-transparent border-0 cursor-pointer"
                >
                  全部
                </button>
              )}
            </div>
            <div className="space-y-0.5">{renderTreeNodes(tree)}</div>
          </aside>

          {/* Right Filter + List */}
          <div className="lg:col-span-9 space-y-3">
            {/* Filter Toolbar */}
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                prefix={<Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
                placeholder="搜索题干、考点、年份..."
                allowClear
                className="!w-52 sm:!w-64"
              />
              <Select
                size="middle"
                value={mastery}
                onChange={(v) => {
                  setMastery(v);
                  setPage(1);
                }}
                className="w-28"
                options={[
                  { label: "全部状态", value: "ALL" },
                  { label: "未刷", value: "not_started" },
                  { label: "薄弱/错题", value: "forgot" },
                  { label: "学习中", value: "learning" },
                  { label: "已掌握", value: "mastered" },
                  { label: "待复习", value: "due" },
                ]}
              />
              <Select
                size="middle"
                value={kind}
                onChange={(v) => {
                  setKind(v);
                  setPage(1);
                }}
                className="w-28"
                options={[
                  { label: "全部题型", value: "ALL" },
                  { label: "单选", value: "choice" },
                  { label: "多选", value: "multi" },
                  { label: "填空", value: "fill" },
                  { label: "解答/综合", value: "subjective" },
                ]}
              />
              {sources.length > 1 && (
                <Select
                  size="middle"
                  value={source}
                  onChange={(v) => {
                    setSource(v);
                    setPage(1);
                  }}
                  className="w-32"
                  options={[
                    { label: "全部来源", value: "ALL" },
                    ...sources.map((s) => ({ label: s, value: s })),
                  ]}
                />
              )}
              <button
                type="button"
                onClick={() => {
                  setBookmarkedOnly((v) => !v);
                  setPage(1);
                }}
                className={`h-8 px-2.5 rounded-lg text-xs border inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  bookmarkedOnly
                    ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                    : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                }`}
              >
                <Bookmark className="w-3.5 h-3.5" /> 收藏
              </button>
            </div>

            {/* Active deep-link filter chips (from Progress Overview) */}
            {(sourceNameFilter || typeLabelFilter) && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {sourceNameFilter && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)]">
                    题源：{sourceNameFilter}
                    <button
                      type="button"
                      onClick={() => {
                        setSourceNameFilter("");
                        setPage(1);
                      }}
                      className="bg-transparent border-0 p-0 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer inline-flex"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                )}
                {typeLabelFilter && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)]">
                    细分题型：{typeLabelFilter}
                    <button
                      type="button"
                      onClick={() => {
                        setTypeLabelFilter("");
                        setPage(1);
                      }}
                      className="bg-transparent border-0 p-0 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer inline-flex"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                )}
              </div>
            )}

            {/* Question List */}
            <div className="qd-card overflow-hidden">
              {loading ? (
                <div className="py-16 flex justify-center">
                  <Spin />
                </div>
              ) : items.length === 0 ? (
                <div className="py-16 text-center text-xs text-[var(--text-muted)]">当前筛选条件下暂无题目</div>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {items.map((item, idxInPage) => {
                    const mKey = item.state?.mastery || "not_started";
                    const mMeta = MASTERY_DOT[mKey] || MASTERY_DOT.not_started;
                    const globalIdx = (page - 1) * 25 + idxInPage;

                    return (
                      <div
                        key={item.id}
                        className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-[var(--bg-chrome)] transition-colors"
                      >
                        <div
                          className="min-w-0 flex-1 space-y-1 cursor-pointer"
                          onClick={() =>
                            onLaunchPractice({
                              mode: "series",
                              track: selectedTrack,
                              title: `${currentTrackName} · 专题练习`,
                              questionIds: allIds,
                              startIndex: globalIdx,
                            })
                          }
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: mMeta.color }}
                              title={mMeta.label}
                            />
                            <span className="text-xs font-medium text-[var(--text-primary)] line-clamp-1">
                              {item.stemPreview || item.id}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)] pl-3.5">
                            <span>{item.typeLabel}</span>
                            <span>·</span>
                            <span>{item.kpName}</span>
                            {item.year && (
                              <>
                                <span>·</span>
                                <span className="font-mono-num">{item.year}</span>
                              </>
                            )}
                            {item.sourceName && (
                              <>
                                <span>·</span>
                                <span className="truncate max-w-[160px]">{item.sourceName}</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <CopyButton
                            getText={async () => {
                              const env = await api.getQuestionDetail(selectedTrack, item.id);
                              return formatQuestionForCopy({
                                q: env.question,
                                trackName: currentTrackName,
                                includePassage: true,
                                includeAnswer: true,
                                includeAnalysis: true,
                                note: env.state?.note || null,
                                handbookMatches: env.handbookMatches,
                                includeHandbook: true,
                              });
                            }}
                            variant="ghost"
                            label="复制"
                            tooltip="复制完整题目、答案解析与关联手册（Markdown / LaTeX）"
                            successMessage="已复制题目与解析"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              onLaunchPractice({
                                mode: "series",
                                track: selectedTrack,
                                title: `${currentTrackName} · 专题练习`,
                                questionIds: allIds,
                                startIndex: globalIdx,
                              })
                            }
                            className="qd-btn-ghost h-7 px-2.5 text-[11px]"
                          >
                            练习
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {total > 25 && (
              <div className="flex justify-end pt-1">
                <Pagination
                  current={page}
                  pageSize={25}
                  total={total}
                  showSizeChanger={false}
                  size="small"
                  onChange={(p) => setPage(p)}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Paper-to-Digital Fast Backfill for current filtered set */}
      {backfillOpen && (
        <Suspense fallback={null}>
          <PaperBackfillModal
            open
            track={selectedTrack}
            title={`${currentTrackName} · 专题纸笔练习`}
            questionIds={allIds.slice(0, 60)}
            onClose={() => setBackfillOpen(false)}
            onSuccess={() => {
              fetchQuestions();
              fetchProgress();
            }}
            onReviewWrong={(wrongIds) =>
              onLaunchPractice({
                mode: "series",
                track: selectedTrack,
                title: `${currentTrackName} · 纸笔错题复盘 (${wrongIds.length}题)`,
                questionIds: wrongIds,
              })
            }
          />
        </Suspense>
      )}
      <CollectionsDrawer
        open={collectionsOpen}
        track={selectedTrack}
        currentFilterIds={allIds}
        currentFilterLabel={`${currentTrackName}${sourceNameFilter ? ` · ${sourceNameFilter}` : ""}${searchQuery ? ` · ${searchQuery}` : ""}`}
        onClose={() => setCollectionsOpen(false)}
        onLaunchPractice={onLaunchPractice}
        onOpenPrint={onOpenPrint}
      />
    </div>
  );
};
