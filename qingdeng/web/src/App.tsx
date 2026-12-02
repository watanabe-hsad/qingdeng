import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { App as AntApp, ConfigProvider, Spin, theme as antTheme } from "antd";
import zhCN from "antd/locale/zh_CN";
import {
  BarChart3,
  BookOpen,
  FileText,
  Languages,
  LayoutDashboard,
  Layers,
  LogOut,
  Moon,
  Settings,
  Sun,
} from "lucide-react";
import { ApiError, api } from "./api/client";
import { AuthGate } from "./components/AuthGate";
import { DashboardPage } from "./pages/DashboardPage";
import type { ThemeMode } from "./pages/SettingsPage";
import type {
  AppRoute,
  BootstrapData,
  PracticeLaunchConfig,
  PrintJobConfig,
  TrackId,
  VocabSummary,
} from "./types";

const PracticeWorkspace = lazy(() =>
  import("./components/PracticeWorkspace").then((m) => ({ default: m.PracticeWorkspace }))
);
const PrintStudio = lazy(() =>
  import("./components/PrintStudio").then((m) => ({ default: m.PrintStudio }))
);
const VocabStudio = lazy(() => import("./components/VocabStudio"));
const AnalyticsPage = lazy(() =>
  import("./pages/AnalyticsPage").then((m) => ({ default: m.AnalyticsPage }))
);
const BankPage = lazy(() =>
  import("./pages/BankPage").then((m) => ({ default: m.BankPage }))
);
const HandbookPage = lazy(() =>
  import("./pages/HandbookPage").then((m) => ({ default: m.HandbookPage }))
);
const PapersPage = lazy(() =>
  import("./pages/PapersPage").then((m) => ({ default: m.PapersPage }))
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage }))
);

const LazyFallback: React.FC<{ fullScreen?: boolean }> = ({ fullScreen }) => (
  <div
    className={`flex items-center justify-center ${
      fullScreen ? "h-screen w-screen bg-[var(--bg-canvas)]" : "py-24"
    }`}
  >
    <Spin />
  </div>
);

const NAV_ITEMS: Array<{ key: AppRoute; label: string; shortLabel: string; icon: React.ReactNode }> = [
  { key: "dashboard", label: "首页", shortLabel: "首页", icon: <LayoutDashboard className="w-4 h-4" /> },
  { key: "bank", label: "题库浏览", shortLabel: "题库", icon: <Layers className="w-4 h-4" /> },
  { key: "papers", label: "套卷题库", shortLabel: "套卷", icon: <FileText className="w-4 h-4" /> },
  { key: "handbook", label: "知识手册", shortLabel: "手册", icon: <BookOpen className="w-4 h-4" /> },
  { key: "analytics", label: "学情与手稿", shortLabel: "学情", icon: <BarChart3 className="w-4 h-4" /> },
  { key: "settings", label: "设置", shortLabel: "设置", icon: <Settings className="w-4 h-4" /> },
];

