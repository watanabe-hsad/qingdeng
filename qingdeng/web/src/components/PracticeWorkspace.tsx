import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Drawer, Dropdown, Spin, Tooltip, message } from "antd";
import type { MenuProps } from "antd";
import {
  Bookmark,
  BookMarked,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  EyeOff,
  Highlighter,
  Languages,
  PenTool,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { CopyButton } from "./CopyButton";
import { EnglishLookupProvider } from "./EnglishLookupProvider";
import { EnglishPassage } from "./EnglishPassage";
import {
  copyText,
  formatHandbookMatchesForCopy,
  formatPassageForCopy,
  formatQuestionForCopy,
} from "../utils/copyExport";
import type {
  ErrorType,
  HandbookBook,
  InkStroke,
  MasteryLabel,
  PracticeLaunchConfig,
  PrintJobConfig,
  QuestionEnvelope,
  RecommendedItem,
  TrackMeta,
} from "../types";
import { RichContent } from "./RichContent";
import { StemInkOverlay } from "./StemInkOverlay";
import type { StylusCanvasHandle } from "./StylusCanvas";
import { PracticeModals } from "./practice/PracticeModals";
import { PracticeTopBar } from "./practice/PracticeTopBar";
import { QuestionAnswerSection } from "./practice/QuestionAnswerSection";
import { SprintSummaryView } from "./practice/SprintSummaryView";
import { HandbookQuickDrawer } from "./practice/HandbookQuickDrawer";
import { AiTutorPane } from "./practice/AiTutorPane";
import { QualityReportModal } from "./practice/QualityReportModal";
import { type SubmissionRecord, formatInterval } from "./practice/types";

const StylusCanvas = lazy(() =>
  import("./StylusCanvas").then((m) => ({ default: m.StylusCanvas }))
);

interface PracticeWorkspaceProps {
  launch: PracticeLaunchConfig;
  tracks: TrackMeta[];
  aiConfigured?: boolean;
  onExit: () => void;
  onOpenPrint: (job: PrintJobConfig) => void;
  onOpenVocab?: (tab?: "review" | "list") => void;
  onOpenSettings?: () => void;
  onProgressMutated?: () => void;
}

export const PracticeWorkspace: React.FC<PracticeWorkspaceProps> = ({
  launch,
  tracks,
  aiConfigured = false,
  onExit,
  onOpenPrint,
  onOpenVocab,
  onOpenSettings,
  onProgressMutated,
}) => {
  const track = launch.track;
  const activePaper = launch.paper || null;
  const isPaper = launch.mode === "paper" && Boolean(activePaper);
  const [sprintBudgetMin, setSprintBudgetMin] = useState<number>(launch.timeBudgetMin || 0);
  const isTimeBoxed = !isPaper && sprintBudgetMin > 0;
  const isAdaptiveFlow =
    launch.mode === "daily" || launch.mode === "weak" || launch.mode === "interleave" || launch.mode === "random";
  const trackMeta = useMemo(() => tracks.find((t) => t.id === track) || null, [tracks, track]);

  // Queue & item cache
  const [queue, setQueue] = useState<string[]>([]);
  const [metaById, setMetaById] = useState<Record<string, RecommendedItem>>({});
  const [detailMap, setDetailMap] = useState<Record<string, QuestionEnvelope>>({});
  const [index, setIndex] = useState(0);
  const [loadingQueue, setLoadingQueue] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [sprintFinished, setSprintFinished] = useState(false);
  const [addingSprint, setAddingSprint] = useState(false);
  const [archivedDraftCount, setArchivedDraftCount] = useState(0);
  const lastSnapshotByQidRef = useRef<Record<string, number>>({});

  // Per-question user input & submissions
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submissions, setSubmissions] = useState<Record<string, SubmissionRecord>>({});
  const [peekingMap, setPeekingMap] = useState<Record<string, boolean>>({});
  const [flaggedIds, setFlaggedIds] = useState<Set<string>>(new Set());
  const [draftHydrated, setDraftHydrated] = useState(false);
  const draftSaveTimerRef = useRef<number | null>(null);
  const draftSnapshotRef = useRef<{
    answers: Record<string, string>;
    index: number;
    elapsedSec: number;
    flaggedIds: Set<string>;
  }>({ answers: {}, index: 0, elapsedSec: 0, flaggedIds: new Set() });
  const [hintsMap, setHintsMap] = useState<Record<string, string>>({});
  const [usedHintMap, setUsedHintMap] = useState<Record<string, boolean>>({});
  const [submittingSingle, setSubmittingSingle] = useState(false);
  const [calibrating, setCalibrating] = useState(false);

  // Personal note
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);

  // English bilingual translation & universal click-to-lookup toggles
  const [showZh, setShowZh] = useState(false);
  const [englishLookupEnabled, setEnglishLookupEnabled] = useState(true);

  // Anti-spoiler blind practice mode, quick handbook drawer & quality report modal
  const [blindMode, setBlindMode] = useState<boolean>(Boolean(launch.blindMode));
  const [handbookDrawerOpen, setHandbookDrawerOpen] = useState(false);
  const [qualityModalOpen, setQualityModalOpen] = useState(false);

  // Side workspace: handwritten scratchpad (Apple Pencil / mouse) or AI tutor
  const [rightPane, setRightPane] = useState<"none" | "stylus" | "ai">(() =>
    typeof window !== "undefined" && window.innerWidth >= 1280 && (track === "math" || track === "953")
      ? "stylus"
      : "none"
  );
  const [stemAnnotateActive, setStemAnnotateActive] = useState(false);
  const [stemStrokes, setStemStrokes] = useState<InkStroke[]>([]);
  const stylusRef = useRef<StylusCanvasHandle | null>(null);

  // Pin-to-handbook modal
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [handbookBooks, setHandbookBooks] = useState<HandbookBook[]>([]);
  const [pinBookId, setPinBookId] = useState<string>("");
  const [pinChapterId, setPinChapterId] = useState<string>("");
  const [pinItemTitle, setPinItemTitle] = useState<string>("");
  const [pinNote, setPinNote] = useState<string>("");
  const [pinning, setPinning] = useState(false);

  // Paper exam mode state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [submittingPaper, setSubmittingPaper] = useState(false);
  const [paperResult, setPaperResult] = useState<{
    sessionId: number;
    correctCount: number;
    gradedCount: number;
    total: number;
  } | null>(null);

  // Timers: only focused answering time is counted. Reading the answer/analysis,
  // a manually paused timer, page loading and a hidden tab all hold the clock.
  const [elapsedSec, setElapsedSec] = useState(0);
  const [timerPaused, setTimerPaused] = useState(false);
  const [tabHidden, setTabHidden] = useState(false);
  const [timerEpoch, setTimerEpoch] = useState(0);
  const countedMsRef = useRef(0);
  const segmentStartRef = useRef<number | null>(null);
  const questionStartRef = useRef<number>(Date.now());
  draftSnapshotRef.current = { answers, index, elapsedSec, flaggedIds };

  const resetTimer = useCallback((toSec: number) => {
    // Detach the running segment first so its cleanup does not add to the reset total.
    segmentStartRef.current = null;
    countedMsRef.current = Math.max(0, toSec) * 1000;
    setElapsedSec(Math.max(0, Math.floor(toSec)));
    setTimerEpoch((e) => e + 1);
  }, []);

  useEffect(() => {
    const sync = () => setTabHidden(document.visibilityState === "hidden");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  // Load initial queue
  useEffect(() => {
    let cancelled = false;
    setLoadingQueue(true);
    setQueue([]);
    setMetaById({});
    setIndex(launch.startIndex || 0);
    setAnswers({});
    setSubmissions({});
    setPeekingMap({});
    setFlaggedIds(new Set());
    setDraftHydrated(false);
    setPaperResult(null);
    setSprintFinished(false);
    setArchivedDraftCount(0);
    resetTimer(0);
    setTimerPaused(false);
    setSprintBudgetMin(launch.timeBudgetMin || 0);
    lastSnapshotByQidRef.current = {};

    const init = async () => {
      try {
        if (launch.questionIds && launch.questionIds.length > 0) {
          if (!cancelled) setQueue(launch.questionIds);
        } else if (launch.paper?.questionIds?.length) {
          if (!cancelled) setQueue(launch.paper.questionIds);
        } else {
          const mode =
            launch.mode === "daily" || launch.mode === "weak" || launch.mode === "interleave" || launch.mode === "random"
              ? launch.mode
              : "daily";
          const res = await api.buildQueue({
            track,
            mode,
            count: launch.timeBudgetMin ? undefined : 16,
            timeBudgetMin: launch.timeBudgetMin || undefined,
            focusKpId: launch.focusKpId,
            examScope: "primary",
            realOnly: launch.realOnly,
            skipHardProof: launch.skipHardProof,
          });
          if (cancelled) return;
          const m: Record<string, RecommendedItem> = {};
          for (const it of res.items) m[it.questionId] = it;
          setMetaById(m);
          setQueue(res.items.map((x) => x.questionId));
        }
      } catch (err) {
        if (!cancelled) message.error(err instanceof Error ? err.message : "加载刷题队列失败");
      } finally {
        if (!cancelled) setLoadingQueue(false);
      }
    };

    init();
    return () => {
      cancelled = true;
    };
  }, [launch]);

  // Restore a paper draft from server first, with a local cache as an offline fallback.
  useEffect(() => {
    if (!isPaper || !activePaper) {
      setDraftHydrated(true);
      return;
    }

    let cancelled = false;
    setDraftHydrated(false);
    const storageKey = `qingdeng.paper-draft:${track}:${activePaper.id}`;

    let localDraft: {
      answers: Record<string, string>;
      flaggedIds: string[];
      currentIndex: number;
      elapsedSec: number;
      answeredCount: number;
      totalCount: number;
      updatedAt: number;
      paperTitle: string;
    } | null = null;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) localDraft = JSON.parse(raw);
    } catch {}

    const applyDraft = (draft: typeof localDraft) => {
      if (!draft || cancelled) return;
      setAnswers(draft.answers || {});
      setFlaggedIds(new Set(Array.isArray(draft.flaggedIds) ? draft.flaggedIds : []));
      resetTimer(Math.max(0, Number(draft.elapsedSec || 0)));
      const total = Array.isArray(activePaper.questionIds) ? activePaper.questionIds.length : 0;
      setIndex(Math.max(0, Math.min(Number(draft.currentIndex || 0), Math.max(0, total - 1))));
    };

    if (localDraft) applyDraft(localDraft);

    api
      .getPaperDraft(track, activePaper.id)
      .then((res) => {
        if (cancelled) return;
        const server = res.draft
          ? {
              answers: res.draft.answers,
              flaggedIds: res.draft.flaggedIds,
              currentIndex: res.draft.currentIndex,
              elapsedSec: res.draft.elapsedSec,
              answeredCount: res.draft.answeredCount,
              totalCount: res.draft.totalCount,
              updatedAt: res.draft.updatedAt,
              paperTitle: res.draft.paperTitle,
            }
          : null;
        if (!server || (localDraft && localDraft.updatedAt > server.updatedAt)) {
          if (localDraft) applyDraft(localDraft);
        } else if (server) {
          applyDraft(server);
        }
      })
      .catch(() => {
        // Local draft remains usable without server connectivity.
      })
      .finally(() => {
        if (!cancelled) setDraftHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, [isPaper, activePaper?.id, track]);

  // Persist paper state locally and, when reachable, to the server. The timer is
  // intentionally not tied to every elapsed-second tick; it remains durable while
  // switching tabs or losing network connectivity.
  useEffect(() => {
    if (!isPaper || !activePaper || !draftHydrated || paperResult) return;
    const storageKey = `qingdeng.paper-draft:${track}:${activePaper.id}`;
    const save = () => {
      const snap = draftSnapshotRef.current;
      const answeredCount = Object.values(snap.answers).filter((v) => v && v.trim() !== "").length;
      const payload = {
        track,
        paperId: activePaper.id,
        paperTitle: activePaper.title,
        answers: snap.answers,
        flaggedIds: [...snap.flaggedIds],
        currentIndex: snap.index,
        elapsedSec: snap.elapsedSec,
        answeredCount,
        totalCount: activePaper.questionIds?.length || queue.length,
      };
      const localRecord = { ...payload, updatedAt: Date.now() };
      try { window.localStorage.setItem(storageKey, JSON.stringify(localRecord)); } catch {}
      api.savePaperDraft(payload).catch(() => {});
    };

    if (draftSaveTimerRef.current) window.clearTimeout(draftSaveTimerRef.current);
    draftSaveTimerRef.current = window.setTimeout(save, 700);

    return () => {
      if (draftSaveTimerRef.current) {
        window.clearTimeout(draftSaveTimerRef.current);
        draftSaveTimerRef.current = null;
      }
    };
  }, [isPaper, activePaper?.id, track, draftHydrated, paperResult, answers, index, flaggedIds, queue.length]);

  useEffect(() => {
    if (!isPaper || !activePaper || !draftHydrated || paperResult) return;
    const iv = window.setInterval(() => {
      const snap = draftSnapshotRef.current;
      const storageKey = `qingdeng.paper-draft:${track}:${activePaper.id}`;
      const answeredCount = Object.values(snap.answers).filter((v) => v && v.trim() !== "").length;
      const payload = {
        track,
        paperId: activePaper.id,
        paperTitle: activePaper.title,
        answers: snap.answers,
        flaggedIds: [...snap.flaggedIds],
        currentIndex: snap.index,
        elapsedSec: snap.elapsedSec,
        answeredCount,
        totalCount: activePaper.questionIds?.length || queue.length,
      };
      const localRecord = { ...payload, updatedAt: Date.now() };
      try { window.localStorage.setItem(storageKey, JSON.stringify(localRecord)); } catch {}
      api.savePaperDraft(payload).catch(() => {});
    }, 10_000);
    return () => window.clearInterval(iv);
  }, [isPaper, activePaper?.id, track, draftHydrated, paperResult, queue.length]);

  const currentQid = queue[index] || null;
  const currentEnv = currentQid ? detailMap[currentQid] : null;
  const q = currentEnv?.question || null;
  const recMeta = currentQid ? metaById[currentQid] : undefined;

  // Fetch current question detail + prefetch next
  useEffect(() => {
    if (!currentQid) return;
    questionStartRef.current = Date.now();
    setStemAnnotateActive(false);
    setNoteOpen(false);

    let cancelled = false;
    if (!detailMap[currentQid]) {
      setLoadingDetail(true);
      api
        .getQuestionDetail(track, currentQid)
        .then((env) => {
          if (cancelled) return;
          setDetailMap((prev) => ({ ...prev, [currentQid]: env }));
          setNoteDraft(env.state?.note || "");
          if (env.question.hint) {
            setHintsMap((prev) => ({ ...prev, [currentQid]: env.question.hint! }));
          }
        })
        .catch((err) => {
          if (!cancelled) message.error(err instanceof Error ? err.message : "加载题目详情失败");
        })
        .finally(() => {
          if (!cancelled) setLoadingDetail(false);
        });
    } else {
      setNoteDraft(detailMap[currentQid].state?.note || "");
    }

    // Prefetch next question quietly
    const nextQid = queue[index + 1];
    if (nextQid && !detailMap[nextQid]) {
      api
        .getQuestionDetail(track, nextQid)
        .then((env) => {
          setDetailMap((prev) => (prev[nextQid] ? prev : { ...prev, [nextQid]: env }));
        })
        .catch(() => {});
    }

    // Auto-extend adaptive queue only when NOT in a bounded time-boxed sprint
    if (isAdaptiveFlow && !isTimeBoxed && queue.length > 0 && index >= queue.length - 3) {
      const mode =
        launch.mode === "daily" || launch.mode === "weak" || launch.mode === "interleave" || launch.mode === "random"
          ? launch.mode
          : "daily";
      api
        .buildQueue({
          track,
          mode,
          count: 10,
          excludeIds: queue,
          focusKpId: launch.focusKpId,
          examScope: "primary",
          realOnly: launch.realOnly,
          skipHardProof: launch.skipHardProof,
        })
        .then((res) => {
          if (!res.items.length) return;
          setMetaById((prev) => {
            const next = { ...prev };
            for (const it of res.items) next[it.questionId] = it;
            return next;
          });
          setQueue((prev) => {
            const seen = new Set(prev);
            const extra = res.items.map((x) => x.questionId).filter((id) => !seen.has(id));
            return extra.length ? [...prev, ...extra] : prev;
          });
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [currentQid, index, queue.length, track]);

  const displayStem = q?.stem || "";
  const displayStemIsHtml = Boolean(q?.stemIsHtml);
  const displayOptions = q?.options || null;
  const optionKeys = displayOptions ? Object.keys(displayOptions) : [];
  const optionHint =
    optionKeys.length === 0
      ? ""
      : optionKeys.every((key) => /^[A-Z]$/.test(key))
        ? `${optionKeys[0]}–${optionKeys[optionKeys.length - 1]}`
        : `1–${optionKeys.length}`;
  const displayOptionsAreHtml = Boolean(q?.optionsAreHtml);
  const displayAnswer = q?.answer || null;
  const displayAnswerIsHtml = Boolean(q?.answerIsHtml);
  const displayAnalysis = q?.analysis || null;
  const displayAnalysisIsHtml = Boolean(q?.analysisIsHtml);

  const currentAnswer = currentQid ? answers[currentQid] || "" : "";
  const currentSub = currentQid ? submissions[currentQid] : undefined;
  const isPeeking = Boolean(!isPaper && currentQid && peekingMap[currentQid] && !currentSub?.revealed);
  const isRevealed = Boolean(currentSub?.revealed || paperResult || isPeeking);
  const isShortInlineAnswer = Boolean(
    displayAnswer && !displayAnswer.includes("\n") && displayAnswer.length <= 72
  );

  const timerHolds =
    timerPaused || tabHidden || loadingQueue || loadingDetail || (!isPaper && isRevealed);
  useEffect(() => {
    if (timerHolds || sprintFinished) return;
    segmentStartRef.current = Date.now();
    const iv = window.setInterval(() => {
      if (segmentStartRef.current === null) return;
      setElapsedSec(Math.floor((countedMsRef.current + Date.now() - segmentStartRef.current) / 1000));
    }, 500);
    return () => {
      if (segmentStartRef.current !== null) {
        countedMsRef.current += Date.now() - segmentStartRef.current;
        segmentStartRef.current = null;
      }
      window.clearInterval(iv);
    };
  }, [timerHolds, sprintFinished, timerEpoch]);

  const handleSelectOption = (key: string) => {
    if (!currentQid || !q || (isRevealed && !isPaper)) return;
    if (q.kind === "multi") {
      const cur = (answers[currentQid] || "").split("").filter(Boolean);
      const next = cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key].sort();
      setAnswers((prev) => ({ ...prev, [currentQid]: next.join("") }));
    } else {
      setAnswers((prev) => ({ ...prev, [currentQid]: key }));
    }
  };

  const handleRequestHint = () => {
    if (!currentQid || !q || hintsMap[currentQid] || !q.hint) return;
    setHintsMap((prev) => ({ ...prev, [currentQid]: q.hint! }));
    setUsedHintMap((prev) => ({ ...prev, [currentQid]: true }));
  };

  const handleSubmitSingle = async (selfRating?: MasteryLabel, explicitErrorType?: ErrorType) => {
    if (!currentQid || !q || submittingSingle) return;
    setSubmittingSingle(true);
    const timeSpentMs = Math.max(1000, Date.now() - questionStartRef.current);

    try {
      const res = await api.submitAttempt({
        track,
        questionId: currentQid,
        mode: launch.mode,
        picked: currentAnswer.trim() || null,
        selfRating: selfRating || null,
        errorType: explicitErrorType || "",
        timeSpentMs,
        usedHint: Boolean(usedHintMap[currentQid]),
        excludeFollowupIds: queue,
      });

      let followupTitle: string | null = null;
      // Silently insert targeted sibling follow-up when wrong (only if unbounded or enough sprint time remains)
      const remainingSprintSec = isTimeBoxed ? sprintBudgetMin * 60 - elapsedSec : Infinity;
      if (
        res.followup &&
        isAdaptiveFlow &&
        remainingSprintSec > 180 &&
        !queue.includes(res.followup.questionId)
      ) {
        const fu = res.followup;
        followupTitle = fu.kpName;
        setMetaById((prev) => ({ ...prev, [fu.questionId]: fu }));
        setQueue((prev) => {
          const next = [...prev];
          next.splice(index + 1, 0, fu.questionId);
          return next;
        });
      }

      // Silently archive handwritten scratchpad snapshot for long-term bottleneck review
      if (stylusRef.current?.hasInk()) {
        const qidSnapshot = currentQid;
        stylusRef.current
          .archiveSnapshot({
            stageLabel: isTimeBoxed ? "限时冲刺演草" : "专项演草",
            isCorrect: res.isCorrect,
            errorType: explicitErrorType || "",
          })
          .then((snapId) => {
            if (snapId) {
              lastSnapshotByQidRef.current[qidSnapshot] = snapId;
              setArchivedDraftCount((c) => c + 1);
            }
          })
          .catch(() => {});
      }

      setPeekingMap((prev) => {
        if (!prev[currentQid]) return prev;
        const next = { ...prev };
        delete next[currentQid];
        return next;
      });
      setSubmissions((prev) => ({
        ...prev,
        [currentQid]: {
          picked: currentAnswer.trim() || null,
          selfRating: selfRating || null,
          isCorrect: res.isCorrect,
          expectedAnswer: res.expectedAnswer,
          revealed: true,
          errorType: explicitErrorType || "",
          intervalDays: res.state.intervalDays,
          stability: res.state.stability,
          followupTitle,
        },
      }));

      // Update local state cache
      setDetailMap((prev) => {
        const cur = prev[currentQid];
        if (!cur) return prev;
        return {
          ...prev,
          [currentQid]: {
            ...cur,
            state: {
              ...(cur.state || {
                box: 0,
                mastery: "not_started",
                dueAt: null,
                attemptCount: 0,
                correctCount: 0,
                wrongCount: 0,
                lastCorrect: null,
              }),
              box: res.state.box,
              mastery: res.state.mastery,
              dueAt: res.state.due_at,
              attemptCount: res.state.attempt_count,
              correctCount: res.state.correct_count,
              wrongCount: res.state.wrong_count,
              stability: res.state.stability,
              intervalDays: res.state.intervalDays,
              lastCorrect: res.isCorrect,
            },
          },
        };
      });

      onProgressMutated?.();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "提交作答失败");
    } finally {
      setSubmittingSingle(false);
    }
  };

  const handleCalibrate = async (errorType: ErrorType, masteryOverride?: MasteryLabel) => {
    if (!currentQid || calibrating) return;
    setCalibrating(true);
    try {
      const res = await api.calibrateAttempt({
        track,
        questionId: currentQid,
        errorType,
        masteryOverride,
      });
      setSubmissions((prev) => {
        const cur = prev[currentQid];
        if (!cur) return prev;
        return {
          ...prev,
          [currentQid]: {
            ...cur,
            errorType,
            intervalDays: res.intervalDays,
            stability: res.stability,
          },
        };
      });
      const snapId = lastSnapshotByQidRef.current[currentQid];
      if (snapId && errorType) {
        api.updateInkSnapshot(snapId, { errorType }).catch(() => {});
      }
      message.success(
        errorType === "guessed"
          ? `已记为蒙对，系统将在 ${formatInterval(res.intervalDays)} 再次检验`
          : "已记录错因归类"
      );
      onProgressMutated?.();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "记录失败");
    } finally {
      setCalibrating(false);
    }
  };

  const handleToggleBookmark = async () => {
    if (!currentQid) return;
    try {
      const res = await api.toggleBookmark(track, currentQid);
      setDetailMap((prev) => {
        const cur = prev[currentQid];
        if (!cur) return prev;
        return { ...prev, [currentQid]: { ...cur, bookmarked: res.bookmarked } };
      });
      message.success(res.bookmarked ? "已收藏到重点本" : "已取消收藏");
    } catch {
      message.error("收藏操作失败");
    }
  };

  const handleSaveNote = async () => {
    if (!currentQid) return;
    setSavingNote(true);
    try {
      await api.updateMasteryOrNote({ track, questionId: currentQid, note: noteDraft });
      setDetailMap((prev) => {
        const cur = prev[currentQid];
        if (!cur) return prev;
        return {
          ...prev,
          [currentQid]: {
            ...cur,
            state: cur.state
              ? { ...cur.state, note: noteDraft }
              : {
                  box: 0,
                  mastery: "not_started",
                  dueAt: null,
                  attemptCount: 0,
                  correctCount: 0,
                  wrongCount: 0,
                  lastCorrect: null,
                  note: noteDraft,
                },
          },
        };
      });
      message.success("笔记已保存");
    } catch {
      message.error("笔记保存失败");
    } finally {
      setSavingNote(false);
    }
  };

  const openPinModal = async () => {
    setPinModalOpen(true);
    setPinNote(noteDraft || "");
    if (!handbookBooks.length) {
      try {
        const res = await api.getHandbook();
        setHandbookBooks(res.books || []);
        const defaultBook =
          res.books.find((b) =>
            track === "math"
              ? b.id === "math"
              : track === "en"
              ? b.id === "enw"
              : b.id === "ds" || b.id === "crypto"
          ) || res.books[0];
        if (defaultBook) {
          setPinBookId(defaultBook.id);
          const ch = defaultBook.chapters[0];
          if (ch) {
            setPinChapterId(ch.id);
            setPinItemTitle(ch.items[0]?.t || "");
          }
        }
      } catch {
        message.error("加载背记手册目录失败");
      }
    }
  };

  const handleConfirmPin = async () => {
    if (!currentQid || !pinBookId || !pinChapterId || !pinItemTitle) {
      message.warning("请选择要关联的手册条目");
      return;
    }
    setPinning(true);
    try {
      await api.pinToHandbook({
        bookId: pinBookId,
        chapterId: pinChapterId,
        itemTitle: pinItemTitle,
        track,
        questionId: currentQid,
        note: pinNote.trim() || `${q?.kpName || ""} 易错题`,
      });
      message.success("已钉到背记手册对应条目");
      setPinModalOpen(false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "关联失败");
    } finally {
      setPinning(false);
    }
  };

  const toggleCurrentFlag = () => {
    if (!currentQid) return;
    setFlaggedIds((prev) => {
      const next = new Set(prev);
      if (next.has(currentQid)) next.delete(currentQid);
      else next.add(currentQid);
      return next;
    });
  };

  const handleDiscardDraft = async () => {
    if (!activePaper) return;
    try {
      window.localStorage.removeItem(`qingdeng.paper-draft:${track}:${activePaper.id}`);
    } catch {}
    await api.deletePaperDraft(track, activePaper.id).catch(() => {});
    setAnswers({});
    setFlaggedIds(new Set());
    setIndex(0);
    resetTimer(0);
    setTimerPaused(false);
    message.success("草稿已清除");
    onExit();
  };

  // Paper submit (supports both official past papers and smart diagnostic papers)
  const handleSubmitPaper = async () => {
    if (!activePaper || submittingPaper) return;
    setSubmittingPaper(true);
    try {
      const selfRatings: Record<string, MasteryLabel> = {};
      for (const [qid, sub] of Object.entries(submissions)) {
        if (sub.selfRating) selfRatings[qid] = sub.selfRating;
      }
      const res = await api.submitPaper({
        track,
        paperId: activePaper.id,
        paperTitle: activePaper.title,
        answers,
        selfRatings,
        durationSec: elapsedSec,
      });
      if (activePaper) {
        try {
          window.localStorage.removeItem(`qingdeng.paper-draft:${track}:${activePaper.id}`);
        } catch {}
        await api.deletePaperDraft(track, activePaper.id).catch(() => {});
      }
      setPaperResult({
        sessionId: res.sessionId,
        correctCount: res.correctCount,
        gradedCount: res.gradedCount,
        total: res.total,
      });
      const nextSubs: Record<string, SubmissionRecord> = { ...submissions };
      for (const r of res.results) {
        nextSubs[r.questionId] = {
          picked: r.picked,
          selfRating: nextSubs[r.questionId]?.selfRating || null,
          isCorrect: r.isCorrect,
          expectedAnswer: r.answer,
          revealed: true,
          errorType: "",
        };
      }
      setSubmissions(nextSubs);
      message.success(`交卷完成：客观正确 ${res.correctCount} / ${res.gradedCount}`);
      onProgressMutated?.();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "交卷失败");
    } finally {
      setSubmittingPaper(false);
    }
  };

  const goPrev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);
  const goNext = useCallback(() => {
    if (index >= queue.length - 1) {
      if (isTimeBoxed) setSprintFinished(true);
      return;
    }
    setIndex((i) => Math.min(queue.length - 1, i + 1));
  }, [index, queue.length, isTimeBoxed]);

  const handleExtendSprint = async (extraMin: number) => {
    setAddingSprint(true);
    try {
      const mode =
        launch.mode === "daily" || launch.mode === "weak" || launch.mode === "interleave" || launch.mode === "random"
          ? launch.mode
          : "daily";
      const res = await api.buildQueue({
        track,
        mode,
        timeBudgetMin: extraMin,
        excludeIds: queue,
        focusKpId: launch.focusKpId,
        examScope: "primary",
        realOnly: launch.realOnly,
        skipHardProof: launch.skipHardProof,
      });
      if (!res.items.length) {
        message.info("当前范围暂无更多新题");
        return;
      }
      const nextStart = queue.length;
      setMetaById((prev) => {
        const next = { ...prev };
        for (const it of res.items) next[it.questionId] = it;
        return next;
      });
      setQueue((prev) => [...prev, ...res.items.map((x) => x.questionId)]);
      setSprintBudgetMin((b) => Math.max(b, Math.ceil(elapsedSec / 60)) + extraMin);
      setIndex(nextStart);
      setSprintFinished(false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "续时加题失败");
    } finally {
      setAddingSprint(false);
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || (e.target as HTMLElement | null)?.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey || pinModalOpen || sprintFinished) return;

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        goNext();
        return;
      }
      if (e.key.toLowerCase() === "p") {
        e.preventDefault();
        setRightPane((p) => (p === "stylus" ? "none" : "stylus"));
        return;
      }
      if (e.key.toLowerCase() === "i") {
        e.preventDefault();
        setRightPane((p) => (p === "ai" ? "none" : "ai"));
        return;
      }
      if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        setHandbookDrawerOpen((v) => !v);
        return;
      }
      if (e.key.toLowerCase() === "b" && !displayOptions?.B) {
        e.preventDefault();
        setBlindMode((v) => !v);
        return;
      }
      if (e.key === " ") {
        if ((e.target as HTMLElement | null)?.closest("button, [role=button], a, input, textarea")) return;
        e.preventDefault();
        setTimerPaused((p) => !p);
        return;
      }
      if (!q || !currentQid) return;

      if (displayOptions && (!isRevealed || isPaper)) {
        const keys = Object.keys(displayOptions);
        const upper = e.key.toUpperCase();
        if (keys.includes(upper)) {
          e.preventDefault();
          handleSelectOption(upper);
          return;
        }
        const num = Number(e.key);
        if (num >= 1 && num <= keys.length) {
          e.preventDefault();
          handleSelectOption(keys[num - 1]);
          return;
        }
      }

      if (isPeeking && !submittingSingle) {
        if (e.key === "1") {
          e.preventDefault();
          handleSubmitSingle("mastered");
          return;
        }
        if (e.key === "2") {
          e.preventDefault();
          handleSubmitSingle("learning");
          return;
        }
        if (e.key === "3") {
          e.preventDefault();
          handleSubmitSingle("forgot");
          return;
        }
      }

      if (e.key === "Enter" && !isPaper) {
        e.preventDefault();
        if (!isRevealed) {
          if (q.gradeable) {
            if (currentAnswer.trim()) handleSubmitSingle();
          } else {
            setPeekingMap((prev) => ({ ...prev, [currentQid]: true }));
          }
        } else if (!isPeeking) {
          goNext();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const answeredCount = Object.values(answers).filter((v) => v && v.trim() !== "").length;
  const completedEntries = Object.entries(submissions).filter(([, s]) => s.revealed);
  const completedCount = completedEntries.length;
  const correctTotal = completedEntries.filter(([, s]) => s.isCorrect === true || s.selfRating === "mastered").length;
  const sprintWrongIds = completedEntries
    .filter(([, s]) => s.isCorrect === false || s.selfRating === "forgot")
    .map(([qid]) => qid);

  const countdownTargetSec = isTimeBoxed
    ? sprintBudgetMin * 60
    : isPaper && activePaper?.durationMin
    ? activePaper.durationMin * 60
    : 0;
  const remainingSec = countdownTargetSec > 0 ? countdownTargetSec - elapsedSec : 0;
  const isOvertime = countdownTargetSec > 0 && remainingSec < 0;

  const expectedClean = (currentSub?.expectedAnswer || displayAnswer || "").trim().toUpperCase();
  const hasOptions = Boolean(displayOptions && Object.keys(displayOptions).length > 0);
  const passageSourceLabel = q
    ? `${q.paper || q.sourceName}${
        /Text-(\d+)/.exec(q.passageId || "")?.[1]
          ? ` · 第 ${/Text-(\d+)/.exec(q.passageId || "")?.[1]} 篇`
          : ""
      }`
    : "";

  const [justCopied, setJustCopied] = useState(false);
  const copyFeedbackTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (copyFeedbackTimerRef.current) window.clearTimeout(copyFeedbackTimerRef.current);
    };
  }, []);

  const buildQuestionCopyText = useCallback(
    (mode: "question" | "with_analysis" | "full") => {
      if (!q) return "";
      const includeDetails = mode === "with_analysis" || mode === "full";
      const includeHandbook = mode === "full";
      return formatQuestionForCopy({
        q,
        trackName: trackMeta?.name,
        stem: displayStem,
        stemIsHtml: displayStemIsHtml,
        options: displayOptions,
        optionsAreHtml: displayOptionsAreHtml,
        answer: displayAnswer,
        answerIsHtml: displayAnswerIsHtml,
        analysis: displayAnalysis,
        analysisIsHtml: displayAnalysisIsHtml,
        includePassage: true,
        includePassageZh: showZh,
        includeAnswer: includeDetails,
        includeAnalysis: includeDetails,
        includeUserAnswer: mode === "full",
        userAnswer: currentAnswer || currentSub?.picked || null,
        hint: currentQid ? hintsMap[currentQid] : null,
        note: mode === "full" ? noteDraft : null,
        handbookMatches: currentEnv?.handbookMatches,
        includeHandbook,
      });
    },
    [
      q,
      trackMeta?.name,
      displayStem,
      displayStemIsHtml,
      displayOptions,
      displayOptionsAreHtml,
      displayAnswer,
      displayAnswerIsHtml,
      displayAnalysis,
      displayAnalysisIsHtml,
      showZh,
      currentAnswer,
      currentSub?.picked,
      currentQid,
      hintsMap,
      noteDraft,
      currentEnv?.handbookMatches,
    ]
  );

  const runCopyAction = useCallback(async (text: string, toast: string) => {
    if (!text.trim()) {
      message.warning("暂无可复制内容");
      return;
    }
    const ok = await copyText(text);
    if (ok) {
      setJustCopied(true);
      message.success(toast);
      if (copyFeedbackTimerRef.current) window.clearTimeout(copyFeedbackTimerRef.current);
      copyFeedbackTimerRef.current = window.setTimeout(() => setJustCopied(false), 1600);
    } else {
      message.error("复制失败，请手动选中复制");
    }
  }, []);

  const copyMenuItems = useMemo<MenuProps["items"]>(() => {
    if (!q) return [];
    const items: MenuProps["items"] = [
      {
        key: "question",
        label: "复制题目（题干 + 选项）",
        onClick: () => runCopyAction(buildQuestionCopyText("question"), "已复制题目（Markdown/LaTeX）"),
      },
      {
        key: "with_analysis",
        label: "复制题目 + 答案解析",
        onClick: () => runCopyAction(buildQuestionCopyText("with_analysis"), "已复制题目与答案解析"),
      },
      {
        key: "full",
        label: "复制全套（题目 + 作答 + 解析 + 关联手册）",
        onClick: () => runCopyAction(buildQuestionCopyText("full"), "已复制完整题目、解析与关联手册"),
      },
    ];
    if (q.passage) {
      items.push({ type: "divider" });
      items.push({
        key: "passage",
        label: showZh ? "仅复制阅读原文（含译文）" : "仅复制阅读原文",
        onClick: () =>
          runCopyAction(
            formatPassageForCopy({
              passage: q.passage!,
              sents: q.sents,
              passageZh: q.passageZh,
              showZh,
              sourceLabel: passageSourceLabel,
            }),
            "已复制阅读原文"
          ),
      });
    }
    if (currentEnv?.handbookMatches && currentEnv.handbookMatches.length > 0) {
      if (!q.passage) items.push({ type: "divider" });
      items.push({
        key: "handbook",
        label: `仅复制关联背记手册（${currentEnv.handbookMatches.length} 条）`,
        onClick: () =>
          runCopyAction(
            formatHandbookMatchesForCopy(currentEnv.handbookMatches!),
            "已复制关联背记手册"
          ),
      });
    }
    return items;
  }, [q, showZh, passageSourceLabel, currentEnv?.handbookMatches, buildQuestionCopyText, runCopyAction]);

  return (
    <div className="flex flex-col h-full bg-[var(--bg-canvas)] overflow-hidden">
      {/* Minimal Monochrome Top Bar */}
      <PracticeTopBar
        launch={launch}
        track={track}
        trackMeta={trackMeta}
        recMeta={recMeta}
        queue={queue}
        index={index}
        isPaper={isPaper}
        isTimeBoxed={isTimeBoxed}
        isAdaptiveFlow={isAdaptiveFlow}
        sprintFinished={sprintFinished}
        countdownTargetSec={countdownTargetSec}
        remainingSec={remainingSec}
        isOvertime={isOvertime}
        elapsedSec={elapsedSec}
        currentQid={currentQid}
        flaggedIds={flaggedIds}
        answeredCount={answeredCount}
        submittingPaper={submittingPaper}
        hasPaperResult={Boolean(paperResult)}
        rightPane={rightPane}
        blindMode={blindMode}
        handbookOpen={handbookDrawerOpen}
        aiConfigured={aiConfigured}
        onExit={onExit}
        onFinishSprint={() => setSprintFinished(true)}
        onToggleFlag={toggleCurrentFlag}
        onSubmitPaper={handleSubmitPaper}
        onDiscardDraft={handleDiscardDraft}
        timerPaused={timerPaused}
        timerHeld={timerHolds}
        onToggleTimer={() => setTimerPaused((p) => !p)}
        onOpenSheet={() => setSheetOpen(true)}
        onOpenPrint={onOpenPrint}
        onToggleBlindMode={() => setBlindMode((v) => !v)}
        onToggleHandbook={() => setHandbookDrawerOpen((v) => !v)}
        onToggleRightPane={(pane) => setRightPane((p) => (p === pane ? "none" : pane))}
      />

      {/* Main Split Body */}
      <EnglishLookupProvider
        enabled={track === "en" && englishLookupEnabled}
        sourceLabel={
          passageSourceLabel ||
          [q?.subjectName, q?.year ? String(q.year) : "", q?.chapterName].filter(Boolean).join(" · ")
        }
        questionId={currentQid || ""}
      >
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left/Center Reading & Question Column */}
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          {loadingQueue ? (
            <div className="flex-1 flex items-center justify-center">
              <Spin />
            </div>
          ) : isTimeBoxed && sprintFinished ? (
            <SprintSummaryView
              launch={launch}
              sprintBudgetMin={sprintBudgetMin}
              completedCount={completedCount}
              queueLength={queue.length}
              correctTotal={correctTotal}
              elapsedSec={elapsedSec}
              archivedDraftCount={archivedDraftCount}
              sprintWrongIds={sprintWrongIds}
              addingSprint={addingSprint}
              onReviewWrong={() => {
                const firstWrongIdx = queue.indexOf(sprintWrongIds[0]);
                if (firstWrongIdx >= 0) {
                  setIndex(firstWrongIdx);
                  setSprintFinished(false);
                }
              }}
              onExtendSprint={handleExtendSprint}
              onExit={onExit}
            />
          ) : queue.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center px-6">
              <p className="text-sm text-[var(--text-secondary)] m-0">当前筛选范围下暂无待练题目</p>
              <button type="button" onClick={onExit} className="qd-btn-ghost px-4 py-2 text-xs">
                返回工作台
              </button>
            </div>
          ) : loadingDetail || !q ? (
            <div className="flex-1 flex items-center justify-center">
              <Spin />
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto">
              <div
                className={`mx-auto px-4 sm:px-8 py-6 space-y-6 ${
                  q.passage ? "max-w-5xl" : "max-w-[780px]"
                }`}
              >
                {/* Paper summary strip after paper submit */}
                {paperResult && (
                  <div className="qd-card p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-baseline gap-4">
                      <span className="text-xs text-[var(--text-muted)]">整卷交卷完成</span>
                      <span className="font-mono-num text-lg font-semibold text-[var(--text-primary)]">
                        {paperResult.correctCount} / {paperResult.gradedCount} 客观正确
                      </span>
                      <span className="text-xs text-[var(--text-muted)]">共 {paperResult.total} 题</span>
                    </div>
                  </div>
                )}

                {/* Question Header Meta Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <span className="font-medium text-[var(--text-primary)]">{q.typeLabel}</span>
                    {blindMode && !isRevealed ? (
                      <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full qd-badge-accent">
                        <EyeOff className="w-3 h-3" /> 防剧透盲刷中（作答/看解析后显示出处）
                      </span>
                    ) : (
                      <>
                        {q.subLabel && (
                          <>
                            <span className="text-[var(--text-muted)]">·</span>
                            <span>{q.subLabel}</span>
                          </>
                        )}
                        <span className="text-[var(--text-muted)]">·</span>
                        <span>{q.kpName}</span>
                        {q.year && (
                          <>
                            <span className="text-[var(--text-muted)]">·</span>
                            <span className="font-mono-num text-[var(--text-muted)]">{q.year}</span>
                          </>
                        )}
                      </>
                    )}
                  </div>

                  {/* Quiet utility actions */}
                  <div className="flex items-center gap-1">
                    <div className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden mr-0.5">
                      <Tooltip title="复制当前题目（Markdown / LaTeX，不含答案）">
                        <button
                          type="button"
                          onClick={() =>
                            runCopyAction(
                              buildQuestionCopyText("question"),
                              "已复制题目（Markdown/LaTeX）"
                            )
                          }
                          className="h-7 px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] bg-transparent border-0 cursor-pointer inline-flex items-center gap-1 transition-colors"
                        >
                          {justCopied ? (
                            <Check className="w-3 h-3" style={{ color: "var(--semantic-ok)" }} />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{justCopied ? "已复制" : "复制题目"}</span>
                        </button>
                      </Tooltip>
                      <Dropdown menu={{ items: copyMenuItems }} trigger={["click"]} placement="bottomRight">
                        <button
                          type="button"
                          aria-label="更多复制选项"
                          className="h-7 px-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] bg-transparent border-0 border-l border-[var(--border-subtle)] cursor-pointer inline-flex items-center transition-colors"
                        >
                          <ChevronDown className="w-3 h-3" />
                        </button>
                      </Dropdown>
                    </div>
                    {track === "en" && (
                      <>
                        <Tooltip
                          title={
                            englishLookupEnabled
                              ? "全区域点词已开启（原文、题干、选项、解析均可点词查义与固定搭配；点击可暂时关闭）"
                              : "点词查义已暂停（点击重新开启）"
                          }
                        >
                          <button
                            type="button"
                            onClick={() => setEnglishLookupEnabled((v) => !v)}
                            className={`h-7 px-2 rounded text-[11px] font-medium border cursor-pointer inline-flex items-center gap-1 transition-colors ${
                              englishLookupEnabled
                                ? "border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
                                : "border-[var(--border-subtle)] bg-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                englishLookupEnabled ? "bg-[var(--text-primary)]" : "bg-[var(--border-strong)]"
                              }`}
                            />
                            <span>点词</span>
                          </button>
                        </Tooltip>
                        {!q.passage && onOpenVocab && (
                          <button
                            type="button"
                            onClick={() => onOpenVocab("review")}
                            className="h-7 px-2 rounded text-[11px] border border-[var(--border-subtle)] bg-transparent text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            生词本
                          </button>
                        )}
                      </>
                    )}
                    <Tooltip title={stemAnnotateActive ? "关闭题干划画" : "在题干上直接用 Apple Pencil 划画批注"}>
                      <button
                        type="button"
                        onClick={() => setStemAnnotateActive((v) => !v)}
                        className={`p-1.5 rounded border-0 cursor-pointer ${
                          stemAnnotateActive
                            ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                            : "bg-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                        }`}
                      >
                        <Highlighter className="w-3.5 h-3.5" />
                      </button>
                    </Tooltip>
                    {(q.passageZh || q.stemZh || q.sents?.length) && (
                      <Tooltip title="切换中英对照翻译">
                        <button
                          type="button"
                          onClick={() => setShowZh((v) => !v)}
                          className={`p-1.5 rounded border-0 cursor-pointer ${
                            showZh
                              ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                              : "bg-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                          }`}
                        >
                          <Languages className="w-3.5 h-3.5" />
                        </button>
                      </Tooltip>
                    )}
                    <Tooltip title="题目质检与勘误报障">
                      <button
                        type="button"
                        onClick={() => setQualityModalOpen(true)}
                        className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--seal-red)] hover:bg-[var(--bg-subtle)] bg-transparent border-0 cursor-pointer"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                      </button>
                    </Tooltip>
                    <Tooltip title="钉到背记手册">
                      <button
                        type="button"
                        onClick={openPinModal}
                        className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] bg-transparent border-0 cursor-pointer"
                      >
                        <BookMarked className="w-3.5 h-3.5" />
                      </button>
                    </Tooltip>
                    <Tooltip title={currentEnv?.bookmarked ? "取消收藏" : "收藏此题"}>
                      <button
                        type="button"
                        onClick={handleToggleBookmark}
                        className={`p-1.5 rounded border-0 cursor-pointer ${
                          currentEnv?.bookmarked
                            ? "text-[var(--text-primary)] bg-[var(--bg-subtle)]"
                            : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] bg-transparent"
                        }`}
                      >
                        <Bookmark className={`w-3.5 h-3.5 ${currentEnv?.bookmarked ? "fill-current" : ""}`} />
                      </button>
                    </Tooltip>
                  </div>
                </div>

                {/* English Reading Passage + Question Split */}
                <div className={q.passage ? "grid grid-cols-1 lg:grid-cols-12 gap-6 items-start" : ""}>
                  {q.passage && (
                    <div className="lg:col-span-6 qd-card p-5 max-h-[66vh] overflow-y-auto space-y-3">
                      <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                        <span className="font-medium text-[var(--text-primary)]">阅读原文</span>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="truncate">{passageSourceLabel}</span>
                          <CopyButton
                            getText={() =>
                              formatPassageForCopy({
                                passage: q.passage!,
                                sents: q.sents,
                                passageZh: q.passageZh,
                                showZh,
                                sourceLabel: passageSourceLabel,
                              })
                            }
                            label="复制"
                            variant="subtle"
                            tooltip={showZh ? "复制阅读原文与译文" : "复制阅读原文"}
                            successMessage="已复制阅读原文"
                          />
                          {onOpenVocab && (
                            <button
                              type="button"
                              onClick={() => onOpenVocab("review")}
                              className="shrink-0 text-[11px] px-2 py-0.5 rounded border border-[var(--border-subtle)] bg-transparent text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              生词本
                            </button>
                          )}
                        </div>
                      </div>
                      <EnglishPassage
                        text={q.passage}
                        sents={q.sents}
                        passageZh={q.passageZh}
                        showZh={showZh}
                        sourceLabel={passageSourceLabel}
                        questionId={currentQid || ""}
                      />
                    </div>
                  )}

                  {/* Question Stem & Interaction Column */}
                  <div className={q.passage ? "lg:col-span-6 space-y-5" : "space-y-5"}>
                    {track === "en" && englishLookupEnabled && !q.passage && (
                      <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--text-muted)] leading-none">
                        <span className="inline-block w-1 h-1 rounded-full bg-[var(--text-muted)]" />
                        轻点任意英文单词查义与固定搭配，自动收入生词本
                      </div>
                    )}
                    {/* Stem with optional Apple Pencil overlay */}
                    <div className="relative rounded-lg">
                      <RichContent content={displayStem} isHtml={displayStemIsHtml} />
                      {showZh && q.stemZh && (
                        <div className="mt-2 text-xs text-[var(--text-secondary)]">{q.stemZh}</div>
                      )}
                      {q.images?.length > 0 && !displayStem.includes("<img") && (
                        <div className="mt-3 space-y-2">
                          {q.images.map((src, i) => (
                            <img
                              key={i}
                              src={src}
                              alt={`题图 ${i + 1}`}
                              className="max-w-full rounded-lg border border-[var(--border-subtle)] bg-white p-1.5"
                            />
                          ))}
                        </div>
                      )}
                      <StemInkOverlay
                        active={stemAnnotateActive}
                        strokes={stemStrokes}
                        onChange={setStemStrokes}
                      />
                    </div>

                    {stemAnnotateActive && (
                      <div className="flex items-center justify-between text-[11px] px-3 py-1.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                        <span>题干批注模式已开启：可直接用 Apple Pencil 在题干划重点</span>
                        <div className="flex items-center gap-2">
                          {stemStrokes.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setStemStrokes([])}
                              className="text-[var(--semantic-err)] bg-transparent border-0 cursor-pointer"
                            >
                              清空划画
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setStemAnnotateActive(false)}
                            className="font-medium text-[var(--text-primary)] bg-transparent border-0 cursor-pointer"
                          >
                            完成
                          </button>
                        </div>
                      </div>
                    )}

                    <QuestionAnswerSection
                      q={q}
                      currentQid={currentQid!}
                      isPaper={isPaper}
                      isRevealed={isRevealed}
                      isPeeking={isPeeking}
                      showZh={showZh}
                      hintText={hintsMap[currentQid!]}
                      hasOptions={hasOptions}
                      displayOptions={displayOptions}
                      displayOptionsAreHtml={displayOptionsAreHtml}
                      displayAnswer={displayAnswer}
                      displayAnswerIsHtml={displayAnswerIsHtml}
                      displayAnalysis={displayAnalysis}
                      displayAnalysisIsHtml={displayAnalysisIsHtml}
                      isShortInlineAnswer={isShortInlineAnswer}
                      expectedClean={expectedClean}
                      currentAnswer={currentAnswer}
                      currentSub={currentSub}
                      submittingSingle={submittingSingle}
                      calibrating={calibrating}
                      handbookMatches={currentEnv?.handbookMatches}
                      noteOpen={noteOpen}
                      noteDraft={noteDraft}
                      savingNote={savingNote}
                      getCopyFullText={() => buildQuestionCopyText("full")}
                      onRequestHint={handleRequestHint}
                      onSelectOption={handleSelectOption}
                      onChangeAnswer={(val) =>
                        setAnswers((prev) => ({ ...prev, [currentQid!]: val }))
                      }
                      onSubmitSingle={handleSubmitSingle}
                      onStartPeeking={() =>
                        setPeekingMap((prev) => ({ ...prev, [currentQid!]: true }))
                      }
                      onCalibrate={handleCalibrate}
                      onToggleNoteOpen={() => setNoteOpen((v) => !v)}
                      onChangeNoteDraft={setNoteDraft}
                      onSaveNote={handleSaveNote}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Minimal Bottom Navigation Bar */}
          {!(isTimeBoxed && sprintFinished) && (
            <footer className="h-13 px-4 sm:px-6 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] flex items-center justify-between shrink-0 safe-bottom">
              <button
                type="button"
                disabled={index <= 0}
                onClick={goPrev}
                className="qd-btn-ghost h-8 px-3 text-xs"
              >
                <ChevronLeft className="w-4 h-4" /> 上一题
              </button>

              <span className="hidden sm:inline text-[11px] text-[var(--text-muted)]">
                {optionKeys.length > 0 ? `快捷键：${optionHint} 选择 · ` : "快捷键："}
                Enter 提交/下一题 · 空格 暂停 · P 草稿 · I AI · F 手册
              </span>

              <button
                type="button"
                disabled={!isTimeBoxed && index >= queue.length - 1}
                onClick={goNext}
                className="qd-btn-primary h-8 px-4 text-xs"
              >
                {isTimeBoxed && index >= queue.length - 1 ? "完成本轮结算" : "下一题"}{" "}
                <ChevronRight className="w-4 h-4" />
              </button>
            </footer>
          )}
        </div>

        {/* Right Split Pane (Desktop / iPad Landscape): Stylus Scratchpad / AI Tutor */}
        {rightPane !== "none" && currentQid && (
          <aside className="hidden lg:flex w-[420px] xl:w-[460px] border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] flex-col shrink-0">
            <Suspense
              fallback={
                <div className="flex-1 flex items-center justify-center">
                  <Spin />
                </div>
              }
            >
              <div className="flex flex-col h-full">
                <div className="h-11 px-3 border-b border-[var(--border-subtle)] flex items-center justify-between shrink-0 bg-[var(--bg-surface)]">
                  <div className="inline-flex items-center gap-1 bg-[var(--bg-subtle)] p-0.5 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setRightPane("stylus")}
                      className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 border-0 cursor-pointer transition-colors ${
                        rightPane === "stylus"
                          ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs"
                          : "bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <PenTool className="w-3.5 h-3.5" /> 演草纸
                    </button>
                    <button
                      type="button"
                      onClick={() => setRightPane("ai")}
                      className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 border-0 cursor-pointer transition-colors ${
                        rightPane === "ai"
                          ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-2xs"
                          : "bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" /> AI 助教
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRightPane("none")}
                    className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] bg-transparent border-0 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex-1 min-h-0">
                  {rightPane === "stylus" ? (
                    <StylusCanvas
                      ref={stylusRef}
                      track={track}
                      questionId={currentQid}
                      stemStrokes={stemStrokes}
                      onStemStrokesLoaded={setStemStrokes}
                      aiConfigured={aiConfigured}
                    />
                  ) : (
                    <AiTutorPane
                      track={track}
                      questionId={currentQid}
                      aiConfigured={aiConfigured}
                      blindMode={blindMode && !isRevealed}
                      userAnswer={currentAnswer || currentSub?.picked || ""}
                      onOpenSettings={onOpenSettings}
                    />
                  )}
                </div>
              </div>
            </Suspense>
          </aside>
        )}
      </div>

      {/* Mobile / iPad Portrait Drawer for Stylus & AI Tutor */}
      <Drawer
        open={rightPane !== "none" && typeof window !== "undefined" && window.innerWidth < 1024}
        onClose={() => setRightPane("none")}
        placement="bottom"
        height="78vh"
        closable={false}
        styles={{ body: { padding: 0 } }}
      >
        <Suspense
          fallback={
            <div className="h-full flex items-center justify-center">
              <Spin />
            </div>
          }
        >
          {currentQid && rightPane !== "none" && (
            <div className="flex flex-col h-full">
              <div className="h-11 px-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between shrink-0">
                <div className="inline-flex items-center gap-1 bg-[var(--bg-subtle)] p-0.5 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setRightPane("stylus")}
                    className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1 border-0 cursor-pointer ${
                      rightPane === "stylus"
                        ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                        : "bg-transparent text-[var(--text-secondary)]"
                    }`}
                  >
                    <PenTool className="w-3.5 h-3.5" /> 演草纸
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightPane("ai")}
                    className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1 border-0 cursor-pointer ${
                      rightPane === "ai"
                        ? "bg-[var(--bg-surface)] text-[var(--accent)]"
                        : "bg-transparent text-[var(--text-secondary)]"
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" /> AI 助教
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setRightPane("none")}
                  className="p-1 text-[var(--text-muted)] bg-transparent border-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0">
                {rightPane === "stylus" ? (
                  <StylusCanvas
                    ref={stylusRef}
                    track={track}
                    questionId={currentQid}
                    stemStrokes={stemStrokes}
                    onStemStrokesLoaded={setStemStrokes}
                    aiConfigured={aiConfigured}
                  />
                ) : (
                  <AiTutorPane
                    track={track}
                    questionId={currentQid}
                    aiConfigured={aiConfigured}
                    blindMode={blindMode && !isRevealed}
                    userAnswer={currentAnswer || currentSub?.picked || ""}
                    onOpenSettings={onOpenSettings}
                  />
                )}
              </div>
            </div>
          )}
        </Suspense>
      </Drawer>

      <HandbookQuickDrawer
        open={handbookDrawerOpen}
        track={track}
        subjectCode={q?.subjectCode}
        kpName={blindMode && !isRevealed ? undefined : q?.kpName}
        handbookMatches={blindMode && !isRevealed ? undefined : currentEnv?.handbookMatches}
        onClose={() => setHandbookDrawerOpen(false)}
      />

      {currentQid && (
        <QualityReportModal
          open={qualityModalOpen}
          track={track}
          questionId={currentQid}
          aiConfigured={aiConfigured}
          onClose={() => setQualityModalOpen(false)}
          onSubmitted={onProgressMutated}
        />
      )}
      </EnglishLookupProvider>

      <PracticeModals
        launch={launch}
        queue={queue}
        index={index}
        answers={answers}
        submissions={submissions}
        flaggedIds={flaggedIds}
        sheetOpen={sheetOpen}
        onCloseSheet={() => setSheetOpen(false)}
        onJumpToIndex={(idx) => {
          setIndex(idx);
          setSprintFinished(false);
          setSheetOpen(false);
        }}
        pinModalOpen={pinModalOpen}
        onClosePinModal={() => setPinModalOpen(false)}
        onConfirmPin={handleConfirmPin}
        pinning={pinning}
        handbookBooks={handbookBooks}
        pinBookId={pinBookId}
        pinChapterId={pinChapterId}
        pinItemTitle={pinItemTitle}
        pinNote={pinNote}
        onChangePinBook={(val) => {
          setPinBookId(val);
          const bk = handbookBooks.find((b) => b.id === val);
          const ch = bk?.chapters[0];
          setPinChapterId(ch?.id || "");
          setPinItemTitle(ch?.items[0]?.t || "");
        }}
        onChangePinChapter={(val) => {
          setPinChapterId(val);
          const bk = handbookBooks.find((b) => b.id === pinBookId);
          const ch = bk?.chapters.find((c) => c.id === val);
          setPinItemTitle(ch?.items[0]?.t || "");
        }}
        onChangePinItem={setPinItemTitle}
        onChangePinNote={setPinNote}
      />
    </div>
  );
};