function readSavedTheme(): ThemeMode {
  try {
    const v = localStorage.getItem("qd2_theme");
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {}
  return "system";
}

function readSavedTrack(): TrackId {
  try {
    const v = localStorage.getItem("qd2_track");
    if (v === "953" || v === "math" || v === "en" || v === "pol" || v === "cs") return v;
  } catch {}
  return "953";
}

export const App: React.FC = () => {
  const [themeMode, setThemeMode] = useState<ThemeMode>(readSavedTheme);
  const [systemDark, setSystemDark] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)").matches : false
  );

  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(false);

  const [route, setRoute] = useState<AppRoute>("dashboard");
  const [selectedTrack, setSelectedTrack] = useState<TrackId>(readSavedTrack);
  const [handbookBookId, setHandbookBookId] = useState<string | null>(null);
  const [activePractice, setActivePractice] = useState<PracticeLaunchConfig | null>(null);
  const [printJob, setPrintJob] = useState<PrintJobConfig | null>(null);
  const [vocabModal, setVocabModal] = useState<{ open: boolean; tab: "review" | "list" }>({
    open: false,
    tab: "review",
  });

  const handleOpenVocab = useCallback((tab: "review" | "list" = "review") => {
    setVocabModal({ open: true, tab });
  }, []);

  const handleVocabSummaryChange = useCallback((next: VocabSummary) => {
    setBootstrap((prev) =>
      prev ? { ...prev, overview: { ...prev.overview, vocab: next } } : prev
    );
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);

  const isDark = themeMode === "dark" || (themeMode === "system" && systemDark);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
    try {
      localStorage.setItem("qd2_theme", themeMode);
    } catch {}
  }, [isDark, themeMode]);

  const handleSelectTrack = useCallback((t: TrackId) => {
    setSelectedTrack(t);
    try {
      localStorage.setItem("qd2_track", t);
    } catch {}
  }, []);

  const loadBootstrap = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await api.bootstrap();
      setBootstrap(data);
      setNeedsAuth(false);
      // Keep primary target exam tracks upfront and auto-select the first populated track
      setSelectedTrack((prev) => {
        let next: TrackId = !data.preferences.show408Track && prev === "cs" ? "953" : prev;
        if ((data.counts[next] ?? 0) === 0) {
          const candidates: TrackId[] = data.preferences.show408Track
            ? ["953", "math", "en", "pol", "cs"]
            : ["953", "math", "en", "pol"];
          const firstNonEmpty = candidates.find((t) => (data.counts[t] ?? 0) > 0);
          if (firstNonEmpty) next = firstNonEmpty;
        }
        return next;
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setNeedsAuth(true);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBootstrap(false);
  }, [loadBootstrap]);

  const handleNavigate = useCallback(
    (nextRoute: AppRoute, track?: TrackId, targetBookId?: string) => {
      if (track) handleSelectTrack(track);
      if (targetBookId) setHandbookBookId(targetBookId);
      setActivePractice(null);
      setRoute(nextRoute);
    },
    [handleSelectTrack]
  );

  const handleLaunchPractice = useCallback(
    (cfg: PracticeLaunchConfig) => {
      handleSelectTrack(cfg.track);
      setActivePractice(cfg);
    },
    [handleSelectTrack]
  );

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {}
    setActivePractice(null);
    setPrintJob(null);
    setVocabModal({ open: false, tab: "review" });
    setRoute("dashboard");
    if (bootstrap?.requireAuth) {
      setBootstrap(null);
      setNeedsAuth(true);
    } else {
      loadBootstrap(false);
    }
  }, [bootstrap?.requireAuth, loadBootstrap]);

  const visibleTracks = useMemo(() => {
    if (!bootstrap) return [];
    return bootstrap.tracks.filter((t) => (bootstrap.preferences.show408Track ? true : t.primary));
  }, [bootstrap]);

  const antThemeConfig = useMemo(
    () => ({
      algorithm: isDark ? antTheme.darkAlgorithm : antTheme.defaultAlgorithm,
      token: {
        colorPrimary: isDark ? "#fafafa" : "#18181b",
        colorTextLightSolid: isDark ? "#09090b" : "#ffffff",
        borderRadius: 8,
        fontFamily:
          '"Inter", -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif',
        colorBgContainer: isDark ? "#111114" : "#ffffff",
        colorBgElevated: isDark ? "#18181b" : "#ffffff",
        colorBorder: isDark ? "#27272a" : "#e4e4e7",
        colorBorderSecondary: isDark ? "#27272a" : "#e4e4e7",
      },
    }),
    [isDark]
  );

  return (
    <ConfigProvider locale={zhCN} theme={antThemeConfig}>
      <AntApp>
        {needsAuth ? (
          <AuthGate onSuccess={() => loadBootstrap(false)} />
        ) : loading || !bootstrap ? (
          <div className="h-screen flex items-center justify-center bg-[var(--bg-canvas)]">
            <Spin />
          </div>
        ) : activePractice ? (
          <div className="h-screen w-screen overflow-hidden">
            <Suspense fallback={<LazyFallback fullScreen />}>
              <PracticeWorkspace
                launch={activePractice}
                tracks={bootstrap.tracks}
                onExit={() => {
                  setActivePractice(null);
                  loadBootstrap(true);
                }}
                onOpenPrint={(job) => setPrintJob(job)}
                onOpenVocab={handleOpenVocab}
                onProgressMutated={() => loadBootstrap(true)}
              />
            </Suspense>
          </div>
        ) : (
          <div className="flex h-screen bg-[var(--bg-canvas)] overflow-hidden">
            {/* Minimal Swiss Monochrome Sidebar (Desktop / iPad Landscape) */}
            <aside className="hidden lg:flex w-[224px] bg-[var(--bg-chrome)] border-r border-[var(--border-subtle)] flex-col shrink-0">
              {/* Wordmark */}
              <div className="h-14 px-5 flex items-center justify-between border-b border-[var(--border-subtle)]">
                <div className="flex items-center gap-2.5">
                  <div className="w-6 h-6 rounded-md bg-[var(--accent)] text-[var(--accent-fg)] flex items-center justify-center text-xs font-bold">
                    青
                  </div>
                  <span className="text-sm font-semibold tracking-tight text-[var(--text-primary)]">青灯</span>
                </div>
                <button
                  type="button"
                  onClick={() => setThemeMode(isDark ? "light" : "dark")}
                  className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] bg-transparent border-0 cursor-pointer"
                  title={isDark ? "切换浅色" : "切换深色"}
                >
                  {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                </button>
              </div>

              {/* Primary Navigation */}
              <nav className="p-3 space-y-0.5 flex-1 overflow-y-auto">
                {NAV_ITEMS.map((item) => {
                  const active = route === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setRoute(item.key)}
                      className={`w-full h-9 px-3 rounded-lg text-[13px] flex items-center gap-2.5 border-0 cursor-pointer transition-colors ${
                        active
                          ? "bg-[var(--bg-hover)] text-[var(--text-primary)] font-semibold"
                          : "bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span className={active ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"}>
                        {item.icon}
                      </span>
                      <span>{item.label}</span>
                    </button>
                  );
                })}

                {/* Subject Quick Switch */}
                <div className="pt-5 mt-4 border-t border-[var(--border-subtle)]">
                  <div className="px-3 mb-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    目标科目
                  </div>
                  <div className="space-y-0.5">
                    {visibleTracks.map((t) => {
                      const active = selectedTrack === t.id && route !== "handbook";
                      const due = bootstrap.overview.trackStats[t.id]?.dueCount || 0;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => handleSelectTrack(t.id)}
                          className={`w-full h-8 px-3 rounded-lg text-xs flex items-center justify-between border-0 cursor-pointer transition-colors ${
                            active
                              ? "bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium"
                              : "bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                          }`}
                        >
                          <span className="truncate">{t.name}</span>
                          {due > 0 && (
                            <span className="font-mono-num text-[10px] text-[var(--text-muted)]">{due}</span>
                          )}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => handleNavigate("handbook", selectedTrack, "pol")}
                      className={`w-full h-8 px-3 rounded-lg text-xs flex items-center justify-between border-0 cursor-pointer transition-colors ${
                        route === "handbook" && handbookBookId === "pol"
                          ? "bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium"
                          : "bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                      }`}
                    >
                      <span>政治</span>
                      <span className="text-[10px] text-[var(--text-muted)]">手册</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleOpenVocab((bootstrap.overview.vocab?.dueCount || 0) > 0 ? "review" : "list")
                      }
                      className="w-full h-8 px-3 rounded-lg text-xs flex items-center justify-between border-0 cursor-pointer transition-colors bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                    >
                      <span className="inline-flex items-center gap-1.5 truncate">
                        <Languages className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                        <span>英语生词本</span>
                      </span>
                      {(bootstrap.overview.vocab?.dueCount || 0) > 0 ? (
                        <span
                          className="font-mono-num text-[10px] font-medium"
                          style={{ color: "var(--semantic-warn)" }}
                        >
                          {bootstrap.overview.vocab?.dueCount}
                        </span>
                      ) : (bootstrap.overview.vocab?.total || 0) > 0 ? (
                        <span className="font-mono-num text-[10px] text-[var(--text-muted)]">
                          {bootstrap.overview.vocab?.total}
                        </span>
                      ) : null}
                    </button>
                  </div>
                </div>
              </nav>

              {/* Quiet Account Footer */}
              <div className="p-3 border-t border-[var(--border-subtle)] space-y-2">
                <div className="px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-5 h-5 rounded-full bg-[var(--bg-hover)] text-[var(--text-primary)] flex items-center justify-center text-[10px] font-semibold shrink-0">
                      {bootstrap.user.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="truncate text-[var(--text-secondary)] font-medium">{bootstrap.user.name}</span>
                  </div>
                  {bootstrap.requireAuth && (
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] bg-transparent border-0 cursor-pointer shrink-0"
                      title="退出登录"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </aside>

            {/* Main Viewport */}
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
              {/* Mobile / iPad Portrait Header */}
              <header className="lg:hidden h-12 px-4 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <div className="w-6 h-6 rounded-md bg-[var(--accent)] text-[var(--accent-fg)] flex items-center justify-center text-xs font-bold">
                    青
                  </div>
                  <span className="text-sm font-semibold text-[var(--text-primary)]">青灯</span>
                  <span className="text-[11px] text-[var(--text-muted)] pl-1 border-l border-[var(--border-subtle)]">
                    {bootstrap.user.name}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      handleOpenVocab((bootstrap.overview.vocab?.dueCount || 0) > 0 ? "review" : "list")
                    }
                    className="h-7 px-2 rounded-md text-[11px] inline-flex items-center gap-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] bg-transparent border-0 cursor-pointer"
                    title="英语生词本"
                  >
                    <Languages className="w-3.5 h-3.5" />
                    <span>生词</span>
                    {(bootstrap.overview.vocab?.dueCount || 0) > 0 && (
                      <span
                        className="font-mono-num text-[10px] font-semibold"
                        style={{ color: "var(--semantic-warn)" }}
                      >
                        {bootstrap.overview.vocab?.dueCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setThemeMode(isDark ? "light" : "dark")}
                    className="p-1.5 rounded-md text-[var(--text-secondary)] bg-transparent border-0 cursor-pointer"
                    title={isDark ? "切换浅色" : "切换深色"}
                  >
                    {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                  </button>
                  {bootstrap.requireAuth && (
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="p-1.5 rounded-md text-[var(--text-secondary)] bg-transparent border-0 cursor-pointer"
                      title="退出登录"
                    >
                      <LogOut className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </header>

              {/* Scrollable Main Content */}
              <main className="flex-1 overflow-y-auto pb-20 lg:pb-6">
                {route === "dashboard" && (
                  <DashboardPage
                    bootstrap={bootstrap}
                    selectedTrack={selectedTrack}
                    onSelectTrack={handleSelectTrack}
                    onLaunchPractice={handleLaunchPractice}
                    onNavigate={handleNavigate}
                    onOpenPrint={(job) => setPrintJob(job)}
                    onOpenVocab={handleOpenVocab}
                    onRefresh={() => loadBootstrap(true)}
                  />
                )}
                {route !== "dashboard" && (
                  <Suspense fallback={<LazyFallback />}>
                    {route === "bank" && (
                      <BankPage
                        tracks={bootstrap.tracks}
                        selectedTrack={selectedTrack}
                        show408Track={bootstrap.preferences.show408Track}
                        onSelectTrack={handleSelectTrack}
                        onLaunchPractice={handleLaunchPractice}
                        onOpenPrint={(job) => setPrintJob(job)}
                      />
                    )}
                    {route === "papers" && (
                      <PapersPage
                        tracks={bootstrap.tracks}
                        selectedTrack={selectedTrack}
                        show408Track={bootstrap.preferences.show408Track}
                        onSelectTrack={handleSelectTrack}
                        onLaunchPractice={handleLaunchPractice}
                        onOpenPrint={(job) => setPrintJob(job)}
                      />
                    )}
                    {route === "handbook" && (
                      <HandbookPage
                        initialBookId={handbookBookId}
                        onLaunchPractice={handleLaunchPractice}
                        onOpenPrint={(job) => setPrintJob(job)}
                      />
                    )}
                    {route === "analytics" && (
                      <AnalyticsPage
                        tracks={bootstrap.tracks}
                        selectedTrack={selectedTrack}
                        show408Track={bootstrap.preferences.show408Track}
                        onSelectTrack={handleSelectTrack}
                        onLaunchPractice={handleLaunchPractice}
                      />
                    )}
                    {route === "settings" && (
                      <SettingsPage
                        user={bootstrap.user}
                        show408Track={bootstrap.preferences.show408Track}
                        requireAuth={bootstrap.requireAuth}
                        themeMode={themeMode}
                        onChangeTheme={setThemeMode}
                        onLogout={handleLogout}
                        onSettingsUpdated={() => loadBootstrap(true)}
                      />
                    )}
                  </Suspense>
                )}
              </main>

              {/* Mobile / iPad Portrait Bottom Bar */}
              <nav className="lg:hidden fixed bottom-0 left-0 right-0 bg-[var(--bg-surface)]/95 backdrop-blur border-t border-[var(--border-subtle)] flex items-center justify-around px-1 pt-1.5 safe-bottom z-30">
                {NAV_ITEMS.map((item) => {
                  const active = route === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setRoute(item.key)}
                      className={`flex flex-col items-center gap-0.5 py-1 px-2.5 rounded-md border-0 bg-transparent cursor-pointer ${
                        active ? "text-[var(--text-primary)] font-semibold" : "text-[var(--text-muted)]"
                      }`}
                    >
                      {item.icon}
                      <span className="text-[10px]">{item.shortLabel}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
          </div>
        )}

        {/* Global Publication-Grade A4 Print / PDF Studio */}
        {printJob && (
          <Suspense fallback={null}>
            <PrintStudio job={printJob} onClose={() => setPrintJob(null)} />
          </Suspense>
        )}

        {/* English FSRS-5 Vocabulary Studio */}
        {vocabModal.open && (
          <Suspense fallback={null}>
            <VocabStudio
              open={vocabModal.open}
              initialTab={vocabModal.tab}
              onClose={() => setVocabModal((s) => ({ ...s, open: false }))}
              onSummaryChange={handleVocabSummaryChange}
            />
          </Suspense>
        )}
      </AntApp>
    </ConfigProvider>
  );
};

export default App;
